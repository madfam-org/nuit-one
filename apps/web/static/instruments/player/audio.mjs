// SPDX-License-Identifier: MIT
// A streaming offline renderer with no Web Audio dependency. Absolute
// oscillator time and per-band excitation state survive every buffer boundary.
import { clamp, locate, mix, randomSequence, TAU } from "./math.mjs";
import { EXCITATION_RATE, gate, phase, pulse, radiation } from "./perform.mjs";
import { intensity } from "./phrasing.mjs";

export function levelAt(voice, m, t) {
	const [a, b, u] = locate(voice.times, t);
	return mix(m.levels[a], m.levels[b], u);
}

export function toneAt(voice, m, t) {
	if (t <= m.delay || t >= voice.c.seconds) return 0;
	return (
		levelAt(voice, m, t) *
		intensity(m, t, voice.c) *
		Math.cos(phase(m, t, voice.c)) *
		gate(t, voice.c) *
		pulse(t, voice.c) *
		radiation(t, voice.c)
	);
}

export function safety(x) {
	return Math.abs(x) < 0.78
		? x
		: Math.sign(x) * (0.78 + 0.207 * Math.tanh((Math.abs(x) - 0.78) / 0.207));
}

function pan(angle) {
	const a = Math.PI * 0.25 * (1 + clamp(angle, -1, 1));
	return [Math.cos(a), Math.sin(a)];
}

const QUANTUM = 128;
const SILENCE = 2e-10;

function oscillate(m, c, left, right, a, b, start, end, offset) {
	const { wave: w, pl, pr } = m;
	// The antenna is steepest close to the rod. During a sweep evaluate
	// each sample at its own time, including the changing mixer response.
	if (
		c.phrase?.field &&
		w.vibrato &&
		start / c.rate < c.phrase.field.ms / 1000
	) {
		const step = (b - a) / (end - start);
		for (let i = start; i < end; i++) {
			const t = i / c.rate;
			const v =
				(a + (i - start) * step) *
				intensity(w, t, c) *
				Math.cos(phase(w, t, c));
			left[offset + i - start] += pl * v;
			right[offset + i - start] += pr * v;
		}
		return;
	}
	if (c.phrase && w.vibrato) {
		a *= intensity(w, start / c.rate, c);
		b *= intensity(w, end / c.rate, c);
	}
	const n = end - start;
	const step = (b - a) / n;
	const floor = Math.max(start, Math.ceil(w.delay * c.rate));
	const moving = w.glide || (w.vibrato && c.phrase);
	// Chords of the exact phase integral. Shorten the chord on steep glides.
	const block = moving
		? w.glide && floor < c.rate * (w.delay + w.relax * 4)
			? 12
			: 48
		: QUANTUM;
	let t = floor,
		p = phase(w, t / c.rate, c);
	while (t < end) {
		const count = Math.min(block, end - t);
		const next = moving
			? phase(w, (t + count) / c.rate, c)
			: p + (TAU * count * w.hz) / c.rate;
		const delta = (next - p) / count;
		const sine = Math.sin(delta),
			cosine = Math.cos(delta);
		let re = Math.cos(p),
			im = Math.sin(p);
		let gain = a + step * (t - start);
		let k = offset + t - start;
		const until = k + count;
		for (; k < until; k++, gain += step) {
			const v = gain * re;
			left[k] += pl * v;
			right[k] += pr * v;
			const temp = re * cosine - im * sine;
			im = im * cosine + re * sine;
			re = temp;
		}
		t += count;
		p = next;
	}
}

function filter(state, left, right, lo, hi, offset, count) {
	const { band, pl, pr } = state;
	const { normal, b, c } = band;
	let { r, u, v, x, y } = state;
	const step = (hi - lo) / count;
	const stop = offset + count;
	for (let i = offset; i < stop; i++, lo += step) {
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
	state.r = r;
	state.u = u;
	state.v = v;
	state.x = x;
	state.y = y;
}

// Preserve one continuous realisation of the diffuse field above 48 kHz.
// The oscillator bank, dynamics and pressure remain at the requested rate.
// A 160-tap Blackman-Harris lowpass rolls off above the modelled band.
const INTERMEDIATE_RATE = 2 * EXCITATION_RATE;
const HALF = 80;

const SHORT = 10;
const STEPS = 1024;
const kernels = [];

function kernel(half, fraction, cutoff) {
	const values = new Float64Array(2 * half);
	let sum = 0;
	for (let j = 0; j < values.length; j++) {
		const x = j - half + 1 - fraction;
		const a = (Math.PI * x) / half;
		const w =
			0.35875 +
			0.48829 * Math.cos(a) +
			0.14128 * Math.cos(2 * a) +
			0.01168 * Math.cos(3 * a);
		const sinc =
			x === 0 ? cutoff : Math.sin(Math.PI * cutoff * x) / (Math.PI * x);
		values[j] = w * sinc;
		sum += values[j];
	}
	for (let j = 0; j < values.length; j++) values[j] /= sum;
	return values;
}
const even = kernel(HALF, 0, 0.95);
const odd = kernel(HALF, 0.5, 0.95);

// An initial twofold interpolation leaves the second stage a wide guard
// band. The two symmetric kernels share inputs on either side of the centre.
function interpolateTwice(src, dst, count) {
	for (let i = 0; i < count; i++) {
		const mid = src[i + HALF - 1];
		let a = mid * even[HALF - 1],
			b = (mid + src[i + HALF]) * odd[HALF - 1];
		for (let k = 0; k < HALF - 1; k++) {
			const v = src[i + k],
				q = i + 2 * HALF - 1 - k;
			a += (v + src[q - 1]) * even[k];
			b += (v + src[q]) * odd[k];
		}
		dst[2 * i] = a;
		dst[2 * i + 1] = b;
	}
}
function coefficients(bin) {
	return (kernels[bin] ??= kernel(SHORT, bin / STEPS, 1));
}

// Each block reads at most QUANTUM source samples plus one filter
// margin on each side. Carry that margin across blocks, including the
// deterministic lookahead, so every filter state advances only once.
class Diffuse {
	constructor(filters) {
		this.filters = filters;
		this.left = new Float64Array(QUANTUM + 2 * HALF + SHORT + 4);
		this.right = new Float64Array(QUANTUM + 2 * HALF + SHORT + 4);
		this.l2 = new Float64Array(2 * (QUANTUM + SHORT + 4));
		this.r2 = new Float64Array(this.l2.length);
		this.first = 1 - HALF - SHORT;
		this.next = 0;
		this.interval = 0;
	}
	mixInto({ c, times }, left, right, first, last) {
		if (last <= first) return;
		const { rate } = c;
		const edge = rate === INTERMEDIATE_RATE ? 0 : SHORT;
		const begin = Math.floor(
			(Math.floor((first * INTERMEDIATE_RATE) / rate) - edge) / 2,
		);
		const finish =
			Math.floor(
				(Math.floor(((last - 1) * INTERMEDIATE_RATE) / rate) + edge) / 2,
			) + 1;
		const lo = begin + 1 - HALF,
			hi = finish + HALF;
		const moved = lo - this.first;
		const l = this.left,
			r = this.right;
		l.copyWithin(0, moved);
		r.copyWithin(0, moved);
		l.fill(0, l.length - moved);
		r.fill(0, r.length - moved);
		this.first = lo;
		// The finite kernel needs a short lookahead from the deterministic source.
		// Negative time and the samples past the physical release are zero.
		const stop = Math.min(
			hi,
			Math.ceil(Math.min(c.seconds, c.end + 2.3 * c.release) * EXCITATION_RATE),
		);
		let i = this.interval;
		while (this.next < stop) {
			const start = this.next;
			while (i < times.length - 2 && start >= times[i + 1] * EXCITATION_RATE)
				i++;
			const from = times[i] * EXCITATION_RATE;
			const to = times[i + 1] * EXCITATION_RATE;
			const end = i === times.length - 2 ? stop : Math.min(stop, Math.ceil(to));
			const x = (start - from) / (to - from),
				y = (end - from) / (to - from);
			for (const f of this.filters) {
				const a = f.band.levels[i],
					b = f.band.levels[i + 1];
				filter(f, l, r, mix(a, b, x), mix(a, b, y), start - lo, end - start);
			}
			this.next = end;
		}
		this.interval = i;
		const { l2, r2 } = this;
		interpolateTwice(l, l2, finish - begin);
		interpolateTwice(r, r2, finish - begin);
		for (let j = first; j < last; j++) {
			// Integer time makes chunked and complete renders agree, including
			// rates that are not an integer multiple of the reference clock.
			const pos = j * INTERMEDIATE_RATE;
			const centre = Math.floor(pos / rate);
			const at = centre - 2 * begin;
			const rem = pos - centre * rate;
			if (!rem) {
				left[j - first] += l2[at];
				right[j - first] += r2[at];
				continue;
			}
			const start = at + 1 - SHORT;
			const step = (rem * STEPS) / rate;
			const index = Math.floor(step),
				frac = step - index;
			const a = coefficients(index);
			let x = 0,
				y = 0;
			if (frac === 0) {
				for (let k = 0; k < a.length; k++) {
					x += l2[start + k] * a[k];
					y += r2[start + k] * a[k];
				}
			} else {
				const b = coefficients(index + 1);
				for (let k = 0; k < a.length; k++) {
					const coeff = a[k] + (b[k] - a[k]) * frac;
					x += l2[start + k] * coeff;
					y += r2[start + k] * coeff;
				}
			}
			left[j - first] += x;
			right[j - first] += y;
		}
	}
}

export class Renderer {
	constructor(voice) {
		this.voice = voice;
		this.generated = 0;
		this.cursor = 0;
		this.interval = 0;
		this.left = new Float64Array(QUANTUM);
		this.right = new Float64Array(QUANTUM);
		this.modes = voice.waves.map((wave) => {
			const [pl, pr] = pan(wave.pan);
			return { wave, pl, pr };
		});
		this.noise = voice.texture.map((band) => {
			const [pl, pr] = pan(
				voice.system.pan * 0.74 + 0.19 * Math.sin(band.index * 79),
			);
			return { band, pl, pr, r: band.seed, u: 0, v: 0, x: 0, y: 0 };
		});
		this.diffuse = null;
		if (voice.c.rate > EXCITATION_RATE && this.noise.length) {
			this.diffuse = new Diffuse(this.noise);
			this.noise = [];
		}
	}
	get remaining() {
		return this.voice.c.frames - this.cursor;
	}

	block() {
		const {
			voice: { times, c },
			left,
			right,
		} = this;
		const { rate } = c;
		const first = this.generated;
		const last = Math.min(first + QUANTUM, c.frames);
		left.fill(0);
		right.fill(0);
		const lastSample = Math.min(
			last,
			Math.ceil((c.end + 2.3 * c.release) * rate),
		);
		let i = this.interval;
		for (let start = first; start < lastSample; ) {
			while (i < times.length - 2 && start >= times[i + 1] * rate) i++;
			const from = times[i] * rate;
			const width = times[i + 1] * rate - from;
			const end = Math.min(lastSample, Math.ceil(times[i + 1] * rate));
			const x = (start - from) / width,
				y = (end - from) / width,
				offset = start - first;
			for (const m of this.modes) {
				const lev = m.wave.levels,
					a = lev[i],
					b = lev[i + 1];
				if (a + b < SILENCE || end <= rate * m.wave.delay) continue;
				oscillate(
					m,
					c,
					left,
					right,
					mix(a, b, x),
					mix(a, b, y),
					start,
					end,
					offset,
				);
			}
			for (const r of this.noise) {
				const lev = r.band.levels,
					a = lev[i],
					b = lev[i + 1];
				filter(r, left, right, mix(a, b, x), mix(a, b, y), offset, end - start);
			}
			start = end;
		}
		this.interval = i;
		this.diffuse?.mixInto(this.voice, left, right, first, lastSample);
		for (let k = 0; k < last - first; k++) {
			const t = (first + k) / rate;
			const gain = pulse(t, c) * gate(t, c) * radiation(t, c);
			left[k] = safety(left[k] * gain);
			right[k] = safety(right[k] * gain);
		}
		this.generated = last;
	}

	// Output always starts at the next sample, independently of the caller's
	// read size. Reading beyond the release returns two empty arrays.
	read(count) {
		if (!Number.isSafeInteger(count) || count < 0)
			throw new RangeError("Invalid frame count");
		const length = Math.min(count, this.remaining);
		const a = new Float32Array(length),
			b = new Float32Array(length);
		let filled = 0;
		while (filled < length) {
			if (this.cursor === this.generated) this.block();
			const lo = this.cursor % QUANTUM;
			const n = Math.min(this.generated - this.cursor, length - filled);
			a.set(this.left.subarray(lo, lo + n), filled);
			b.set(this.right.subarray(lo, lo + n), filled);
			this.cursor += n;
			filled += n;
		}
		return [a, b];
	}
}

export function render(voice) {
	return new Renderer(voice).read(voice.c.frames);
}

// 24-bit stereo PCM. Each lane receives separate, deterministic triangular
// dither at one quantisation step. Leave exact zeros silent.
export function wav(channels, rate, seed = 314159) {
	if (
		!Number.isInteger(rate) ||
		rate < 8000 ||
		rate > 192000 ||
		!Array.isArray(channels) ||
		![1, 2].includes(channels.length) ||
		!channels[0].length ||
		channels[0].length > rate * 600 ||
		channels.some((ch) => ch.length !== channels[0].length)
	)
		throw new Error("Invalid PCM");
	const width = 3 * channels.length;
	const size = width * channels[0].length;
	const result = new Uint8Array(44 + size);
	const view = new DataView(result.buffer);
	const text = (pos, value) => {
		for (let i = 0; i < value.length; i++)
			result[pos + i] = value.charCodeAt(i);
	};
	text(0, "RIFF");
	view.setUint32(4, size + 36, true);
	text(8, "WAVEfmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, channels.length, true);
	view.setUint32(24, rate, true);
	view.setUint32(28, width * rate, true);
	view.setUint16(32, width, true);
	view.setUint16(34, 24, true);
	text(36, "data");
	view.setUint32(40, size, true);
	const random = randomSequence(seed);
	let p = 44;
	for (let i = 0; i < channels[0].length; i++)
		for (const ch of channels) {
			const x = ch[i];
			if (!Number.isFinite(x)) throw new Error("Invalid sample");
			const v =
				x === 0
					? 0
					: clamp(
							Math.round(x * 8388608 + random() - random()),
							-8388608,
							8388607,
						);
			result[p++] = v;
			result[p++] = v >> 8;
			result[p++] = v >> 16;
		}
	return result;
}
