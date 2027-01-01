import { gain, type Take } from './capture.js';
import { sampleDisc } from './circle.js';
import type { Field, Player, Span } from './contract.js';
import { appliedContact } from './gesture.js';
import { waveWindow } from './inspection.js';
import { clamp } from './keys.js';
import { samplePlate } from './plate.js';

type Brush = CanvasRenderingContext2D;
const TAU = Math.PI * 2;

export function surface(el: HTMLCanvasElement, scale = 2) {
  const { width: w, height: h } = el.getBoundingClientRect();
  if (w < 1 || h < 1) return null;
  const ratio = Math.min(window.devicePixelRatio || 1, scale);
  const pw = Math.round(w * ratio),
    ph = Math.round(h * ratio);
  if (el.width !== pw || el.height !== ph) {
    el.width = pw;
    el.height = ph;
  }
  const ctx = el.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(pw / w, 0, 0, ph / h, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function colour(hue: number, alpha = 1, light = 64) {
  return `hsl(${hue} 96% ${light}% / ${alpha})`;
}

export function partials(frame: Field, n = 8) {
  // Keep neighbouring peaks at the same pitch together for the light field.
  const weighted = new Map<number, { j: number; energy: number }>();
  for (let i = 0; i < frame.levels.length; i++) {
    const key = frame.colours[i].note;
    const e = frame.levels[i] ** 2;
    if (e < 1e-16) continue;
    const entry = weighted.get(key);
    if (!entry) weighted.set(key, { j: i, energy: e });
    else {
      if (Math.abs(frame.levels[entry.j]) < Math.abs(frame.levels[i])) entry.j = i;
      entry.energy += e;
    }
  }
  return [...weighted.values()].sort((a, b) => b.energy - a.energy).slice(0, n);
}

function wash(ctx: Brush, x: number, y: number, rx: number, ry: number, hue: number, alpha: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const haze = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  haze.addColorStop(0, colour(hue, alpha, 48));
  haze.addColorStop(0.42, colour(hue, alpha * 0.45, 43));
  haze.addColorStop(1, colour(hue, 0, 38));
  ctx.fillStyle = haze;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

/**
 * A score of the strongest spectral bands. One sheaf of light per partial,
 * with pitch-class hue and level-dependent width. Deliberately slowed phase
 * for a readable performance. The scope below uses the actual sample clock.
 */
export function colourField(
  el: HTMLCanvasElement,
  s: Take,
  frame: Field,
  api: Player,
  companions: { take: Take; time: number }[] = [],
) {
  const surface2d = surface(el, 1.75);
  if (!surface2d) return;
  const { ctx, w, h } = surface2d;
  const t = frame.time;
  const y = h * 0.53;
  const fades = gain(s, frame.frame);
  let effort = frame.energy * fades;
  const peaks = partials(frame, 6);
  const n = Math.round(clamp(w * 0.205, 116, 300));
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const bands = peaks.map(({ j, energy }) => {
    const hz = api.frequency(s.voice.waves[j], t, s.voice.c);
    return { hz, hue: frame.colours[j].hue, energy: energy * fades * fades };
  });
  for (const c of companions) {
    const f = c.take.at(c.time, false);
    const loud = partials(f, 1)[0];
    if (!loud) continue;
    effort = Math.hypot(effort, f.energy * gain(c.take, f.frame));
    const p = f.colours[loud.j];
    bands.push({ hz: p.hz, hue: p.hue, energy: loud.energy * gain(c.take, f.frame) ** 2 });
  }
  const strength = clamp((Math.max(0, effort) * 43) ** 0.34, 0, 1.25);
  // Follow the strongest band even if a preceding note still rings.
  bands.sort((a, b) => b.energy - a.energy);
  const max = Math.max(1e-12, ...bands.map((b) => b.energy));
  if (!bands.length || strength < 0.012) {
    ctx.fillStyle = colour(api.pitchColour(frame.sweep?.hz ?? s.voice.f0).hue, 0.34);
    ctx.fillRect(0, y, w, 1);
    ctx.restore();
    return;
  }
  const freq = Math.max(16, bands[0].hz);
  const u = Float32Array.from({ length: n + 1 }, (_, j) => j / n);
  const env = u.map((x) => Math.sin(x * Math.PI) ** 1.15);
  const wide = w >= 630;
  const loops = wide ? 43 : 29;
  const phase = Math.log2(freq / 40) * 0.83 + 0.28 * Math.log2(1 + frame.frame / 80) + t * 1.18;
  const from = Math.max(0, Math.min(s.filled - 1, frame.frame));
  const period = Math.min(from, Math.ceil((2.45 * s.voice.c.rate) / freq));
  const knots = u.map((x) => {
    const at = from - (1 - x) * period;
    const i = Math.max(0, Math.floor(at));
    const v = s.mid[i] + (at - i) * ((s.mid[i + 1] ?? s.mid[i]) - s.mid[i]);
    return clamp(v / Math.max(0.005, s.peak), -1, 1);
  });
  for (let k = bands.length - 1; k >= 0; k--) {
    const band = bands[k];
    const power = (band.energy / max) ** 0.24;
    if (power < 0.026) continue;
    const level = clamp(strength * (0.2 + 0.8 * power), 0.04, 1.15);
    const rank = k === 0 ? 1 : k === 1 ? 0.87 : k === 2 ? 0.72 : 0.51;
    const angle = phase + k * 1.567 + t * (k * 0.23) + 0.28 * Math.log2(band.hz / freq);
    const tone = band.hue;
    const cycles = clamp(1.24 + 0.46 * Math.log2(Math.max(1, band.hz / freq)), 0.85, 4);
    const count = Math.round(loops * rank * (0.45 + 0.55 * power));
    const center = y + h * (0.026 * Math.sin(angle) + 0.027 * Math.cos(phase));
    const size = h * clamp(0.214 + 0.082 * power, 0.14, 0.33) * (0.64 + 0.44 * level);
    const edge = Math.min(0.66, 0.074 + 0.49 * level);
    if (k < 3) wash(ctx, w * (0.5 + 0.225 * Math.cos(angle)), center, w * 0.5, h * 0.64, tone, 0.275 * level);
    if (k < 2)
      wash(ctx, w * (0.52 - 0.31 * Math.cos(angle)), center - h * 0.04, w * 0.31, h * 0.38, tone, 0.17 * level);
    const fill = ctx.createLinearGradient(0, 0, w, 0);
    fill.addColorStop(0, colour(tone, 0));
    fill.addColorStop(0.14, colour(tone, edge * 0.68, 61));
    fill.addColorStop(0.37, colour(tone, edge, 60));
    fill.addColorStop(0.64, colour(tone, edge, 65));
    fill.addColorStop(0.88, colour(tone, edge * 0.72, 57));
    fill.addColorStop(1, colour(tone, 0));
    ctx.strokeStyle = fill;
    const drift = u.map(
      (x, j) =>
        env[j] *
        (0.44 * Math.sin(x * TAU * 0.88 + angle * 0.73) + 0.16 * Math.cos(x * TAU * 2.3 - angle) + 0.07 * knots[j]),
    );
    const phi = u.map((x) => TAU * x * cycles + angle + 0.27 * Math.sin(x * TAU * 2 + phase));
    const twist = u.map(
      (x) => 1.44 * Math.sin(5.2 * x - 2 + angle * 0.52) + 0.54 * Math.sin(TAU * x * 1.7 + angle * 0.3),
    );
    for (let line = 0; line < count; line++) {
      const z = (line / (count - 1)) * 2 - 1;
      const a = Math.sin(z * Math.PI * 0.5);
      const radial = 0.67 + 0.24 * Math.cos(z * 2.8 + angle);
      ctx.globalAlpha = clamp((0.84 - 0.29 * Math.abs(z)) * (0.44 + 0.72 * rank) * Math.sqrt(power));
      const filament = line % 11 === 0 || line === count - 1;
      ctx.lineWidth = filament ? 1.2 : 0.78;
      if (filament) ctx.globalAlpha = clamp(ctx.globalAlpha * 1.46);
      ctx.beginPath();
      for (let j = 0; j <= n; j++) {
        const x = u[j];
        const curve = Math.sin(phi[j] + a * twist[j]);
        const displacement = drift[j] + env[j] * (radial * curve + 0.16 * a * Math.cos(x * TAU + angle));
        const px = x * w + env[j] * a * 0.036 * w * Math.sin(phase + x * 3.3);
        const py = center + size * displacement;
        if (j === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

function grid(ctx: Brush, w: number, h: number) {
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(160,160,183,.13)';
  ctx.beginPath();
  for (let i = 1; i < 6; i++) {
    ctx.moveTo(0, (h * i) / 6);
    ctx.lineTo(w, (h * i) / 6);
  }
  const total = w > 420 ? 16 : 8;
  for (let i = 1; i < total; i++) {
    ctx.moveTo((w * i) / total, 0);
    ctx.lineTo((w * i) / total, h);
  }
  ctx.stroke();
}
export function pressure(el: HTMLCanvasElement, s: Take, time: number, api: Player, cycles: number) {
  const target = surface(el);
  if (!target) return;
  const { ctx, w, h } = target;
  grid(ctx, w, h);
  const hz = s.voice.c.phrase?.field ? api.sweepAt(s.voice, time / s.voice.c.rate)?.hz : undefined;
  const width = (s.voice.c.rate * cycles) / (hz ?? s.voice.f0);
  const n = Math.max(2, Math.ceil(w * 1.5));
  const { centre, cursor } = waveWindow(time, width, s.filled);
  const data = api.trace(s.mid.subarray(0, s.filled), centre, width, n);
  const abscissa = (fraction: number) => 4 + fraction * (w - 8);
  const factor = (h * 0.42) / Math.max(0.0001, data.peak);
  const ordinate = (x: number) => h * 0.5 - clamp(x * factor, -h * 0.49, h * 0.49);
  ctx.fillStyle = 'rgba(0,245,255,.27)';
  ctx.strokeStyle = '#00f5ff';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  let last = false;
  for (let j = 0; j < n; j++) {
    if (!data.valid[j]) {
      last = false;
      continue;
    }
    const x = abscissa(j / (n - 1)),
      y = ordinate(data.mean[j]);
    const top = ordinate(data.high[j]),
      bottom = ordinate(data.low[j]);
    if (bottom - top > 0.7) ctx.fillRect(x, top, 1, bottom - top);
    if (last) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
    last = true;
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(240,240,245,.6)';
  ctx.fillRect(abscissa(cursor), 0, 1, h);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(abscissa(cursor), ordinate(s.mid[time] ?? 0), 3, 0, TAU);
  ctx.fill();
  return data;
}

function plot(
  ctx: Brush,
  p: Float32Array,
  x: number,
  y: number,
  w: number,
  h: number,
  ink: string,
  pattern: number[] = [],
) {
  ctx.setLineDash(pattern);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < p.length; i++) {
    const shift = -Math.tanh(p[i] * 1.58) * h * 0.49;
    const u = x + (i / (p.length - 1)) * w;
    if (!i) ctx.moveTo(u, y + shift);
    else ctx.lineTo(u, y + shift);
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

// A fixed screen pattern makes direction legible without hue. It is applied
// only on solid pixels and fades to nothing at zero displacement.
export function textureMark(value: number, x: number, y: number) {
  if (value === 0) return 0;
  if (value < 0) return clamp(2 - Math.abs(((x + y) % 8) - 4));
  const dx = (x % 9) - 4.5,
    dy = (y % 9) - 4.5;
  return clamp((4.8 - dx * dx - dy * dy) * 0.38);
}

function pixel(data: Uint8ClampedArray, index: number, value: number, x: number, y: number) {
  const v = Math.tanh(Math.abs(value) * 2.3);
  const mark = textureMark(value, x, y) * Math.min(1, 9 * v);
  const shade = 1 - 0.72 * mark;
  const white = 172 * mark;
  data[index] = (28 + v * (value > 0 ? 8 : 155)) * shade + white;
  data[index + 1] = (38 + v * (value > 0 ? 205 : 87)) * shade + white;
  data[index + 2] = (57 + v * 192) * shade + white;
  data[index + 3] = 255;
}

const mats = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
function map(
  ctx: Brush,
  x: number,
  y: number,
  w: number,
  h: number,
  columns: number,
  rows: number,
  field: (i: number, j: number) => number | null,
) {
  let off = mats.get(ctx.canvas);
  if (!off) {
    off = document.createElement('canvas');
    mats.set(ctx.canvas, off);
  }
  if (off.width !== columns) off.width = columns;
  if (off.height !== rows) off.height = rows;
  const brush = off.getContext('2d');
  if (!brush) return;
  const image = brush.createImageData(columns, rows);
  const dx = Math.min(w / columns, 1.25),
    dy = Math.min(h / rows, 1.25);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const v = field(i, j);
      if (v !== null) pixel(image.data, (columns * j + i) * 4, v, i * dx, j * dy);
    }
  brush.putImageData(image, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off, x, y, w, h);
}

// A contrasting open circle keeps the signed field underneath visible.
function markContact(ctx: Brush, x: number, y: number) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 4, 0, TAU);
  ctx.strokeStyle = '#090910';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.75;
  ctx.stroke();
  ctx.restore();
}

/** Signed relative fields. Respect apertures and only expand an angular
 * series for radially resolved modes. An offset-loaded skin stays a ray. */
export function motion(el: HTMLCanvasElement, s: Take, f: Field, index: number) {
  const target = surface(el);
  if (!target) return;
  const { ctx, w, h } = target;
  const view: Span = f.span[index] ?? f.span[0],
    plate = f.board;
  const fade = gain(s, f.frame);
  const contact = index < 0 ? null : appliedContact(s.voice, view);
  grid(ctx, w, h);
  if (index === -1 && plate) {
    const g = plate.surface;
    const length = g.x_mm[g.rows - 1] - g.x_mm[0],
      breadth = g.y_mm[g.columns - 1] - g.y_mm[0];
    const scale = Math.min((w - 12) / length, (h - 12) / breadth);
    const width = length * scale,
      height = breadth * scale;
    const nx = Math.round(clamp(width * 1.35, g.rows, 440)),
      ny = Math.round(clamp(height * 1.35, g.columns, 380));
    map(ctx, (w - width) / 2, (h - height) / 2, width, height, nx, ny, samplePlate(plate, nx, ny, fade));
  } else if (view.radial) {
    const dim = Math.min(h, w) - 9;
    const size = Math.round(clamp(dim, 84, 174));
    map(ctx, (w - dim) / 2, (h - dim) / 2, dim, dim, size, size, sampleDisc(view.radial, view.angle, size, fade));
    if (contact !== null) {
      const r = 0.5 * dim * contact;
      markContact(ctx, w / 2 + r * Math.cos(view.angle), h / 2 - r * Math.sin(view.angle));
    }
  } else if (view.kind === 'cavity') {
    const d = clamp(view.points[0] * fade, -1, 1);
    ctx.fillStyle = d < 0 ? '#a78bfa' : '#00f5ff';
    ctx.fillRect(w / 2, h * 0.4, d * w * 0.47, h * 0.2);
    ctx.fillStyle = '#e3e7ff';
    ctx.fillRect(w / 2, h * 0.3, 1, h * 0.4);
  } else {
    ctx.fillStyle = 'rgba(200,209,231,.37)';
    ctx.fillRect(9, h * 0.5, w - 18, 1);
    if (view.kind === 'wire') {
      for (const x of [9, w - 9]) ctx.fillRect(x - 2, h * 0.5 - 8, 4, 16);
    }
    if (view.kind === 'bore' && view.profile) {
      const rmax = Math.max(...view.profile.map((a) => a[1]), 0.01);
      ctx.strokeStyle = '#9192ab';
      ctx.lineWidth = 1.2;
      for (const sign of [-1, 1]) {
        ctx.beginPath();
        for (const p of view.profile)
          ctx.lineTo(9 + ((w - 18) * p[0]) / view.mm, h * (0.5 + sign * (0.18 + (0.29 * p[1]) / rmax)));
        ctx.stroke();
      }
    }
    plot(ctx, view.points, 9, h / 2, w - 18, (h - 10) * fade, '#00f5ff');
    if (view.rotation) plot(ctx, view.rotation, 9, h / 2, w - 18, (h - 10) * fade, '#a78bfa', [6, 5]);
    if (view.lateral) plot(ctx, view.lateral, 9, h / 2, w - 18, (h - 10) * fade, '#f59e0b', [0.4, 5]);
    if (contact !== null) markContact(ctx, 9 + (w - 18) * contact, h / 2);
  }
}
