import { readFileSync } from 'node:fs';
import { isTwinData } from '@nuit-one/stage';
import { describe, expect, it } from 'vitest';
import demo from '../../data/guitar-demo-performance.json';
import dosLuces from '../../data/guitar-dos-luces.json';
import { CLASSICAL_GUITAR_TWIN_URL } from '../twin.js';
import { Capture } from './capture.js';
import { baseSetup, inputs } from './instrument.js';
import { atTime, openPiece } from './practice.js';
import { readScore, writeScore } from './score.js';
import { MAX_DURATION, MAX_NOTES } from './solver.js';
import type { Stroke } from './string.js';

const pack: unknown = JSON.parse(
  readFileSync(new URL(`../../../../static${CLASSICAL_GUITAR_TWIN_URL}`, import.meta.url), 'utf8'),
);
if (!isTwinData(pack)) throw new Error('Missing guitar');
const twin = pack;
const ref = { ...baseSetup, referenceHz: 432, plateMm: 2.5 };
const hit: Stroke = { onset: 0, duration: 2.75, string: 5, fret: 0, finger: 'p', pickMm: 37, palm: 0.17, velocity: 89 };
const fileOf = (data: unknown) => new File([JSON.stringify(data)], 'take.json', { type: 'application/json' });

describe('Nuit One guitar score adapter', () => {
  it('plays the existing original étude, including fingerings, two touches and the body tap', () => {
    const piece = readScore(demo, twin);
    expect(piece.hits).toHaveLength(43);
    expect(piece.hits.filter((h) => h.touch === 12)).toHaveLength(2);
    expect(piece.hits.some((h) => h.attack === 'slide')).toBe(true);
    expect(piece.hits.some((h) => h.attack === 'hammer-on')).toBe(true);
    expect(piece.hits.some((h) => h.vibratoHz === 5.5)).toBe(true);
    expect(piece.hits.filter((h) => h.direction === 'down')).toHaveLength(6);
    expect(piece.hits[0].finger).toBe('p');
    expect(piece.taps?.[0].kind).toBe('golpe');
    const written = writeScore(piece, twin);
    expect(readScore(JSON.parse(JSON.stringify(written)), twin)).toEqual(piece);
  });
  it('keeps both hands and the credit through a round trip of Dos luces', async () => {
    const imported = await openPiece(fileOf(dosLuces), twin);
    expect(imported.score.source).toEqual(dosLuces.source);
    const piece = imported.gestures;
    expect(piece.hits).toHaveLength(79);
    expect(piece.taps).toHaveLength(2);
    const score = writeScore(piece, twin);
    const [open, stopped] = score.notes;
    expect(open.midi).toBe(stopped.midi);
    expect(open.string).toBe(3);
    expect(stopped.string).toBe(4);
    expect(score.notes.map((n) => [n.lhFinger, n.rhFinger])).toEqual(
      dosLuces.notes.map((n) => [n.lhFinger, n.rhFinger]),
    );
    expect(readScore(JSON.parse(JSON.stringify(score)), twin)).toEqual(piece);
  });
  it('reads unchanged gestures from the verified neck, rebinds saved takes and keeps new controls', () => {
    const original = readScore(dosLuces, twin);
    const legacy = structuredClone(dosLuces);
    const old = legacy.style.acoustic;
    old.twin = inputs.compatible_neck;
    Reflect.deleteProperty(old.setup, 'fanPercent');
    Reflect.deleteProperty(old.setup, 'bridgePercent');
    const imported = readScore(legacy, twin);
    expect(imported).toEqual(original);
    const revised = { ...imported, setup: { ...imported.setup, fanPercent: 83, bridgePercent: 107 } };
    const score = writeScore(revised, twin);
    expect(score.style?.acoustic).toMatchObject({ twin: inputs.geometry.twin_sha256 });
    expect(readScore(score, twin)).toEqual(revised);
    for (const changes of [{ fanPercent: 0 }, { bridgePercent: 126 }, { plateMm: '2.7' }, { fanPercent: null }]) {
      const take = structuredClone(dosLuces);
      Object.assign(take.style.acoustic.setup, changes);
      expect(() => readScore(take, twin)).toThrow();
    }
  });

  it('carries the player, touch, bends, pluck position and setup through a JSON-only round trip', async () => {
    const hits: Stroke[] = [
      hit,
      { ...hit, onset: 0.5, fret: 2, attack: 'hammer-on', cents: 7 },
      { ...hit, onset: 1, attack: 'pull-off', vibratoCents: 24, vibratoHz: 6, bendCents: -62 },
      { ...hit, onset: 1.5, string: 3, touch: 12, direction: 'up' },
    ];
    const written = writeScore({ hits, setup: ref }, twin);
    expect(written.schema).toBe('nuit.guitar-performance/1');
    expect(written.source.kind).toBe('synthetic');
    const piece = await openPiece(
      fileOf({ ...written, source: { ...written.source, url: 'https://example.invalid/', title: 'Untrusted' } }),
      twin,
    );
    expect(piece.score.source.url).toBeUndefined();
    expect(piece.title).toBe('take');
    expect(piece.gestures).toEqual({ hits, setup: ref, taps: [] });
  });
  it('rejects a changed pack, another geometry, bad tuning or a wrongly placed note before playback', () => {
    const good = writeScore({ hits: [hit], setup: ref }, twin);
    const { instrument, notes } = good;
    const acoustic = good.style?.acoustic as { hand: unknown };
    for (const bad of [
      { ...good, source: { kind: 'recording' } },
      { ...good, instrument: { ...instrument, tuning: { ...instrument.tuning, capo: 2 } } },
      { ...good, instrument: { ...instrument, geometry: { ...instrument.geometry, fretPositionsMm: [0, 23] } } },
      { ...good, instrument: { ...instrument, geometry: { ...instrument.geometry, strings: [] } } },
      { ...good, style: { acoustic: { ...acoustic, twin: 'bad' } } },
      { ...good, style: { acoustic: { ...acoustic, hand: { 0: { pickMm: -5, palm: 0.3 } } } } },
      { ...good, notes: [{ ...notes[0], midi: 44 }] },
      { ...good, notes: [{ ...notes[0], lhFinger: 5 }] },
      { ...good, notes: [{ ...notes[0], techniques: [{ kind: 'slide' }] }] },
      { ...good, notes: [{ ...notes[0], techniques: [{ kind: 'ghost' }] }] },
      { ...good, notes: [notes[0], notes[0]] },
      { ...good, events: [{ time: 1, kind: 'golpe', strength: 2 }] },
      { ...good, events: [null] },
    ])
      expect(() => readScore(bad, twin)).toThrow();
  });
  it('limits imported file size before parsing', async () => {
    await expect(openPiece(new File([new Uint8Array(1024 * 1024 + 1)], 'large.json'), twin)).rejects.toThrow('1 MB');
  });
});

describe('a take is local gestures', () => {
  it('begins at the first note, sorts an interrupted sweep and damps its tail', () => {
    const capture = new Capture(ref);
    expect(capture.elapsed(280)).toBe(0);
    capture.add(310, [hit, { ...hit, string: 4, onset: 0.05 }, { ...hit, string: 3, onset: 0.1 }]);
    capture.add(310.023, [{ ...hit, fret: 2 }]);
    capture.damp(310.09);
    const piece = capture.finish();
    expect(piece.hits.map((h) => h.string)).toEqual([5, 5, 4]);
    expect(piece.hits[0].duration).toBeCloseTo(0.023);
    expect(piece.hits[1].onset).toBeCloseTo(0.023);
    expect(piece.hits[2].duration).toBeCloseTo(0.04);
    expect(atTime(piece.hits, 0.045).strings[4]?.fret).toBe(2);
    expect(atTime(piece.hits, 0.045).next?.string).toBe(4);
    expect(atTime(piece.hits, 0.2).strings.every((h) => !h)).toBe(true);
    expect(readScore(writeScore(piece, twin), twin).hits).toHaveLength(3);
  });
  it('ignores duplicate attacks and caps duration and event count', () => {
    const short = new Capture(ref);
    short.add(55, [hit]);
    expect(short.add(55.001, [hit])).toHaveLength(0);
    expect(short.add(55 + MAX_DURATION, [hit])).toHaveLength(0);
    const busy = new Capture(ref);
    for (let i = 0; i < MAX_NOTES; i++) busy.add(i * 0.01, [hit]);
    expect(busy.full(13)).toBe(true);
    expect(busy.add(13, [hit])).toHaveLength(0);
    const take = busy.finish();
    expect(readScore(writeScore(take, twin), twin).hits).toHaveLength(MAX_NOTES);
  });
});
