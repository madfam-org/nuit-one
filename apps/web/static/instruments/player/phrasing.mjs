// SPDX-License-Identifier: MIT
// A small shared control signal for a sustained gesture. Integrate the rate
// rather than perturbing the phase on each call. All harmonics follow the
// same excursion and a backward seek has no influence on the next frame.
import { clamp, mix, ramp, randomSequence, TAU } from "./math.mjs";

const HZ = 256;
const stoppedBows = new Set([
	"violin",
	"viola",
	"cello",
	"double-bass",
	"morin-khuur",
]);
const airVibrato = {
	flute: 8,
	"pan-flute": 7,
	recorder: 3,
	ocarina: 5,
	oboe: 7,
	bassoon: 5,
	clarinet: 2,
	saxophone: 8,
	trumpet: 4,
	trombone: 3,
	euphonium: 4,
	tuba: 2,
	horn: 3,
	harmonica: 6,
};
export function width(net, source) {
	const k = net.origin.slug;
	if (stoppedBows.has(k)) return source.attributes.stop > 0 ? 19 : 0;
	return airVibrato[k] ?? 0;
}

function walk(noise, seconds) {
	// First-order stationary correlated offsets, sampled on the control clock.
	const a = Math.exp(-1 / (seconds * HZ));
	const b = Math.sqrt(3 * (1 - a * a));
	let last = 0;
	return () => (last = last * a + (2 * noise() - 1) * b);
}

export function phrasing(net, c) {
	if (!c.sustain || !(c.expression || c.vibrato)) return null;
	const noise = randomSequence(c.seed ^ 0x92f68031);
	const k = net.origin.slug;
	const controlled = [
		"bagpipe",
		"reed-organ",
		"pipe-organ",
		"hurdy-gurdy",
	].includes(k);
	const bow = net.family === "bowed",
		circuit = net.family === "electronic";
	const drift = circuit
		? k === "theremin"
			? 1.45
			: 0
		: controlled
			? 0.29
			: bow
				? 2.8
				: net.family === "brass"
					? 2.2
					: 1.83;
	const d = c.expression * drift;
	const dynamic = c.expression * (controlled ? 0.44 : circuit ? 0 : 1);
	const slow = walk(noise, 0.28),
		jet = walk(noise, 0.063),
		grit = walk(noise, 0.009);
	const speed = walk(noise, 0.24),
		pressure = walk(noise, 0.118);
	const duration = Math.ceil(c.seconds * HZ) + 2;
	const phase = new Float64Array(duration);
	const rate = new Float64Array(duration);
	const gain = new Float32Array(duration);
	const edge = new Float32Array(duration);
	let angle = noise() * TAU,
		upper = 0;
	for (let i = 0; i < duration; i++) {
		const t = i / HZ;
		const front = Math.exp(-t / 0.047);
		const a = pressure(),
			b = jet(),
			g = grit(),
			f = slow();
		const onset = circuit
			? 1
			: ramp((t - (bow ? 0.052 : 0.081)) / (bow ? 0.27 : 0.33));
		const swing = onset * Math.sin(angle);
		const wavering =
			(1 + 0.24 * front) * (0.69 * f + 0.26 * b + 0.09 * g) + 0.31 * a;
		const depth = c.vibrato * clamp(1 + 0.095 * dynamic * a, 0.66, 1.24);
		const offset = clamp(d * wavering + depth * swing, -150, 150);
		rate[i] = 2 ** (offset / 1200) - 1;
		upper = Math.max(upper, rate[i]);
		if (i) phase[i] = phase[i - 1] + (rate[i] + rate[i - 1]) / (2 * HZ);
		const effort = 0.044 * a + 0.027 * f + 0.012 * b + 0.029 * swing;
		gain[i] = clamp(1 + dynamic * effort, 0.72, 1.28);
		edge[i] =
			dynamic *
			clamp(
				0.106 * a + 0.074 * b + (0.048 + front * 0.12) * g + 0.078 * swing,
				-0.55,
				0.57,
			);
		angle +=
			((TAU * c.speed) / HZ) *
			clamp(1 + c.expression * 0.039 * speed(), 0.8, 1.2);
	}
	return { phase, rate, gain, edge, upper };
}

// Exact integral of the piecewise linear control, in seconds.
export function excursion(p, t) {
	const at = clamp(t * HZ, 0, p.rate.length - 1.000001),
		j = Math.floor(at);
	const x = at - j;
	return (
		p.phase[j] + (x / HZ) * (p.rate[j] + 0.5 * x * (p.rate[j + 1] - p.rate[j]))
	);
}

export function frequency(w, seconds, c) {
	const u = Math.max(0, seconds - w.delay);
	const p = c.phrase;
	let f = 1;
	if (w.glide) f += w.glide * Math.exp(-u / w.relax);
	if (p && w.vibrato) {
		const at = clamp(u * HZ, 0, p.rate.length - 1.000001),
			j = Math.floor(at);
		f += mix(p.rate[j], p.rate[j + 1], at - j);
	}
	return w.hz * f;
}

export function intensity(w, t, c) {
	if (!c.phrase || !w.vibrato) return 1;
	const { gain, edge } = c.phrase;
	const at = clamp((t - w.delay) * HZ, 0, gain.length - 1.000001),
		j = Math.floor(at),
		u = at - j;
	const sensitivity = clamp(0.25 * Math.log2(Math.max(1, w.harmonic)), 0, 1.38);
	return (
		mix(gain[j], gain[j + 1], u) *
		(1 + sensitivity * mix(edge[j], edge[j + 1], u))
	);
}
