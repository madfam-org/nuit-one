import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEMO_TRACKS } from './demo-tracks.js';

const RATE = 44100;

/** The samples of a 16-bit mono recording with the plain 44-byte header. */
function samples(r2Key: string): Float64Array {
  const file = readFileSync(new URL(`../../../static/${r2Key}`, import.meta.url));
  expect(file.toString('latin1', 36, 40)).toBe('data');
  expect([file.readUInt16LE(22), file.readUInt32LE(24), file.readUInt16LE(34)]).toEqual([1, RATE, 16]);
  return Float64Array.from({ length: file.readUInt32LE(40) / 2 }, (_, i) => file.readInt16LE(44 + i * 2) / 32768);
}

const rms = (audio: Float64Array) => Math.sqrt(audio.reduce((sum, x) => sum + x * x, 0) / audio.length);
const between = (audio: Float64Array, from: number, to: number) => audio.subarray(from * RATE, to * RATE);

/** How much of a MIDI pitch sounds in a stretch of audio. */
function strength(audio: Float64Array, pitch: number): number {
  const step = (2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12)) / RATE;
  let re = 0;
  let im = 0;
  for (const [i, x] of audio.entries()) {
    const windowed = x * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / audio.length));
    re += windowed * Math.cos(step * i);
    im += windowed * Math.sin(step * i);
  }
  return Math.hypot(re, im) / audio.length;
}

describe.each(DEMO_TRACKS)('the notes of $title', ({ stems, seconds }) => {
  it.each(stems)('$stemType: inside the recording, which lasts as long as the song', ({ r2Key, notes }) => {
    expect(samples(r2Key).length / RATE).toBeCloseTo(seconds, 1);
    expect(notes.length).toBeGreaterThan(0);
    for (const note of notes) expect(note.startTime + note.duration).toBeLessThanOrEqual(seconds + 1e-6);
  });

  it.each(stems.filter((stem) => stem.stemType !== 'drums'))('$stemType: the pitches that sound', (stem) => {
    const audio = samples(stem.r2Key);
    for (const { startTime, duration, pitch } of stem.notes) {
      const sound = between(audio, startTime + 0.02, startTime + Math.min(duration, 0.6));
      const at = strength(sound, pitch);
      const around = Math.max(strength(sound, pitch - 1), strength(sound, pitch + 1));
      expect(at, `${pitch} at ${startTime.toFixed(2)} s`).toBeGreaterThan(0.02);
      expect(at, `${pitch} at ${startTime.toFixed(2)} s against its neighbours`).toBeGreaterThan(around);
    }
  });

  it('drums: a hit on every note and none between them', () => {
    const drums = stems.find((stem) => stem.stemType === 'drums');
    const audio = samples(drums?.r2Key ?? '');
    const [first, second] = drums?.notes ?? [];
    const half = ((second?.startTime ?? 0) - (first?.startTime ?? 0)) / 2;
    for (const { startTime } of drums?.notes ?? []) {
      const hit = rms(between(audio, startTime, startTime + 0.03));
      expect(hit, `at ${startTime.toFixed(2)} s`).toBeGreaterThan(0.05);
      expect(rms(between(audio, startTime + half, startTime + half + 0.03))).toBeLessThan(hit / 3);
    }
  });
});
