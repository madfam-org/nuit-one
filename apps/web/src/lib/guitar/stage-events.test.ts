import type { GuitarNote, GuitarPerformance } from '@nuit-one/shared';
import { describe, expect, it } from 'vitest';
import demo from '$lib/data/guitar-demo-performance.json';
import { toStageEvents } from './stage-events.js';
import { isGuitarPerformance } from './timeline.js';

function performance(notes: Partial<GuitarNote>[], capo = 0): GuitarPerformance {
  if (!isGuitarPerformance(demo)) throw new Error('the demo is not a guitar performance');
  return {
    ...demo,
    instrument: { ...demo.instrument, tuning: { ...demo.instrument.tuning, capo } },
    notes: notes.map((note, id) => ({
      id,
      onset: id,
      offset: id + 0.5,
      midi: 60,
      velocity: 64,
      confidence: 1,
      ...note,
    })),
  };
}

describe('toStageEvents', () => {
  it('names string n string_n and a fret by its number from the nut', () => {
    const [event] = toStageEvents(performance([{ string: 3, fret: 2, midi: 57 }]));
    expect(event?.target).toEqual({ playable: 'string_3', fret: 'fret_2' });
    expect(event?.note).toBe(57);
  });

  it('gives an open string no fret', () => {
    const [event] = toStageEvents(performance([{ string: 5, fret: 0, lhFinger: 0 }]));
    expect(event?.target).toEqual({ playable: 'string_5' });
  });

  it('adds the capo back: the guitar contract counts frets from it', () => {
    const [stopped, open] = toStageEvents(
      performance(
        [
          { string: 1, fret: 3 },
          { string: 1, fret: 0 },
        ],
        2,
      ),
    );
    expect(stopped?.target).toEqual({ playable: 'string_1', fret: 'fret_5' });
    // A string left open under a capo sounds at the capo: this stand-in still writes it as open.
    expect(open?.target).toEqual({ playable: 'string_1' });
  });

  it('carries the times, the velocity and the group', () => {
    const [event] = toStageEvents(
      performance([{ onset: 1.25, offset: 2.5, velocity: 96, event: 7, string: 1, fret: 1 }]),
    );
    expect(event).toMatchObject({ id: 0, onset: 1.25, offset: 2.5, velocity: 96, group: 7 });
  });

  it('numbers fingers from the thumb on both hands', () => {
    const [event] = toStageEvents(performance([{ string: 3, fret: 2, lhFinger: 2, rhFinger: 'i' }]));
    expect(event?.by).toEqual([
      { action: 'stop', with: 'finger', side: 'left', digit: 3 },
      { action: 'sound', with: 'finger', side: 'right', digit: 2 },
    ]);
    const [thumb] = toStageEvents(performance([{ string: 5, fret: 0, lhFinger: 0, rhFinger: 'p' }]));
    expect(thumb?.by).toEqual([{ action: 'sound', with: 'thumb', side: 'right', digit: 1 }]);
  });

  it('writes a natural harmonic as an open string touched over a fret', () => {
    const [event] = toStageEvents(
      performance([{ string: 1, fret: 12, lhFinger: 0, techniques: [{ kind: 'harmonic', harmonicFret: 12 }] }]),
    );
    expect(event?.target).toEqual({ playable: 'string_1' });
    expect(event?.techniques).toEqual([{ kind: 'harmonic', touch: 'fret_12' }]);
  });

  it('keeps an artificial harmonic stopped: a finger holds the string under it', () => {
    const [event] = toStageEvents(
      performance([{ string: 1, fret: 2, lhFinger: 1, techniques: [{ kind: 'harmonic', harmonicFret: 14 }] }]),
    );
    expect(event?.target).toEqual({ playable: 'string_1', fret: 'fret_2' });
  });

  it('gives a note the engine could not place no target, and no fingers', () => {
    const [event] = toStageEvents(performance([{ string: null, fret: null, lhFinger: 1, rhFinger: 'm' }]));
    expect(event?.target).toBeUndefined();
    expect(event?.by).toBeUndefined();
  });

  it('answers the events by onset and then id', () => {
    const events = toStageEvents(
      performance([
        { onset: 2, offset: 3, string: 1, fret: 1 },
        { onset: 0, offset: 1, string: 2, fret: 1 },
        { onset: 0, offset: 1, string: 3, fret: 1 },
      ]),
    );
    expect(events.map((e) => e.id)).toEqual([1, 2, 0]);
  });
});

describe('toStageEvents on the demo study', () => {
  if (!isGuitarPerformance(demo)) throw new Error('the demo is not a guitar performance');
  const events = toStageEvents(demo);

  it('carries every note, each with a place', () => {
    expect(events).toHaveLength(demo.notes.length);
    expect(events.every((event) => event.target !== undefined)).toBe(true);
  });

  it('uses only the names the fretted neck has: six strings, frets from the nut', () => {
    for (const event of events) {
      expect(event.target?.playable).toMatch(/^string_[1-6]$/);
      if (event.target?.fret) expect(event.target.fret).toMatch(/^fret_([1-9]|1[0-9])$/);
    }
  });

  it('writes its two harmonics as open strings touched over the twelfth fret', () => {
    const harmonics = events.filter((event) => event.techniques?.some((t) => t.kind === 'harmonic'));
    expect(harmonics.map((event) => event.target)).toEqual([{ playable: 'string_1' }, { playable: 'string_2' }]);
    expect(harmonics.every((event) => event.techniques?.[0]?.touch === 'fret_12')).toBe(true);
  });
});
