import { describe, expect, it } from 'vitest';
import type { StageEvent } from './events.js';
import { TEST_TWIN, testFretDistance } from './fixtures.js';
import { buildStageModel, DEFAULT_SETTINGS, describePlacement, stageFrame, stringMotion, swingHz } from './frame.js';
import { indexTwin } from './twin.js';

const twin = indexTwin(TEST_TWIN);

const EVENTS: StageEvent[] = [
  { id: 0, onset: 0, offset: 4, note: 59, velocity: 100, target: { playable: 'string_2' }, group: 0 },
  { id: 1, onset: 1, offset: 2, note: 67, velocity: 80, target: { playable: 'string_1', fret: 'fret_3' }, group: 1 },
  { id: 2, onset: 2.5, offset: 3, note: 69, velocity: 80, target: { playable: 'string_1', fret: 'fret_5' }, group: 2 },
  { id: 3, onset: 2.5, offset: 3, note: 61, velocity: 80, target: { playable: 'string_2', fret: 'fret_2' }, group: 2 },
  { id: 4, onset: 6, offset: 6.5, techniques: [{ kind: 'golpe' }] },
  {
    id: 5,
    onset: 7,
    offset: 8,
    note: 76,
    target: { playable: 'string_1' },
    techniques: [{ kind: 'harmonic', touch: 'fret_12' }],
  },
];
const model = buildStageModel(twin, EVENTS);
const marksOf = (time: number) =>
  stageFrame(model, time)
    .marks.map((m) => `${m.state}:${m.placement.event.id}`)
    .sort();

describe('stageFrame: what sounds and what is next', () => {
  it('marks the note that sounds now and the one that is next', () => {
    const frame = stageFrame(model, 0.5);
    expect(frame.sounding.map((p) => p.event.id)).toEqual([0]);
    expect(frame.next.map((p) => p.event.id)).toEqual([1]);
    expect(marksOf(0.5)).toEqual(['next:1', 'sounding:0']);
  });

  it('gives a chord as one next, both notes', () => {
    expect(stageFrame(model, 2.2).next.map((p) => p.event.id)).toEqual([2, 3]);
  });

  it('keeps naming what is next even when it is far away, and closes in only inside the look-ahead', () => {
    const far = stageFrame(model, 4.2);
    expect(far.next.map((p) => p.event.id)).toEqual([5]);
    expect(far.marks.find((m) => m.state === 'next')?.approach).toBe(0);
    const near = stageFrame(model, 7 - DEFAULT_SETTINGS.lookAheadSeconds / 2);
    expect(near.marks.find((m) => m.state === 'next')?.approach).toBeCloseTo(0.5, 9);
  });

  it('marks what is coming after the next, inside the look-ahead', () => {
    const quick = buildStageModel(twin, [
      { id: 0, onset: 1, offset: 1.2, target: { playable: 'string_1' } },
      { id: 1, onset: 1.4, offset: 1.6, target: { playable: 'string_2' } },
      { id: 2, onset: 5, offset: 5.2, target: { playable: 'string_2' } },
    ]);
    const frame = stageFrame(quick, 0.5);
    expect(frame.marks.map((m) => `${m.state}:${m.placement.event.id}`)).toEqual(['next:0', 'coming:1']);
  });

  it('lights the fret of a stop that sounds, and no fret for an open string or a harmonic', () => {
    expect(stageFrame(model, 0.5).litFretNodes).toEqual([]);
    expect(stageFrame(model, 1.5).litFretNodes).toEqual(['fret_3']);
    expect([...stageFrame(model, 2.7).litFretNodes].sort()).toEqual(['fret_2', 'fret_5']);
    expect(stageFrame(model, 7.5).litFretNodes).toEqual([]);
  });

  it('shows the latest note on a string, not one still held under it', () => {
    // Event 0 rings on string 2 until 4; event 3 is played on the same string at 2.5.
    const frame = stageFrame(model, 2.7);
    expect(frame.sounding.map((p) => p.event.id)).toEqual([2, 3]);
  });

  it('does not bring a long note back after a short one played over it on the same string', () => {
    // Event 3 ends at 3; event 0 was written to ring until 4 on the same string.
    const frame = stageFrame(model, 3.5);
    expect(frame.sounding).toEqual([]);
    expect(frame.strings[1]?.sounding).toBe(false);
    expect(frame.strings[1]?.level).toBe(0);
    // Before the second note the first still sounds.
    expect(stageFrame(model, 2.4).sounding.map((p) => p.event.id)).toEqual([0]);
  });

  it('has nothing to show for an event with no target', () => {
    expect(marksOf(6.2)).toEqual(['next:5']);
    expect(model.placed.untargeted).toBe(1);
  });

  it('is a pure function of time: asked twice, or after other times, it answers the same', () => {
    const first = stageFrame(model, 1.37);
    stageFrame(model, 7.9);
    stageFrame(model, 0);
    expect(stageFrame(model, 1.37)).toEqual(first);
  });

  it('takes a time that is not a number as the start', () => {
    expect(stageFrame(model, Number.NaN).time).toBe(0);
  });
});

describe('stageFrame: how the strings move', () => {
  it('leaves a string at rest until a note starts on it', () => {
    const frame = stageFrame(model, 0.5);
    expect(frame.strings[0]).toEqual({ deflection: 0, level: 0, stopDistance: 0, mode: 1, sounding: false });
    expect(frame.strings[1]?.sounding).toBe(true);
  });

  it('moves a stopped string only between the stop and the saddle', () => {
    const motion = stageFrame(model, 1.3).strings[0];
    expect(motion?.sounding).toBe(true);
    expect(motion?.stopDistance).toBeCloseTo(testFretDistance(3), 9);
    expect(motion?.level).toBeGreaterThan(0);
  });

  it('moves a harmonic in as many halves as its partial', () => {
    expect(stageFrame(model, 7.3).strings[0]?.mode).toBe(2);
  });

  // One long note alone on its string: nothing ends it early.
  const alone = buildStageModel(twin, [
    { id: 0, onset: 0, offset: 4, note: 59, velocity: 100, target: { playable: 'string_2' } },
  ]);
  const long = alone.placed.byEventId.get(0);

  it('dies away while the note is held and comes to rest soon after it ends', () => {
    if (!long) throw new Error('the note was not placed');
    const early = stringMotion(long, 0.1, DEFAULT_SETTINGS);
    const late = stringMotion(long, 3.9, DEFAULT_SETTINGS);
    expect(late.level).toBeLessThan(early.level);
    expect(late.sounding).toBe(true);
    const ringing = stringMotion(long, 4 + DEFAULT_SETTINGS.releaseSeconds / 2, DEFAULT_SETTINGS);
    expect(ringing.sounding).toBe(false);
    expect(ringing.level).toBeGreaterThan(0);
    expect(stringMotion(long, 4 + DEFAULT_SETTINGS.releaseSeconds, DEFAULT_SETTINGS).level).toBe(0);
  });

  it('never swings wider than the amplitude', () => {
    if (!long) throw new Error('the note was not placed');
    for (let t = 0; t < 4.2; t += 0.013) {
      expect(Math.abs(stringMotion(long, t, DEFAULT_SETTINGS).deflection)).toBeLessThanOrEqual(
        DEFAULT_SETTINGS.amplitudeMm,
      );
    }
  });

  it('swings a louder note wider', () => {
    const loud = buildStageModel(twin, [
      { id: 0, onset: 0, offset: 2, velocity: 127, target: { playable: 'string_1' } },
    ]);
    const soft = buildStageModel(twin, [
      { id: 0, onset: 0, offset: 2, velocity: 20, target: { playable: 'string_1' } },
    ]);
    expect(stageFrame(loud, 0.2).strings[0]?.level).toBeGreaterThan(stageFrame(soft, 0.2).strings[0]?.level ?? 1);
  });
});

describe('swingHz', () => {
  it('is slow enough to be seen, and rises with the note', () => {
    expect(swingHz(40)).toBeCloseTo(5, 9);
    expect(swingHz(64)).toBeCloseTo(10, 9);
    expect(swingHz(127)).toBe(12);
    expect(swingHz(0)).toBe(4);
  });
});

describe('describePlacement', () => {
  const words = (id: number): string => {
    const placement = model.placed.byEventId.get(id);
    if (!placement) throw new Error(`event ${id} was not placed`);
    return describePlacement(placement);
  };

  it('says a target in words', () => {
    expect(words(0)).toBe('String 2, open');
    expect(words(1)).toBe('String 1, fret 3');
    expect(words(5)).toBe('String 1, harmonic over fret 12');
  });
});
