/**
 * What the stage shows at one moment, as a pure function of song time.
 *
 * Audio is the only clock. Nothing here keeps state between calls or reads a clock of its own: the
 * same time gives the same frame, so a paused stage is still, and seeking needs no reset.
 */

import {
  comingAfter,
  type EventIndex,
  indexEvents,
  nextAfter,
  type StageEvent,
  soundingEnd,
  startedBefore,
} from './events.js';
import { type PlacedEvents, type Placement, placeEvents } from './placement.js';
import type { TwinIndex } from './twin.js';

export interface StageSettings {
  /** Seconds before its onset that a coming target starts to close in. */
  readonly lookAheadSeconds: number;
  /** Seconds a string takes to come to rest after its note ends. */
  readonly releaseSeconds: number;
  /** Seconds in which a sounding string loses about two thirds of its swing. */
  readonly decaySeconds: number;
  /**
   * The widest a string is drawn swinging, in millimetres at its middle. Larger than life: a real
   * string moves about a millimetre, which a screen would not show.
   */
  readonly amplitudeMm: number;
}

export const DEFAULT_SETTINGS: StageSettings = {
  lookAheadSeconds: 1.2,
  releaseSeconds: 0.18,
  decaySeconds: 0.9,
  amplitudeMm: 3,
};

/** Everything the frames of one part on one twin are computed from. Built once. */
export interface StageModel {
  readonly twin: TwinIndex;
  /** The events that have a place on the twin, in time order. */
  readonly events: EventIndex;
  readonly placed: PlacedEvents;
  readonly settings: StageSettings;
}

export function buildStageModel(
  twin: TwinIndex,
  events: readonly StageEvent[],
  settings: Partial<StageSettings> = {},
): StageModel {
  const placed = endAtNextOnString(placeEvents(twin, events));
  return {
    twin,
    // Only what has a place on the twin: an event with none does not stand between now and what is next.
    events: indexEvents(placed.placed.map((placement) => placement.event)),
    placed,
    settings: { ...DEFAULT_SETTINGS, ...settings },
  };
}

/**
 * A string sounds one note at a time: a note ends when the next one starts on its string, however
 * long it was written. Without this a long note would be shown sounding again after a short one
 * played over it.
 */
function endAtNextOnString(placed: PlacedEvents): PlacedEvents {
  const byString = new Map<string, Placement[]>();
  for (const placement of placed.placed) {
    const node = placement.string.playable.node;
    byString.set(node, [...(byString.get(node) ?? []), placement]);
  }
  const ended = new Map<number, Placement>();
  for (const onString of byString.values()) {
    const inOrder = [...onString].sort((a, b) => a.event.onset - b.event.onset || a.event.id - b.event.id);
    inOrder.forEach((placement, i) => {
      const next = inOrder.slice(i + 1).find((later) => later.event.onset > placement.event.onset);
      const event = placement.event;
      const cut = next && next.event.onset < event.offset ? { ...event, offset: next.event.onset } : event;
      ended.set(event.id, cut === event ? placement : { ...placement, event: cut });
    });
  }
  const list = placed.placed.map((placement) => ended.get(placement.event.id) ?? placement);
  return { ...placed, placed: list, byEventId: new Map(list.map((placement) => [placement.event.id, placement])) };
}

export type MarkState = 'sounding' | 'next' | 'coming';

/** A target the stage marks: one that sounds now, the next one, or one that is coming. */
export interface TargetMark {
  readonly placement: Placement;
  readonly state: MarkState;
  /** Seconds until the onset. 0 while sounding. */
  readonly lead: number;
  /** 0 when the target is a full look-ahead away or more, 1 at its onset and while it sounds. */
  readonly approach: number;
}

/** How one string of the twin is drawn at this moment. */
export interface StringMotion {
  /** Millimetres the middle of the vibrating length is off its rest line, signed. */
  readonly deflection: number;
  /** 0 at rest, up to 1 just after a loud note starts. */
  readonly level: number;
  /** Millimetres from the nut end to where the vibrating length starts. */
  readonly stopDistance: number;
  /** Half-waves along the vibrating length. */
  readonly mode: number;
  /** True while a note sounds on it, false at rest and while it rings out. */
  readonly sounding: boolean;
}

export interface StageFrame {
  readonly time: number;
  readonly marks: readonly TargetMark[];
  /** One entry per string of the twin, in the twin's order. */
  readonly strings: readonly StringMotion[];
  /** The model nodes of the frets held by a note that sounds now. */
  readonly litFretNodes: readonly string[];
  readonly sounding: readonly Placement[];
  readonly next: readonly Placement[];
}

const AT_REST: StringMotion = { deflection: 0, level: 0, stopDistance: 0, mode: 1, sounding: false };

const TAU = Math.PI * 2;

/**
 * How fast a string is drawn swinging. Not its pitch, which is far above what a screen can show:
 * a slow swing that rises with the note, from about 5 a second on the low E to 10 on the high one.
 */
export function swingHz(note: number | undefined): number {
  const semitonesAboveLowE = (note ?? 52) - 40;
  return Math.min(12, Math.max(4, 5 * 2 ** (semitonesAboveLowE / 24)));
}

/** A string's motion for the latest note on it, `age` seconds after that note started. */
export function stringMotion(placement: Placement, time: number, settings: StageSettings): StringMotion {
  const event = placement.event;
  const age = time - event.onset;
  const end = soundingEnd(event);
  if (age < 0 || time >= end + settings.releaseSeconds) return AT_REST;
  const loudness = 0.35 + 0.65 * (Math.min(127, Math.max(1, event.velocity ?? 80)) / 127);
  const release = time < end ? 1 : 1 - (time - end) / settings.releaseSeconds;
  const level = loudness * Math.exp(-age / settings.decaySeconds) * release;
  return {
    deflection: settings.amplitudeMm * level * Math.sin(TAU * swingHz(event.note) * age),
    level,
    stopDistance: placement.stopDistance,
    mode: placement.mode,
    sounding: time < end,
  };
}

/** The frame at `time` seconds of the song. */
export function stageFrame(model: StageModel, time: number): StageFrame {
  const { twin, events, placed, settings } = model;
  const t = Number.isFinite(time) ? time : 0;

  // The latest note started on each string decides how that string moves, while it sounds and as it rings out.
  const latestOnString = new Map<string, Placement>();
  const sounding: Placement[] = [];
  for (const event of startedBefore(events, t, settings.releaseSeconds)) {
    const placement = placed.byEventId.get(event.id);
    if (!placement) continue;
    latestOnString.set(placement.string.playable.node, placement);
    if (t < soundingEnd(event)) sounding.push(placement);
  }
  const strings = twin.strings.map((string) => {
    const placement = latestOnString.get(string.playable.node);
    return placement ? stringMotion(placement, t, settings) : AT_REST;
  });

  // A string shows its latest note only: an earlier one still held on the same string is under it.
  const audible = sounding.filter((p) => latestOnString.get(p.string.playable.node) === p);
  const marks: TargetMark[] = audible.map((placement) => ({ placement, state: 'sounding', lead: 0, approach: 1 }));
  const litFretNodes: string[] = [];
  for (const placement of audible) {
    if (placement.kind === 'stop' && placement.fretPlayable) litFretNodes.push(placement.fretPlayable.node);
  }

  const nextIds = new Set<number>();
  const next: Placement[] = [];
  const mark = (event: StageEvent, state: MarkState): void => {
    const placement = placed.byEventId.get(event.id);
    if (!placement) return;
    const lead = event.onset - t;
    const approach = Math.min(1, Math.max(0, 1 - lead / settings.lookAheadSeconds));
    marks.push({ placement, state, lead, approach });
    if (state === 'next') next.push(placement);
  };
  for (const event of nextAfter(events, t)) {
    nextIds.add(event.id);
    mark(event, 'next');
  }
  for (const event of comingAfter(events, t, settings.lookAheadSeconds)) {
    if (!nextIds.has(event.id)) mark(event, 'coming');
  }

  return { time: t, marks, strings, litFretNodes, sounding: audible, next };
}

/** A target in words, for a label and for a screen reader: «String 3, fret 2». */
export function describePlacement(placement: Placement): string {
  const playable = placement.string.playable;
  const name = playable.label?.en ?? playable.id;
  if (placement.kind === 'open' || !placement.fret) return `${name}, open`;
  if (placement.kind === 'harmonic') return `${name}, harmonic over fret ${placement.fret.index}`;
  return `${name}, fret ${placement.fret.index}`;
}
