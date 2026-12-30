// SPDX-License-Identifier: MIT
// Units throughout the player are seconds, hertz and radians unless named otherwise.
export const TAU = 2 * Math.PI;
export const LOG60 = Math.log(1000);
export const EPS = 1e-12;
export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const mix = (x, y, a) => x + (y - x) * a;
export const square = (x) => x * x;
export const fromDb = (d) => 10 ** (d * 0.05);
export const toDb = (a) => 20 * Math.log10(Math.max(EPS, a));
export const pitch = (n) => 440 * 2 ** ((n - 69) / 12);
export const cents = (n) => 2 ** (n / 1200);
export const sinc = (t) =>
	Math.abs(t) < 1e-6 ? 1 - (t * t) / 6 : Math.sin(t) / t;
export const ramp = (t) =>
	t <= 0 ? 0 : t >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * t);

export function bounded(label, value, a, b) {
	if (!Number.isFinite(value) || value < a || value > b) {
		throw new RangeError(`${label} must be in [${a}, ${b}]`);
	}
	return value;
}

// Monotone axis with constant extension.
export function locate(axis, value) {
	let a = 0,
		b = axis.length - 1;
	if (value <= axis[0]) return [0, 0, 0];
	if (value >= axis[b]) return [b, b, 0];
	while (b - a > 1) {
		const i = (a + b) >> 1;
		if (value >= axis[i]) a = i;
		else b = i;
	}
	return [a, b, (value - axis[a]) / (axis[b] - axis[a])];
}

export function sample(series, position) {
	const u = clamp(position) * (series.length - 1);
	const i = Math.floor(u);
	return mix(series[i], series[Math.min(i + 1, series.length - 1)], u - i);
}

export function randomSequence(seed) {
	// A reproducible excitation for audio. Separate streams for separate sources.
	let state = seed | 0 || 0x256d39b1;
	return () => {
		state ^= state << 13;
		state ^= state >>> 17;
		state ^= state << 5;
		return (state >>> 0) / 4294967296;
	};
}

export function highCut(f, limit) {
	return ramp((limit - f) / (limit * 0.065));
}

// All periodic contributions are real parts of complex exponentials.
export function mode(source, hz, amp, phase, t60, attack, role = "tone") {
	return {
		source,
		hz,
		amp: Math.abs(amp),
		phase: amp < 0 ? phase + Math.PI : phase,
		life: clamp(t60, 0.002, 180),
		attack: Math.max(0.00006, attack),
		role,
		harmonic: 0,
		delay: 0,
		sustained: false,
		glide: 0,
		relax: 0.07,
		vibrato: 0,
		pan: 0,
		path: -1,
		displacement: 0,
		offset: 0,
	};
}
