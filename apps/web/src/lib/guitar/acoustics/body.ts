/**
 * Two power-conjugate bridge coordinates: translation and roll at the tap arm.
 * See docs/architecture/guitar-acoustics.md for units and the fit. Effective
 * inverse masses below are adapted from Robert Mores' bridge mobility data,
 * CC BY 4.0 https://doi.org/10.5281/zenodo.4604577. No impulse responses.
 */
import { type Instrument, inputs } from './instrument.js';
import { type Mode, type Projection, solveBody } from './plate.js';

export type Pole = readonly [hz: number, q: number, inverseKg: number, radiation: number];

// [quality, mobility scale, radiation scale]. First three breathing modes,
// then higher modes. One rocking mode, then higher modes. No fitted pitches.
type Fit = readonly [number, number, number];
const centre: Fit[] = [
  [25.0, 3.0833, 3.8295],
  [27.0, 1.4145, 10.1574],
  [24.0, 1.0307, 3.8868],
  [30.0, 0.6226, 5.6669],
];
const rocking: Fit[] = [
  [29.0, 3.4922, 16.2207],
  [29.0, 1.612, 22.1925],
];

// Residual bands of measured mobility from 307 Hz up. These stand for
// modes not resolved by a small symmetric plate model. Frequencies follow
// flexure, and residues follow the bridge response of the actual assembly.
const centreBands: Pole[] = [
  [307.0, 31.0, 1.771, 158.4],
  [384.0, 31.0, 1.057, 328.3],
  [419.0, 33.0, 1.598, -168.5],
  [568.0, 30.0, 3.577, -225.3],
  [652.0, 27.0, 2.161, 177.3],
  [742.0, 31.0, 3.303, 114.3],
  [809.0, 25.0, 2.282, -144.1],
  [941.0, 24.0, 1.114, 134.1],
  [1022.0, 28.0, 1.022, -231.8],
  [1130.0, 26.0, 3.561, 190.2],
  [1250.0, 27.0, 4.049, -153.1],
  [1380.0, 24.0, 3.752, 197.6],
  [1580.0, 22.0, 4.399, 218.6],
  [1790.0, 22.0, 3.949, -176.9],
  [2020.0, 20.0, 5.199, 286.3],
  [2240.0, 21.0, 4.665, -241.0],
  [2500.0, 18.0, 5.286, 389.8],
  [2770.0, 16.0, 5.637, -297.9],
  [3140.0, 15.0, 8.035, 334.7],
  [3680.0, 14.0, 8.188, 336.5],
  [4370.0, 12.0, 8.873, -384.7],
  [5090.0, 12.0, 13.304, 442.2],
  [6020.0, 11.0, 16.558, -322.6],
  [7190.0, 10.0, 20.89, 489.3],
  [8750.0, 9.0, 23.381, -296.1],
  [11020.0, 9.0, 25.1, 250.2],
  [13600.0, 8.0, 26.061, -108.3],
];
const sideBands: Pole[] = [
  [309.0, 34.0, 0.318, -91.0],
  [401.0, 31.0, 0.44, 207.3],
  [620.0, 27.0, 1.924, 237.3],
  [759.0, 30.0, 4.249, -70.3],
  [931.0, 31.0, 2.523, 155.6],
  [1180.0, 28.0, 0.394, 69.0],
  [1310.0, 26.0, 9.905, -119.1],
  [1490.0, 23.0, 2.884, 75.0],
  [1790.0, 20.0, 5.994, -228.8],
  [1970.0, 18.0, 10.241, 89.4],
  [2230.0, 18.0, 3.953, -234.0],
  [2520.0, 18.0, 6.775, 172.9],
  [2810.0, 16.0, 6.349, -166.8],
  [3210.0, 15.0, 6.202, 322.8],
  [3760.0, 14.0, 6.577, 507.4],
  [4500.0, 13.0, 8.111, -413.6],
  [5600.0, 12.0, 14.388, 445.7],
  [6900.0, 11.0, 15.347, -465.4],
  [8180.0, 9.0, 11.491, 908.4],
  [10910.0, 9.0, 13.042, -217.0],
  [13810.0, 8.0, 14.649, 342.6],
];

function resolved(modes: Mode[], air: number[], fit: Fit[]): Pole[] {
  return modes.map(({ hz, drive }, i) => {
    const [quality, load, sound] = fit[Math.min(i, fit.length - 1)];
    // A change of eigenvector sign flips both the drive and displaced
    // volume. Regularise the ratio for a near-node at the bridge.
    const observer = (sound * hz * air[i] * drive) / (drive * drive + 0.01);
    return [hz, quality, load * drive * drive, observer];
  });
}

function residual(bands: Pole[], { rate, mobility }: { rate: number; mobility: number }): Pole[] {
  return bands.map(([hz, q, g, r]) => [hz * rate, q, g * mobility, r]);
}

export type TapKind = keyof typeof inputs.body.taps;
const points: TapKind[] = ['golpe', 'tambora', 'percussive'];
type Contacts = Record<TapKind, Float64Array>;

/** A local impulse projects onto the moving wood under that fingertip.
 * Use the same mode signs as the positive bridge coordinate in Resonator.
 * For the unresolved bands only, assume a fraction of a bridge strike. */
function contacts(poles: Pole[], modes: Mode[], fit: Fit[], odd: boolean, source: Projection): Contacts {
  const site = (kind: TapKind) => {
    const samples = source.body.taps[kind];
    const offset = odd ? 0 : 1;
    const out = new Float64Array(poles.length);
    const fraction = odd ? (kind === 'golpe' ? 0.46 : 0) : kind === 'tambora' ? 1 : kind === 'golpe' ? 0.42 : 0.13;
    for (let i = 0; i < poles.length; i++) out[i] = fraction * Math.sqrt(poles[i][2]);
    modes.forEach(({ weights, drive }, i) => {
      const field = odd ? samples.roll : samples.back.length ? samples.back : samples.top;
      const start = odd ? 0 : samples.back.length ? 1 + source.body.top.hz.length : 1;
      let local = 0;
      for (let j = 0; j < field.length; j++) local += weights[start + j] * field[j];
      out[i + offset] = (drive < 0 ? -1 : 1) * Math.sqrt(fit[Math.min(i, fit.length - 1)][1]) * local;
    });
    return out;
  };
  return { golpe: site('golpe'), tambora: site('tambora'), percussive: site('percussive') };
}

/** The offline comparison tool can supply a fresh reduction of this same
 * assembly. A score can only vary Setup in the checked, bundled projection. */
export function bodyModes({ setup }: Instrument, source: Projection = inputs) {
  const body = solveBody(setup, source);
  const beam = inputs.neck;
  // Rayleigh quotient of the actual meshed assembly. Equivalent stiffness
  // includes reinforcement. The head follows the slope of the neck at the nut.
  const movingKg = (beam.neck_mm3 * 580 + beam.fingerboard_mm3 * 860) * 1e-9 + beam.tuner_factor * 0.012;
  const neckHz = Math.sqrt(19_500_000 / beam.compliance_per_mm / movingKg) / (2 * Math.PI);
  const common: Pole[] = [
    [neckHz, 21, 1.1, 18.61],
    ...resolved(body.common, body.monopole, centre),
    ...residual(centreBands, body.front),
  ];
  const roll = [...resolved(body.roll, body.dipole, rocking), ...residual(sideBands, body.side)];
  return {
    common,
    roll,
    volume: body.volume,
    neckHz,
    frontTaps: contacts(common, body.common, centre, false, source),
    sideTaps: contacts(roll, body.roll, rocking, true, source),
  };
}

/**
 * Each power-normalised mode stores (omega * sqrt(m) * displacement, sqrt(m) * velocity).
 * An impulse P at the bridge adds P / sqrt(m) to its velocity coordinate.
 * The reciprocal projection returns velocity in m/s. Radiation is an observer
 * only, and never feeds back into the mechanics.
 */
export class Resonator {
  private readonly modes: Float64Array;
  private readonly staticLoad: Float64Array;
  readonly mobility: number;
  velocity = 0;
  pressure = 0;

  private readonly contacts?: Contacts;

  constructor(poles: Pole[], rate: number, contacts?: Contacts) {
    const accepted: number[] = [];
    const entries: number[] = [],
      loads: number[] = [];
    let mobility = 0;
    for (const [index, [hz, q, inverseKg, radiation]] of poles.entries()) {
      if (hz >= rate * 0.44) continue;
      accepted.push(index);
      const theta = (2 * Math.PI * hz) / rate;
      const decay = theta / (2 * q);
      const t = Math.sqrt(theta * theta - decay * decay);
      const r = Math.exp(-decay);
      const cosine = r * Math.cos(t);
      const sine = (r * Math.sin(t)) / t;
      const tap = Math.sqrt(inverseKg);
      // Analytic damped oscillator. Only velocity is damped.
      entries.push(0, 0, cosine + decay * sine, cosine - decay * sine, sine * theta, tap, radiation * tap);
      loads.push(tap / (2 * Math.PI * hz));
      mobility += inverseKg;
    }
    this.modes = Float64Array.from(entries);
    this.mobility = mobility;
    if (contacts) {
      this.contacts = { ...contacts };
      for (const key of points) this.contacts[key] = Float64Array.from(accepted, (i) => contacts[key][i]);
    }
    this.staticLoad = Float64Array.from(loads);
  }

  /** A slow pull deflects the bridge before release, without a fictitious velocity impulse. */
  preload(force: number) {
    for (let j = 0; j < this.staticLoad.length; j++) this.modes[j * 7] += this.staticLoad[j] * force;
  }

  strike(kind: TapKind, impulse: number) {
    const force = this.contacts?.[kind];
    if (!force) return;
    for (let i = 0; i < force.length; i++) this.modes[i * 7 + 1] += impulse * force[i];
  }

  advance(impulse: number): void {
    const a = this.modes;
    let v = 0,
      p = 0;
    for (let i = 0; i < a.length; i += 7) {
      const x = a[i];
      const u = a[i + 1] + a[i + 5] * impulse;
      a[i] = x * a[i + 2] + u * a[i + 4];
      const next = u * a[i + 3] - x * a[i + 4];
      a[i + 1] = next;
      v += next * a[i + 5];
      p += next * a[i + 6];
    }
    this.velocity = v;
    this.pressure = p;
  }

  energy(): number {
    let e = 0;
    for (let i = 0; i < this.modes.length; i += 7) e += this.modes[i] ** 2 + this.modes[i + 1] ** 2;
    return e / 2;
  }

  clear(): void {
    for (let i = 0; i < this.modes.length; i += 7) this.modes[i] = this.modes[i + 1] = 0;
    this.velocity = this.pressure = 0;
  }
}
