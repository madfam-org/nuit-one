import { describe, expect, it } from 'vitest';
import { frameNeck, neckSpan } from './camera.js';
import { TEST_TWIN, testFretDistance } from './fixtures.js';
import { placeEvents } from './placement.js';
import { indexTwin } from './twin.js';

const twin = indexTwin(TEST_TWIN);
const spanFor = (fret: number | null) =>
  neckSpan(
    twin,
    placeEvents(twin, [
      { id: 0, onset: 0, offset: 1, target: { playable: 'string_1', ...(fret ? { fret: `fret_${fret}` } : {}) } },
    ]),
  );

describe('neckSpan', () => {
  it('starts a little behind the nut', () => {
    expect(spanFor(1).from).toBeLessThan(0);
  });

  it('shows at least seven frets, however low the part stays', () => {
    expect(spanFor(null).to).toBeCloseTo(testFretDistance(7), 6);
  });

  it('shows two frets past the highest the part uses', () => {
    expect(spanFor(8).to).toBeCloseTo(testFretDistance(10), 6);
  });

  it('stops at the last fret the twin has', () => {
    expect(spanFor(12).to).toBeCloseTo(testFretDistance(12), 6);
  });

  it('is wide enough for every string', () => {
    expect(spanFor(1).halfWidth).toBeGreaterThan(10);
  });
});

describe('frameNeck', () => {
  const span = spanFor(8);

  it('stands on the bass side, above the board, and looks at the middle of the span', () => {
    const framing = frameNeck(span, { aspect: 3 });
    expect(framing.target[0]).toBeCloseTo((span.from + span.to) / 2, 9);
    expect(framing.position[0]).toBeCloseTo(framing.target[0], 9);
    // String 2, the lower one, is at y = -10: the camera is on that side.
    expect(framing.position[1]).toBeLessThan(0);
    expect(framing.position[2]).toBeGreaterThan(framing.target[2]);
  });

  it('stands far enough to show the whole span across the picture', () => {
    for (const aspect of [1, 2, 3.2]) {
      const framing = frameNeck(span, { aspect });
      const distance = Math.hypot(
        framing.position[0] - framing.target[0],
        framing.position[1] - framing.target[1],
        framing.position[2] - framing.target[2],
      );
      const shown = 2 * distance * aspect * Math.tan((framing.fovDegrees * Math.PI) / 360);
      expect(shown).toBeGreaterThanOrEqual(span.to - span.from);
    }
  });

  it('steps back on a narrow surface', () => {
    const wide = frameNeck(span, { aspect: 3 });
    const narrow = frameNeck(span, { aspect: 1 });
    expect(narrow.position[2]).toBeGreaterThan(wide.position[2]);
  });

  it('keeps the whole neck between its near and far planes', () => {
    const framing = frameNeck(span, { aspect: 3 });
    const distance = Math.hypot(framing.position[1], framing.position[2] - framing.target[2]);
    expect(framing.near).toBeLessThan(distance - span.halfWidth);
    expect(framing.far).toBeGreaterThan(distance + (span.to - span.from));
  });

  it('takes a surface with no shape yet as square, without numbers that are not numbers', () => {
    const framing = frameNeck(span, { aspect: Number.NaN });
    expect(framing.position.every(Number.isFinite)).toBe(true);
    expect(framing.position).toEqual(frameNeck(span, { aspect: 1 }).position);
  });
});
