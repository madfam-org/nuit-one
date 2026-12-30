// SPDX-License-Identifier: MIT
import { clamp, LOG60, mix, mode, sample, sinc, square, TAU } from "./math.mjs";
import { strings } from "./strings.mjs";

const films = new Set(["coupled-heads", "kettle", "open-film", "loaded-skin"]);
const metals = new Set(["metal-shell", "snares"]);

export function voiceKind(s) {
	if (s.motion?.kind === "wire") return "wire";
	if (s.law === "beam") return "bar";
	if (films.has(s.law)) return "film";
	if (metals.has(s.law)) return "metal";
	if (s.law === "free-reed" || s.law === "jaw-spring") return "reed";
	if (s.law === "heterodyne" || s.law === "oscillator") return "circuit";
	return "wind";
}

export function gesture(net, port, c) {
	const main = net.systems[port.sources[0]];
	if (net.origin.slug === "drum-kit") {
		if (main.colour === "hat")
			return port.controls.pedal
				? "pedal"
				: port.controls.opening
					? "open"
					: "closed";
		if (["floor", "high", "low"].includes(main.colour))
			return main.colour === "high" ? "tom_high" : "tom_low";
		return main.colour;
	}
	if (net.origin.slug === "tabla") {
		if (port.sources.length > 1) return "pair";
		if (main.node === "bayan_skin") return "bass";
		return main.colour === "load" ? "centre" : "ring";
	}
	if (net.origin.slug === "tambourine" && port.controls.shake) return "shake";
	if (c.technique === "main") return "main";
	return c.technique;
}

export function systems(net, port, c) {
	const ids = port.sources.filter((i) => {
		const s = net.systems[i];
		// Opposed tongues on the same button respond to opposite pressures.
		if (s.colour === "push" || s.colour === "pull")
			return (s.colour === "pull") === c.pull;
		if (s.colour === "low" && s.law === "free-reed") return c.register;
		if (s.colour === "drone" && port.sources.length > 1) return c.drones;
		return true;
	});
	if (!ids.length) throw new Error("This gesture has no active elements");
	return ids;
}

// The normalised playing coordinate runs over the exposed span. The
// player's measurement view reports the effective physical coordinate.
export function contactPoint(net, s, port, c) {
	const a = s.attributes;
	const split = s.node === "bayan_skin" ? port.controls.bass_radius : null;
	const p =
		c.contact ??
		split ??
		port.controls.radius ??
		a.strike ??
		net.actuator.contact;
	if (voiceKind(s) === "wire") {
		return c.technique === "tasto"
			? 0.52
			: c.technique === "nail"
				? 0.88
				: clamp(p, 0.018, 0.982);
	}
	// The grip is clamped. Even a palm-side blow lands just beyond it.
	if (a.grip_mm > 0 && a.length_mm > 0) {
		const hard = clamp(
			c.hardness +
				(c.velocity - 0.62) * 0.23 -
				(port.controls.mallet ?? 0) * 0.125,
		);
		const radius = (9 - 7 * hard) * 0.5;
		return clamp(p, (a.grip_mm + radius) / a.length_mm, 1);
	}
	return p;
}

function impact(net, s, port, i, source, c, kind, random) {
	const path = s.modes[i];
	const [f, life, level, n, coord, shape, initial = 0] = path;
	const a = s.attributes,
		control = port.controls,
		label = s.colour;
	const hard = clamp(
		c.hardness + (c.velocity - 0.62) * 0.23 - (control.mallet ?? 0) * 0.125,
	);
	const moving = kind === "metal";
	const metal = s.law === "metal-shell",
		snares = s.law === "snares";
	const jingle = label === "jingle",
		hat = label === "hat" || label === "bottom";
	const point = jingle ? 0.82 + 0.16 * random() : contactPoint(net, s, port, c);
	const contact = shape?.length ? sample(shape, point) / 32767 : 1;
	const width =
		kind === "bar"
			? a.length_mm
			: 2 * (a.radius_mm ?? (a.diameter_mm ?? 400) / 2);
	const stick = jingle
		? 0.67
		: kind === "bar"
			? 18 - 15 * hard
			: kind === "film"
				? 32 - 23 * hard
				: 9 - 7 * hard;
	const span = clamp(stick / Math.max(1, width), 0.001, 0.75);
	// Approximate a finite contact with a symmetric pressure footprint. Modes
	// near a node can still couple at opposite sides of the contact patch.
	const footprint = shape?.length
		? 0.5 * contact +
			(0.25 *
				(sample(shape, point - span * 0.32) +
					sample(shape, point + span * 0.32))) /
				32767
		: 1;
	const axis = coord === 2 ? c.edge : coord === 4 ? 0.23 + 0.72 * c.edge : 1;
	const ring = metal || kind === "film";
	const angular = ring && n > 0 ? sinc((n * span) / Math.max(point, 0.025)) : 1;
	const tapTime =
		(jingle ? 0.13 : net.actuator.duration_ms) * 0.001 * (1.53 - 0.83 * hard);
	const bandwidth = (0.86 + 0.66 * hard) / tapTime;
	const pulse =
		(1 + square(f / bandwidth)) **
		(metal ? -0.36 : kind === "bar" ? -0.78 : -0.62);
	let gain = level * axis * footprint * angular * pulse;
	let fade = LOG60 / life;
	let glide = 0;
	let t = tapTime * 0.66;
	let delay = 0,
		phase = initial - Math.PI * 0.5;
	if (kind === "film") {
		const loose = clamp(1300 / Math.max(200, a.tension_n_m), 0.35, 2);
		glide = clamp(
			0.016 * c.velocity ** 2 * loose * (s.law === "loaded-skin" ? 0.32 : 1),
			0,
			0.06,
		);
		if (["kick", "low", "high", "floor"].includes(label)) {
			glide += 0.043 * c.velocity;
			gain *= 1 / Math.sqrt(1 + square(f / (label === "kick" ? 266 : 922)));
		}
		if (label === "kick" && control.arm_mm) gain *= 0.83 + 0.14 * hard;
		if (label === "load") fade += 4;
		if (s.node === "bayan_skin") {
			// A small pressure bend leaves the unpressed frequency visible.
			glide += c.expression * 0.12;
			if (port.sources.length > 1) delay = 0.0017;
		}
		if (net.origin.slug === "tambourine") gain *= 0.57;
	}
	if (moving) {
		// Shell spectra have an initial elastic response and a later bright
		// component from the transfer into modes with shorter wavelengths.
		const sheen = clamp(f / 7000);
		if (label === "gong") {
			t += 0.006 + 0.142 * sheen * (1 - c.velocity * 0.65);
			glide = (-0.023 * c.velocity) / (1 + f / 1700);
		}
		if (["crash", "ride"].includes(label)) {
			t += sheen * (label === "crash" ? 0.043 : 0.011);
			glide = 0.006 * c.velocity * sheen;
		}
		if (hat) {
			const shut = control.pedal || !control.opening;
			fade += (shut ? 38 : 2.3) * (1 + 0.2 * sheen);
			delay = label === "bottom" ? 0.00035 + control.gap_mm * 0.00019 : 0;
			if (label === "bottom") gain *= shut ? 0.8 : 0.28;
		}
		if (jingle) {
			// The thin paired discs hit each other at their outer edges,
			// independently of the distance of the hand from the drum centre.
			const speed = 0.29 + 0.97 * c.velocity;
			delay =
				((a.gap_mm ?? 1) * 0.001 * (0.3 + random())) / speed +
				(control.shake ? 0.048 : 0.007) * random();
			gain *= ((control.shake ? 0.78 : 0.46) * f) / (f + 2450);
			phase += random() * 0.52;
		}
		if (snares) {
			gain *= 0.24 * c.velocity;
			delay =
				(a.clearance_mm * 0.001) / Math.max(0.023, c.velocity * 0.47) +
				0.001 * random();
			phase += TAU * random();
		}
	}
	// Increasing effort populates the high frequency shell modes.
	if (metal) gain *= 0.39 + (1.15 * c.velocity * f) / (f + 1800);
	const m = mode(
		source,
		f * c.ratio,
		gain,
		phase,
		LOG60 / fade,
		t,
		moving ? "shell" : "impact",
	);
	m.displacement = Math.abs(gain) / f;
	m.glide = glide;
	m.relax = kind === "film" ? 0.04 : 0.17;
	m.delay = delay;
	m.path = i;
	m.pan = s.pan;
	return m;
}

function blown(net, s, i, source, c, kind) {
	const [f, life, level, n, , , phase = 0, power = 0] = s.modes[i];
	const a = s.attributes;
	const fixed = n === 0;
	const held = net.actuator.sustain && !fixed;
	const electric = kind === "circuit";
	const touch = c.velocity / 0.68;
	const jet = s.law === "jet";
	const air = kind === "wind";
	const jaw = s.law === "jaw-spring";
	const harm = clamp(Math.log2(Math.max(1, n)) / 5);
	const edge = clamp(c.hardness + (c.velocity - 0.67) * 0.23);
	let rise = (a.attack_ms ?? net.actuator.duration_ms) * 0.001;
	let gain = level * clamp(touch, 0.08, 1.7) ** clamp(power, -1.6, 2.7);
	let t60 = life;
	if (!electric && !jaw) {
		rise = Math.max(rise, air ? 2.04 / s.hz : 1.44 / s.hz);
		rise *= clamp((1.38 - c.velocity * 0.67) * (1 + harm * 0.44), 0.32, 2.4);
		gain *= 2 ** (1.13 * harm * (edge - 0.57));
		if (jet) gain *= 1 - 0.17 * harm;
		if (s.colour === "drone") gain *= 0.25;
		if (s.colour === "low") gain *= 0.64;
	}
	if (fixed) {
		rise = Math.min(0.002, 0.12 * rise);
		t60 = Math.min(t60, air ? 0.41 : 0.16);
		gain *= 0.28 + 0.53 * c.velocity;
	}
	if (electric && s.law === "oscillator") {
		gain *=
			c.oscillatorMix === null
				? 1
				: s.colour === "a"
					? 2 * (1 - c.oscillatorMix)
					: 2 * c.oscillatorMix;
	}
	const m = mode(
		source,
		f * c.ratio,
		gain,
		phase,
		t60,
		rise,
		fixed ? "onset" : electric ? "oscillator" : "tone",
	);
	m.pan = s.pan;
	m.harmonic = n;
	m.path = i;
	m.sustained = held;
	m.vibrato = held ? 1 : 0;
	m.displacement = Math.abs(gain) / (jaw ? Math.max(1, n) : 1);
	if (held && !electric) {
		m.glide =
			(s.law === "lip" ? -0.011 : s.law === "jet" ? -0.007 : -0.003) *
			(1.28 - c.velocity * 0.76);
		m.relax = clamp(2.4 * rise, 0.015, 0.11);
	}
	return m;
}

export function elements(net, port, ids, c, random) {
	const out = [];
	for (const source of ids) {
		const s = net.systems[source];
		const kind = voiceKind(s);
		const first = out.length;
		if (kind === "wire") {
			const correct = s.attributes.stop > 0 ? c.compensate : 0;
			const hz = mix(s.hz, s.attributes.intended_hz, correct) * c.ratio;
			const contact = contactPoint(net, s, port, c);
			strings(net, source, { ...c, contact }, hz, out);
		} else {
			for (let i = 0; i < s.modes.length; i++) {
				const m = ["bar", "film", "metal"].includes(kind)
					? impact(net, s, port, i, source, c, kind, random)
					: blown(net, s, i, source, c, kind);
				out.push(m);
			}
		}
		if (net.family === "bowed" && ids.length > 1 && s.colour === "drone") {
			for (let i = first; i < out.length; i++) out[i].amp *= 0.29;
		}
	}
	if (!net.structure) {
		for (const [i, p] of net.radiation.entries()) {
			const m = mode(
				ids[0],
				p[0],
				p[2] * (0.23 + 0.45 * c.velocity),
				p[6] ?? 0,
				p[1],
				0.0006,
				"frame",
			);
			m.path = i;
			out.push(m);
		}
	}
	for (const m of out) {
		if (c.technique === "mute") m.life = LOG60 / (LOG60 / m.life + 9);
		if (c.damping && voiceKind(net.systems[m.source]) !== "wire") {
			m.life = LOG60 / (LOG60 / m.life + c.damping * (1.8 + 0.009 * m.hz));
		}
		if (c.technique === "short") m.attack *= 0.66;
		if (c.technique === "nail") m.amp *= 1 + (0.36 * m.hz) / (m.hz + 1800);
	}
	return out;
}
