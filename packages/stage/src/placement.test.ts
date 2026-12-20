import { describe, expect, it } from 'vitest';
import type { StageEvent } from './events.js';
import { TEST_TWIN, testFretDistance } from './fixtures.js';
import { harmonicPartial, placeEvents } from './placement.js';
import { indexTwin } from './twin.js';

const twin = indexTwin(TEST_TWIN);
const at = (event: Partial<StageEvent>): StageEvent => ({ id: 0, onset: 0, offset: 1, ...event });

describe('placeEvents', () => {
  it('places a stopped note where its own string crosses the fret, not at the middle of the fret', () => {
    const { placed } = placeEvents(twin, [at({ target: { playable: 'string_2', fret: 'fret_3' } })]);
    const stop = placed[0];
    expect(stop?.kind).toBe('stop');
    // String 2 runs at y = -10. The fret's own contact is on the centreline, y = 0.
    expect(stop?.point).toEqual([testFretDistance(3), -10, 8]);
    expect(twin.fret('fret_3')?.contact.origin[1]).toBe(0);
    expect(stop?.stopDistance).toBeCloseTo(testFretDistance(3), 9);
    expect(stop?.fretPlayable?.node).toBe('fret_3');
    expect(stop?.mode).toBe(1);
  });

  it('places an open string at its nut end, with the whole length free', () => {
    const { placed } = placeEvents(twin, [at({ target: { playable: 'string_1' } })]);
    expect(placed[0]?.kind).toBe('open');
    expect(placed[0]?.point).toEqual([0, 10, 8]);
    expect(placed[0]?.stopDistance).toBe(0);
    expect(placed[0]?.fret).toBeUndefined();
  });

  it('places a natural harmonic over the fret it is touched at, on an open string', () => {
    const { placed } = placeEvents(twin, [
      at({ target: { playable: 'string_1' }, techniques: [{ kind: 'harmonic', touch: 'fret_12' }] }),
    ]);
    const harmonic = placed[0];
    expect(harmonic?.kind).toBe('harmonic');
    expect(harmonic?.point).toEqual([testFretDistance(12), 10, 8]);
    // The string is not stopped: it moves along its whole length, in two halves.
    expect(harmonic?.stopDistance).toBe(0);
    expect(harmonic?.mode).toBe(2);
  });

  it('reads names with their component', () => {
    const { placed, problems } = placeEvents(twin, [
      at({ target: { playable: 'neck/string_1', fret: 'fingerboard/fret_2' } }),
    ]);
    expect(problems).toEqual([]);
    expect(placed[0]?.fret?.index).toBe(2);
  });

  it('reports a name the twin lacks and places nothing for it', () => {
    const result = placeEvents(twin, [
      at({ id: 1, target: { playable: 'string_9' } }),
      at({ id: 2, target: { playable: 'string_1', fret: 'fret_13' } }),
      at({ id: 3, target: { playable: 'string_1', fret: 'fret_1' } }),
    ]);
    expect(result.placed.map((p) => p.event.id)).toEqual([3]);
    expect(result.problems).toEqual([
      'event 1: no string named string_9 in the twin',
      'event 2: no fret named fret_13 on string_1 in the twin',
    ]);
  });

  it('counts events with no target apart: they are not a problem, and have no place', () => {
    const result = placeEvents(twin, [at({ techniques: [{ kind: 'golpe' }] })]);
    expect(result.placed).toEqual([]);
    expect(result.problems).toEqual([]);
    expect(result.untargeted).toBe(1);
  });
});

describe('harmonicPartial', () => {
  const fraction = (fret: number): number => 1 - 2 ** (-fret / 12);

  it.each([
    [12, 2],
    [7, 3],
    [19, 3],
    [5, 4],
    [24, 4],
    [4, 5],
    [9, 5],
    [16, 5],
  ])('touched over fret %i sounds partial %i', (fret, partial) => {
    expect(harmonicPartial(fraction(fret))).toBe(partial);
  });

  it.each([1, 2, 10])('touched over fret %i, where no low partial has a node, is the whole string', (fret) => {
    expect(harmonicPartial(fraction(fret))).toBe(1);
  });
});
