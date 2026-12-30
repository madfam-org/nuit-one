// SPDX-License-Identifier: MIT
// Forced and freely ringing motion of mass-normalised body modes.
import {
	cents,
	clamp,
	EPS,
	LOG60,
	mix,
	mode,
	sinc,
	square,
	TAU,
} from "./math.mjs";

export function frequencies(f, B, n) {
	return n * f * Math.sqrt((1 + B * n * n) / (1 + B));
}

function bridge(net, system, c, bow) {
	const g = net.structure.contacts[system.motion.contact];
	const a = system.attributes;
	const surface = net.structure.surface;
	const poles = net.radiation;
	const rows = new Float64Array(poles.length * 8);
	const lift = bow ? 0.84 : c.angle;
	const side = Math.sin(lift * Math.PI * 0.5);
	const down = Math.cos(lift * Math.PI * 0.5);
	let mean = 0;
	for (let j = 0, i = 0; j < poles.length; j++, i += 8) {
		const p = poles[j],
			angle = p[6] ?? 0;
		rows[i] = square(TAU * p[0]);
		rows[i + 1] = (2 * LOG60) / p[1];
		rows[i + 2] = p[2] * Math.cos(angle);
		rows[i + 3] = p[2] * Math.sin(angle);
		rows[i + 4] =
			g.normal[j] * (g.lateral ? down : 1) + (g.lateral?.[j] ?? 0) * side;
		rows[i + 5] = g.other?.[j] ?? 0;
		rows[i + 6] = surface.order.indexOf(j);
		rows[i + 7] = g.lateral?.[j] ?? 0;
		mean += Math.abs(rows[i + 4] * p[2]);
	}
	return {
		rows,
		g,
		poles,
		surface,
		a,
		// An estimate of unresolved radiation, scaled to this particular pair.
		diffuse: Math.max(0.002, mean / Math.sqrt(poles.length)),
		free: new Float64Array(poles.length * 2),
		second: new Float64Array(poles.length * 2),
	};
}

// Transfer at one angular frequency, and the homogeneous terms which keep
// displacement and velocity continuous when the string is released. A pluck
// has a static preload. A hammer starts from rest.
function transfer(b, omega, n, fre, fim, plucked, second) {
	const { rows, a, surface } = b;
	const norm = (a.tension_n * 1000) / a.length_mm / (1 + a.dispersion * n * n);
	const x = omega * omega;
	const plane = n <= 80 ? new Float64Array(2 * surface.order.length) : null;
	const other = n % 2 ? 1 : -1;
	let yr = 0,
		yi = 0,
		real = 0,
		imag = 0;
	const residual = second ? b.second : b.free;
	for (let i = 0; i < rows.length; i += 8) {
		const w2 = rows[i],
			loss = rows[i + 1];
		const g = (second ? rows[i + 7] : rows[i + 4]) + other * rows[i + 5];
		const detuning = w2 - x;
		const friction = omega * loss;
		// Broaden only at a strong avoided crossing. First order perturbation
		// otherwise puts a singularity at an exactly coincident, lightly damped pole.
		const spread = 2 * norm * g * g;
		const denominator = square(detuning) + square(friction) + spread * x;
		const factor = g / denominator;
		const re = factor * detuning,
			im = -factor * friction;
		yr -= g * omega * im;
		yi += g * omega * re;
		const dr = re * fre - im * fim,
			di = im * fre + re * fim;
		const s = rows[i + 6];
		if (plane && s >= 0) {
			plane[2 * s] = dr;
			plane[2 * s + 1] = di;
		}
		// Acceleration weighted by the mode's complex volume projection.
		real -= x * (dr * rows[i + 2] - di * rows[i + 3]);
		imag -= x * (di * rows[i + 2] + dr * rows[i + 3]);
		if (loss * loss < 4 * w2) {
			const er = (plucked ? (g * fre) / w2 : 0) - dr;
			const ei =
				(-omega * di - 0.5 * loss * er) / Math.sqrt(w2 - 0.25 * loss * loss);
			residual[i / 4] += er;
			residual[i / 4 + 1] += ei;
		}
	}
	// Complement the finite board expansion above the last solved wavelength.
	const near = b.diffuse * (0.115 + (0.54 * x) / (x + rows[rows.length - 8]));
	real += fre * near * 0.72 - fim * near;
	imag += fim * near * 0.72 + fre * near;
	return { real, imag, plane, loss: norm * yr, shift: -norm * yi };
}

// Integrate the local transverse velocity over each pickup blade. A series
// R,L feeds the parallel combination of cable capacitance and load resistance.
export function pickup(g, a, n, omega, mixPosition) {
	let gain = 0,
		scale = 0;
	const blades = g.blades_mm;
	for (let i = 0; i < blades.length; i++) {
		const [d, w, h] = blades[i];
		const k = (n * Math.PI) / a.length_mm;
		const side = i < blades.length * 0.5 ? 1 - mixPosition : mixPosition;
		const loading = side / square(h + 0.8);
		gain +=
			Math.sin(k * d) * sinc(k * w * 0.5) * Math.exp(-k * h * 0.45) * loading;
		scale += loading;
	}
	const l = a.inductance_h,
		r = a.coil_ohm;
	const cap = a.capacitance_pf * 1e-12,
		load = a.load_kohm * 1000;
	const re = 1 + r / load - omega * omega * l * cap,
		im = omega * (l / load + r * cap);
	const k = gain / Math.max(EPS, scale) / (re * re + im * im);
	return [im * k, re * k];
}

function hammerForce(rows, n, energy) {
	const i = 2 * (n - 1);
	if (i + 1 >= rows[0].length) return [0, 0];
	// The stored layers correspond to 0.67, 2.1 and 4.7 m/s.
	const speed = 0.67 + 4.03 * energy ** 1.55;
	const centre = 2.1;
	const u = speed < centre ? 0 : 1;
	const s =
		u === 0
			? (speed - 0.67) / (centre - 0.67)
			: (speed - centre) / (4.7 - centre);
	const re = mix(rows[u][i], rows[u + 1][i], s);
	const im = mix(rows[u][i + 1], rows[u + 1][i + 1], s);
	return [im / 32767, -re / 32767];
}

// Long curved termination. Linear interpolation at the last crossing of
// the sloping string and the measured bridge profile gives a moving stop.
export function grazing(gaps, slope) {
	let reached = 0;
	for (let i = 1; i < gaps.length; i++) {
		const [u, du] = gaps[i - 1],
			[v, dv] = gaps[i];
		const a = slope * u - du,
			b = slope * v - dv;
		if (b >= 0) reached = v;
		else if (a > 0) reached = mix(u, v, a / (a - b));
	}
	return reached;
}

function excitation(a, bank, c, x, n, f, bow, jaw) {
	const t = n * Math.PI;
	const bends = 1 + a.dispersion * n * n;
	const pluck = Math.sin(t * (1 - x));
	if (bank) {
		const v = hammerForce(bank, n, c.velocity);
		const width = (a.head_mm ?? 10) * (0.18 + 0.22 * c.velocity);
		const strength =
			(pluck * sinc((t * width) / (2 * a.length_mm))) / Math.sqrt(bends);
		return [v[0] * strength, v[1] * strength];
	}
	if (bow) {
		// Periodic stick-slip approximation. The corner is rounded over the
		// return interval of the short side and over the finite bow width.
		const beta = Math.min(x, 1 - x);
		const width = a.wheel_width_mm ?? 6;
		const duration = beta * (0.11 + 0.36 * (1 - c.velocity));
		const rough = 0.93 + 0.22 * pluck * pluck + 0.11 * Math.sin(2 * t * x);
		const strength =
			(rough * sinc(t * duration) * sinc((t * width * 0.4) / a.length_mm)) /
			(n ** 0.88 * Math.sqrt(bends));
		const phase = t * duration - 0.55 * Math.PI + 0.4 * pluck;
		return [strength * Math.cos(phase), strength * Math.sin(phase)];
	}
	const hardware = a.quill_mm != null;
	const hard = c.hardness;
	const width = hardware ? 0.7 : 0.65 + 7 * square(1 - hard);
	const smooth = 1 / Math.sqrt(1 + square(f / (820 + 8100 * hard ** 2)));
	const strength =
		(sinc((t * width) / (2 * a.length_mm)) * smooth) /
		(t * x * (1 - x) * bends);
	const relative = jaw ? jaw.span / a.length_mm : 0;
	const contact = jaw
		? 0.44 * Math.sin(t * (1 - x - relative)) * jaw.depth * sinc(t * relative)
		: 0;
	return [
		strength * (pluck + contact),
		strength * (0.12 * relative * n * pluck - contact * 0.62),
	];
}

// Reconstruct the response of the unforced body after the first release.
// The solved surface is sparse in frequency. Keep indices in the full basis.
function ring(b, source, onset, scale, second, out) {
	const residual = second ? b.second : b.free;
	for (let j = 0, i = 0; j < b.poles.length; j++, i += 8) {
		const p = b.poles[j],
			w = TAU * p[0],
			a = LOG60 / p[1];
		if (w <= a) continue;
		const z = Math.sqrt(w * w - a * a);
		const re = residual[2 * j],
			im = residual[2 * j + 1];
		const absolute = Math.hypot(re, im) * scale;
		const phase = Math.atan2(im, re);
		const m = mode(
			source,
			z / TAU,
			absolute * w * w * p[2],
			phase + (p[6] ?? 0) + 2 * Math.atan2(z, -a),
			p[1],
			onset,
			"body",
		);
		m.displacement = absolute;
		m.offset = phase - m.phase;
		m.surface = b.rows[i + 6];
		m.path = j;
		out.push(m);
	}
}

function damping(a, w, n, c, admittance) {
	// Area loss from bending, viscous air drag on the cylindrical wire,
	// frequency independent material loss and power lost into the bridge.
	const bending = a.dispersion * n * n;
	const flex = (0.5 * w * a.loss_factor * bending) / (1 + bending);
	const drag =
		(Math.PI * 1.204 * (a.gauge_mm * 0.0005) * Math.sqrt(2 * 1.51e-5 * w)) /
		a.linear_kg_m;
	const alpha = a.absorption_s + flex + drag;
	const radiation = Math.min(0.015 * w, admittance);
	return alpha + radiation + c.damping * (1.5 + Math.sqrt(w) * 0.077);
}

function termination(system, g, x, c) {
	const a = system.attributes;
	const heightMm = (1.18 + 3.18 * c.velocity) * Math.sqrt(42 / a.tension_n);
	const slope = heightMm / (a.length_mm * (1 - x));
	if (g.bridge) {
		const span = grazing(g.bridge.gap_mm, slope);
		return { span, depth: clamp(span / 6) };
	}
	if (system.motion.action === "sawari" || system.colour === "buzz") {
		const plate = a.ridge_mm ?? (a.wheel_width_mm ?? 6) * 0.42;
		return {
			span: plate * c.velocity * 0.32,
			depth: clamp(c.velocity * 1.2 - 0.22),
		};
	}
	return null;
}

function polarization(net, source, c, f0, out, second) {
	const s = net.systems[source],
		a = s.attributes;
	const bow = s.law === "friction" && c.technique !== "pizzicato";
	const electric = s.law === "magnetic";
	const b = bridge(net, s, c, bow);
	if (second && !b.g.lateral) return;
	const hammer =
		s.motion.hammer === undefined
			? null
			: net.structure.contacts[s.motion.hammer].impulse;
	const x = clamp(c.contact ?? a.strike ?? net.actuator.contact, 0.018, 0.982);
	const jaw = termination(s, b.g, x, c);
	const durationMs = a.contact_ms ?? net.actuator.duration_ms;
	const onset = bow
		? clamp(0.005 + (3.4 / f0) * (1.45 - c.velocity), 0.005, 0.091)
		: 0.001 * durationMs * (1.44 - 0.7 * c.velocity);
	const fade = second ? 0.19 : 1;
	const width = clamp((1 - x) * a.length_mm, 1, a.length_mm);
	const fMax = c.limit;
	for (let n = 1; n <= 768; n++) {
		const free = frequencies(f0, a.dispersion, n);
		if (free >= fMax) break;
		const f = bow ? mix(f0 * n, free, 0.013) : free;
		const w = TAU * f;
		const [re, im] = excitation(a, hammer, c, x, n, f, bow, jaw);
		if (Math.abs(re) + Math.abs(im) < 1e-10) continue;
		const h = transfer(b, w, n, re, im, !hammer && !bow, second);
		let real = h.real,
			imag = h.imag;
		if (electric) {
			const [r, i] = pickup(b.g, a, n, w, c.pickup);
			real = r * re - i * im;
			imag = i * re + r * im;
		}
		const loss = damping(a, w, n, c, h.loss * (bow ? 0.75 : 1));
		// The graph already sets the fundamental pitch. Retain the differential
		// splitting of the two transverse polarisations, bounded near a body pole.
		const split = second
			? clamp(h.shift / (w * 2), -0.002, 0.002) + 0.00032
			: 0;
		const gain = Math.hypot(real, imag);
		const attack = bow ? onset * (1 + 0.076 * Math.sqrt(n)) : onset;
		const m = mode(
			source,
			f * (1 + split),
			gain * fade,
			Math.atan2(imag, real),
			LOG60 / loss,
			attack,
			second ? "cross" : "tone",
		);
		m.harmonic = n;
		m.offset = Math.atan2(im, re) - m.phase;
		m.displacement =
			(Math.hypot(re, im) * fade * a.length_mm * 0.001) /
			(a.tension_n * n * Math.PI);
		m.pan = s.pan + (second ? -0.075 : 0);
		m.sustained = bow;
		m.vibrato = bow ? 1 : 0;
		m.glide = bow
			? -0.002 * (1 - c.velocity)
			: a.glide * c.velocity * c.velocity * (0.8 + 1.2 * x);
		m.relax = clamp(0.35 / loss, 0.008, 0.44);
		m.delay = hammer ? (1 - x) / (2 * f0) : 0;
		if (h.plane) {
			if (second) for (let j = 0; j < h.plane.length; j++) h.plane[j] *= fade;
			m.field = h.plane;
		}
		out.push(m);
		if (!second && jaw && jaw.depth > 0 && n < 100) {
			// One-sided contact launches shorter, progressively damped waves.
			const shortening = clamp(jaw.span / a.length_mm, 0, 0.069);
			const strength =
				jaw.depth * 0.39 * Math.sin(Math.PI * n * x) * Math.min(1, n / 5);
			const u = mode(
				source,
				f,
				gain * strength,
				m.phase + 1.06,
				Math.min(m.life * 0.61, 0.77),
				Math.max(0.001, attack),
				"buzz",
			);
			u.harmonic = n;
			u.glide = shortening;
			u.relax = clamp(0.24 / loss, 0.01, 0.27);
			u.delay = 0.38 / f0;
			u.pan = s.pan;
			u.displacement = m.displacement * Math.abs(strength);
			u.offset = m.offset;
			u.sustained = bow;
			out.push(u);
		}
	}
	if (!electric) {
		ring(
			b,
			source,
			Math.max(0.00027, onset * 0.43),
			fade * (bow ? 0.12 : hammer ? 0.64 : 0.8),
			second,
			out,
		);
	}
	if (!second && a.after_hz && a.after_hz < fMax) {
		const after = mode(
			source,
			a.after_hz,
			b.diffuse * clamp(width / a.length_mm) * 0.29,
			0,
			0.38,
			Math.max(0.002, onset),
			"tail",
		);
		after.pan = s.pan;
		out.push(after);
	}
}

export function strings(net, source, c, f0, out) {
	const s = net.systems[source];
	const tuned = f0 * cents(s.attributes.unison_cents ?? 0);
	polarization(net, source, c, tuned, out, false);
	if (s.law !== "magnetic" && s.law !== "friction") {
		polarization(net, source, c, tuned, out, true);
	}
}
