import type { RightHandFinger } from '@nuit-one/shared';
import { bridge, type Course, clamp, finger, partial, type Stop } from './instrument.js';

/** A player's actions, in seconds and millimetres. Pitch comes from the stopping point. */
export interface Stroke {
  onset: number;
  duration: number;
  string: number;
  fret: number;
  velocity: number;
  pickMm: number;
  palm: number;
  finger?: RightHandFinger;
  /** 0 for an open string or natural harmonic. Omit when a live key gives no fingering. */
  leftFinger?: number;
  direction?: 'up' | 'down';
  attack?: 'hammer-on' | 'pull-off' | 'slide';
  /** The *touched* fret for a natural harmonic. fret itself is the actual stop. */
  touch?: number;
  vibratoHz?: number;
  vibratoCents?: number;
  cents?: number;
  bendCents?: number;
}

// Air loss (s⁻¹), friction, bending. Reference measurements for a related
// set (Woodhouse 2004, table I). These are priors for this unmeasured twin.
const losses = [
  [1.5, 0.0004, 0.024],
  [1.2, 0.0004, 0.02],
  [1.7, 0.00014, 0.02],
  [1.2, 0.00005, 0.02],
  [0.9, 0.00007, 0.025],
  [1.2, 0.00002, 0.02],
];
// Effective contact width relative to a fingertip, normal-angle offset,
// and release impulse/force (microseconds). Performance assumptions.
const digits = {
  p: [1.18, -0.11, 12],
  i: [1, 0, 20],
  m: [0.95, 0.055, 23],
  a: [0.83, 0.09, 29],
  c: [0.75, 0.12, 30],
};
const TAU = 2 * Math.PI;
const NORMAL_MODES = 120;
const SIDE_MODES = 22;
const STRIDE = 7;
// x = sqrt(m) * omega * displacement, u = sqrt(m) * velocity.
// The other fields are rotation cosine and sine, coupling, resting radians
// per sample, and the free decay per sample.
const CAPACITY = (NORMAL_MODES + SIDE_MODES) * STRIDE;
const sinc = (x: number) => (Math.abs(x) < 1e-9 ? 1 : Math.sin(x) / x);

function graphAt(modes: number[][], n: number) {
  return modes[Math.min(n, modes.length) - 1];
}

export class StringModes {
  readonly a = new Float64Array(CAPACITY);
  private readonly saved = new Float64Array(CAPACITY);
  private readonly crownX = new Float64Array(NORMAL_MODES);
  private readonly crownU = new Float64Array(NORMAL_MODES);
  private dx2 = 0;
  private du2 = 0;
  contacts = 0;
  private count = 0;
  private split = 0;
  private stop: Stop;
  private stroke: Stroke | null = null;
  private slideStart: Stop | null = null;
  private slideFrames = 0;
  private age = 0;
  private lastPitch = 0;
  private decayFrame = Infinity;
  private pressed = false;
  private pitchEnergy = 0;
  private releaseGain = 1;
  private readonly releaseDecay: number;

  private readonly rollN: number;
  private readonly rollS: number;
  private readonly normalN: number;
  private readonly normalS: number;

  force = 0;
  torque = 0;
  g00 = 0;
  g01 = 0;
  g11 = 0;

  constructor(
    private readonly course: Course,
    private readonly rate: number,
  ) {
    this.stop = course.stops[0];
    this.normalN = course.normal[0];
    this.normalS = course.across[0];
    this.rollN = course.normal[1];
    this.rollS = course.across[1];
    this.releaseDecay = Math.exp(-94 / rate);
    this.configure(null);
    this.control();
  }

  private configure(hit: Stroke | null, moving = false) {
    const { course, rate, stop, a } = this;
    const length = stop.length;
    const massRoot = Math.sqrt((length * course.kgPerM) / 2);
    const [air, friction, bending] = losses[course.number - 1];
    const digit = hit?.finger ?? (course.number >= 4 ? 'p' : 'i');
    const [area, tilt, release] = digits[digit];
    const position = (hit?.pickMm ?? finger.from_saddle_mm) / 1000;
    const near = clamp(
      (finger.from_saddle_mm - position * 1000) / (finger.from_saddle_mm - bridge.from_saddle_mm),
      0,
      1,
    );
    const width = (finger.attack_ms * (1 - near) + bridge.attack_ms * near) * 0.0014 * area;
    const strength = (hit?.velocity ?? 0) / 127;
    const palm = hit?.palm ?? 0;
    const force = moving ? 0 : 1.62 * strength ** 1.35;
    const angle = 0.6 + 0.32 * strength + 0.22 * near + tilt;
    // A thumb and an upstroke pull across the board in opposite directions.
    const sign = hit?.direction ? (hit.direction === 'down' ? 1 : -1) : digit === 'p' ? 1 : -1;
    const impulse = release * 1e-6 * (0.55 + 0.75 * strength) * (1 + 0.35 * near);
    const harmonic = hit?.touch ? course.stops[hit.touch].touch : 1;
    const upper = Math.min(15500, 0.421 * rate);
    this.lastPitch = 0;
    this.dx2 = this.du2 = 0;
    this.count = 0;
    this.g00 = this.g01 = this.g11 = 0;
    for (let pol = 0; pol < 2; pol++) {
      if (pol === 1) this.split = this.count;
      const translation = pol === 0 ? this.normalN : this.normalS;
      const rotation = pol === 0 ? this.rollN : this.rollS;
      const load = pol === 0 ? force * Math.sin(angle) : sign * force * Math.cos(angle);
      const limit = pol === 0 ? NORMAL_MODES : SIDE_MODES;
      for (let n = 1; n <= limit; n++) {
        const hz = partial(stop, n);
        if (hz >= upper) break;
        const omega = TAU * hz;
        const k = Math.PI * n;
        if (!pol && stop.wire) {
          const width = 0.0007;
          const projection =
            (Math.sin(k * stop.wire.fraction) * Math.exp(-0.5 * ((k * width) / length) ** 2)) / massRoot;
          this.crownX[n - 1] = projection / omega;
          this.crownU[n - 1] = projection;
          this.dx2 += (projection / omega) ** 2;
          this.du2 += projection ** 2;
        }
        const f = graphAt(finger.modes, n),
          b = graphAt(bridge.modes, n);
        // Modal pluck is F sin(n pi p) / (m omega²). A finite fingertip smooths
        // the corner. Graph gains shape the ideal 1/n force spectrum, without
        // duplicating its harmonic slope or replacing its signed spatial zeros.
        const colour = (1 - near) * f[0] * f[1] + near * b[0] * b[1];
        const contact = Math.exp(-0.5 * ((k * width * (1.22 - 0.57 * strength)) / length) ** 2);
        const band = clamp((upper - hz) / (0.14 * upper), 0, 1);
        const spatial = Math.sin((k * position) / length);
        const projection = Math.abs(spatial) < 1e-12 ? 0 : spatial;
        const shape = projection * contact * band * Math.sqrt(colour);
        const allowed = n % harmonic === 0;
        const x = allowed ? (load * shape) / (omega * massRoot) : 0;
        // As the finger rolls off the corner, a narrower region transfers
        // momentum. A short triangular force pulse has a sinc² response.
        // Its projection keeps the same nodes as the original displacement.
        const edge = Math.exp(-0.5 * ((k * 0.31 * width) / length) ** 2) * sinc(omega * impulse * 1.4) ** 2;
        const u = allowed && !moving ? (-load * projection * edge * band * impulse) / massRoot : 0;

        // String losses combine air, internal friction, bending, hand contact,
        // and a light contribution from the graph's authored relative decays.
        // The bridge's losses are already accounted for by reciprocal coupling.
        const flex = stop.stiffness * n * n;
        const loss = friction + bending * flex;
        const graphLoss = 6.908 * ((1 - near) / f[2] + near / b[2]);
        const touchLoss = allowed ? 0 : 150;
        const lossRate =
          (0.5 * (air + omega * loss)) / (1 + flex) +
          0.115 * graphLoss +
          (stop.fret ? 0.24 : 0) +
          palm * palm * (22 + Math.min(hz / 45, 85)) +
          touchLoss;
        const decay = Math.exp(-lossRate / rate);
        // At a moving saddle the modal displacement loses 2/(n*pi) times
        // the boundary velocity. By reciprocity this is also the force gain.
        // Effective contact transformer for the held instrument. Free-body tap
        // mobility is too high for a direct, rigid saddle in this approximation.
        // Use the same factor on both sides to preserve mechanical work.
        const g = (0.22 * 2 * massRoot * omega) / k;
        const i = this.count;
        a[i] = x;
        a[i + 1] = u;
        a[i + 4] = g;
        a[i + 5] = omega / rate;
        a[i + 6] = decay;
        this.count += STRIDE;
        this.g00 += (g * translation) ** 2;
        this.g01 += g * g * translation * rotation;
        this.g11 += (g * rotation) ** 2;
      }
    }
  }

  /**
   * A moving finger changes the boundary on a string already in motion.
   * For a slide, carry phases across successive fret contacts. A hammer or
   * pull instead projects both fields onto the new sine basis over their overlap.
   * Remove the straight line to the new fixed end before projecting displacement.
   */
  private transfer(old: Stop, oldCount: number, oldSplit: number, slide: boolean) {
    const a = this.a,
      b = this.saved;
    const l = old.length,
      r = this.stop.length;
    const span = Math.min(l, r);
    const root = Math.sqrt(r / l);
    const keep = slide ? 0.987 : 0.78;
    for (let pol = 0; pol < 2; pol++) {
      const start = pol === 0 ? 0 : this.split,
        end = pol === 0 ? this.split : this.count;
      const base = pol === 0 ? 0 : oldSplit,
        last = pol === 0 ? oldSplit : oldCount;
      const cap = slide ? NORMAL_MODES : 32;
      for (let i = start, n = 1; i < end && n <= cap; i += STRIDE, n++) {
        if (slide) {
          const j = base + i - start;
          a[i] = j < last ? b[j] * keep : 0;
          a[i + 1] = j < last ? b[j + 1] * keep : 0;
          continue;
        }
        let x = 0,
          u = 0;
        for (let j = base, m = 1; j < last && m <= cap; j += STRIDE, m++) {
          const src = (m * Math.PI) / l,
            dst = (n * Math.PI) / r;
          const overlap = (span / r) * (sinc((src - dst) * span) - sinc((src + dst) * span));
          const line = r < l ? (2 * (n % 2 ? -1 : 1) * Math.sin(src * r)) / (n * Math.PI) : 0;
          x += (b[j] * (overlap + line) * a[i + 5]) / b[j + 5];
          u += b[j + 1] * overlap;
        }
        a[i] += x * root * keep;
        a[i + 1] += u * root * keep;
      }
    }
  }

  /**
   * A change of support moves the rest line under the moving string. For a
   * shorter span its residual is a ramp of height delta. When a stop lifts
   * it is a triangle with its apex at the old wire. Integrate either shape
   * against each sine mode and smooth the change with a finite finger ramp.
   * A pull-off additionally plucks sideways at the departing left finger.
   */
  private shift(old: Stop, hit: Stroke) {
    const stop = this.stop;
    if (old === stop) return;
    const shortening = stop.fret > old.fret;
    const fraction = shortening ? stop.spanMm / old.spanMm : old.spanMm / stop.spanMm;
    const delta = shortening ? stop.drop - fraction * old.drop : fraction * stop.drop - old.drop;
    const strength = hit.velocity / 127;
    const slide = hit.attack === 'slide';
    const width = (slide ? 0.0024 : 0.00145) * (1.3 - 0.76 * strength);
    // The finger takes up part of the gap before it moves the support.
    const displacement = clamp(delta, -0.0018, 0.0018) * strength * (slide ? 0.31 : 0.72);
    const massRoot = Math.sqrt((stop.length * this.course.kgPerM) / 2);
    const a = this.a;
    for (let i = 0, n = 1; i < this.split; i += STRIDE, n++) {
      const k = Math.PI * n;
      const shape = shortening
        ? (2 * (n % 2 ? 1 : -1)) / k
        : (2 * Math.sin(k * fraction)) / (k * k * fraction * (1 - fraction));
      const omega = a[i + 5] * this.rate;
      a[i] += massRoot * omega * displacement * shape * sinc(omega * width * 0.25) ** 2;
    }
    if (!shortening && hit.attack === 'pull-off') {
      const force = 0.54 * strength ** 1.3;
      for (let i = this.split, n = 1; i < this.count; i += STRIDE, n++) {
        const omega = a[i + 5] * this.rate;
        const shape = Math.sin(Math.PI * n * fraction) * sinc(omega * 0.00019) ** 2;
        a[i] += (force * shape) / (massRoot * omega);
      }
    }
  }

  private changeStop(to: Stop, hit: Stroke) {
    const old = this.stop,
      count = this.count,
      split = this.split;
    this.saved.set(this.a);
    this.stop = to;
    this.configure(hit, true);
    this.transfer(old, count, split, hit.attack === 'slide');
    this.shift(old, hit);
    this.projectForce();
  }

  /**
   * Finger travel follows the actual spacing of the fret wires.
   * Contact changes at half the span between adjacent crowns.
   * Rebuild at most once per control tick, even for a very fast gesture.
   */
  private moveSlide(hit: Stroke): boolean {
    const start = this.slideStart;
    if (!start) return false;
    const stops = this.course.stops,
      goal = stops[hit.fret];
    const t = Math.min(1, this.age / this.slideFrames);
    const point = start.spanMm + (goal.spanMm - start.spanMm) * t * t * (3 - 2 * t);
    const step = goal.fret > start.fret ? 1 : -1;
    let wire = this.stop;
    while (wire !== goal) {
      const next = stops[wire.fret + step];
      if (step * (point - (wire.spanMm + next.spanMm) / 2) > 0) break;
      wire = next;
    }
    if (wire === goal) this.slideStart = null;
    if (wire === this.stop) return false;
    this.changeStop(wire, hit);
    return true;
  }

  get soundingFret() {
    return this.stop.fret;
  }

  pluck(hit: Stroke, speed = 1) {
    const connected = !!hit.attack && this.stroke !== null && this.age < this.decayFrame + this.rate * 0.075;
    this.stroke = hit;
    this.contacts = 0;
    this.age = 0;
    this.decayFrame = Math.round((hit.duration * this.rate) / speed);
    this.pressed = false;
    this.releaseGain = 1;
    this.slideStart = null;
    const goal = this.course.stops[hit.fret];
    if (connected && hit.attack === 'slide' && goal !== this.stop) {
      this.slideStart = this.stop;
      const travel = Math.abs(goal.spanMm - this.stop.spanMm);
      const seconds = Math.min(0.034 + travel / 950, 0.22, 0.75 * hit.duration);
      this.slideFrames = Math.max(1, (this.rate * seconds) / speed);
    } else if (connected) {
      this.changeStop(goal, hit);
    } else {
      this.stop = goal;
      this.configure(hit);
      this.projectForce();
    }
    this.pitchEnergy = this.energy();
    this.control();
  }

  private projectForce() {
    let n = 0,
      s = 0;
    const a = this.a;
    for (let i = 0; i < this.split; i += STRIDE) n += a[i] * a[i + 4];
    for (let i = this.split; i < this.count; i += STRIDE) s += a[i] * a[i + 4];
    this.force = n * this.normalN + s * this.normalS;
    this.torque = n * this.rollN + s * this.rollS;
  }

  /** Update slow controls at a fixed audio-clock interval, never on UI frames. */
  control(): boolean {
    if (this.pressed) return false; // keep the last bent pitch while the finger damps the string
    const hit = this.stroke,
      a = this.a;
    const time = this.age / this.rate;
    const changed = hit !== null && this.moveSlide(hit);
    let pitch = 1;
    if (hit) {
      const span = clamp(time / Math.min(0.14, hit.duration * 0.42), 0, 1);
      const smooth = span * span * (3 - 2 * span);
      const vibrato =
        (hit.vibratoCents ?? 0) * Math.sin(TAU * time * (hit.vibratoHz ?? 5.3)) * Math.min(1, time / 0.11);
      const cents = (hit.cents ?? 0) + (hit.bendCents ?? 0) * smooth + vibrato;
      // Mean extensional strain ≈ E / (2 T L0). Smooth over the carrier cycles.
      this.pitchEnergy += 0.13 * (this.energy() - this.pitchEnergy);
      const extra = (this.course.axial * this.pitchEnergy) / (2 * this.stop.tension ** 2 * this.course.stops[0].length);
      pitch = 2 ** (cents / 1200) * Math.sqrt(1 + Math.min(0.018, extra));
    }
    if (this.lastPitch === pitch) return changed;
    this.lastPitch = pitch;
    for (let i = 0; i < this.count; i += STRIDE) {
      const theta = a[i + 5] * pitch;
      const rolloff = clamp((0.45 * TAU - theta) / (0.025 * TAU), 0, 1);
      const r = a[i + 6] * rolloff;
      a[i + 2] = r * Math.cos(theta);
      a[i + 3] = r * Math.sin(theta);
    }
    return changed;
  }

  release() {
    this.pressed = true;
    this.releaseGain = this.releaseDecay;
  }

  /**
   * One-sided obstacle at the next physical fret. In energy coordinates
   * the minimum-norm projection out of the wire removes potential energy.
   * Reflect only the inward velocity at the contact, with restitution < 1.
   * Nothing is mixed into the output: a collision excites the string itself.
   */
  private touchCrown(clearance: number) {
    const a = this.a,
      x = this.crownX;
    let distance = clearance;
    for (let i = 0, j = 0; i < this.split; i += STRIDE, j++) distance += a[i] * x[j];
    if (distance >= 0) return;
    const u = this.crownU;
    let velocity = 0;
    for (let i = 0, j = 0; i < this.split; i += STRIDE, j++) velocity += a[i + 1] * u[j];
    const positionChange = -distance / this.dx2;
    const impulse = (-1.22 * Math.min(velocity, 0)) / this.du2;
    for (let i = 0, j = 0; i < this.split; i += STRIDE, j++) {
      a[i] += positionChange * x[j];
      a[i + 1] += impulse * u[j];
    }
    this.contacts++;
    this.projectForce();
  }

  /** A quiet, untouched string continues to respond to the bridge. */
  advance(center: number, roll: number) {
    const a = this.a;
    if (this.age++ === this.decayFrame) this.release();
    const gain = this.releaseGain;
    let n = 0,
      s = 0;
    const v = center * this.normalN + roll * this.rollN;
    const w = center * this.normalS + roll * this.rollS;
    for (let i = 0; i < this.count; i += STRIDE) {
      const x = a[i] - a[i + 4] * (i < this.split ? v : w);
      const u = a[i + 1];
      const y = (x * a[i + 2] + u * a[i + 3]) * gain;
      a[i + 1] = (u * a[i + 2] - x * a[i + 3]) * gain;
      a[i] = y;
      if (i < this.split) n += y * a[i + 4];
      else s += y * a[i + 4];
    }
    this.force = n * this.normalN + s * this.normalS;
    this.torque = n * this.rollN + s * this.rollS;
    if (this.stroke && this.stop.wire) this.touchCrown(this.stop.wire.clearance);
  }

  energy() {
    let e = 0;
    for (let i = 0; i < this.count; i += STRIDE) e += this.a[i] ** 2 + this.a[i + 1] ** 2;
    return e / 2;
  }

  clear() {
    this.a.fill(0);
    this.force = this.torque = 0;
    this.stop = this.course.stops[0];
    this.stroke = null;
    this.slideStart = null;
    this.contacts = 0;
    this.age = 0;
    this.decayFrame = Infinity;
    this.pressed = false;
    this.releaseGain = 1;
    this.configure(null);
    this.control();
  }
}
