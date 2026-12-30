/** Short, identical listening tests made by the file renderer. No microphone. */
import type { TapKind } from './body.js';
import type { Instrument } from './instrument.js';
import { renderTake } from './render.js';
import { FILE_RATE } from './solver.js';

export const tapNames = ['golpe', 'tambora', 'percussive'] as const;
export const TAP_STRENGTH = 0.72;
export const LOW_HZ = 50,
  STEP_HZ = 2,
  HIGH_HZ = 650;

export interface ResponseCurve {
  kind: TapKind;
  peakHz: number;
  db: number[];
}

/** Evaluate just the requested Goertzel bins of the mono sum.
 * The renderer already fades the end of the 420 ms observation. */
function spectrum(model: Instrument, kind: TapKind) {
  const { left, right } = renderTake(model, [], [{ time: 0, kind, strength: TAP_STRENGTH }], FILE_RATE);
  const mono = left.map((x, i) => (x + right[i]) / 2);
  const db: number[] = [];
  for (let hz = LOW_HZ; hz <= HIGH_HZ; hz += STEP_HZ) {
    const c = 2 * Math.cos((2 * Math.PI * hz) / FILE_RATE);
    let x = 0,
      y = 0;
    for (let i = 0; i < mono.length; i++) {
      const next = mono[i] + c * x - y;
      y = x;
      x = next;
    }
    db.push(10 * Math.log10(Math.max(1e-20, x * x + y * y - c * x * y)));
  }
  const peakHz = LOW_HZ + db.indexOf(Math.max(...db)) * STEP_HZ;
  return { kind, peakHz, db };
}

export function measureTaps(model: Instrument): ResponseCurve[] {
  const curves = tapNames.map((kind) => spectrum(model, kind));
  const peak = Math.max(...curves.map((c) => Math.max(...c.db)));
  return curves.map((c) => ({ ...c, db: c.db.map((x) => Math.round((x - peak) * 100) / 100) }));
}
