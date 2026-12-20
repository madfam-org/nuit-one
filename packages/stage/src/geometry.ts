/**
 * Two operations on the pack's own meshes, as plain arrays, so that the stage draws the commons'
 * geometry and none of its own.
 *
 * - A string in a pack is a cylinder with vertices at its two ends only. To bend it in a shader it
 *   needs vertices along its length: `subdivideAlongAxis` cuts the pack's triangles, and adds no shape.
 * - Frets are bars that differ only in length. `fitAxisScale` and `sameTriangles` prove that one
 *   fret's mesh is another's stretched along its axes, triangle for triangle, so that such frets can
 *   be drawn as instances of one.
 */

export interface MeshArrays {
  /** x, y, z per vertex. */
  readonly positions: Float32Array;
  /** x, y, z per vertex, when the mesh has normals. */
  readonly normals?: Float32Array;
  /** Three vertex numbers per triangle. */
  readonly indices: Uint32Array;
}

/** A mesh cut this fine would be a mistake in the caller, not a string. */
const MAX_TRIANGLES = 400_000;

/**
 * Cuts every edge that spans more than `maxSpan` along `axis` at its middle, again and again, until
 * none does. The surface is unchanged: every new vertex lies on an edge of the mesh it was given.
 * Two triangles that share an edge cut it at the same points, so the result has no gaps.
 */
export function subdivideAlongAxis(mesh: MeshArrays, axis: 0 | 1 | 2, maxSpan: number): MeshArrays {
  if (!(maxSpan > 0)) throw new RangeError('maxSpan must be greater than 0');
  const positions = Array.from(mesh.positions);
  const normals = mesh.normals ? Array.from(mesh.normals) : null;
  const midpoints = new Map<number, number>();
  const vertexLimit = 2 ** 26;

  const span = (a: number, b: number): number =>
    Math.abs((positions[a * 3 + axis] ?? 0) - (positions[b * 3 + axis] ?? 0));

  const midpoint = (a: number, b: number): number => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = lo * vertexLimit + hi;
    const known = midpoints.get(key);
    if (known !== undefined) return known;
    const created = positions.length / 3;
    for (let k = 0; k < 3; k += 1) positions.push(((positions[a * 3 + k] ?? 0) + (positions[b * 3 + k] ?? 0)) / 2);
    if (normals) {
      const n = [0, 1, 2].map((k) => (normals[a * 3 + k] ?? 0) + (normals[b * 3 + k] ?? 0));
      const length = Math.hypot(n[0] ?? 0, n[1] ?? 0, n[2] ?? 0) || 1;
      for (const component of n) normals.push(component / length);
    }
    midpoints.set(key, created);
    return created;
  };

  const done: number[] = [];
  const pending = Array.from(mesh.indices);
  while (pending.length > 0) {
    const c = pending.pop() as number;
    const b = pending.pop() as number;
    const a = pending.pop() as number;
    const ab = span(a, b);
    const bc = span(b, c);
    const ca = span(c, a);
    const longest = Math.max(ab, bc, ca);
    if (longest <= maxSpan) {
      done.push(a, b, c);
    } else if (longest === ab) {
      // Both halves keep the winding of the triangle they came from.
      const m = midpoint(a, b);
      pending.push(a, m, c, m, b, c);
    } else if (longest === bc) {
      const m = midpoint(b, c);
      pending.push(a, b, m, a, m, c);
    } else {
      const m = midpoint(c, a);
      pending.push(a, b, m, m, b, c);
    }
    if ((done.length + pending.length) / 3 > MAX_TRIANGLES) {
      throw new RangeError('the mesh would be cut into too many triangles');
    }
  }

  return {
    positions: Float32Array.from(positions),
    ...(normals ? { normals: Float32Array.from(normals) } : {}),
    indices: Uint32Array.from(done),
  };
}

/** The axis a mesh is longest along: 0, 1 or 2. */
export function longestAxis(positions: ArrayLike<number>): 0 | 1 | 2 {
  const { min, max } = bounds(positions);
  const extent = [max[0] - min[0], max[1] - min[1], max[2] - min[2]] as const;
  if (extent[0] >= extent[1] && extent[0] >= extent[2]) return 0;
  return extent[1] >= extent[2] ? 1 : 2;
}

interface Bounds {
  readonly min: [number, number, number];
  readonly max: [number, number, number];
}

function bounds(positions: ArrayLike<number>): Bounds {
  const min: [number, number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const max: [number, number, number] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      const value = positions[i + k] ?? 0;
      const axis = k as 0 | 1 | 2;
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  return { min, max };
}

/**
 * The scale along each axis that turns `reference` into `candidate`, vertex for vertex, or null when
 * no such scale does within `tolerance`. Both are x, y, z per vertex, in the same units and order.
 */
export function fitAxisScale(
  reference: ArrayLike<number>,
  candidate: ArrayLike<number>,
  tolerance: number,
): [number, number, number] | null {
  if (reference.length !== candidate.length || reference.length === 0 || reference.length % 3 !== 0) return null;
  const from = bounds(reference);
  const to = bounds(candidate);
  const scale: [number, number, number] = [1, 1, 1];
  for (const axis of [0, 1, 2] as const) {
    const fromExtent = from.max[axis] - from.min[axis];
    const toExtent = to.max[axis] - to.min[axis];
    if (fromExtent <= tolerance) {
      // A flat reference cannot be stretched: the candidate must be flat there too.
      if (toExtent > tolerance) return null;
    } else {
      scale[axis] = toExtent / fromExtent;
      if (!(scale[axis] > 0)) return null;
    }
  }
  for (let i = 0; i < reference.length; i += 3) {
    for (const axis of [0, 1, 2] as const) {
      const expected = (reference[i + axis] ?? 0) * scale[axis];
      if (Math.abs((candidate[i + axis] ?? 0) - expected) > tolerance) return null;
    }
  }
  return scale;
}

/**
 * True when two index lists name the same triangles, each facing the same way, in any order. A
 * triangle may start at any of its corners.
 */
export function sameTriangles(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length || a.length % 3 !== 0) return false;
  const keys = (indices: ArrayLike<number>): string[] => {
    const out: string[] = [];
    for (let t = 0; t < indices.length; t += 3) {
      const i = indices[t] ?? 0;
      const j = indices[t + 1] ?? 0;
      const k = indices[t + 2] ?? 0;
      // Turn the triangle until its lowest corner is first: the order around it is kept.
      const turned = i <= j && i <= k ? [i, j, k] : j <= i && j <= k ? [j, k, i] : [k, i, j];
      out.push(turned.join(','));
    }
    return out.sort();
  };
  const first = keys(a);
  const second = keys(b);
  return first.every((key, i) => key === second[i]);
}
