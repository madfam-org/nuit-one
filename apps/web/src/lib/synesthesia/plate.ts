import type { Board } from './contract.js';
import { clamp } from './keys.js';

/** Land screen samples on the actual (nonuniform) axes of the solver. */
export function bracket(axis: number[], n: number) {
  const values = [];
  let i = 0;
  const low = axis[0],
    width = axis[axis.length - 1] - low;
  for (let k = 0; k < n; k++) {
    const x = low + (width * k) / (n - 1);
    while (i + 2 < axis.length && axis[i + 1] < x) i++;
    values.push({ i, f: clamp((x - axis[i]) / (axis[i + 1] - axis[i])) });
  }
  return values;
}

/** Interpolate signed motion, then choose colour. Blending already-mapped
 * colours would introduce a magenta/cyan mix along the zero crossing. */
export function samplePlate(board: Board, width: number, height: number, fade: number) {
  const { surface: g, points: p } = board;
  const xs = bracket(g.x_mm, width),
    ys = bracket(g.y_mm, height).reverse();
  return (i: number, j: number) => {
    const { i: x, f: u } = xs[i],
      { i: y, f: v } = ys[j];
    const a = x * g.columns + y,
      b = a + g.columns;
    const aa = (1 - u) * (1 - v) * g.solid[a];
    const ab = (1 - u) * v * g.solid[a + 1];
    const ba = u * (1 - v) * g.solid[b];
    const bb = u * v * g.solid[b + 1];
    const solid = aa + ab + ba + bb;
    if (solid < 0.5) return null;
    return ((p[a] * aa + p[a + 1] * ab + p[b] * ba + p[b + 1] * bb) * fade) / solid;
  };
}
