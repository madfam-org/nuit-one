/** Reduced elastic plates. Geometry, energy matrices and sign conventions
 * come from scripts/guitar_body.py. No mesh processing on the audio thread. */
import { inputs, type Setup } from './instrument.js';

type Matrix = Float64Array[];
type Branch = typeof inputs.body.top | typeof inputs.body.rock;
export type Projection = Pick<typeof inputs, 'body' | 'shape'>;
export interface Mode {
  hz: number;
  /** Mass-normalised samples at the bridge. */
  drive: number;
  /** Signed weights for the drawing and for the radiation estimate. */
  weights: Float64Array;
}

function matrix(n: number) {
  return Array.from({ length: n }, () => new Float64Array(n));
}

function dot(a: ArrayLike<number>, b: ArrayLike<number>) {
  let x = 0;
  for (let i = 0; i < a.length; i++) x += a[i] * b[i];
  return x;
}

/** Inverse Cholesky maps kinetic energy to the Euclidean norm. */
function whiten(m: Matrix) {
  const n = m.length,
    l = matrix(n),
    w = matrix(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      const value = m[i][j] - dot(l[i], l[j]);
      if (i === j && !(value > 0)) throw new Error('Invalid guitar mass');
      l[i][j] = i === j ? Math.sqrt(value) : value / l[j][j];
    }
    for (let j = 0; j <= i; j++) {
      let x = Number(i === j);
      for (let k = j; k < i; k++) x -= l[i][k] * w[k][j];
      w[i][j] = x / l[i][i];
    }
  }
  return w;
}

/** Symmetric cyclic Jacobi. At most 20 coordinates, once per setup.
 * Eigenvalues are Hz². Rows of v transform both forces and displacements. */
export function normalModes(m: Matrix, k: Matrix, force: ArrayLike<number>): Mode[] {
  const n = k.length,
    v = whiten(m),
    a = matrix(n);
  for (let i = 0; i < n; i++) {
    const temp = k.map((row) => dot(row, v[i]));
    for (let j = 0; j <= i; j++) a[i][j] = a[j][i] = dot(temp, v[j]);
  }
  for (let sweep = 0; sweep < 30; sweep++) {
    let changed = false;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < i; j++) {
        const off = a[i][j];
        if (Math.abs(off) < 1e-12 * Math.sqrt(a[i][i] * a[j][j])) continue;
        changed = true;
        const tau = (a[j][j] - a[i][i]) / (2 * off);
        const t = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.hypot(1, tau));
        const c = 1 / Math.hypot(1, t),
          s = t * c;
        a[i][i] -= t * off;
        a[j][j] += t * off;
        a[i][j] = a[j][i] = 0;
        for (let r = 0; r < n; r++) {
          const p = v[i][r],
            q = v[j][r];
          v[i][r] = c * p - s * q;
          v[j][r] = s * p + c * q;
          if (r === i || r === j) continue;
          const x = a[i][r],
            y = a[j][r];
          a[i][r] = a[r][i] = c * x - s * y;
          a[j][r] = a[r][j] = s * x + c * y;
        }
      }
    if (!changed) {
      return v
        .map((weights, i) => {
          const hz = Math.sqrt(a[i][i]);
          if (!(hz > 0)) throw new Error('Invalid guitar mode');
          return { hz, drive: dot(weights, force), weights };
        })
        .sort((p, q) => p.hz - q.hz);
    }
  }
  throw new Error('The guitar modes did not converge.');
}

function combine(dst: Matrix, columns: number[][], weights: number[]) {
  let p = 0;
  for (let i = 0; i < dst.length; i++)
    for (let j = i; j < dst.length; j++) {
      let delta = 0;
      for (let z = 0; z < weights.length; z++) delta += columns[z][p] * weights[z];
      dst[i][j] += delta;
      dst[j][i] = dst[i][j];
      p++;
    }
}

/** Transform z to a*z + c*halfThickness and subtract the nominal
 * contribution already present in the mass-normalised dry modes.
 * The fan scales away from its glue line. Bridge density varies alone. */
function dry(branch: Branch, h: number, fan: number, bridge: number) {
  const n = branch.hz.length;
  const m = matrix(n),
    k = matrix(n);
  for (let i = 0; i < n; i++) {
    m[i][i] = 1;
    k[i][i] = branch.hz[i] ** 2;
  }
  function vary(layer: keyof Branch['layers'], a: number, c: number, rho = 1) {
    if (a === 1 && c === 0 && rho === 1) return;
    const { bending, inertia } = branch.layers[layer];
    combine(k, bending, [a - 1, a * c, a * a - 1, a * c * c, 2 * a * a * c, a ** 3 - 1]);
    combine(m, inertia, [rho * a - 1, rho * a * c * c, 2 * rho * a * a * c, rho * a ** 3 - 1]);
  }
  vary('sheet', h, 0);
  vary('face', 1, h - 1);
  vary('bridge', 1, h - 1, bridge);
  vary('bars', 1, 1 - h);
  vary('fan', fan, fan - h);
  return { m, k };
}

/** The unresolved bands follow a representative flexural frequency
 * and effective bridge mobility of the solved modes. Fixed denominators
 * are the two reference statistics of the unmodified calibration build. */
function spectrum(branch: Branch, { m, k }: { m: Matrix; k: Matrix }, frequency: number, drive: number) {
  const n = branch.hz.length;
  let square = 0;
  for (let i = 1; i < n; i++) square += k[i][i] / m[i][i];
  const force = whiten(m).map((row) => dot(row, branch.drive));
  return { rate: Math.sqrt(square / (n - 1)) / frequency, mobility: dot(force, force) / drive };
}

export function solveBody(setup: Setup, projection: Projection = inputs) {
  const {
    shape,
    body: { top, back, rock },
  } = projection;
  const fan = setup.fanPercent / 100,
    bridge = setup.bridgePercent / 100,
    h = setup.plateMm / shape.top_mm;
  const plate = dry(top, h, fan, bridge);
  const rolling = dry(rock, h, fan, bridge);
  const roll = normalModes(rolling.m, rolling.k, rock.drive);
  // The actual free transverse section is constant between the two linings.
  const height = setup.depthMm - setup.plateMm - shape.back_mm;
  const fanWood = Object.entries(shape.volumes_mm3).reduce(
    (sum, [name, v]) => sum + (name.startsWith('brace_fan_') ? v : 0),
    0,
  );
  const volume = (shape.cavity_mm3 + shape.bore_mm2 * (height - shape.inside_mm) - (fan - 1) * fanWood) * 1e-9;
  const area = Math.PI * (setup.holeMm * 0.0005) ** 2;
  const pistonKg = 1.2 * area * (setup.plateMm + 0.85 * setup.holeMm) * 0.001;
  // Positive plate motion is out on the top, in on the back. The piston,
  // front and rear all change one air volume. Only the top feels the saddle.
  const displacement = [area / Math.sqrt(pistonKg), ...top.surface, ...back.surface.map((x) => -x)];
  const n = displacement.length;
  const m = matrix(n),
    k = matrix(n),
    force = new Float64Array(n);
  m[0][0] = 1;
  for (let i = 0; i < top.hz.length; i++) {
    force[i + 1] = top.drive[i];
    m[i + 1].set(plate.m[i], 1);
    k[i + 1].set(plate.k[i], 1);
  }
  for (let i = 0; i < back.hz.length; i++) {
    const j = i + 1 + top.hz.length;
    m[j][j] = 1;
    k[j][j] = back.hz[i] ** 2;
  }
  const stiffness = (1.2 * (343 / (2 * Math.PI)) ** 2) / volume;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) k[i][j] += stiffness * displacement[i] * displacement[j];
  const common = normalModes(m, k, force);
  return {
    common,
    roll,
    volume,
    portHz: Math.sqrt(stiffness) * displacement[0],
    front: spectrum(top, plate, 809.35564, 22.469255),
    side: spectrum(rock, rolling, 730.420308, 6.531826),
    monopole: common.map((m) => dot(displacement, m.weights)),
    dipole: roll.map((m) => dot(rock.lateral, m.weights)),
  };
}
