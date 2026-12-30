// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Innovaciones MADFAM S.A.S. de C.V.
// Adapted from the sound commons player/audio.mjs. See static/instruments/LICENSE.txt.
import type { Filter, NativeReader, Player, Voice, Wave } from './contract.js';

export function fixedWires(voice: Voice) {
  return (
    voice.kind === 'wire' &&
    !voice.c.sustain &&
    voice.c.phrase === null &&
    voice.ids.every((id) => voice.net.systems[id].motion?.kind === 'wire')
  );
}

// Preserve the order of operations of the pinned stochastic biquad, including
// accumulation into double-precision modal pressure before final saturation.
function excite(
  f: Filter,
  left: Float64Array,
  right: Float64Array,
  lo: number,
  hi: number,
  start: number,
  end: number,
) {
  const {
    band: { normal, b, c },
    pl,
    pr,
  } = f;
  let { r, u, v, x, y } = f;
  const step = (hi - lo) / (end - start);
  for (let i = start; i < end; i++, lo += step) {
    r ^= r << 13;
    r ^= r >>> 17;
    r ^= r << 5;
    const white = r / 2147483648;
    const z = normal * (white - y) + b * u + c * v;
    y = x;
    x = white;
    v = u;
    u = z;
    left[i] += z * lo * pl;
    right[i] += z * lo * pr;
  }
  f.r = r;
  f.u = u;
  f.v = v;
  f.x = x;
  f.y = y;
}

function texture(reader: NativeReader, end: number, api: Player) {
  const {
    voice: { times, c },
    left,
    right,
    generated,
  } = reader;
  let i = reader.interval;
  for (let start = generated; start < end; ) {
    while (i < times.length - 2 && start >= times[i + 1] * c.rate) i++;
    const from = times[i] * c.rate;
    const to = times[i + 1] * c.rate;
    const stop = Math.min(end, Math.ceil(to));
    const x = (start - from) / (to - from),
      y = (stop - from) / (to - from);
    for (const state of reader.noise) {
      const levels = state.band.levels;
      const a = levels[i],
        delta = levels[i + 1] - a;
      excite(state, left, right, a + delta * x, a + delta * y, start - generated, stop - generated);
    }
    start = stop;
  }
  reader.interval = i;
  for (let j = 0; j < end - generated; j++) {
    left[j] = api.safety(left[j]);
    right[j] = api.safety(right[j]);
  }
  reader.generated = end;
}

interface Pressure {
  left: Float64Array;
  right: Float64Array;
  filled: number;
  limit: number;
}

/**
 * Cache the beginning of a solved set of wires, before excitation noise.
 * A different solution has a different waves array. Each reader owns its
 * own cursor, noise state, release and output. The online and offline
 * paths use the same native oscillator, time grid and saturation function.
 */
export function wireRenderer(api: Player): Player['Renderer'] {
  const pressure = new WeakMap<Wave[], Pressure>();
  const dry: Filter[] = [];
  return class extends api.Renderer {
    private shared?: Pressure;

    constructor(voice: Voice) {
      super(voice);
      const { c, waves } = voice;
      if (!fixedWires(voice) || c.tremolo || c.rotor) return;
      // Within this interval gate, pulse and radiation are exactly one.
      // End before a short gate or the final fade, even at an odd rate.
      const limit = Math.floor(Math.min(c.end, c.seconds - 0.024, 1.5) * c.rate);
      if (limit < this.left.length) return;
      let cache = pressure.get(waves);
      if (!cache) {
        cache = { left: new Float64Array(limit), right: new Float64Array(limit), limit, filled: 0 };
        pressure.set(waves, cache);
      }
      this.shared = cache;
    }

    block() {
      const cache = this.shared;
      const { left, right, generated, interval } = this;
      const end = generated + left.length;
      if (!cache || end > cache.limit) return super.block();
      if (end <= cache.filled) {
        left.set(cache.left.subarray(generated, end));
        right.set(cache.right.subarray(generated, end));
      } else {
        // Use the original solver for every previously unheard modal block.
        // The native output limiter is the identity below its knee. If it
        // engaged, discard this block and recompute with the full renderer.
        const filters = this.noise;
        this.noise = dry;
        super.block();
        this.noise = filters;
        this.generated = generated;
        this.interval = interval;
        for (let j = 0; j < left.length; j++) {
          if (Math.abs(left[j]) >= 0.78 || Math.abs(right[j]) >= 0.78) {
            cache.limit = generated;
            return super.block();
          }
        }
        cache.left.set(left, generated);
        cache.right.set(right, generated);
        cache.filled = end;
      }
      texture(this, end, api);
    }
  };
}
