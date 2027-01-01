// SPDX-License-Identifier: MIT
// A smooth, bounded correction to the levels of existing emitters. No new
// partials, delays, phases, excitation samples or mechanical mode shapes.
import { clamp, locate, mix, square } from "../player/math.mjs";

const moments = [0.006, 0.052, 0.29];

function colour(source, body, voice) {
	const x = clamp(
		(Math.log(source.hz / 32.7) * 15) / Math.log(19340 / 32.7),
		0,
		15,
	);
	const i = Math.min(14, Math.floor(x));
	return body.map((row) => {
		const q = mix(row[i], row[i + 1], x - i);
		// Quarter dB units. Cap the raw colour coefficients on the first
		// three harmonics at ±1.5 dB before common power and decay scaling.
		if (voice.fit.event) return q;
		if (source.match && source.match < 4) return clamp(q, -6, 6);
		if (source.hz < voice.f0 * 0.91) return Math.min(0, q);
		return q;
	});
}

// Normalize oscillators and diffuse bands independently. Changing a
// mallet's noise must leave the partial amplitudes and energies intact.
function balanceGroup(voice, sources, profile) {
	if (!sources.length) return;
	const { times, fit } = voice;
	const { body, gain } = profile;
	const spectra = sources.map((m) => colour(m, body, voice));
	const contour = new Float64Array(times.length);
	const levelTimes = fit.times.slice(0, gain.length);
	const exponent = (fit.amount * Math.LN10) / 80;
	let oldPeak = 0,
		newPeak = 0;
	for (let k = 0; k < times.length; k++) {
		const t = times[k];
		const [a, b, u] = locate(moments, t);
		const [l, r, f] = locate(levelTimes, t);
		let original = 0,
			changed = 0;
		for (let j = 0; j < sources.length; j++) {
			const m = sources[j],
				curve = spectra[j];
			// Within a group all sources have the same power factor.
			// It cancels out of both ratios.
			const power = square(m.levels[k]);
			const scale = Math.exp(exponent * mix(curve[a], curve[b], u));
			m.levels[k] *= scale;
			original += power;
			changed += power * scale * scale;
		}
		// Separate the decay correction from the spectral correction. Keep
		// the original peak power estimate and the player's effort response.
		const level = Math.exp(exponent * mix(gain[l], gain[r], f));
		contour[k] = (changed > 0 ? Math.sqrt(original / changed) : 1) * level;
		oldPeak = Math.max(oldPeak, original);
		newPeak = Math.max(newPeak, original * level * level);
	}
	const trim = newPeak > 0 ? Math.sqrt(oldPeak / newPeak) : 1;
	for (const m of sources) {
		m.peak = 0;
		for (let k = 0; k < times.length; k++) {
			m.levels[k] *= contour[k] * trim;
			m.peak = Math.max(m.peak, m.levels[k]);
		}
	}
}

export function applyBalance(voice, profile) {
	if (!profile || !voice.fit) return voice;
	balanceGroup(voice, voice.waves, profile);
	balanceGroup(voice, voice.texture, profile);
	voice.balanced = true;
	return voice;
}
