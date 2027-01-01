// SPDX-License-Identifier: MIT
// Walk a single course in graph order, at a specified 1 m/s. This is a
// playing instruction, not a measured speed or an assumed hand orientation.
import { locate, mix, square } from "../player/math.mjs";
import { contactPoint } from "../player/sources.mjs";

function plucked(system) {
	return system.motion?.kind === "wire" && system.motion.action === "pluck";
}

export function hasCourses(net) {
	return net.ports.some(
		(p) =>
			p.sources.length > 1 && p.sources.every((id) => plucked(net.systems[id])),
	);
}

function onString(voice, source) {
	const { net, port, c } = voice;
	const system = net.systems[source];
	const { start_mm, contact } = system.motion;
	const [, end] = net.structure.contacts[contact].ends_mm;
	const u = contactPoint(net, system, port, c);
	return start_mm.map((value, i) => mix(value, end[i], u));
}

export function crossing(voice, direction) {
	if (direction !== "forward" && direction !== "reverse")
		throw new RangeError("Expected forward or reverse stroke");
	if (
		!voice.ids.every((id) => plucked(voice.net.systems[id])) ||
		(voice.ids.length < 2 && !hasCourses(voice.net))
	)
		throw new RangeError("A stroke needs a plucked course");
	const ids = direction === "forward" ? voice.ids : [...voice.ids].reverse();
	const path = [];
	let travel = 0;
	for (const source of ids) {
		const point = onString(voice, source);
		if (path.length) {
			const previous = path.at(-1).point;
			const distance = Math.hypot(...point.map((x, i) => x - previous[i]));
			if (!(distance > 0 && Number.isFinite(distance)))
				throw new RangeError("Expected distinct string positions");
			travel += distance;
		}
		path.push({ source, point, seconds: travel / 1000 });
	}
	return path;
}

// Move each direct oscillator's phase origin, attack, radiated level and
// motion together. Keep the shared bridge response on its own clock.
export function applyStroke(voice, direction) {
	const path = crossing(voice, direction);
	voice.c.stroke = direction;
	voice.crossings = path;
	if (path.length === 1) return voice;
	const grid = new Set(voice.times);
	for (const { seconds } of path.slice(1)) {
		for (const t of voice.times) {
			if (t + seconds < voice.c.seconds) grid.add(t + seconds);
		}
	}
	const times = [...grid].sort((x, y) => x - y);
	const shifts = path.map(({ seconds }) =>
		times.map((t) => locate(voice.times, t - seconds)),
	);
	function resample(levels, position) {
		const [a, b, u] = position;
		return mix(levels[a], levels[b], u);
	}
	for (const w of voice.waves) {
		const j = path.findIndex(({ source }) => source === w.source);
		if (j >= 0) w.delay += path[j].seconds;
		const axis = shifts[Math.max(0, j)];
		w.levels = Float64Array.from(axis, (p) => resample(w.levels, p));
		w.peak = Math.max(...w.levels);
	}
	// Diffuse excitation is shared by the course. Average the displaced
	// powers to preserve the energy budget and the original random stream.
	for (const b of voice.texture) {
		b.levels = Float64Array.from(times, (_, i) => {
			let power = 0;
			for (const axis of shifts) power += square(resample(b.levels, axis[i]));
			return Math.sqrt(power / path.length);
		});
		b.peak = Math.max(...b.levels);
	}
	voice.times = times;
	return voice;
}
