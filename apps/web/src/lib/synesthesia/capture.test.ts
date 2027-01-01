import { describe, expect, it } from 'vitest';
import { airHold, held } from './air.js';
import { append, finish, gain, limit, pendingLift, position, release, take } from './capture.js';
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
    append(a, 0, block(5000, 0.83, 0.64));
    append(b, 0, block(360, 0.83, 0.64));
    release(a, 230, 0.01);
    release(b, 230, 0.01);
    append(b, 360, block(4640, 0.83, 0.64));
    expect([...a.mid.subarray(0, 5000)]).toEqual([...b.mid.subarray(0, 5000)]);
    expect(gain(a, 230)).toBe(1);
    expect(gain(a, 710)).toBeCloseTo(0.001, 10);
    expect(a.channels[1][710]).toBeCloseTo(0.64e-3, 8);
    expect(ended(b, b.start + 0.5)).toBe(true);
    expect(limit(a)).toBe(1093);
  });

  it.each([0, 4800, 12400])('replaces a pending air release exactly with %i frames queued', (n) => {
    const saved = fixture();
    const single = fixture();
    for (const s of [saved, single]) {
      Object.assign(s.voice.c, { airRise: 0.53, end: 1 });
      append(s, 0, block(n, 0.33, -0.14));
    }
    const first = Math.round(rate * 0.17);
    const pending = pendingLift(saved, first);
    release(saved, first, 0.102);
    const more = block(14560, 0.83, 0.64);
    pending.keep(n, more, 7);
    for (const s of [saved, single]) append(s, n, more, 7);
    pending.restore();
    for (const s of [saved, single]) {
      release(s, Math.round(rate * 0.15), 0.043);
      append(s, n + more[0].length, block(256));
    }
    expect(saved.hold).toEqual(single.hold);
    expect(saved.released).toBe(7200);
    expect(saved.gaps).toBe(7);
    expect(saved.peak).toBe(single.peak);
    expect(saved.crest).toBe(single.crest);
    for (const [i, samples] of [...saved.channels, saved.mid].entries()) {
      expect(Buffer.from(samples.buffer).equals(Buffer.from([...single.channels, single.mid][i].buffer))).toBe(true);
    }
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

  it.each([true, false])('ends a rising supply in the recorded and pending blocks, bellows %s', (reservoir) => {
    const a = fixture();
    const b = fixture();
    for (const sample of [a, b]) {
      Object.assign(sample.voice.c, { airRise: 0.4, reservoir, end: 1, sustain: true });
    }
    const cut = 10081;
    const duration = 0.12;
    append(a, 0, block(rate));
    append(b, 0, block(cut - 50));
    release(a, cut, duration);
    release(b, cut, duration);
    append(b, cut - 50, block(rate - cut + 50));
    expect(a.mid).toEqual(b.mid);
    expect(a.channels).toEqual(b.channels);
    const rise = (t: number) =>
      reservoir ? -Math.expm1((-4 * Math.min(t, 0.4)) / 0.4) : 1 - Math.cos((Math.PI * Math.min(t, 0.4)) / 0.4);
    const hold = a.hold;
    if (!hold) throw new Error('Missing release curve');
    expect(hold.points[0]).toBe(1);
    expect(hold.points.every((x, i, arr) => x >= 0 && x <= (i ? arr[i - 1] : 1))).toBe(true);
    for (const frame of [cut, cut + 1, cut + 541, cut + 4800, rate / 2, rate - 1]) {
      const expected = rise(cut / rate) / rise(frame / rate);
      const seconds = (frame - cut) / rate;
      expect(held(hold, seconds)).toBeCloseTo(expected, 5);
      const fraction = Math.exp((-Math.log(1000) * seconds) / duration);
      expect(gain(a, frame)).toBeCloseTo(fraction * expected, 5);
      expect(a.channels[1][frame]).toBeCloseTo(0.25 * expected * fraction, 5);
    }
    expect(airHold(a.voice.c, 0.4)).toBeUndefined();
    expect(airHold(a.voice.c, 0.9)).toBeUndefined();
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
