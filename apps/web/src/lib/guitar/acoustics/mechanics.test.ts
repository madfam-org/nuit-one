import { readFileSync } from 'node:fs';
import { isTwinData } from '@nuit-one/stage';
import { describe, expect, it } from 'vitest';
import { CLASSICAL_GUITAR_TWIN_URL } from '../twin.js';
import { buildInstrument } from './instrument.js';
import { renderTake, waveFile } from './render.js';
import { FILE_RATE, GuitarModel } from './solver.js';
import { PerformanceStream } from './stream.js';
import type { Stroke } from './string.js';

const pack: unknown = JSON.parse(
  readFileSync(new URL(`../../../../static${CLASSICAL_GUITAR_TWIN_URL}`, import.meta.url), 'utf8'),
);
if (!isTwinData(pack)) throw new Error('Missing guitar');
const model = buildInstrument(pack);
const hit = (values: Partial<Stroke> = {}): Stroke => ({
  onset: 0,
  string: 5,
  fret: 0,
  duration: 0.36,
  velocity: 84,
  pickMm: 112,
  palm: 0,
  ...values,
});
const total = (xs: Float32Array) => xs.reduce((s, x) => s + x * x, 0);
function magnitude(xs: Float32Array, frequency: number) {
  let r = 0,
    t = 0;
  for (let i = 0; i < xs.length; i++) {
    const phi = (2 * Math.PI * i * frequency) / FILE_RATE;
    const v = xs[i] * (1 - Math.cos((2 * Math.PI * i) / xs.length));
    r += Math.cos(phi) * v;
    t += Math.sin(phi) * v;
  }
  return Math.hypot(r, t) / xs.length;
}
function play(changes: Partial<Stroke>, samples = 16800) {
  const g = new GuitarModel(model);
  const out = new Float32Array(samples);
  g.schedule([hit(changes)]);
  g.render(out, out.slice());
  return out;
}

describe('the sound of the geometry', () => {
  it('places a real spatial zero and changes the high end when plucked by the bridge', () => {
    const mid = (model.courses[4].stops[0].length * 1000) / 4;
    const g = new GuitarModel(model);
    g.pluck(hit({ pickMm: mid }));
    // Fourth mode at a quarter length has neither displacement nor momentum.
    expect(Math.hypot(g.strings[4].a[21], g.strings[4].a[22])).toBe(0);
    const brightness = (x: Float32Array) => x.reduce((s, v, i) => (i ? s + (v - x[i - 1]) ** 2 : s), 0) / total(x);
    expect(brightness(play({ pickMm: 36 }))).toBeGreaterThan(1.5 * brightness(play({})));
  });

  it('sounds one nominal pitch differently on two strings', () => {
    const a = play({ string: 3, fret: 0 }),
      b = play({ string: 4, fret: 5 });
    expect(magnitude(a, 196)).toBeGreaterThan(0.001);
    expect(magnitude(b, 196)).toBeGreaterThan(0.001);
    expect(total(a.map((x, i) => x - b[i]))).toBeGreaterThan(0.02 * total(a));
  });
  it('touches a natural node, and mutes and attacks change the radiated sound', () => {
    const harmonic = play({ touch: 12 });
    expect(magnitude(harmonic, 220)).toBeGreaterThan(magnitude(harmonic, 110) * 10);
    expect(total(play({ palm: 1 }).subarray(8000))).toBeLessThan(0.01 * total(play({}).subarray(8000)));
    expect(total(play({ velocity: 100 }))).toBeGreaterThan(5 * total(play({ velocity: 35 })));
    const thumb = play({ finger: 'p' }),
      index = play({ finger: 'i' });
    expect(total(thumb.map((x, i) => x - index[i]))).toBeGreaterThan(0.01 * total(thumb));
  });

  it('responds to a tap between plucks and through the other five strings', () => {
    const g = new GuitarModel(model);
    const left = new Float32Array(6200);
    g.schedule([], [{ time: 0.01, strength: 0.7, kind: 'golpe' }]);
    g.render(left, left.slice());
    expect(total(left.subarray(0, 480))).toBe(0);
    expect(total(left.subarray(480))).toBeGreaterThan(0.0001);
    expect(g.strings.every((s) => s.energy() > 0)).toBe(true);
    g.schedule([hit()]);
    g.render(left, left.slice());
    expect(g.strings.every((s) => s.energy() > 0)).toBe(true);
  });

  it('visits each physical crown during a slide and crosses closer frets sooner', () => {
    function travel(start: number, end: number, speed = 1) {
      const g = new GuitarModel(model);
      const x = new Float32Array(64),
        y = x.slice();
      g.schedule(
        [hit({ fret: start, duration: 0.12 }), hit({ fret: end, onset: 0.12, duration: 0.42, attack: 'slide' })],
        [],
        speed,
      );
      const frets: number[] = [],
        times: number[] = [];
      while (g.frame < (FILE_RATE * 0.36) / speed) {
        g.render(x, y);
        const { soundingFret } = g.strings[4];
        if (soundingFret !== frets.at(-1)) {
          frets.push(soundingFret);
          times.push(g.frame);
        }
      }
      expect(g.strings[4].energy()).toBeGreaterThan(1e-12);
      return { frets, last: times.at(-1) ?? 0 };
    }
    const up = travel(2, 8);
    expect(up.frets).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(travel(8, 2).frets).toEqual([8, 7, 6, 5, 4, 3, 2]);
    expect(travel(10, 16).last).toBeLessThan(up.last);
    expect(Math.abs(travel(2, 8, 0.5).last - 2 * up.last)).toBeLessThanOrEqual(192);
  });

  it('uses the left finger at the wire instead of a second pluck on a connected note', () => {
    // A very quiet first stroke isolates the work done by the moving finger.
    for (const [from, to, attack] of [
      [1, 4, 'hammer-on'],
      [4, 1, 'pull-off'],
    ] as const) {
      const run = (pickMm: number) => {
        const g = new GuitarModel(model);
        g.pluck(hit({ fret: from, velocity: 1 }));
        const initial = g.strings[4].energy();
        g.pluck(hit({ fret: to, attack, pickMm }));
        expect(g.strings[4].soundingFret).toBe(to);
        expect(g.strings[4].energy()).toBeGreaterThan(1000 * initial);
        return g.strings[4].energy();
      };
      expect(run(36)).toBeCloseTo(run(112), 13);
    }
  });

  it('lets a hard stroke reach the next crown, without adding energy', () => {
    const g = new GuitarModel(model);
    const x = new Float32Array(128),
      y = x.slice();
    for (const velocity of [55, 127]) {
      g.reset();
      g.pluck(hit({ string: 3, fret: 2, velocity }));
      let e = g.energy(),
        rise = 0;
      for (let i = 0; i < 105; i++) {
        g.render(x, y);
        const next = g.energy();
        rise = Math.max(rise, next - e);
        e = next;
      }
      expect(rise).toBeLessThan(1e-13);
      expect(g.strings[2].contacts > 0).toBe(velocity === 127);
    }
  });

  it.each([22050, 44100, 48000, 96000])('stays bounded at %i Hz with all courses forced', (rate) => {
    const g = new GuitarModel(model, rate);
    const left = new Float32Array(Math.ceil(0.54 * rate)),
      right = left.slice();
    g.schedule(
      model.courses.map((c) =>
        hit({ string: c.number, duration: 0.08, velocity: 127, vibratoCents: 35, bendCents: 195 }),
      ),
    );
    g.render(left, right);
    expect(total(left)).toBeGreaterThan(0.01);
    expect(left.every((v) => Math.abs(v) < 1)).toBe(true);
    expect(right.every((v) => Math.abs(v) < 1)).toBe(true);
    expect(total(right.subarray(-120))).toBe(0);
    expect(g.energy()).toBe(0);
  });
});

describe('one acoustic clock', () => {
  const hits = [
    hit({ duration: 0.09 }),
    hit({ onset: 0.033, string: 2, fret: 1, duration: 0.09 }),
    hit({ onset: 0.09, duration: 0.13, fret: 2, attack: 'hammer-on' }),
    hit({ onset: 0.22, duration: 0.17, fret: 6, attack: 'slide' }),
    hit({ onset: 0.39, duration: 0.09, fret: 4, attack: 'pull-off' }),
  ];
  const taps = [{ time: 0.016, kind: 'golpe' as const, strength: 0.26 }];
  it('is independent of render block size and repeatable after reset', () => {
    const reference = renderTake(model, hits, taps);
    const g = new GuitarModel(model);
    const left = new Float32Array(reference.left.length),
      right = left.slice();
    for (const block of [127, 1024]) {
      g.schedule(hits, taps);
      for (let i = 0; i < left.length; i += block) g.render(left, right, i, Math.min(left.length, i + block));
      expect(left.every((v, i) => v === reference.left[i])).toBe(true);
      expect(right.every((v, i) => v === reference.right[i])).toBe(true);
    }
  });

  it('streams the exact samples used by export, including an onset between blocks', () => {
    const expected = renderTake(model, hits, taps);
    const stream = new PerformanceStream(FILE_RATE);
    stream.send({ kind: 'setup', instrument: model });
    const offset = 501;
    stream.send({ kind: 'play', hits, taps, at: offset / FILE_RATE, speed: 1, from: 0 });
    const l = new Float32Array(128),
      r = l.slice(),
      out = new Float32Array(expected.left.length + offset);
    for (let frame = 0; frame < out.length; frame += l.length) {
      stream.render(l, r, frame);
      out.set(l.subarray(0, out.length - frame), frame);
    }
    expect(total(out.subarray(0, offset))).toBe(0);
    expect(expected.left.every((x, i) => x === out[i + offset])).toBe(true);
    const view = new DataView(waveFile(expected));
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint16(34, true)).toBe(24);
    expect(view.getUint32(40, true)).toBe(6 * expected.left.length);
    expect(view.byteLength).toBe(44 + 6 * expected.left.length);
    expect(() => waveFile({ ...expected, left: new Float32Array(expected.left.length).fill(NaN) })).toThrow();
  });

  it('stretches onset and duration, without shifting string pitch, and can seek into a ringing note', () => {
    const g = new GuitarModel(model);
    const x = new Float32Array(19680);
    g.schedule([hit({ onset: 0.03 })], [], 0.5);
    g.render(x, x.slice());
    expect(total(x.subarray(0, 2880))).toBe(0);
    expect(magnitude(x, 110)).toBeGreaterThan(5 * magnitude(x, 55));
    g.schedule([hit({ onset: 0.03 })], [], 0.5, 0.12);
    g.render(x, x.slice());
    expect(magnitude(x, 110)).toBeGreaterThan(0.001);
  });

  it('cancels pending strokes on damping and stops the processor on disposal', () => {
    const stream = new PerformanceStream(FILE_RATE);
    stream.send({ kind: 'setup', instrument: model });
    stream.send({ kind: 'live', hits: [hit({ onset: 0.01 })], at: 0 });
    const x = new Float32Array(1200);
    stream.send({ kind: 'damp' });
    stream.render(x, x.slice(), 0);
    expect(total(x)).toBe(0);
    stream.send({ kind: 'dispose' });
    expect(stream.closed).toBe(true);
  });
});
