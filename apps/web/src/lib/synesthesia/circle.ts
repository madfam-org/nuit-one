// One disc in the viewport. Only the polar coordinates are stationary.
// Re-evaluate the signed modal amplitudes, including every angular order,
// whenever the transport position or the live field changes.
function polar(size: number, samples: number, angle: number) {
  const radius = new Float64Array(size * size);
  const cosine = new Float64Array(size * size);
  for (let j = 0; j < size; j++) {
    const y = 1 - ((j + 0.5) * 2) / size;
    for (let i = 0; i < size; i++) {
      const x = ((i + 0.5) * 2) / size - 1;
      const p = j * size + i;
      const r = Math.hypot(x, y);
      radius[p] = r <= 1 ? r * (samples - 1) : -1;
      cosine[p] = Math.cos(Math.atan2(y, x) - angle);
    }
  }
  return { size, samples, angle, radius, cosine };
}

let grid: ReturnType<typeof polar> | undefined;

/** Evaluate the player's cosine series by Clenshaw recurrence. The solver
 * gives evenly spaced radial samples for each angular mode. */
export function sampleDisc(rows: Float32Array[], angle: number, size: number, fade: number) {
  const samples = rows[0].length;
  if (!grid || grid.size !== size || grid.samples !== samples || grid.angle !== angle) {
    grid = polar(size, samples, angle);
  }
  const { radius, cosine } = grid;
  return (i: number, j: number) => {
    const p = j * size + i;
    const r = radius[p];
    if (r < 0) return null;
    const a = Math.floor(r),
      b = Math.min(a + 1, samples - 1),
      f = r - a;
    const x = cosine[p];
    let prev = 0,
      older = 0;
    for (let k = rows.length - 1; k > 0; k--) {
      const v = rows[k];
      const at = v[a] + (v[b] - v[a]) * f;
      const next = at + 2 * x * prev - older;
      older = prev;
      prev = next;
    }
    const base = rows[0];
    return (base[a] + (base[b] - base[a]) * f + x * prev - older) * fade;
  };
}
