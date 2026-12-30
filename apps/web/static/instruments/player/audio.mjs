// SPDX-License-Identifier: MIT
// A streaming offline renderer with no Web Audio dependency. Absolute
// oscillator time and per-band excitation state survive every buffer boundary.
import { clamp, locate, mix, randomSequence, TAU } from "./math.mjs";
import { gate, phase, pulse, radiation } from "./perform.mjs";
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
