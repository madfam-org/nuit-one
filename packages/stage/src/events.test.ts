import { describe, expect, it } from 'vitest';
import {
  comingAfter,
  indexEvents,
  MIN_SOUNDING_SECONDS,
  nextAfter,
  type StageEvent,
  soundingAt,
  startedBefore,
} from './events.js';

const EVENTS: StageEvent[] = [
  { id: 0, onset: 0, offset: 4, group: 0 },
  { id: 1, onset: 1, offset: 1.5, group: 1 },
  { id: 2, onset: 2, offset: 2.5, group: 2 },
  { id: 3, onset: 2, offset: 3, group: 2 },
  { id: 4, onset: 3, offset: 3.01, group: 3 },
];
const index = indexEvents(EVENTS);
const ids = (events: readonly StageEvent[]): number[] => events.map((e) => e.id);

describe('indexEvents', () => {
  it('sorts by onset and then id, and leaves out events without finite times', () => {
    const mixed = indexEvents([
      { id: 9, onset: 2, offset: 3 },
      { id: 3, onset: 2, offset: 3 },
      { id: 1, onset: Number.NaN, offset: 1 },
      { id: 2, onset: 0, offset: Number.POSITIVE_INFINITY },
      { id: 5, onset: 1, offset: 2 },
    ]);
    expect(ids(mixed.events)).toEqual([5, 3, 9]);
  });

  it('knows when the last event ends', () => {
    expect(index.end).toBe(4);
  });
});

describe('soundingAt', () => {
  it('is what started at or before the time and has not ended', () => {
    expect(ids(soundingAt(index, 0))).toEqual([0]);
    expect(ids(soundingAt(index, 1.2))).toEqual([0, 1]);
    expect(ids(soundingAt(index, 1.5))).toEqual([0]);
    expect(ids(soundingAt(index, 2.7))).toEqual([0, 3]);
    expect(ids(soundingAt(index, 4))).toEqual([]);
  });

  it('is empty before the first event', () => {
    expect(soundingAt(indexEvents([{ id: 0, onset: 1, offset: 2 }]), 0.5)).toEqual([]);
  });

  it('keeps a very short event sounding long enough to be seen', () => {
    expect(ids(soundingAt(index, 3 + MIN_SOUNDING_SECONDS - 0.01))).toEqual([0, 4]);
    expect(ids(soundingAt(index, 3 + MIN_SOUNDING_SECONDS))).toEqual([0]);
  });

  it('is the same however it is asked: time alone decides', () => {
    const forward = [0.5, 1.2, 2.2, 3.5].map((t) => ids(soundingAt(index, t)));
    const backward = [3.5, 2.2, 1.2, 0.5].map((t) => ids(soundingAt(index, t))).reverse();
    expect(backward).toEqual(forward);
  });
});

describe('startedBefore', () => {
  it('with a tail, also gives what has just ended', () => {
    expect(ids(startedBefore(index, 1.6, 0))).toEqual([0]);
    expect(ids(startedBefore(index, 1.6, 0.2))).toEqual([0, 1]);
    expect(ids(startedBefore(index, 1.8, 0.2))).toEqual([0]);
  });
});

describe('comingAfter', () => {
  it('is what starts after the time, within the window, soonest first', () => {
    expect(ids(comingAfter(index, 0, 1))).toEqual([1]);
    expect(ids(comingAfter(index, 0.5, 2))).toEqual([1, 2, 3]);
    expect(ids(comingAfter(index, 1, 0.5))).toEqual([]);
  });

  it('does not count what starts exactly now: that sounds', () => {
    expect(ids(comingAfter(index, 2, 1))).toEqual([4]);
  });
});

describe('nextAfter', () => {
  it('is the soonest start after the time, however far away', () => {
    expect(ids(nextAfter(indexEvents([{ id: 0, onset: 60, offset: 61 }]), 0))).toEqual([0]);
  });

  it('is every event of that start: a chord is next as a whole', () => {
    expect(ids(nextAfter(index, 1.5))).toEqual([2, 3]);
  });

  it('takes notes that share a group as one start', () => {
    const rolled = indexEvents([
      { id: 0, onset: 1, offset: 2, group: 7 },
      { id: 1, onset: 1.02, offset: 2, group: 7 },
      { id: 2, onset: 1.04, offset: 2, group: 8 },
    ]);
    expect(ids(nextAfter(rolled, 0))).toEqual([0, 1]);
  });

  it('is empty after the last event starts', () => {
    expect(nextAfter(index, 3)).toEqual([]);
  });
});
