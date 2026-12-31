import type { GuitarPerformance } from '@nuit-one/shared';
import type { TwinData } from '@nuit-one/stage';
import { type Instrument, partial } from './instrument.js';
import { type Performance, readScore, writeScore } from './score.js';
import type { Stroke } from './string.js';

export interface Piece {
  title: string;
  score: GuitarPerformance;
  gestures: Performance;
}

/** Only rebuilt, bounded note data goes to the views. Never render imported annotations. */
export function localPiece(title: string, gestures: Performance, twin: TwinData): Piece {
  const score = writeScore(gestures, twin);
  return { title, gestures, score };
}

export async function openPiece(file: File, twin: TwinData) {
  if (file.size > 1024 * 1024) throw new Error('Choose a guitar score under 1 MB.');
  const data: unknown = JSON.parse(await file.text());
  const title = file.name.replace(/\.json$/i, '').slice(0, 56) || 'Local score';
  const piece = localPiece(title, readScore(data, twin), twin);
  const source = (data as GuitarPerformance).source;
  const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 1024) : undefined);
  const { score } = piece;
  piece.score = {
    ...score,
    source: {
      ...score.source,
      id: text(source.id) || score.source.id,
      title: text(source.title) || score.source.title,
      license: text(source.license),
      uploader: text(source.uploader),
    },
  };
  return piece;
}

export function atTime(hits: readonly Stroke[], now: number) {
  const strings = Array<Stroke | null>(6).fill(null);
  let next: Stroke | null = null,
    last: Stroke | null = null;
  for (const h of hits) {
    if (h.onset > now) {
      if (!next || next.onset > h.onset) next = h;
      continue;
    }
    const old = strings[h.string - 1];
    if (!old || h.onset >= old.onset) strings[h.string - 1] = h;
    if (!last || last.onset <= h.onset) last = h;
  }
  for (const [i, h] of strings.entries()) if (h && h.onset + h.duration <= now) strings[i] = null;
  return { strings, last, next };
}

const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export function noteName(midi: number) {
  return names[midi % 12] + (Math.floor(midi / 12) - 1);
}
export function reading(instrument: Instrument, h: Stroke) {
  const c = instrument.courses[h.string - 1];
  const f = c.stops[h.fret];
  const n = h.touch ? c.stops[h.touch].touch : 1;
  const midi = f.midi + Math.round(12 * Math.log2(n));
  return {
    label: noteName(midi),
    location: `String ${h.string} · ${h.touch ? `touch ${h.touch}` : h.fret ? `fret ${h.fret}` : 'open'}`,
    hz: partial(f, n) * 2 ** ((h.cents ?? 0) / 1200),
    lengthMm: f.length * 1000,
    tensionN: f.tension,
  };
}

export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
