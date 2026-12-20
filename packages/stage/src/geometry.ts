/**
 * Two operations on the pack's own meshes, as plain arrays, so that the stage draws the commons'
 * geometry and none of its own.
 *
 * - A string in a pack is a cylinder with vertices at its two ends only. To bend it in a shader it
 *   needs vertices along its length: `sliceAlongAxis` cuts the pack's triangles, and adds no shape.
 * - Frets are bars that differ only in length. `fitAxisScale` proves that one fret's vertices are
 *   another's stretched along its axes, and `sameSurface` that their triangles cover the same
 *   surface, so that such frets can be drawn as instances of one.
 */

export interface MeshArrays {
  /** x, y, z per vertex. */
  readonly positions: Float32Array;
  /** x, y, z per vertex, when the mesh has normals. */
  readonly normals?: Float32Array;
  /** Three vertex numbers per triangle. */
  readonly indices: Uint32Array;
}

/** A mesh cut into more pieces than this would be a mistake in the caller, not a string. */
const MAX_PIECES = 4096;

/**
 * Cuts a mesh into `pieces` slices of equal length along `axis`, by planes across it. Every
 * triangle is cut where the planes cross it, and nowhere else: a triangle that runs the whole length
 * becomes a strip of about two triangles a slice. The surface is unchanged: every new vertex lies on
 * an edge of the mesh it was given. Two triangles that share an edge are cut at the same points, so
 * the result has no gaps.
 */
export function sliceAlongAxis(mesh: MeshArrays, axis: 0 | 1 | 2, pieces: number): MeshArrays {
  if (!Number.isInteger(pieces) || pieces < 1 || pieces > MAX_PIECES) {
    throw new RangeError(`pieces must be a whole number from 1 to ${MAX_PIECES}`);
  }
  const positions = Array.from(mesh.positions);
  const normals = mesh.normals ? Array.from(mesh.normals) : null;
  const { min, max } = bounds(mesh.positions);
  const start = min[axis];
  const step = (max[axis] - start) / pieces;
  if (!(step > 0)) return mesh;

  const along = (vertex: number): number => positions[vertex * 3 + axis] ?? 0;
  const cuts = new Map<string, number>();

  /** The vertex where the edge from `a` to `b` crosses plane `k`, made once for both triangles on that edge. */
  const cutVertex = (a: number, b: number, k: number, plane: number): number => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = `${lo},${hi},${k}`;
    const known = cuts.get(key);
    if (known !== undefined) return known;
    const t = (plane - along(lo)) / (along(hi) - along(lo));
    const created = positions.length / 3;
    for (let c = 0; c < 3; c += 1) {
      const from = positions[lo * 3 + c] ?? 0;
      positions.push(c === axis ? plane : from + ((positions[hi * 3 + c] ?? 0) - from) * t);
    }
    if (normals) {
      const n = [0, 1, 2].map((c) => {
        const from = normals[lo * 3 + c] ?? 0;
        return from + ((normals[hi * 3 + c] ?? 0) - from) * t;
      });
      const length = Math.hypot(n[0] ?? 0, n[1] ?? 0, n[2] ?? 0) || 1;
      for (const component of n) normals.push(component / length);
    }
    cuts.set(key, created);
    return created;
  };

  const indices: number[] = [];
  /** A convex polygon, as a fan of triangles that keep its winding. */
  const emit = (polygon: readonly number[]): void => {
    const first = polygon[0];
    if (first === undefined) return;
    for (let i = 1; i + 1 < polygon.length; i += 1) {
      const second = polygon[i];
      const third = polygon[i + 1];
      if (second === undefined || third === undefined) continue;
      if (first !== second && second !== third && third !== first) indices.push(first, second, third);
    }
  };

  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    let rest: number[] = [mesh.indices[t] ?? 0, mesh.indices[t + 1] ?? 0, mesh.indices[t + 2] ?? 0];
    const low = Math.min(...rest.map(along));
    const high = Math.max(...rest.map(along));
    // The planes strictly inside the triangle's span, nearest the start first.
    const firstPlane = Math.max(1, Math.floor((low - start) / step) + 1);
    for (let k = firstPlane; k < pieces; k += 1) {
      const plane = start + k * step;
      if (plane >= high) break;
      if (plane <= low) continue;
      const below: number[] = [];
      const above: number[] = [];
      rest.forEach((vertex, i) => {
        const next = rest[(i + 1) % rest.length] ?? vertex;
        const here = along(vertex);
        const there = along(next);
        if (here <= plane) below.push(vertex);
        if (here >= plane) above.push(vertex);
        if ((here < plane && there > plane) || (here > plane && there < plane)) {
          const cut = cutVertex(vertex, next, k, plane);
          below.push(cut);
          above.push(cut);
        }
      });
      emit(below);
      rest = above;
    }
    emit(rest);
  }

  return {
    positions: Float32Array.from(positions),
    ...(normals ? { normals: Float32Array.from(normals) } : {}),
    indices: Uint32Array.from(indices),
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

function triangleKeys(indices: ArrayLike<number>): Map<string, number> {
  const keys = new Map<string, number>();
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const i = indices[t] ?? 0;
    const j = indices[t + 1] ?? 0;
    const k = indices[t + 2] ?? 0;
    // Turn the triangle until its lowest corner is first: the order around it is kept.
    const key = (i <= j && i <= k ? [i, j, k] : j <= i && j <= k ? [j, k, i] : [k, i, j]).join(',');
    keys.set(key, (keys.get(key) ?? 0) + 1);
  }
  return keys;
}

/** Two normals are one direction when their components agree within this. */
const FLAT_NORMAL = 0.02;
/** A triangle lies in the face its normals say when the two directions agree this well. */
const FACING = 0.999;

/**
 * True when two triangle lists over the same vertices cover the same surface.
 *
 * They do when they are the same triangles, in any order. They also do when they differ only inside
 * flat faces: a mesher may cut a flat quad along either diagonal, and the face is the same. So every
 * triangle that only one list has must lie in a flat face (its three normals are one direction, and
 * the triangle faces that way), and in every such face the triangles that only one list has must
 * have the same outline as the ones only the other has. Triangles in one plane, facing one way, with
 * one outline cover one region. Anything else, such as a curved patch cut another way or another
 * connectivity, is a different surface.
 */
export function sameSurface(
  positions: ArrayLike<number>,
  normals: ArrayLike<number> | undefined,
  first: ArrayLike<number>,
  second: ArrayLike<number>,
): boolean {
  if (first.length !== second.length || first.length % 3 !== 0) return false;
  const a = triangleKeys(first);
  const b = triangleKeys(second);
  const onlyA: string[] = [];
  const onlyB: string[] = [];
  for (const [key, count] of a) for (let n = b.get(key) ?? 0; n < count; n += 1) onlyA.push(key);
  for (const [key, count] of b) for (let n = a.get(key) ?? 0; n < count; n += 1) onlyB.push(key);
  if (onlyA.length === 0 && onlyB.length === 0) return true;
  if (!normals) return false;

  const point = (vertex: number, of: ArrayLike<number>): [number, number, number] => [
    of[vertex * 3] ?? 0,
    of[vertex * 3 + 1] ?? 0,
    of[vertex * 3 + 2] ?? 0,
  ];
  /**
   * The outline of these triangles in each flat face: every edge, with the direction it is walked
   * in, less the edges two triangles walk in opposite directions. Null when a triangle is not flat.
   */
  const outlineByFace = (keys: readonly string[]): Map<string, Map<string, number>> | null => {
    const faces = new Map<string, Map<string, number>>();
    for (const key of keys) {
      const [i, j, k] = key.split(',').map(Number) as [number, number, number];
      const n = point(i, normals);
      for (const other of [point(j, normals), point(k, normals)]) {
        if (other.some((value, c) => Math.abs(value - (n[c] ?? 0)) > FLAT_NORMAL)) return null;
      }
      const p = point(i, positions);
      const q = point(j, positions);
      const r = point(k, positions);
      const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]] as const;
      const v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]] as const;
      const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
      const doubled = Math.hypot(cross[0], cross[1], cross[2]);
      const unit = Math.hypot(n[0], n[1], n[2]) || 1;
      const facing = (cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2]) / unit;
      if (!(doubled > 0) || facing < FACING * doubled) return null;
      // The plane: its direction, and how far it is from the origin along that direction.
      const offset = (p[0] * n[0] + p[1] * n[1] + p[2] * n[2]) / unit;
      const face = [...n.map((value) => Math.round((value / unit) * 50)), Math.round(offset)].join(',');
      const outline = faces.get(face) ?? new Map<string, number>();
      faces.set(face, outline);
      for (const [from, to] of [
        [i, j],
        [j, k],
        [k, i],
      ] as const) {
        const edge = `${Math.min(from, to)},${Math.max(from, to)}`;
        const walked = (outline.get(edge) ?? 0) + (from < to ? 1 : -1);
        if (walked === 0) outline.delete(edge);
        else outline.set(edge, walked);
      }
    }
    return faces;
  };
  const outlineA = outlineByFace(onlyA);
  const outlineB = outlineByFace(onlyB);
  if (!outlineA || !outlineB || outlineA.size !== outlineB.size) return false;
  for (const [face, outline] of outlineA) {
    const other = outlineB.get(face);
    if (!other || other.size !== outline.size) return false;
    for (const [edge, walked] of outline) if (other.get(edge) !== walked) return false;
  }
  return true;
}
