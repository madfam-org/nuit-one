import { describe, expect, it } from 'vitest';
import { fitAxisScale, longestAxis, type MeshArrays, sameSurface, sliceAlongAxis } from './geometry.js';

/** A square prism along x: 4 vertices at each end, 8 side triangles and 4 cap triangles. */
function prism(length: number, half = 1): MeshArrays {
  const ring = [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
  ] as const;
  const positions: number[] = [];
  for (const x of [0, length]) for (const [y, z] of ring) positions.push(x, y, z);
  const indices: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const j = (i + 1) % 4;
    indices.push(i, j, 4 + i, j, 4 + j, 4 + i);
  }
  indices.push(0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7);
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

type Point = [number, number, number];

function pointOf(mesh: MeshArrays, vertex: number): Point {
  return [mesh.positions[vertex * 3] ?? 0, mesh.positions[vertex * 3 + 1] ?? 0, mesh.positions[vertex * 3 + 2] ?? 0];
}

function area(mesh: MeshArrays): number {
  let total = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = pointOf(mesh, mesh.indices[t] ?? 0);
    const b = pointOf(mesh, mesh.indices[t + 1] ?? 0);
    const c = pointOf(mesh, mesh.indices[t + 2] ?? 0);
    const u: Point = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: Point = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    total += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  return total;
}

/** Edges used by exactly one triangle: none on a closed surface, some where there is a gap. */
function openEdges(mesh: MeshArrays): number {
  const uses = new Map<string, number>();
  for (let t = 0; t < mesh.indices.length; t += 3) {
    for (let k = 0; k < 3; k += 1) {
      const a = mesh.indices[t + k] ?? 0;
      const b = mesh.indices[t + ((k + 1) % 3)] ?? 0;
      const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }
  return [...uses.values()].filter((n) => n !== 2).length;
}

describe('sliceAlongAxis', () => {
  const source = prism(64);
  const cut = sliceAlongAxis(source, 0, 16);

  it('leaves no triangle longer than a slice along the axis', () => {
    for (let t = 0; t < cut.indices.length; t += 3) {
      const xs = [0, 1, 2].map((k) => cut.positions[(cut.indices[t + k] ?? 0) * 3] ?? 0);
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(4 + 1e-6);
    }
  });

  it('adds vertices at every plane between the slices, and nowhere else', () => {
    const xs = new Set(Array.from({ length: cut.positions.length / 3 }, (_, i) => cut.positions[i * 3]));
    expect([...xs].sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual(Array.from({ length: 17 }, (_, i) => i * 4));
  });

  it('cuts a long triangle into a strip: about two triangles a slice, not more', () => {
    // 8 side triangles, each 16 slices long, and 4 cap triangles that no plane crosses.
    const triangles = cut.indices.length / 3;
    expect(triangles).toBeLessThanOrEqual(8 * 16 * 2 + 4);
    expect(triangles).toBeGreaterThanOrEqual(8 * 16);
  });

  it('grows in step with the number of slices', () => {
    const coarse = sliceAlongAxis(source, 0, 32).indices.length;
    const fine = sliceAlongAxis(source, 0, 64).indices.length;
    expect(fine).toBeLessThanOrEqual(coarse * 2 + 12);
  });

  it('keeps the surface: the same area, and every new vertex on the prism', () => {
    expect(area(cut)).toBeCloseTo(area(source), 3);
    for (let i = 0; i < cut.positions.length; i += 3) {
      const y = Math.abs(cut.positions[i + 1] ?? 0);
      const z = Math.abs(cut.positions[i + 2] ?? 0);
      expect(Math.max(y, z)).toBeCloseTo(1, 6);
    }
  });

  it('leaves no gap: two triangles still meet at every edge', () => {
    expect(openEdges(source)).toBe(0);
    expect(openEdges(cut)).toBe(0);
  });

  it('keeps the way every triangle faces', () => {
    // The first side face of the prism looks along -y. Every piece of it still does.
    let checked = 0;
    for (let t = 0; t < cut.indices.length; t += 3) {
      const p = (k: number): Point => pointOf(cut, cut.indices[t + k] ?? 0);
      const [a, b, c] = [p(0), p(1), p(2)];
      if (!(a[1] === -1 && b[1] === -1 && c[1] === -1)) continue;
      const normalY = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      expect(normalY).toBeLessThan(0);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(32);
  });

  it('carries normals to the new vertices, at unit length', () => {
    const normals = new Float32Array(source.positions.length);
    for (let i = 0; i < normals.length; i += 3) normals[i + 1] = 1;
    const withNormals = sliceAlongAxis({ ...source, normals }, 0, 8);
    expect(withNormals.normals?.length).toBe(withNormals.positions.length);
    for (let i = 0; i < (withNormals.normals?.length ?? 0); i += 3) {
      expect(withNormals.normals?.[i + 1]).toBeCloseTo(1, 6);
    }
  });

  it('cuts a mesh that does not start at 0, and one whose vertices sit on a plane', () => {
    const shifted = { ...source, positions: Float32Array.from(source.positions, (v, i) => (i % 3 === 0 ? v - 32 : v)) };
    const sliced = sliceAlongAxis(shifted, 0, 4);
    expect(openEdges(sliced)).toBe(0);
    expect(area(sliced)).toBeCloseTo(area(source), 3);
    // Cut again at the same planes: nothing is left to cut.
    expect(sliceAlongAxis(sliced, 0, 4).indices.length).toBe(sliced.indices.length);
  });

  it('returns one slice as it was, and a mesh with no length too', () => {
    expect(sliceAlongAxis(source, 0, 1).indices.length).toBe(source.indices.length);
    const flat = { positions: Float32Array.from([0, 0, 0, 0, 1, 0, 0, 0, 1]), indices: Uint32Array.from([0, 1, 2]) };
    expect(sliceAlongAxis(flat, 0, 8)).toBe(flat);
  });

  it.each([0, -1, 1.5, 5000])('refuses %s slices', (pieces) => {
    expect(() => sliceAlongAxis(source, 0, pieces)).toThrow(RangeError);
  });
});

describe('longestAxis', () => {
  it('is the axis a mesh is longest along', () => {
    expect(longestAxis(prism(64).positions)).toBe(0);
    expect(longestAxis(Float32Array.from([0, 0, 0, 1, 2, 9]))).toBe(2);
  });
});

describe('fitAxisScale', () => {
  it('finds the stretch that turns one bar into a longer one', () => {
    expect(fitAxisScale(prism(50).positions, prism(62).positions, 1e-4)).toEqual([62 / 50, 1, 1]);
  });

  it('is 1 on every axis for the same mesh', () => {
    expect(fitAxisScale(prism(50).positions, prism(50).positions, 1e-4)).toEqual([1, 1, 1]);
  });

  it('refuses another shape with as many vertices', () => {
    const bent = Float32Array.from(prism(50).positions);
    bent[1] = (bent[1] ?? 0) + 0.5;
    expect(fitAxisScale(prism(50).positions, bent, 1e-4)).toBeNull();
  });

  it('refuses a mesh with another number of vertices, and an empty one', () => {
    expect(fitAxisScale(prism(50).positions, prism(50).positions.slice(3), 1e-4)).toBeNull();
    expect(fitAxisScale(new Float32Array(0), new Float32Array(0), 1e-4)).toBeNull();
  });

  it('accepts a difference inside the tolerance, as rounding leaves', () => {
    const rounded = Float32Array.from(prism(62).positions, (v) => v + 0.004);
    expect(fitAxisScale(prism(50).positions, rounded, 0.01)).not.toBeNull();
  });
});

describe('sameSurface', () => {
  // A flat quad in the plane z = 0, and a third vertex pair above it for a second, folded quad.
  const positions = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0];
  const up = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];

  it('is true for the same triangles in another order, each started at another corner', () => {
    expect(sameSurface(positions, up, [0, 1, 2, 0, 2, 3], [2, 3, 0, 1, 2, 0])).toBe(true);
  });

  it('is true when a flat quad is cut along its other diagonal', () => {
    expect(sameSurface(positions, up, [0, 1, 2, 0, 2, 3], [0, 1, 3, 1, 2, 3])).toBe(true);
  });

  it('is false when a curved quad is cut along its other diagonal', () => {
    const rounded = [0, 0, 1, 0.6, 0, 0.8, 0.6, 0, 0.8, 0, 0, 1];
    expect(sameSurface(positions, rounded, [0, 1, 2, 0, 2, 3], [0, 1, 3, 1, 2, 3])).toBe(false);
  });

  it('is false when the other cut is not known to be flat: there are no normals', () => {
    expect(sameSurface(positions, undefined, [0, 1, 2, 0, 2, 3], [0, 1, 3, 1, 2, 3])).toBe(false);
  });

  it('is false when a triangle faces the other way', () => {
    expect(sameSurface(positions, up, [0, 1, 2, 0, 2, 3], [0, 2, 1, 0, 2, 3])).toBe(false);
  });

  it('is false when the triangles cover another part of the face', () => {
    // Five vertices in one plane: the second list leaves the far triangle out and doubles the near one.
    const five = [...positions, 2, 0.5, 0];
    const flat = [...up, 0, 0, 1];
    expect(sameSurface(five, flat, [0, 1, 2, 0, 2, 3, 1, 4, 2], [0, 1, 2, 0, 2, 3, 0, 1, 3])).toBe(false);
  });

  it('is false for lists of different lengths', () => {
    expect(sameSurface(positions, up, [0, 1, 2], [0, 1, 2, 0, 2, 3])).toBe(false);
  });
});
