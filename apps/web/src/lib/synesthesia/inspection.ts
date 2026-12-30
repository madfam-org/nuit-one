import { limit, position, type Take } from './capture.js';
import { clamp } from './keys.js';

// Below 1/4 speed even moderate pitches approach the bottom of a speaker's
// range. Keep the original samples, but step visually without pitching up.
export const rates = [1, 0.5, 0.25, 1 / 16, 1 / 64, 1 / 250, 1 / 1000] as const;
export const audible = (rate: number) => rate >= 0.25;
export function rateLabel(rate: number) {
  return rate === 1 ? '1×' : `1/${1 / rate}×`;
}

export function elapsed(take: Take, now: number) {
  return (now - take.start) * take.voice.c.rate;
}
export function ended(take: Take, now: number) {
  return elapsed(take, now) >= Math.min(take.mid.length, take.released + take.fall * 1.8);
}
export function resting(take: Take) {
  return clamp(take.crest, 0, limit(take));
}
export function inspectAt(take: Take, now: number) {
  return take.preview || ended(take, now) ? resting(take) : Math.min(limit(take), position(take, now));
}
export function frameAt(take: Take, from: number, wallMs: number, speed: number) {
  return clamp(from + Math.round((wallMs * speed * take.voice.c.rate) / 1000), 0, limit(take));
}
export function formatTime(take: Take, index: number) {
  const ms = (1000 * index) / take.voice.c.rate;
  return `${ms.toFixed(ms < 100 ? 3 : 2)} ms`;
}

export function sounding(history: Take[], selected: Take, now: number) {
  return history
    .filter((s) => s.id !== selected.id && now >= s.start && !ended(s, now) && elapsed(s, now) < s.filled)
    .slice(0, 3)
    .map((take) => ({ take, time: position(take, now) / take.voice.c.rate }));
}

// Keep the requested number of cycles visible at both ends of a take.
// A short take leaves a gap on the right. The cursor stays on the exact frame.
export function waveWindow(frame: number, span: number, filled: number) {
  const left = clamp(frame - span / 2, 0, Math.max(0, filled - 1 - span));
  return { centre: left + span / 2, cursor: clamp((frame - left) / span) };
}
