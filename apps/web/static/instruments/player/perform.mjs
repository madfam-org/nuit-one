// SPDX-License-Identifier: MIT
// Prepare one native program gesture. Browser and offline players share this
// calculation. The time coordinate is the audio sample index divided by rate.
import {
	bounded,
	cents,
	clamp,
	EPS,
	highCut,
	LOG60,
	mix,
	ramp,
	randomSequence,
	square,
	TAU,
} from "./math.mjs";
import { noiseBands, populate } from "./noise.mjs";
import {
	excursion,
	fieldSample,
	phrasing,
	pitchSweep,
	width,
} from "./phrasing.mjs";
import { bandPosition, calibrate, response } from "./response.mjs";
import {
	contactPoint,
	elements,
	gesture,
	systems,
	voiceKind,
} from "./sources.mjs";

// The fitted diffuse source has one reference timebase. Oversampled
// exports evaluate its bandlimited field between these reference samples.
export const EXCITATION_RATE = 48000;

const steps = [
	0, 0.000125, 0.00025, 0.0005, 0.00075, 0.001, 0.0015, 0.002, 0.003, 0.004,
	0.006, 0.008, 0.011, 0.014, 0.018, 0.022, 0.028, 0.035, 0.043, 0.052, 0.063,
	0.075, 0.09, 0.105, 0.125, 0.15, 0.18, 0.21, 0.25, 0.29, 0.34, 0.4, 0.47,
	0.54, 0.64, 0.74, 0.86, 0.99, 1.15, 1.32, 1.52, 1.75, 2, 2.3, 2.7, 3.1, 3.6,
	4.2, 4.8, 5.5, 6.3, 7.25, 8.25, 9.5, 11, 13, 15, 18, 21, 24, 28, 32, 36, 42,
	50, 60,
];
const bands = Array.from(
	{ length: 46 },
	(_, i) => 32.7 * (19340 / 32.7) ** (i / 45),
);

function options(net, port, index, o) {
	const value = (label, d, a = 0, b = 1) => bounded(label, o[label] ?? d, a, b);
	const rate = value("rate", 48000, 24000, 192000);
	if (!Number.isInteger(rate)) throw new Error("Expected a whole sample rate");
	let seconds = value("seconds", 6, 0.015, 60);
	const frames = Math.round(seconds * rate);
	seconds = frames / rate;
	const primary = net.systems[port.sources[0]],
		props = net.properties;
	const kind = voiceKind(primary);
	const velocity = value("velocity", 0.68);
	const technique = o.technique ?? "main";
	const expression = value("expression", 0.72);
	const vibrato = value(
		"vibrato",
		props.vibrato_cents ?? expression * width(net, primary),
		0,
		120,
	);
	const tune = value("cents", 0, -1200, 1200);
	const ratio = cents(tune);
	const seed = value(
		"seed",
		Math.imul(index + 1, 12452453) >>> 0,
		0,
		0xffffffff,
	);
	const hardness = value(
		"hardness",
		technique === "nail" ? 0.89 : net.actuator.hardness,
	);
	const limit = Math.min(21800, rate * 0.489);
	const sustain = net.actuator.sustain && technique !== "pizzicato";
	const airRiseMs = value("airRiseMs", 0, 0, 2000);
	if (airRiseMs && !(kind === "wind" || primary.law === "free-reed"))
		throw new RangeError("Air rise needs a wind or free-reed gesture");
	const release = value(
		"release",
		props.release_ms * 0.001 ||
			(kind === "wire" ? 0.147 : kind === "bar" ? 0.24 : 0.102),
		0.004,
		8,
	);
	const end = value(
		"gate",
		technique === "short" ? Math.min(0.179, seconds) : seconds,
		0,
		seconds + 0.0001,
	);
	return {
		rate,
		velocity,
		...(airRiseMs
			? {
					airRise: airRiseMs * 0.001,
					reservoir: net.actuator.kind === "bellows",
				}
			: {}),
		technique,
		vibrato,
		tune,
		ratio,
		seconds,
		frames,
		seed,
		hardness,
		limit,
		sustain,
		release,
		end,
		contact: o.contact == null ? null : value("contact", 0.5),
		edge: value("edge", net.actuator.edge),
		angle: value("angle", 0.19),
		expression,
		damping: value("damping", 0),
		pickup: value("pickup", 0.65),
		register: o.register !== false,
		pull: !!o.pull,
		drones: o.drones !== false,
		brightness: value("brightness", 0, -1, 1),
		texture: value("texture", 1, 0, 2),
		oscillatorMix: o.oscillatorMix == null ? null : value("oscillatorMix", 0.5),
		compensate: value("compensate", 0),
		calibration: value("calibration", 1),
		speed: value("vibratoHz", props.lfo_hz ?? 5.4, 0.35, 14),
		rotor: value("rotorHz", props.rotor_hz ?? 0, 0, 15),
		tremolo: value("tremolo", props.tremolo ?? 0, 0, 0.9),
		sympathy: value("sympathy", 0.62),
		density: o.live ? 144 : 2048,
		live: !!o.live,
		gain: value("gain", 1, 0, 2),
	};
}

// Normalised air supply. Use a half cosine at the mouth and a one-pole
// fill over four time constants for bellows. Releasing early stops the rise.
function air(t, c) {
	const u = clamp(Math.min(t, c.end) / c.airRise);
	return c.reservoir ? Math.expm1(-4 * u) / Math.expm1(-4) : ramp(u);
}

// Mechanical motion and sound share the same applied drive.
export function envelope(m, t, voice) {
	const level = natural(m, t, voice);
	return voice.c.airRise ? level * air(t, voice.c) : level;
}

function natural(m, t, voice) {
	const u = t - m.delay;
	if (u <= 0) return 0;
	const rise = ramp(u / m.attack);
	if (!m.sustained)
		return (
			rise * Math.exp((-LOG60 * Math.max(0, u - 0.35 * m.attack)) / m.life)
		);
	if (m.role === "oscillator" && voice.net.properties.decay_ms) {
		const { decay_ms, sustain } = voice.net.properties;
		return (
			rise *
			mix(
				1,
				sustain,
				1 - Math.exp((-Math.max(0, u - m.attack) * 3) / (0.001 * decay_ms)),
			)
		);
	}
	return rise * (0.965 + 0.035 * Math.exp(-u / 0.15));
}

export function gate(t, c) {
	if (t < 0 || t >= c.seconds) return 0;
	const tail = Math.min(c.seconds * 0.12, c.sustain ? 0.046 : 0.024);
	const fade = ramp((c.seconds - t) / tail);
	if (t <= c.end) return fade;
	return fade * Math.exp((-LOG60 * (t - c.end)) / c.release);
}

function sympathetic(net, port, waves, c) {
	// Passive response of unwound open strings near forced partials. A shared
	// bridge is required. A damped course is not a second struck note.
	if (!net.structure || !c.sympathy || net.family === "electric") return;
	const g = net.structure.contacts;
	const direct = new Set(
		port.sources.map((i) => net.systems[i].motion.contact),
	);
	const taken = new Set();
	const force = waves.filter(
		(m) => m.role === "tone" && m.harmonic <= 14 && m.hz < 5000,
	);
	const source = net.systems[port.sources[0]];
	const carrier = g[source.motion.contact].normal;
	const passive = [];
	for (const [id, s] of net.systems.entries()) {
		if (!s.motion || s.motion.kind !== "wire" || s.attributes.stop !== 0)
			continue;
		const j = s.motion.contact;
		if (taken.has(j) || direct.has(j)) continue;
		taken.add(j);
		const resonant = s.colour === "sympathetic";
		const f = s.hz * cents(s.attributes.unison_cents ?? 0);
		const b = s.attributes.dispersion;
		let best = 0,
			basis = null,
			order = 0,
			hz = 0;
		for (const m of force) {
			const n = Math.round(m.hz / f);
			if (n < 1 || n > 9) continue;
			const other = n * f * Math.sqrt((1 + b * n * n) / (1 + b));
			const overlap =
				1 / Math.sqrt(1 + square((m.hz - other) / (0.79 + 0.0032 * other)));
			const amount = (m.amp * overlap) / n;
			if (amount > best) {
				best = amount;
				basis = m;
				order = n;
				hz = other;
			}
		}
		if (!basis) continue;
		const target = g[j].normal;
		let dot = 0,
			x = EPS,
			y = EPS;
		for (let k = 0; k < target.length; k++) {
			const d = net.radiation[k],
				scale = 1 / (1 + square((hz - d[0]) * 0.023));
			dot += carrier[k] * target[k] * scale;
			x += square(carrier[k]) * scale;
			y += square(target[k]) * scale;
		}
		const share = dot / Math.sqrt(x * y);
		const level = best * share * c.sympathy * (resonant ? 0.28 : 0.048);
		if (Math.abs(level) < EPS) continue;
		const m = {
			...basis,
			source: id,
			role: "sympathy",
			displacement:
				(Math.abs(level) * s.attributes.length_mm * 0.001) /
				(Math.PI * s.attributes.tension_n * order),
			offset: 0,
			harmonic: order,
			path: -1,
			hz,
			phase: basis.phase + (share < 0 ? Math.PI : 0) - Math.PI / 2,
			amp: Math.abs(level),
			delay: 0.0018,
			attack: resonant ? 0.046 : 0.023,
			life: Math.min(
				resonant ? 9.5 : 3.4,
				LOG60 / (s.attributes.absorption_s + 0.064 * order),
			),
			pan: s.pan,
			sustained: false,
			glide: 0,
			vibrato: 0,
		};
		delete m.field;
		passive.push(m);
	}
	passive.sort((a, b) => b.amp - a.amp);
	waves.push(...passive.slice(0, 16));
}

// Calculate a frequency trajectory once for both the oscillator and its motion.
export function clockTime(m, t, c) {
	const u = t - m.delay;
	let clock = u;
	if (m.glide) clock -= m.glide * m.relax * Math.expm1(-u / m.relax);
	if (m.vibrato && c.phrase) clock += excursion(c.phrase, u);
	return clock;
}
export function phase(m, t, c) {
	const p = m.phase + TAU * m.hz * clockTime(m, t, c);
	if (c.phrase?.field && m.vibrato)
		return (
			p +
			fieldSample(c.phrase, c.phrase.field.paths[m.path].offset, t - m.delay)
		);
	return p;
}
// The rotor modulates sound radiation from the resonator. The bar can
// still vibrate when the mouth of its pipe is closed.
export function radiation(t, c) {
	return c.rotor ? 0.808 + 0.192 * Math.cos(TAU * c.rotor * t) : 1;
}
export function pulse(t, c) {
	const trem = c.tremolo
		? 1 - c.tremolo * 0.5 * (1 - Math.cos(TAU * c.speed * t))
		: 1;
	return trem;
}

function contour(net, waves, c, shape, solver) {
	const { times, frequencies, fit, kind } = solver;
	const toneScale = kind === "wire" ? 0.9 : 1;
	let peak = 0;
	const norm = new Float64Array(times.length);
	for (const w of waves) {
		const fundamental = net.systems[w.source].hz * c.ratio;
		const position = bandPosition(w.hz, frequencies);
		[w.lo, w.hi, w.frac] = position;
		const relative = Math.abs(w.hz / (w.harmonic * shape) - 1);
		const primary = Math.abs(fundamental / shape - 1) < 0.05;
		w.match = primary && relative < 0.045 && w.harmonic <= 72 ? w.harmonic : 0;
		w.levels = new Float64Array(times.length);
		const amp = w.amp * highCut(w.hz, c.limit);
		for (let k = 0; k < times.length; k++) {
			const v = amp * natural(w, times[k], solver);
			w.levels[k] = v;
			norm[k] += 0.5 * v * v;
		}
	}
	for (const v of norm) peak = Math.max(peak, Math.sqrt(v));
	if (!(peak > EPS)) throw new Error("No source inside the passband");
	for (const w of waves)
		for (let k = 0; k < times.length; k++) w.levels[k] /= peak;
	const texture = noiseBands(
		frequencies,
		Math.min(c.rate, EXCITATION_RATE),
		c.limit,
		times.length,
		c.seed,
	);
	for (let k = 0; k < times.length; k++) {
		const info = calibrate(waves, k, fit, times[k], toneScale, frequencies);
		populate(texture, times[k], k, info, solver, waves[0].attack);
	}
	// Apply the gesture after calibration. A measured steady response must
	// not normalise the new pressure curve back to its original attack.
	const pressure = c.airRise ? times.map((t) => air(t, c)) : null;
	const level = 0.056 * c.gain * c.velocity ** 1.25;
	for (const w of waves) {
		const colour =
			2 ** (c.brightness * clamp(Math.log2(w.hz / 1490) * 0.61, -0.84, 2.4));
		let max = 0;
		for (let k = 0; k < times.length; k++) {
			w.levels[k] *= level * colour;
			if (pressure) w.levels[k] *= pressure[k];
			max = Math.max(max, w.levels[k]);
		}
		w.peak = max;
	}
	for (const b of texture) {
		if (!pressure) {
			for (let k = 0; k < times.length; k++) b.levels[k] *= level;
			b.peak *= level;
			continue;
		}
		b.peak = 0;
		for (let k = 0; k < times.length; k++) {
			// Breath noise precedes the stable jet. The exponent is a
			// performance parameter, independent of the bore model.
			const p = pressure[k];
			b.levels[k] *= level * (solver.system.law === "jet" ? p ** 0.75 : p);
			b.peak = Math.max(b.peak, b.levels[k]);
		}
	}
	return texture;
}

// Seek directly by time, including the held end of a truncated or released take.
export function sweepAt(voice, seconds) {
	const p = voice.c.phrase;
	if (!p?.field) return null;
	const { fromMm, toMm, ms, to } = p.field;
	const t = clamp(seconds, 0, voice.c.seconds);
	const progress = ramp((1000 * t) / ms);
	return {
		from: voice.index,
		to,
		ms,
		fromMm,
		toMm,
		progress,
		distanceMm: mix(fromMm, toMm, progress),
		hz: voice.f0 * (1 + fieldSample(p, p.rate, t)),
	};
}

export function prepare(program, index, settings = {}) {
	const net = program.instrument;
	if (!net || !Number.isInteger(index) || !net.ports[index])
		throw new RangeError("Expected a physical program and port index");
	const port = net.ports[index],
		c = options(net, port, index, settings);
	c.phrase =
		settings.sweep == null
			? phrasing(net, c)
			: pitchSweep(net, index, c, settings.sweep);
	const ids = systems(net, port, c),
		system = net.systems[ids[0]];
	const kind = voiceKind(system);
	const tag = gesture(net, port, c);
	const fit = response(net.response, tag, port.note, c.velocity, c.calibration);
	const f0 =
		(system.attributes.stop > 0
			? mix(system.hz, system.attributes.intended_hz ?? system.hz, c.compensate)
			: system.hz) * c.ratio;
	const random = randomSequence(c.seed);
	const raw = elements(net, port, ids, c, random);
	sympathetic(net, port, raw, c);
	const solved = raw.filter(
		(m) =>
			m.amp > EPS &&
			m.hz > 0.5 &&
			m.hz *
				(1 +
					Math.max(0, m.glide) +
					(m.vibrato && c.phrase ? c.phrase.upper : 0)) <
				c.limit,
	);
	const interval = new Set(steps.filter((t) => t < c.seconds));
	if (c.airRise) {
		const end = Math.min(c.end, c.airRise, c.seconds);
		for (let j = 1; j <= 24; j++) {
			const t = (j * end) / 24;
			if (t < c.seconds) interval.add(t);
		}
	}
	interval.add(c.seconds);
	const times = [...interval].sort((a, b) => a - b);
	const frequencies = fit?.frequencies ?? bands;
	const contact = contactPoint(net, system, port, c);
	const voice = {
		net,
		port,
		index,
		ids,
		c,
		system,
		f0,
		kind,
		tag,
		fit,
		contact,
		times,
		frequencies,
		sustain: c.sustain,
	};
	const noise = contour(net, solved, c, f0, voice);
	const floor = c.live ? 3e-6 : 6e-9;
	const waves = solved
		.filter((m) => m.peak > floor)
		.sort((a, b) => b.peak - a.peak)
		.slice(0, c.density);
	const texture = noise.filter((b) => b.peak > floor);
	return { ...voice, waves, texture, available: solved.length };
}
