/** A causal, sample-free, reciprocal coupling of six stopped strings and one body. */
import { bodyModes, Resonator, type TapKind } from './body.js';
import { type Instrument, within } from './instrument.js';
import { StringModes, type Stroke } from './string.js';

export const TAIL_SECONDS = 0.42;
export const FILE_RATE = 48000;
export interface Tap {
  time: number;
  kind: TapKind;
  strength: number;
}
export function checkTap(t: Tap) {
  if (
    !within(t.time, 0, MAX_DURATION) ||
    !within(t.strength, 0, 1) ||
    !['golpe', 'tambora', 'percussive'].includes(t.kind)
  )
    throw new Error('Check the time, type and strength of each tap.');
}
export const MAX_DURATION = 90;
export const MAX_NOTES = 1024;
const CONTROL_FRAMES = 64;

export function checkStroke(model: Instrument, h: Stroke) {
  const course = model.courses[h.string - 1];
  const stop = course?.stops[h.fret];
  if (
    !Number.isInteger(h.string) ||
    !Number.isInteger(h.fret) ||
    !stop ||
    !within(h.onset, 0, MAX_DURATION) ||
    !within(h.duration, 0.005, MAX_DURATION) ||
    h.duration + h.onset > MAX_DURATION + 5 ||
    !Number.isInteger(h.velocity) ||
    !within(h.velocity, 1, 127) ||
    !within(h.pickMm, 8, Math.min(185, stop.length * 1000 - 5)) ||
    !within(h.palm, 0, 1) ||
    !within(h.cents ?? 0, -100, 100) ||
    !within(h.bendCents ?? 0, -250, 250) ||
    !within(h.vibratoHz ?? 5, 1, 12) ||
    !within(h.vibratoCents ?? 0, 0, 100) ||
    (h.leftFinger !== undefined &&
      (!Number.isInteger(h.leftFinger) || !within(h.leftFinger, h.fret ? 1 : 0, h.fret ? 4 : 0))) ||
    (h.finger !== undefined && !['p', 'i', 'm', 'a', 'c'].includes(h.finger)) ||
    (h.direction !== undefined && h.direction !== 'up' && h.direction !== 'down') ||
    (h.attack !== undefined && !['hammer-on', 'pull-off', 'slide'].includes(h.attack)) ||
    (h.touch !== undefined && (h.fret !== 0 || !Number.isInteger(h.touch) || !(course.stops[h.touch]?.touch > 1)))
  ) {
    throw new Error('This gesture cannot be played on the classical neck.');
  }
}

export function framesFor(hits: readonly Stroke[], rate: number, taps: readonly Tap[] = []): number {
  const last = taps.reduce((end, t) => Math.max(end, t.time), 0);
  return Math.ceil((hits.reduce((end, h) => Math.max(end, h.onset + h.duration), last) + TAIL_SECONDS) * rate);
}

// Smooth overload protection, unity gain at ordinary playing levels.
function limit(signal: number) {
  const a = Math.abs(signal);
  if (a <= 0.73) return signal;
  const over = a - 0.73;
  return Math.sign(signal) * (0.73 + (0.238 * over) / (over + 0.238));
}

export class GuitarModel {
  readonly strings: StringModes[];
  readonly center: Resonator;
  readonly rock: Resonator;
  private readonly step: number;
  private s00 = 0;
  private s01 = 0;
  private s11 = 0;
  private i00 = 0;
  private i01 = 0;
  private i10 = 0;
  private i11 = 0;
  private nextControl = 0;
  private left = 0;
  private right = 0;
  private readonly smoothing: number;
  private sum = 0;
  private moment = 0;
  private events: readonly Stroke[] = [];
  private event = 0;
  private speed = 1;
  private quietAt = 0;
  private taps: readonly Tap[] = [];
  private tapIndex = 0;
  private tapFrame = 0;
  private tapLength = 0;
  private tapForce = 0;
  private tapKind: TapKind = 'golpe';
  frame = 0;

  constructor(
    readonly instrument: Instrument,
    readonly rate = FILE_RATE,
    body = bodyModes(instrument),
  ) {
    if (!within(rate, 22050, 192000)) throw new Error('Unsupported audio rate');
    this.step = 1 / rate;
    this.smoothing = 1 - Math.exp((-2 * Math.PI * 13500) / rate);
    this.center = new Resonator(body.common, rate, body.frontTaps);
    this.rock = new Resonator(body.roll, rate, body.sideTaps);
    this.strings = instrument.courses.map((course) => new StringModes(course, rate));
    this.connect();
  }

  /**
   * Solve the lossless bridge exchange by implicit midpoint. With G the map
   * from string modes to the two forces and H the bridge velocity map,
   * S=GᵀG and R=HᵀH. The only inverse is (I + dt² S R / 4), 2 × 2 regardless
   * of the number of modes. Recompute only when a boundary changes.
   */
  private connect() {
    let a = 0,
      b = 0,
      c = 0,
      f = 0,
      m = 0;
    for (const s of this.strings) {
      a += s.g00;
      b += s.g01;
      c += s.g11;
      f += s.force;
      m += s.torque;
    }
    this.sum = f;
    this.moment = m;
    const h = 0.5 * this.step;
    this.s00 = a * h;
    this.s01 = b * h;
    this.s11 = c * h;
    const p = 1 + h * h * a * this.center.mobility;
    const q = h * h * b * this.rock.mobility;
    const r = h * h * b * this.center.mobility;
    const s = 1 + h * h * c * this.rock.mobility;
    const det = p * s - q * r;
    this.i00 = s / det;
    this.i01 = -q / det;
    this.i10 = -r / det;
    this.i11 = p / det;
  }

  pluck(hit: Stroke) {
    checkStroke(this.instrument, hit);
    const s = this.strings[hit.string - 1];
    const f = s.force,
      m = s.torque;
    s.pluck(hit, this.speed);
    if (!hit.attack) {
      this.center.preload(s.force - f);
      this.rock.preload(s.torque - m);
    }
    this.connect();
    this.quietAt = Math.max(
      this.quietAt,
      this.frame + Math.ceil((hit.duration / this.speed + TAIL_SECONDS) * this.rate),
    );
  }

  mute() {
    for (const s of this.strings) s.release();
    this.events = [];
    this.taps = [];
    this.tapFrame = this.tapLength = this.tapIndex = 0;
    this.event = 0;
    this.quietAt = Math.min(this.quietAt, this.frame + Math.ceil(TAIL_SECONDS * this.rate));
  }

  reset() {
    for (const s of this.strings) s.clear();
    this.center.clear();
    this.rock.clear();
    this.speed = 1;
    this.left = this.right = this.frame = this.nextControl = this.quietAt = this.event = 0;
    this.events = [];
    this.taps = [];
    this.tapFrame = this.tapLength = this.tapIndex = 0;
    this.connect();
  }

  schedule(events: readonly Stroke[], taps: readonly Tap[] = [], speed = 1, from = 0) {
    if (!within(speed, 0.5, 1) || !within(from, 0, MAX_DURATION + 5)) throw new Error('Invalid transport.');
    if (events.length + taps.length > MAX_NOTES) throw new Error('Too many guitar gestures.');
    let last = 0;
    for (const h of events) {
      checkStroke(this.instrument, h);
      if (h.onset < last) throw new Error('The notes are out of order.');
      last = h.onset;
    }
    let lastTap = -1;
    for (const tap of taps) {
      checkTap(tap);
      if (tap.time - lastTap < 0.005) throw new Error('Taps must be at least 5 ms apart.');
      lastTap = tap.time;
    }
    this.reset();
    this.speed = speed;
    this.events = events;
    this.taps = taps;
    if (from > 0) {
      // Seek into the latest note on each course. There is no stored waveform to seek through.
      const held = new Array<Stroke | undefined>(6);
      while (this.event < events.length && events[this.event].onset < from) {
        const hit = events[this.event++];
        held[hit.string - 1] = hit;
      }
      for (const h of held) {
        if (!h) continue;
        const remaining = h.onset + h.duration - from;
        if (remaining >= 0.005) this.pluck({ ...h, duration: remaining, attack: undefined });
      }
      while (this.tapIndex < taps.length && taps[this.tapIndex].time < from) this.tapIndex++;
      this.frame = Math.round((from * this.rate) / speed);
      if (this.quietAt) this.quietAt += this.frame;
    }
  }

  energy() {
    return this.strings.reduce((e, s) => e + s.energy(), this.center.energy() + this.rock.energy());
  }

  /** Same state transition for AudioWorklet, offline playback, diagnostics and WAV. */
  render(left: Float32Array, right: Float32Array, start = 0, end = left.length) {
    const { strings, step, center, rock } = this;
    for (let i = start; i < end; i++, this.frame++) {
      while (
        this.event < this.events.length &&
        this.frame >= Math.round((this.events[this.event].onset * this.rate) / this.speed)
      )
        this.pluck(this.events[this.event++]);
      if (
        this.tapIndex < this.taps.length &&
        this.frame >= Math.round((this.taps[this.tapIndex].time * this.rate) / this.speed)
      ) {
        const t = this.taps[this.tapIndex++];
        this.tapFrame = 0;
        this.tapKind = t.kind;
        this.tapLength = Math.ceil(
          this.rate * (t.kind === 'golpe' ? 0.00056 : t.kind === 'tambora' ? 0.0025 : 0.00165),
        );
        this.tapForce = (t.kind === 'golpe' ? 1.62 : t.kind === 'tambora' ? 0.66 : 0.84) * t.strength;
        this.quietAt = Math.max(this.quietAt, this.frame + Math.ceil(TAIL_SECONDS * this.rate));
      }
      if (this.frame >= this.quietAt) {
        if (this.quietAt !== 0) {
          for (const s of strings) s.clear();
          center.clear();
          rock.clear();
          this.left = this.right = this.quietAt = 0;
          this.connect();
        }
        left[i] = right[i] = 0;
        continue;
      }
      if (this.frame >= this.nextControl) {
        let moved = false;
        for (let k = 0; k < 6; k++) if (strings[k].control()) moved = true;
        if (moved) this.connect();
        this.nextControl = this.frame + CONTROL_FRAMES;
      }
      const v = center.velocity,
        w = rock.velocity;
      const f = this.sum - this.s00 * v - this.s01 * w;
      const tau = this.moment - this.s01 * v - this.s11 * w;
      const impulse = step * (this.i00 * f + this.i01 * tau);
      const couple = step * (this.i10 * f + this.i11 * tau);
      const dz = step * (v + 0.5 * center.mobility * impulse);
      const dy = step * (w + 0.5 * rock.mobility * couple);
      let force = 0,
        torque = 0;
      for (let k = 0; k < 6; k++) {
        const s = strings[k];
        s.advance(dz, dy);
        force += s.force;
        torque += s.torque;
      }
      this.sum = force;
      this.moment = torque;
      const tap =
        this.tapFrame < this.tapLength
          ? step * this.tapForce * Math.sin((Math.PI * this.tapFrame++) / this.tapLength) ** 2
          : 0;
      if (tap) {
        center.strike(this.tapKind, tap);
        rock.strike(this.tapKind, tap);
      }
      center.advance(impulse);
      rock.advance(couple);
      const mid = center.pressure,
        side = rock.pressure;
      this.left += this.smoothing * (mid + 0.72 * side - this.left);
      this.right += this.smoothing * (mid - 0.18 * side - this.right);
      const endFade = Math.min(1, ((this.quietAt - this.frame - 1) * step) / 0.024);
      left[i] = limit(0.44 * this.left) * endFade;
      right[i] = limit(0.44 * this.right) * endFade;
    }
  }
}
