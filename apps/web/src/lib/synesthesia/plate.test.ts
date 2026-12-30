import { describe, expect, it } from 'vitest';
import type { Board } from './contract.js';
import { textureMark } from './ink.js';
import { bracket, samplePlate, surfaceName } from './plate.js';

describe('projected part names', () => {
  it.each([
    ['classical-guitar', 'soundboard', 'Soundboard', 'Tapa armónica'],
    ['electric-guitar', 'body', 'Body', 'Cuerpo'],
    ['bass-guitar', 'body', 'Body', 'Cuerpo'],
    ['banjo', 'head_skin', 'Head', 'Parche'],
    ['shamisen', 'skin', 'Driving head', 'Parche principal'],
    ['lyre', 'skin', 'Skin', 'Parche'],
    ['violin', 'top', 'Belly', 'Tapa'],
    ['harp', 'board', 'Board', 'Tabla'],
    ['piano', 'plate', 'Soundboard', 'Tabla armónica'],
    ['morin-khuur', 'plate', 'Top', 'Tapa'],
    ['hurdy-gurdy', 'plate', 'Table', 'Tapa'],
    ['unrecognised', 'new_node', 'Surface', 'Superficie'],
  ])('names the vibrating part for %s', (slug, node, english, spanish) => {
    expect(surfaceName(slug, node, 'en')).toBe(english);
    expect(surfaceName(slug, node, 'es')).toBe(spanish);
  });
});

function board(xs: number[], ys: number[], solid: number[], points: number[]): Board {
  return {
    scale: 1,
    surface: { node: 'plate', rows: xs.length, columns: ys.length, solid, x_mm: xs, y_mm: ys, order: [] },
    points: new Float32Array(points),
  };
}

describe('soundboard inspection', () => {
  it('distinguishes signs with repeating dots and diagonal lines and leaves nodes unmarked', () => {
    expect(textureMark(1, 4.5, 4.5)).toBe(1);
    expect(textureMark(1, 13.5, 13.5)).toBe(1);
    expect(textureMark(-1, 4.5, 4.5)).toBe(0);
    for (let i = 0; i < 16; i++) {
      expect(textureMark(-1, i, 20 - i)).toBe(1);
      expect(textureMark(-1, i + 4, 20 - i)).toBe(0);
      expect(textureMark(0, i, 20 - i)).toBe(0);
    }
  });
  it('respects irregular solver spacing and flips the vertical axis once', () => {
    const xs = [-1, 0, 3, 9];
    const ys = [0, 1, 4];
    const plane = (x: number, y: number) => 2 * x - 3 * y;
    const points = xs.flatMap((x) => ys.map((y) => plane(x, y)));
    const at = samplePlate(
      board(
        xs,
        ys,
        points.map(() => 1),
        points,
      ),
      11,
      5,
      0.5,
    );
    expect(bracket(xs, 11)[3]).toEqual({ i: 1, f: 2 / 3 });
    for (let x = 0; x <= 10; x++) {
      for (let y = 0; y <= 4; y++) expect(at(x, y)).toBeCloseTo(0.5 * plane(x - 1, 4 - y), 6);
    }
  });

  it('leaves sound holes empty and renormalises only over the remaining plate', () => {
    const b = board([0, 2], [0, 1], [1, 1, 0, 0], [-4, 4, 0, 0]);
    const at = samplePlate(b, 5, 3, 1);
    expect(at(0, 0)).toBe(4);
    expect(at(2, 1)).toBe(0);
    expect(at(2, 2)).toBe(-4);
    expect(at(3, 0)).toBeNull();
    expect(at(4, 2)).toBeNull();
  });
});
