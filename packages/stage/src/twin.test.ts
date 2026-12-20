import { describe, expect, it } from 'vitest';
import { TEST_TWIN } from './fixtures.js';
import { indexTwin, isTwinData } from './twin.js';

describe('isTwinData', () => {
  it('accepts the data of a twin pack', () => {
    expect(isTwinData(TEST_TWIN)).toBe(true);
  });

  it.each([
    ['another contract', { ...TEST_TWIN, contract: 'instrument.twin.v2' }],
    ['other units', { ...TEST_TWIN, units: 'in' }],
    ['no model', { ...TEST_TWIN, model: undefined }],
    [
      'a playable without a contact',
      { ...TEST_TWIN, playables: [{ id: 'string_1', node: 'string_1', role: 'string' }] },
    ],
    [
      'a fret point of two numbers',
      {
        ...TEST_TWIN,
        playables: [
          { ...TEST_TWIN.playables[0], frets: [{ fret: 'fret_1', index: 1, note: 65, distance: 33, point: [33, 10] }] },
        ],
      },
    ],
    ['not an object', 'twin'],
  ])('refuses %s', (_what, value) => {
    expect(isTwinData(value)).toBe(false);
  });
});

describe('indexTwin', () => {
  const index = indexTwin(TEST_TWIN);

  it('finds strings and frets by the names a part uses', () => {
    expect(index.strings.map((s) => s.playable.id)).toEqual(['string_1', 'string_2']);
    expect(index.string('string_2')?.playable.sound?.open_note).toBe(59);
    expect(index.string('neck/string_2')?.playable.id).toBe('string_2');
    expect(index.fret('fingerboard/fret_3')?.node).toBe('fret_3');
  });

  it('answers nothing for a name the twin lacks, or one under another component', () => {
    expect(index.string('string_7')).toBeUndefined();
    expect(index.string('fingerboard/string_1')).toBeUndefined();
    expect(index.fret('string_1')).toBeUndefined();
  });

  it('answers nothing when two playables share an id and no component is given', () => {
    const [first] = TEST_TWIN.playables;
    if (!first) throw new Error('the test twin has no playable');
    const twice = indexTwin({
      ...TEST_TWIN,
      playables: [...TEST_TWIN.playables, { ...first, component: 'second-neck' }],
    });
    expect(twice.string('string_1')).toBeUndefined();
    expect(twice.string('second-neck/string_1')?.playable.component).toBe('second-neck');
  });

  it('gives each string its line: where it starts, how long it is and which way it is drawn moving', () => {
    const first = index.strings[0];
    expect(first?.nut).toEqual([0, 10, 8]);
    expect(first?.length).toBeCloseTo(600, 6);
    expect(first?.along).toEqual([1, 0, 0]);
    // Across the string, in the plane of the board.
    expect(first?.across).toEqual([0, 1, 0]);
  });

  it('leaves out a string with no saddle: it has no line to place a note on', () => {
    const [first, ...rest] = TEST_TWIN.playables;
    if (!first) throw new Error('the test twin has no playable');
    const index2 = indexTwin({ ...TEST_TWIN, playables: [{ ...first, saddle: undefined }, ...rest] });
    expect(index2.strings.map((s) => s.playable.id)).toEqual(['string_2']);
  });
});
