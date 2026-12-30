import type { Controls } from './contract.js';

export interface AirHold {
  duration: number;
  points: Float32Array<ArrayBuffer>;
}

/**
 * A live player can lift before full pressure. Audio already queued on
 * the device has the complete attack. Cancel only the remaining rise
 * before applying the ordinary release. Use the same gain on both
 * channels, the field, held samples, future blocks and reprints.
 */
export function airHold(c: Controls, at: number): AirHold | undefined {
  const rise = c.airRise;
  if (!rise || at >= rise || at >= c.end) return;
  const duration = Math.min(c.end, rise) - at;
  // Match the pinned half cosine / bellows law. Its normalising constant
  // cancels in the quotient. Sample the smooth control at least every
  // 0.25 ms. The interval starts on the exact release sample.
  const pressure = c.reservoir
    ? (t: number) => -Math.expm1((-4 * t) / rise)
    : (t: number) => 1 - Math.cos((Math.PI * t) / rise);
  const start = pressure(at);
  const n = Math.ceil(duration * 4000);
  const points = new Float32Array(n + 1);
  points[0] = 1;
  for (let i = 1; i <= n; i++) points[i] = start / pressure(at + (i / n) * duration);
  return { duration, points };
}

export function held(hold: AirHold, seconds: number) {
  if (seconds <= 0) return 1;
  const { duration, points } = hold;
  const end = points.length - 1;
  if (seconds >= duration) return points[end];
  const position = (seconds / duration) * end;
  const left = Math.min(Math.floor(position), end - 1);
  return points[left] + (points[left + 1] - points[left]) * (position - left);
}
