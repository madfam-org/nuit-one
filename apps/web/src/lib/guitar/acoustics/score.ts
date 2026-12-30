/** Original, local guitar performances. No file, URL or media in a score is opened. */
import { GUITAR_PERFORMANCE_SCHEMA, type GuitarPerformance, type GuitarTechnique } from '@nuit-one/shared';
import { indexTwin, type TwinData } from '@nuit-one/stage';
import { isGuitarPerformance } from '../timeline.js';
import {
  baseSetup,
  bridge,
  buildInstrument,
  finger,
  type Instrument,
  inputs,
  type Setup,
  validSetup,
  within,
} from './instrument.js';
import { checkStroke, checkTap, MAX_DURATION, MAX_NOTES, type Tap } from './solver.js';
import type { Stroke } from './string.js';

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const techniquesAllowed = new Set([
  'vibrato',
  'bend',
  'slide',
  'hammer-on',
  'pull-off',
  'harmonic',
  'strum',
  'rasgueado',
  'staccato',
  'accent',
  'let-ring',
]);
interface NoteSettings {
  pickMm: number;
  palm: number;
}
interface TakeSettings {
  version: 1;
  twin: string;
  commons: string;
  setup: Setup;
  hand: Record<string, NoteSettings>;
}

export interface Performance {
  setup: Setup;
  hits: Stroke[];
  taps?: Tap[];
}

export function holdTime(hits: readonly Stroke[]) {
  return hits.reduce((end, h) => Math.max(end, h.onset + h.duration), 0);
}

function badScore(message: string): never {
  throw new Error(message);
}

function gesture(note: GuitarPerformance['notes'][number], model: Instrument, hand?: NoteSettings): Stroke {
  const techniques = note.techniques ?? [];
  if (
    !Array.isArray(techniques) ||
    techniques.length > 12 ||
    techniques.some(
      (t) =>
        !t ||
        !techniquesAllowed.has(t.kind) ||
        (t.direction !== undefined && t.direction !== 'up' && t.direction !== 'down') ||
        (t.extentCents !== undefined && !within(t.extentCents, 0, 250)) ||
        (t.rateHz !== undefined && !within(t.rateHz, 1, 12)),
    ) ||
    new Set(techniques.map((t) => t.kind)).size !== techniques.length ||
    techniques.filter((t) => ['harmonic', 'hammer-on', 'slide', 'pull-off'].includes(t.kind)).length > 1 ||
    (note.timbre != null && !['ponticello', 'tasto', 'ordinario'].includes(note.timbre)) ||
    (note.articulation != null && !['legato', 'accent', 'staccato'].includes(note.articulation)) ||
    (note.cents !== undefined && !within(note.cents, -100, 100)) ||
    !Number.isInteger(note.string) ||
    !Number.isInteger(note.fret)
  )
    return badScore('Each note needs a string and fret from this neck.');
  const string = note.string ?? 0,
    course = model.courses[string - 1];
  const touch = techniques.find((t) => t.kind === 'harmonic');
  const fret = touch ? 0 : (note.fret ?? -1);
  const stop = course?.stops[fret];
  const at = touch?.harmonicFret ?? note.fret ?? -1;
  const mode = touch ? course?.stops[at]?.touch : 1;
  if (
    !stop ||
    !mode ||
    (touch && (at !== note.fret || mode === 1 || (note.lhFinger ?? 0) !== 0)) ||
    note.midi !== stop.midi + Math.round(12 * Math.log2(mode))
  ) {
    return badScore('A note or harmonic does not match its position on the neck.');
  }
  const vib = techniques.find((t) => t.kind === 'vibrato');
  const bend = techniques.find((t) => t.kind === 'bend');
  const legato = techniques.find((t) => t.kind === 'slide' || t.kind === 'hammer-on' || t.kind === 'pull-off');
  const staccato = note.articulation === 'staccato' || techniques.some((t) => t.kind === 'staccato');
  const accent = note.articulation === 'accent' || techniques.some((t) => t.kind === 'accent');
  const sweep = techniques.find((t) => t.kind === 'strum' || t.kind === 'rasgueado');
  const rings = techniques.some((t) => t.kind === 'let-ring');
  let duration = Math.max(0.005, note.offset - note.onset);
  if (rings) duration = Math.max(duration, 1.7);
  if (staccato) duration = Math.max(0.005, Math.min(duration * 0.55, 0.19));
  const position =
    note.timbre === 'ponticello' ? bridge.from_saddle_mm : note.timbre === 'tasto' ? 162 : finger.from_saddle_mm;
  const h: Stroke = {
    string,
    fret,
    velocity: accent ? Math.min(127, note.velocity + 12) : note.velocity,
    onset: note.onset,
    duration,
    pickMm: hand?.pickMm ?? position,
    palm: hand?.palm ?? 0,
    ...(note.rhFinger != null ? { finger: note.rhFinger } : {}),
    ...(note.lhFinger != null ? { leftFinger: note.lhFinger } : {}),
    ...(sweep?.direction ? { direction: sweep.direction } : {}),
    ...(touch ? { touch: at } : {}),
    ...(legato ? { attack: legato.kind as Stroke['attack'] } : {}),
    ...(vib ? { vibratoHz: vib.rateHz ?? 5.3, vibratoCents: vib.extentCents ?? 16 } : {}),
    ...(bend ? { bendCents: (bend.direction === 'down' ? -1 : 1) * (bend.extentCents ?? 100) } : {}),
    ...(note.cents ? { cents: note.cents } : {}),
  };
  checkStroke(model, h);
  return h;
}

/** Verify named stops as well as pitch. Unsupported parts fail before any sound is scheduled. */
export function readScore(data: unknown, twin: TwinData): Performance {
  if (
    !isGuitarPerformance(data) ||
    data.source.kind !== 'synthetic' ||
    data.instrument.family !== 'guitar' ||
    data.instrument.variant !== 'classical' ||
    (data.events !== undefined &&
      (!Array.isArray(data.events) || data.events.length > MAX_NOTES || data.events.some((t) => !isMap(t)))) ||
    !data.notes.length ||
    data.notes.length > MAX_NOTES
  )
    return badScore(`Choose an original Nuit One guitar score with up to ${MAX_NOTES} notes.`);
  const {
    instrument: { geometry, tuning },
    style,
  } = data;
  const take = style?.acoustic as TakeSettings | undefined;
  // Only this earlier neck has byte-verified, identical playing coordinates.
  const legacy = take?.twin === inputs.compatible_neck;
  const setup =
    legacy && isMap(take?.setup)
      ? { ...take.setup, fanPercent: 100, bridgePercent: 100 }
      : take === undefined
        ? { ...baseSetup, referenceHz: tuning.referenceHz }
        : take?.setup;
  if (
    take !== undefined &&
    (!isMap(take) ||
      take.version !== 1 ||
      (!legacy && take.twin !== inputs.geometry.twin_sha256) ||
      take.commons !== inputs.commons ||
      !setup ||
      !validSetup(setup) ||
      setup.referenceHz !== tuning.referenceHz ||
      !isMap(take.hand) ||
      Object.keys(take.hand).length !== data.notes.length)
  )
    return badScore('This take uses another instrument or an unsupported setup.');
  if (!setup || !validSetup(setup)) return badScore('Use an A4 setting from 400 to 480 Hz.');
  const model = buildInstrument(twin, setup);
  const index = indexTwin(twin);
  // The demo's positions are rounded to micrometres. Accept that precision, but
  // never silently substitute this pack for the geometry of another guitar.
  const near = (a: number, b: number) => Number.isFinite(a) && Math.abs(a - b) <= 0.001;
  const matches = (p: readonly number[] | undefined, q: readonly number[]) =>
    p === undefined || (Array.isArray(p) && p.length === 2 && near(p[0], q[0]) && near(p[1], q[1]));
  if (
    geometry.scaleLengthMm !== inputs.preset.scale_length ||
    geometry.fretCount !== 19 ||
    geometry.fretsToBody !== inputs.preset.joint_fret ||
    geometry.nutWidthMm !== inputs.preset.nut_width ||
    (geometry.widthAtBodyJointMm !== undefined && geometry.widthAtBodyJointMm !== inputs.preset.heel_width) ||
    geometry.fretPositionsMm.length !== 20 ||
    geometry.fretPositionsMm[0] !== 0 ||
    index.frets.some((f, i) => !near(geometry.fretPositionsMm[i + 1], f.contact.origin[0])) ||
    geometry.strings.length !== 6 ||
    geometry.strings.some((s, i) => {
      const course = model.courses[5 - i],
        string = index.string(course.id);
      return (
        !s ||
        !string ||
        s.stringNumber !== course.number ||
        s.openMidi !== course.stops[0].midi ||
        !matches(s.nut, string.nut) ||
        !matches(s.saddle, string.saddle)
      );
    }) ||
    tuning.capo !== 0 ||
    !Array.isArray(tuning.openMidi) ||
    tuning.openMidi.length !== 6 ||
    model.courses.some((c) => c.stops[0].midi !== tuning.openMidi[6 - c.number]) ||
    tuning.offsetCents ||
    tuning.intonationSpreadCents ||
    (data.instrument.twinRef && data.instrument.twinRef !== `preset:${inputs.geometry.preset}`)
  )
    return badScore('Use the classical 650 mm neck in standard tuning without a capo.');
  const ids = new Set<number>();
  const hits: Stroke[] = [];
  const last = new Map<number, (typeof data.notes)[number]>();
  const taps = (data.events ?? [])
    .map(({ time, kind, strength }) => ({ time, kind, strength: strength ?? 0.6 }))
    .sort((a, b) => a.time - b.time);
  let prior = -1;
  if (taps.length + data.notes.length > MAX_NOTES) return badScore('Too many events.');
  for (const t of taps) {
    checkTap(t);
    if (t.time - prior < 0.005) return badScore('Body taps are too close together.');
    prior = t.time;
  }
  for (const n of [...data.notes].sort((a, b) => a.onset - b.onset || a.id - b.id)) {
    const hand = take?.hand[String(n.id)];
    if (
      !Number.isSafeInteger(n.id) ||
      n.id < 0 ||
      ids.has(n.id) ||
      !within(n.onset, 0, MAX_DURATION) ||
      !within(n.offset - n.onset, 0.005 - 1e-10, MAX_DURATION) ||
      n.offset > MAX_DURATION + 5 ||
      !Number.isInteger(n.velocity) ||
      !within(n.velocity, 1, 127) ||
      (take && (!hand || !Number.isFinite(hand.pickMm) || !Number.isFinite(hand.palm)))
    )
      return badScore('Check each note’s number, timing, velocity and contact.');
    ids.add(n.id);
    const h = gesture(n, model, hand);
    const before = last.get(h.string);
    if (before && n.onset - before.onset < 0.0049) return badScore('Plucks on one string must be at least 5 ms apart.');
    if (h.attack) {
      const origin = n.techniques?.find((t) => t.kind === h.attack)?.fromNote;
      if (!before || (origin !== undefined && origin !== before.id) || before.offset < n.onset - 0.074)
        return badScore('A connected note needs a preceding note on the same string.');
    }
    last.set(h.string, n);
    hits.push(h);
  }
  // Copy only model inputs. Never pass imported metadata or arbitrary nested objects to the audio thread.
  const { referenceHz, depthMm, plateMm, holeMm, fanPercent, bridgePercent } = setup;
  return { hits, setup: { referenceHz, depthMm, plateMm, holeMm, fanPercent, bridgePercent }, taps };
}

function techniquesOf(h: Stroke): GuitarTechnique[] {
  const out: GuitarTechnique[] = [];
  if (h.direction) out.push({ kind: 'strum', direction: h.direction });
  if (h.touch) out.push({ kind: 'harmonic', harmonicFret: h.touch });
  if (h.attack) out.push({ kind: h.attack });
  if (h.vibratoCents) out.push({ kind: 'vibrato', rateHz: h.vibratoHz, extentCents: h.vibratoCents });
  if (h.bendCents)
    out.push({ kind: 'bend', extentCents: Math.abs(h.bendCents), direction: h.bendCents > 0 ? 'up' : 'down' });
  return out;
}

/** Keep the existing published guitar document. style.acoustic adds replay settings. */
export function writeScore({ setup, hits, taps = [] }: Performance, twin: TwinData): GuitarPerformance {
  const index = indexTwin(twin);
  const instrument = buildInstrument(twin, setup);
  const preset = inputs.preset;
  const strings = instrument.courses
    .map((course) => {
      const s = index.string(course.id);
      if (!s) throw new Error('Missing string');
      return {
        stringNumber: course.number,
        openMidi: course.stops[0].midi,
        nut: [s.nut[0], s.nut[1]] as const,
        saddle: [s.saddle[0], s.saddle[1]] as const,
      };
    })
    .reverse();
  const hand: TakeSettings['hand'] = {};
  const notes = hits.map((h, id) => {
    checkStroke(instrument, h);
    hand[String(id)] = { pickMm: h.pickMm, palm: h.palm };
    const c = instrument.courses[h.string - 1];
    const midi = c.stops[h.fret].midi + (h.touch ? Math.round(12 * Math.log2(c.stops[h.touch].touch)) : 0);
    return {
      id,
      onset: h.onset,
      offset: h.onset + h.duration,
      midi,
      velocity: h.velocity,
      string: h.string,
      fret: h.touch ?? h.fret,
      confidence: 1,
      lhFinger: h.leftFinger,
      rhFinger: h.finger,
      techniques: techniquesOf(h),
      cents: h.cents,
    };
  });
  const acoustic: TakeSettings = {
    version: 1,
    setup,
    twin: inputs.geometry.twin_sha256,
    commons: inputs.commons,
    hand,
  };
  return {
    schema: GUITAR_PERFORMANCE_SCHEMA,
    engine: { name: 'nuit-one-guitar', version: '1' },
    source: {
      kind: 'synthetic',
      id: 'local-take',
      title: 'Guitar take',
      durationSec: Math.max(holdTime(hits), ...taps.map((t) => t.time)),
    },
    instrument: {
      family: 'guitar',
      variant: 'classical',
      twinRef: `preset:${inputs.geometry.preset}`,
      geometry: {
        scaleLengthMm: preset.scale_length,
        fretCount: index.frets.length,
        fretsToBody: preset.joint_fret,
        nutWidthMm: preset.nut_width,
        widthAtBodyJointMm: preset.heel_width,
        fretPositionsMm: [0, ...index.frets.map((p) => p.contact.origin[0])],
        strings,
      },
      tuning: { name: 'standard', openMidi: strings.map((s) => s.openMidi), referenceHz: setup.referenceHz, capo: 0 },
    },
    timing: { source: 'free time', beats: [], downbeats: [], beatsPerBar: 4, beatUnit: 4, tempoBpm: 60 },
    notes,
    events: taps,
    style: { acoustic },
    quality: { notesTotal: notes.length, notesFingered: notes.length, warnings: [] },
  };
}
