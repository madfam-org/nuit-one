// SPDX-License-Identifier: MIT
// Calibrate a physical response in dB. Values with no support fall back to
// the solved resonance. No periodic signal, phase or contact location comes
// from the measurements.
import { clamp, EPS, fromDb, locate, mix, square } from "./math.mjs";

function weights(g, note, velocity) {
	const [a, b, u] = locate(g.notes, note);
	const [i, j, v] = locate(g.touch, velocity);
	const n = g.touch.length;
	return [
		[g.anchors[a * n + i], (1 - u) * (1 - v)],
		[g.anchors[a * n + j], (1 - u) * v],
		[g.anchors[b * n + i], u * (1 - v)],
		[g.anchors[b * n + j], u * v],
	].filter((pair) => pair[1] > 0);
}

const amplitude = (c) => fromDb(-0.5 * c);

function reduce(selection, accessor) {
	let sum = 0,
		total = 0;
	for (const [anchor, weight] of selection) {
		const value = accessor(anchor);
		if (value === 255 || value === undefined) continue;
		sum += value * weight;
		total += weight;
	}
	return total < 0.025 ? NaN : sum / total;
}

function interpolate(x, y, u) {
	if (!Number.isFinite(x)) return y;
	if (!Number.isFinite(y)) return x;
	return mix(x, y, u);
}

export function response(data, tag, note, effort, strength) {
	if (!data?.gestures || !strength) return null;
	const g =
		data.gestures.find((q) => q.name === tag) ??
		data.gestures.find((q) => q.name === "main");
	if (!g) return null;
	const confidence =
		data.relation === "related"
			? 0.31
			: data.relation === "components"
				? 0.82
				: 1;
	const dist = Math.max(
		g.notes[0] - note,
		note - g.notes[g.notes.length - 1],
		0,
	);
	const event = !g.anchors[0].harmonics.length;
	const carry = event ? 1 : 1 / (1 + square(dist / 9));
	const amount = strength * confidence * carry;
	if (amount < 0.01) return null;
	const input = weights(g, note, effort);
	const times = data.time_ms.map((t) => t * 0.001);
	const frames = data.track_index.map((i) => times[i]);
	const level = times.map((_, i) => reduce(input, (a) => a.level[i]));
	const bands = times.map((_, i) =>
		Float64Array.from(data.bands_hz, (_, k) =>
			reduce(input, (a) => a.bands[i][k]),
		),
	);
	const coherence = frames.map(
		(_, i) => reduce(input, (a) => a.coherence[i]) * 0.01,
	);
	const harmonics = event
		? []
		: frames.map((_, i) =>
				Float64Array.from({ length: 72 }, (_, k) =>
					reduce(input, (a) => a.harmonics[i]?.[k]),
				),
			);
	const centre = Math.max(...level.map(amplitude));
	const band = new Float64Array(data.bands_hz.length);
	const tone = new Float64Array(73);
	function at(t) {
		const [i, j, r] = locate(times, t);
		const contour = amplitude(mix(level[i], level[j], r)) / centre;
		const [a, b, k] = locate(frames, t);
		const coherent = mix(coherence[a], coherence[b], k);
		for (let l = 0; l < band.length; l++) {
			band[l] = amplitude(interpolate(bands[i][l], bands[j][l], r)) / centre;
		}
		if (!event) {
			for (let l = 0; l < 72; l++) {
				tone[l + 1] =
					amplitude(interpolate(harmonics[a][l], harmonics[b][l], k)) / centre;
			}
		}
		return { contour, coherent, band, tone };
	}
	return {
		at,
		event,
		amount,
		count: g.count,
		tag: g.name,
		times,
		frequencies: data.bands_hz,
	};
}

// Energy in the two nearest log frequency bands (same triangular partition
// as in the independent feature extractor).
export function bandPosition(hz, centres) {
	const [i, j, u] = locate(centres, hz);
	if (i === j) return [i, j, u];
	return [i, j, Math.log(hz / centres[i]) / Math.log(centres[j] / centres[i])];
}

function power(waves, frame, bins) {
	bins.fill(0);
	for (const w of waves) {
		const e = 0.5 * square(w.levels[frame]);
		bins[w.lo] += e * (1 - w.frac);
		bins[w.hi] += e * w.frac;
	}
}

function factor(aim, have, amount, cap) {
	if (!Number.isFinite(aim) || have < EPS || !amount) return 1;
	const ratio = clamp(aim / have, 1 / cap, cap);
	return ratio ** amount;
}

export function calibrate(waves, index, fit, t, toneScale, frequencies) {
	const bands = new Float64Array(frequencies.length);
	let sum = 0;
	for (const w of waves) sum += 0.5 * square(w.levels[index]);
	const physical = Math.sqrt(sum);
	if (!fit || physical < EPS) {
		power(waves, index, bands);
		return { bands, physical, level: physical };
	}
	const { amount, event } = fit;
	const target = fit.at(t);
	const { tone, coherent, contour, band } = target;
	const gate = clamp(t / 0.0015);
	const level = physical * factor(contour * gate, physical, amount * 0.9, 92);
	const scale = physical / Math.max(contour, 0.00008);
	const amounts = new Float64Array(73);
	if (!event) {
		for (const w of waves) {
			if (w.match) amounts[w.match] += square(w.levels[index]);
		}
		const blend =
			amount * toneScale * (0.45 + 0.48 * coherent) * clamp(t / 0.006);
		for (let i = 1; i < amounts.length; i++) {
			amounts[i] = factor(tone[i] * scale, Math.sqrt(amounts[i]), blend, 44);
		}
		for (const w of waves) if (w.match) w.levels[index] *= amounts[w.match];
	}
	power(waves, index, bands);
	const correction = new Float64Array(bands.length);
	const influence = amount * (event ? 0.87 : 0.64);
	for (let i = 0; i < bands.length; i++) {
		const left = Math.max(0, i - 1),
			right = Math.min(bands.length - 1, i + 1);
		const have = Math.sqrt(
			0.74 * bands[i] + 0.13 * (bands[left] + bands[right]),
		);
		const targetPower =
			0.74 * square(band[i]) +
			0.13 * (square(band[left]) + square(band[right]));
		const aim = scale * Math.sqrt(targetPower);
		// Preserve contact nulls. Attenuate excessive partials more readily
		// than raising a weak resonance at the edge of a measured band.
		const strength =
			have > aim ? Math.max(influence, amount * 0.86) : influence;
		correction[i] = factor(aim, have, strength, event ? 71 : 40);
	}
	let total = 0;
	for (const w of waves) {
		const ratio = mix(correction[w.lo], correction[w.hi], w.frac);
		const v = w.levels[index] * ratio;
		w.levels[index] = v;
		total += 0.5 * v * v;
	}
	const norm = level / Math.sqrt(Math.max(total, EPS * EPS));
	for (const w of waves) w.levels[index] *= norm;
	power(waves, index, bands);
	return { bands, physical, level, target };
}
