/** A small twin for tests: two strings and three frets on a 600 mm scale, made by hand, not built. */

import type { TwinData, TwinFret, TwinPlayable } from './twin.js';

const SCALE = 600;

function fretDistance(n: number): number {
  return SCALE * (1 - 2 ** (-n / 12));
}

function string(id: string, y: number, openNote: number, frets: number): TwinPlayable {
  const list: TwinFret[] = [];
  for (let n = 1; n <= frets; n += 1) {
    const distance = fretDistance(n);
    list.push({ fret: `fret_${n}`, index: n, note: openNote + n, distance, point: [distance, y, 8] });
  }
  return {
    id,
    component: 'neck',
    node: id,
    role: 'string',
    label: { en: id === 'string_1' ? 'String 1' : 'String 2' },
    sound: { open_note: openNote },
    contact: { origin: [0, y, 8], normal: [0, 0, 1] },
    saddle: [SCALE, y, 8],
    frets: list,
  };
}

function fret(n: number): TwinPlayable {
  return {
    id: `fret_${n}`,
    component: 'fingerboard',
    node: `fret_${n}`,
    role: 'fret',
    contact: { origin: [fretDistance(n), 0, 6], normal: [0, 0, 1] },
  };
}

export const TEST_FRETS = 12;

export const TEST_TWIN: TwinData = {
  contract: 'instrument.twin.v1',
  slug: 'test-neck',
  preset: 'defaults',
  units: 'mm',
  status: 'unmeasured',
  model: { file: 'test-neck.defaults.glb', sha256: '0'.repeat(64) },
  nodes: [
    { name: 'neck', source: { type: 'cartridge', slug: 'fretted-neck', part: 'neck' } },
    { name: 'string_1', source: { type: 'standard', key: 'instrument-string' } },
    { name: 'string_2', source: { type: 'standard', key: 'instrument-string' } },
    ...Array.from({ length: TEST_FRETS }, (_, i) => ({
      name: `fret_${i + 1}`,
      source: { type: 'standard' as const, key: 'fret-wire' },
    })),
  ],
  playables: [
    string('string_1', 10, 64, TEST_FRETS),
    string('string_2', -10, 59, TEST_FRETS),
    ...Array.from({ length: TEST_FRETS }, (_, i) => fret(i + 1)),
  ],
};

export function testFretDistance(n: number): number {
  return fretDistance(n);
}
