// SPDX-License-Identifier: MIT
// Non-periodic contact and air movement. Each band uses an independent
// excitation and an energy-normalized digital bandpass. No recorded signal.
import { clamp, EPS, mix, ramp, square, TAU } from "./math.mjs";

// These nine fits passed both the grouped development check and the
// reserved replay. New instruments keep their original balance of noise
// until their own observations support this correction.
const coherentFits = new Set([
	"bassoon",
	"classical-guitar",
	"electric-guitar",
	"flute",
	"horn",
	"recorder",
	"saxophone",
	"trombone",
	"tuba",
]);

function bell(f, centre, octaves) {
	return Math.exp(-0.5 * square(Math.log2(f / centre) / octaves));
}

export function noiseBands(frequencies, rate, limit, count, seed) {
	const result = [];
	for (const [index, hz] of frequencies.entries()) {
		if (hz > Math.min(limit, 0.45 * rate)) continue;
		const omega = (TAU * hz) / rate;
		const alpha = (Math.sin(omega) * 0.5) / 6.72;
		// H(z) = a (1-z^-2) / (1 - b z^-1 - c z^-2)
		// ||h||_2^2 = alpha / (1+alpha) for unit passband gain.
		const a = alpha / (1 + alpha);
		result.push({
			hz,
			index,
			b: (2 * Math.cos(omega)) / (1 + alpha),
			c: (alpha - 1) / (1 + alpha),
			normal: Math.sqrt(3 * a),
			seed: seed ^ Math.imul(0x49a781a7, index + 19) || 139,
			levels: new Float64Array(count),
			peak: 0,
		});
	}
	return result;
}

function texture(design, hz, t) {
	const { kind, system: s, contact, net, port, c, sustain } = design;
	const v = c.velocity;
	const hard = c.hardness;
	const transient = Math.exp(-t / (0.005 + 0.009 * (1 - hard)));
	const long = Math.exp(-t / 0.068);
	const energy = net.actuator.texture * c.texture;
	const fall = bell(hz, 1500 + 4800 * hard, 1.05);
	if (kind === "wire") {
		if (sustain) {
			const bowPoint = Math.min(contact, 1 - contact);
			const scrape = bell(
				hz,
				1600 + (0.4 * s.hz) / Math.max(0.028, bowPoint),
				1.36,
			);
			return energy * scrape * (0.51 + 0.72 * long + 0.32 * (1 - v));
		}
		const hammer = s.motion.hammer !== undefined;
		const buzz = s.law === "curved" || s.motion.action === "sawari";
		const scrape = buzz ? 0.88 * long + 0.16 * Math.exp(-t / 0.38) : 0;
		const wood = bell(hz, hammer ? 365 : 670, 0.92);
		return (
			energy *
			((0.78 * transient + 0.21 * long + scrape) * fall +
				(0.35 * long + 0.66 * transient) * wood)
		);
	}
	if (kind === "reed" || kind === "wind") {
		const whistle = s.law === "jet" || s.law === "vessel";
		const air = bell(hz, whistle ? 3460 : 2170, 1.3);
		const turbulence = bell(hz, s.attributes.corner_hz ?? 1650, 0.61);
		if (!sustain) return energy * (0.71 * transient + 0.26 * long) * fall;
		return (
			energy *
			(0.5 * air + 0.22 * turbulence) *
			(1.3 * long + 0.46 + 0.18 * (1 - v))
		);
	}
	if (kind === "bar")
		return (
			energy *
			(0.84 * transient + 0.091 * long) *
			bell(hz, 1850 + 2200 * hard, 1.33)
		);
	if (kind === "film") {
		const snare = s.colour === "snare";
		const kick = s.colour === "kick";
		const rattle = snare
			? 5.7 * (0.8 + 0.32 * v) * bell(hz, 5100, 1.46) * ramp(t / 0.0016)
			: 0;
		const shaker = net.origin.slug === "tambourine" ? 2.7 * fall : 0;
		return (
			energy *
			((kick ? 0.93 : 1.72) * (transient + 0.36 * long) * fall +
				rattle +
				shaker)
		);
	}
	if (kind === "metal") {
		const cloud =
			s.colour === "bell"
				? 0.047
				: s.colour === "gong"
					? 0.26
					: port.controls.pedal
						? 1.98
						: 2.72;
		const onset = s.colour === "gong" ? 0.065 : 0.008;
		const bright = bell(hz, 5100 + 1700 * hard, 1.45);
		return energy * (0.86 * transient + cloud * 6.8 * ramp(t / onset)) * bright;
	}
	return energy * 0.34 * fall;
}

export function populate(bands, t, frame, info, voice, attack) {
	if (!info.level || !bands.length) return;
	const { fit, kind, system, c } = voice;
	const pitch = system.hz * c.ratio;
	// On a tuned bar the fitted bands pool neighbouring pitches. Their
	// spread around the first mode is mostly periodic energy. Keep the
	// broadband strike, then let the solved bar and air column ring.
	const hit = kind === "bar" ? Math.exp(-t / (9 * attack)) : 1;
	const early = Math.exp(-t / 0.023);
	const calibrated = fit && coherentFits.has(voice.net.origin?.slug);
	// Limit the incoherent part of a narrow harmonic signal. Leakage from
	// the edges of a time window is not another independent noise source.
	const sprayed = kind === "metal" && !["bell", "gong"].includes(system.colour);
	const snare = system.colour === "snare" || system.colour === "hat";
	const scatter = sprayed
		? 0.75
		: snare
			? 0.58
			: kind === "film"
				? 0.097
				: kind === "bar"
					? 0.043
					: 0.065;
	const floor =
		kind === "film" || kind === "metal" ? 60 : clamp(0.48 * pitch, 90, 1040);
	let total = 0;
	for (const b of bands) {
		const f = b.hz,
			j = b.index;
		const native = texture(voice, f, t) * info.level;
		const highPass = ramp(f / floor);
		let value = native;
		if (info.target && fit) {
			const { coherent, band, contour } = info.target;
			const diffuse = clamp(1 - square(coherent));
			const residual = Math.sqrt(Math.max(0, square(band[j]) - info.bands[j]));
			const share = fit.event
				? scatter
				: clamp(0.185 + 0.44 * early + 0.26 * diffuse, 0.1, 0.8);
			const gap =
				((residual * 0.71 + 0.29 * band[j]) * info.level) /
				Math.max(0.0001, contour);
			if (Number.isFinite(gap)) {
				// Keep an air jet or bow scrape, but respect a measured high
				// frequency roll-off even in bands containing no oscillators.
				const ceiling =
					((band[j] * info.level) / Math.max(0.0001, contour)) *
					(0.28 + 0.18 * early) *
					c.texture;
				const floor = clamp(ceiling / (native + EPS), 0.025, 1);
				const limited = native * floor ** fit.amount;
				// Give the upper modes their full diffuse field. Only the
				// empirical noise residual changes, never the contact or modes.
				// A nearby pitch can put periodic energy between the current
				// harmonics. Keep the whole onset. As it settles, scale only
				// the fitted residual by the incoherent amplitude fraction.
				let weight = 1;
				if (kind === "bar") {
					weight = mix(0.1 + 0.9 * ramp(Math.log2(f / pitch) - 0.5), 1, hit);
				} else if (calibrated) {
					weight = mix(Math.sqrt(diffuse), 1, early);
				}
				value = Math.hypot(limited, gap * fit.amount * share * c.texture * weight);
			}
		}
		value *= highPass * ramp((voice.c.limit - f) / (voice.c.limit * 0.16));
		if (!Number.isFinite(value)) throw new Error("Invalid excitation gain");
		b.levels[frame] = value;
		total += value * value;
	}
	const ceiling =
		(sprayed ? 0.98 : snare ? 0.84 : mix(0.21, 0.49, early)) * info.level;
	const trim = clamp(ceiling / Math.sqrt(total + EPS));
	for (const b of bands) {
		b.levels[frame] *= trim;
		b.peak = Math.max(b.peak, b.levels[frame]);
	}
}
