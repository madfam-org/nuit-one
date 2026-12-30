import { describe, expect, it } from 'vitest';
import { append, finish, gain, limit, position, release, take } from './capture.js';
import type { Player, Voice } from './contract.js';
import { audible, ended, frameAt, inspectAt, rateLabel, rates, sounding, waveWindow } from './inspection.js';

const rate = 48000;
function fixture(id = 1) {
  const voice = { index: 4, c: { rate, frames: rate } } as Voice;
  const api = { observer: () => () => undefined } as unknown as Player;
  const sample = take(id, voice, api);
  sample.start = 13;
  return sample;
}
function block(n: number, left = 0.75, right = 0.25): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  return [new Float32Array(n).fill(left), new Float32Array(n).fill(right)];
}

describe('captured audio and model share a sample clock', () => {
  it('retains real stereo samples, leaves late frames empty, and rejects reordered chunks', () => {
    const s = fixture();
    append(s, 0, block(120), 12);
    expect(s.gaps).toBe(12);
    expect(s.mid[11]).toBe(0);
    expect(s.mid[12]).toBe(0.5);
    expect(s.channels[1][12]).toBe(0.25);
    expect(s.crest).toBe(12);
    expect(() => append(s, 119, block(20))).toThrow();
    expect(() => append(s, 120, [new Float32Array(20), new Float32Array(24)])).toThrow();
    expect(position(s, s.start + 5)).toBe(119);
    expect(position(s, s.start - 1)).toBe(0);
    append(s, 120, block(48, 1, 1));
    expect(s.crest).toBe(120);
    finish(s, s.start + 26 / rate);
    expect(limit(s)).toBe(26);
    expect(s.crest).toBe(12);
    expect(s.peak).toBe(0.5);
  });

  it('applies the same release before and after the scheduling boundary', () => {
    const a = fixture(),
      b = fixture();
    append(a, 0, block(5000));
    append(b, 0, block(360));
    release(a, 230, 0.01);
    release(b, 230, 0.01);
    append(b, 360, block(4640));
    expect([...a.mid.subarray(0, 5000)]).toEqual([...b.mid.subarray(0, 5000)]);
    expect(gain(a, 230)).toBe(1);
    expect(gain(a, 710)).toBeCloseTo(0.001, 10);
    expect(a.channels[1][710]).toBeCloseTo(0.25e-3, 8);
    expect(ended(b, b.start + 0.5)).toBe(true);
    expect(limit(a)).toBe(1093);
  });

  it('keeps a full waveform window and an exact cursor when frozen on the last frame', () => {
    expect(waveWindow(0, 200, 601)).toEqual({ centre: 100, cursor: 0 });
    expect(waveWindow(300, 200, 601)).toEqual({ centre: 300, cursor: 0.5 });
    expect(waveWindow(600, 200, 601)).toEqual({ centre: 500, cursor: 1 });
    expect(waveWindow(40, 200, 41)).toEqual({ centre: 100, cursor: 0.2 });
    for (const span of [(rate * 4) / 164.8, rate / 440, rate / 27.5]) {
      for (const frame of [0, 19, 3750, 47978, 47999]) {
        const { centre, cursor } = waveWindow(frame, span, rate);
        expect(centre + (cursor - 0.5) * span).toBeCloseTo(frame, 8);
        expect(centre + span / 2).toBeLessThanOrEqual(rate - 1);
      }
    }
  });

  it('seeks the same samples in real time and slow motion', () => {
    const s = fixture();
    append(s, 0, block(rate));
    for (const speed of rates) {
      expect(frameAt(s, 10, 500, speed)).toBe(10 + Math.round((rate * speed) / 2));
      expect(audible(speed)).toBe(speed >= 0.25);
      expect(rateLabel(speed)).toContain('×');
    }
    expect(frameAt(s, 20, 60000, 1)).toBe(rate - 1);
    expect(inspectAt(s, 13.625)).toBe(30000);
    expect(inspectAt(s, 15)).toBe(s.crest);
  });
  it('keeps the new gesture distinct from up to three simultaneous voices', () => {
    const all = [1, 2, 3, 4, 5].map(fixture);
    for (const s of all) append(s, 0, block(rate));
    expect(sounding(all, all[0], 12.9)).toEqual([]);
    expect(sounding(all, all[0], 13.3).map((c) => [c.take.id, c.time])).toEqual([
      [2, 0.3],
      [3, 0.3],
      [4, 0.3],
    ]);
    expect(sounding(all, all[0], 14.3)).toEqual([]);
  });
});
