// SPDX-License-Identifier: MIT
// A sampled spatial projection of the same modes as the renderer. The
// quantities deliberately stay separate. None is an absolute pressure or
// a displacement measurement of a built instrument.

import { levelAt } from "./audio.mjs";
import { clamp, mix, sample, square, TAU } from "./math.mjs";
import {
	envelope,
	gate,
	phase,
	pulse,
	radiation,
	sweepAt,
} from "./perform.mjs";
import { intensity } from "./phrasing.mjs";
import { voiceKind } from "./sources.mjs";

export function pitchColour(hz, origin = 32) {
	if (!(hz > 0 && Number.isFinite(hz)))
		throw new Error("Expected a positive frequency");
	const midi = 69 + 12 * Math.log2(hz / 440);
	const note = Math.round(midi);
	const hue = (((origin + 30 * midi) % 360) + 360) % 360;
	return {
		hz,
		hue,
		midi,
		note,
		deviation: 100 * (midi - note),
		periodMs: 1000 / hz,
	};
}

export function trace(channel, centre, span, pixels = 400) {
	// Preserve transients when a long time range collapses to one column.
	// Values beyond a captured buffer are gaps, never invented cycles.
	if (
		!Number.isFinite(centre) ||
		!Number.isFinite(span) ||
		span <= 0 ||
		!Number.isInteger(pixels) ||
		pixels < 2 ||
		pixels > 65536
	)
		throw new RangeError("Invalid trace");
	const mean = new Float32Array(pixels);
	const low = new Float32Array(pixels),
		high = new Float32Array(pixels);
	const valid = new Uint8Array(pixels);
	const left = centre - span * 0.5;
	let max = 0,
		energy = 0,
		count = 0;
	for (let k = 0; k < pixels; k++) {
		const at = left + (k * span) / (pixels - 1);
		const next = Math.min(
			left + span + Number.EPSILON,
			left + ((k + 1) * span) / (pixels - 1),
		);
		if (at < 0 || at > channel.length - 1) continue;
		valid[k] = 1;
		const i = Math.floor(at);
		mean[k] = mix(
			channel[i],
			channel[Math.min(i + 1, channel.length - 1)],
			at - i,
		);
		let a = mean[k],
			b = a;
		for (let j = Math.ceil(at); j < Math.min(channel.length, next); j++) {
			a = Math.min(a, channel[j]);
			b = Math.max(b, channel[j]);
		}
		low[k] = a;
		high[k] = b;
	}
	const first = Math.max(0, Math.ceil(left)),
		stop = Math.min(channel.length, Math.floor(left + span) + 1);
	for (let i = first; i < stop; i++) {
		max = Math.max(max, Math.abs(channel[i]));
		energy += square(channel[i]);
		count++;
	}
	return {
		mean,
		low,
		high,
		valid,
		peak: max,
		rms: count ? Math.sqrt(energy / count) : 0,
		count,
	};
}

function line(kind, size, mm, part) {
	const points = new Float32Array(size);
	return { kind, mm, part, points };
}

function profile(w, sys, view) {
	if (view.kind === "wire") {
		const curve = new Float32Array(view.points.length);
		for (let i = 1; i < curve.length - 1; i++)
			curve[i] = Math.sin(Math.PI * w.harmonic * (1 - i / (curve.length - 1)));
		return curve;
	}
	if (w.path < 0 || w.role === "frame") return null;
	const path = sys.modes[w.path];
	if (path[5]?.length) return Float32Array.from(path[5], (x) => x / 32767);
	if (view.kind === "reed")
		return Float32Array.from(sys.motion.shape, (x) => x / 32767);
	if (view.kind === "strand")
		return Float32Array.from(view.points, (_, i) =>
			Math.sin((Math.PI * path[3] * i) / (view.points.length - 1)),
		);
	return null;
}

function spatial(voice, source) {
	const sys = voice.net.systems[source];
	const a = sys.attributes;
	const kind = voiceKind(sys);
	const waves = voice.waves.filter(
		(m) => m.source === source && m.role !== "body" && m.role !== "frame",
	);
	const n = sys.node;
	let view;
	switch (kind) {
		case "wire": {
			let high = 0;
			for (const m of waves) high = Math.max(high, m.harmonic);
			view = line("wire", clamp(1 + 4 * high, 193, 1537), a.length_mm, n);
			view.ends = [
				sys.motion.start_mm,
				voice.net.structure.contacts[sys.motion.contact].ends_mm[1],
			];
			break;
		}
		case "bar":
			view = line("bar", 161, a.length_mm, n);
			view.rotation = new Float32Array(161);
			view.lateral = new Float32Array(161);
			break;
		case "wind":
			if (sys.motion?.kind === "bore") {
				view = line(
					"bore",
					sys.motion.profile_mm.length,
					sys.motion.profile_mm.at(-1)[0],
					n,
				);
				view.profile = sys.motion.profile_mm;
			} else {
				view = line("cavity", 1, 0, n);
			}
			break;
		case "metal":
			if (sys.law === "snares") {
				view = line("strand", 129, a.span_mm, n);
				break;
			}
			view = line("shell", sys.motion?.profile_mm.length ?? 65, a.length_mm, n);
			view.profile = sys.motion?.profile_mm;
			break;
		case "film":
			view = line(a.load_offset_mm > 0 ? "ray" : "head", 129, a.radius_mm, n);
			break;
		case "reed":
			view = line("reed", sys.motion?.shape?.length ?? 1, a.length_mm ?? 0, n);
			view.profile = sys.motion?.profile_mm;
			break;
		default:
			view = line("voltage", 193, 0, n);
			view.profile =
				sys.motion?.profile_mm ?? voice.net.systems[0].motion?.profile_mm;
	}
	view.source = source;
	view.hz = sys.hz * voice.c.ratio;
	view.quantity =
		kind === "circuit"
			? "voltage"
			: kind === "wind"
				? "pressure"
				: "displacement";
	view.attributes = a;
	const touch = voice.port.controls;
	const paired = sys.node === "bayan_skin" && touch.bass_radius != null;
	view.contact =
		voice.c.contact ??
		(paired ? touch.bass_radius : touch.radius) ??
		a.strike ??
		voice.contact;
	view.angle = paired ? touch.bass_angle_rad : (touch.angle_rad ?? 0);
	const parts = [];
	let norm = 0,
		highest = 0;
	for (const w of waves) {
		if (view.kind === "bore") {
			const j = sys.motion.orders.indexOf(w.harmonic);
			if (j < 0) continue;
			parts.push({ w, pairs: sys.motion.pressure[j] });
		} else if (view.kind === "cavity" || view.kind === "voltage") {
			parts.push({ w });
		} else {
			const curve = profile(w, sys, view);
			if (!curve) continue;
			const target = new Float32Array(view.points.length);
			for (let j = 0; j < target.length; j++)
				target[j] = sample(
					curve,
					target.length === 1 ? 0 : j / (target.length - 1),
				);
			const path = sys.modes[w.path];
			const angular = path?.[4] === 3 ? path[3] : 0;
			parts.push({ w, curve: target, axis: path?.[4] ?? 0, angular });
			highest = Math.max(highest, angular);
		}
		norm += square(w.displacement);
	}
	if (["head", "shell"].includes(view.kind)) {
		// A radial trace along the strike and a full angular expansion.
		view.radial = Array.from(
			{ length: highest + 1 },
			() => new Float32Array(view.points.length),
		);
	}
	view.scale = Math.sqrt(norm) || 1;
	view.modes = parts.length;
	return { view, parts };
}

function fill(span, voice, t, gain) {
	const { view: v, parts } = span;
	v.points.fill(0);
	if (v.rotation) {
		v.rotation.fill(0);
		v.lateral.fill(0);
	}
	if (v.radial) for (const row of v.radial) row.fill(0);
	for (const { w, curve, pairs, axis, angular } of parts) {
		if (t <= w.delay) continue;
		const theta = phase(w, t, voice.c) + w.offset;
		const value =
			(w.displacement *
				envelope(w, t, voice) *
				intensity(w, t, voice.c) *
				gain) /
			v.scale;
		const re = Math.cos(theta) * value;
		if (pairs) {
			const im = Math.sin(theta) * value;
			for (let j = 0; j < v.points.length; j++)
				v.points[j] += (pairs[2 * j] * re - pairs[2 * j + 1] * im) / 127;
		} else if (v.kind === "voltage") {
			// One electrical period ending at the instantaneous phase, not
			// a mechanical mode or an acoustic pressure trace.
			const dq = (TAU * w.hz) / v.hz / (v.points.length - 1);
			for (let j = 0; j < v.points.length; j++)
				v.points[j] += value * Math.cos(theta + (j - v.points.length + 1) * dq);
		} else if (v.kind === "cavity") {
			v.points[0] += re;
		} else {
			const out =
				axis === 2 && v.rotation
					? v.rotation
					: axis === 4 && v.lateral
						? v.lateral
						: v.points;
			for (let j = 0; j < out.length; j++) out[j] += curve[j] * re;
			if (v.radial) {
				const row = v.radial[angular];
				for (let j = 0; j < row.length; j++) row[j] += curve[j] * re;
			}
		}
	}
	return v;
}

export function radial(view, position, angle) {
	if (!view.radial) throw new Error("Expected a circular mode");
	let result = 0;
	for (let order = 0; order < view.radial.length; order++)
		result +=
			sample(view.radial[order], position) *
			Math.cos(order * (angle - view.angle));
	return result;
}

function plate(voice) {
	const surf = voice.net.structure?.surface;
	if (!surf) return null;
	const projection = voice.waves.filter((w) => w.field || w.surface >= 0);
	const power = new Float64Array(surf.order.length);
	for (const w of projection) {
		if (w.field) {
			for (let j = 0; j < power.length; j++)
				power[j] += square(w.field[2 * j]) + square(w.field[2 * j + 1]);
		} else power[w.surface] += square(w.displacement);
	}
	let norm = 0;
	for (let j = 0; j < power.length; j++)
		norm += power[j] * square(surf.scale[j]);
	return {
		projection,
		weights: new Float64Array(power.length),
		view: {
			surface: surf,
			points: new Float32Array(surf.solid.length),
			scale: Math.sqrt(norm) || 1,
		},
	};
}

function board(plate, voice, t, gain) {
	const { view, weights, projection } = plate;
	const grid = view.surface;
	weights.fill(0);
	view.points.fill(0);
	for (const w of projection) {
		if (t <= w.delay) continue;
		const value =
			(envelope(w, t, voice) * intensity(w, t, voice.c) * gain) / view.scale;
		const theta = phase(w, t, voice.c);
		if (w.field) {
			// The field already contains the complex force, including its
			// initial phase. Only the phase advance is shared with pressure.
			const re = Math.cos(theta - w.phase) * value;
			const im = Math.sin(theta - w.phase) * value;
			for (let j = 0; j < weights.length; j++)
				weights[j] += w.field[2 * j] * re - w.field[2 * j + 1] * im;
		} else
			weights[w.surface] += value * w.displacement * Math.cos(theta + w.offset);
	}
	for (let i = 0; i < weights.length; i++) {
		const k = (weights[i] * grid.scale[i]) / 32767;
		const shape = grid.shapes[i];
		for (let j = 0; j < shape.length; j++)
			if (grid.solid[j]) view.points[j] += shape[j] * k;
	}
	return view;
}

// Allocate arrays once, then reuse them for every frame, including reverse
// seeks. A client keeping multiple snapshots must copy the numeric views.
export function observer(voice) {
	const spans = voice.ids.map((id) => spatial(voice, id));
	const top = plate(voice);
	const colours = voice.waves.map((m) => pitchColour(m.hz));
	const levels = new Float32Array(voice.waves.length);
	return (seconds) => {
		const t = clamp(seconds, 0, voice.c.seconds);
		const gain = gate(t, voice.c) * pulse(t, voice.c);
		const emitted = gain * radiation(t, voice.c);
		const sweep = sweepAt(voice, t);
		let total = 0;
		for (let i = 0; i < voice.waves.length; i++) {
			const w = voice.waves[i];
			const level =
				t < w.delay
					? 0
					: levelAt(voice, w, t) * intensity(w, t, voice.c) * emitted;
			if (sweep) colours[i] = pitchColour(sweep.hz * w.harmonic);
			levels[i] = level;
			total += square(level) * 0.5;
		}
		return {
			time: t,
			...(sweep ? { sweep } : {}),
			frame: Math.round(t * voice.c.rate),
			span: spans.map((s) => fill(s, voice, t, gain)),
			board: top ? board(top, voice, t, gain) : null,
			levels,
			colours,
			energy: Math.sqrt(total),
		};
	};
}
