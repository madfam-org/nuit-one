/**
 * What is played, as the stage takes it: the event shape of the contract `nuit.performance/1`.
 *
 * A place is a name, never a number: `target.playable` and `target.fret` are names of the twin pack,
 * such as `string_3` and `fret_2`, and the pack holds the geometry. Every time is in seconds from the
 * start of the song's audio, the one clock the product has.
 *
 * These types are the fields the stage reads, nothing more. The contract's schema, its checker and the
 * store for its documents are not here.
 */

export interface StageTarget {
  /** What sounds: a string of the twin, by `id` or `component/id`. */
  readonly playable: string;
  /** The fret the string is stopped at, counted from the nut. Absent: the string is open. */
  readonly fret?: string;
}

export interface StageContact {
  readonly action: 'stop' | 'sound' | 'press' | 'strike' | 'touch';
  readonly with: string;
  readonly side?: 'left' | 'right';
  /** 1 thumb, 2 index, 3 middle, 4 ring, 5 little, on every instrument. */
  readonly digit?: number;
  readonly on?: string;
}

export interface StageTechnique {
  readonly kind: string;
  /** A harmonic: the fret the string is touched over. */
  readonly touch?: string;
}

export interface StageEvent {
  readonly id: number;
  /** Seconds from the start of the song's audio. */
  readonly onset: number;
  readonly offset: number;
  /** The MIDI note that sounds. */
  readonly note?: number;
  readonly velocity?: number;
  readonly target?: StageTarget;
  readonly by?: readonly StageContact[];
  /** Events with one group start together. */
  readonly group?: number;
  readonly techniques?: readonly StageTechnique[];
}

/** An event shorter than this is still shown sounding for this long. */
export const MIN_SOUNDING_SECONDS = 0.12;

export interface EventIndex {
  /** Events with finite times, by onset and then id. */
  readonly events: readonly StageEvent[];
  /** The longest an event sounds: bounds how far back a sounding event can start. */
  readonly longest: number;
  /** The end of the last event. */
  readonly end: number;
}

/** When an event stops being shown as sounding. */
export function soundingEnd(event: StageEvent): number {
  return Math.max(event.offset, event.onset + MIN_SOUNDING_SECONDS);
}

function isTimed(event: StageEvent): boolean {
  return Number.isFinite(event.onset) && Number.isFinite(event.offset) && event.onset >= 0;
}

/** Sorts the events once, so that the queries below are binary searches. */
export function indexEvents(events: readonly StageEvent[]): EventIndex {
  const sorted = events.filter(isTimed).sort((a, b) => a.onset - b.onset || a.id - b.id);
  let longest = 0;
  let end = 0;
  for (const event of sorted) {
    longest = Math.max(longest, soundingEnd(event) - event.onset);
    end = Math.max(end, soundingEnd(event));
  }
  return { events: sorted, longest, end };
}

/** The first index whose onset is greater than `time`. */
function firstAfter(events: readonly StageEvent[], time: number): number {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const event = events[mid];
    if (event !== undefined && event.onset <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The events that started at or before `time` and whose sound, with `tail` seconds after it, has not
 * ended: what sounds now and, with a tail, what is still ringing out.
 */
export function startedBefore(index: EventIndex, time: number, tail = 0): StageEvent[] {
  const out: StageEvent[] = [];
  const stop = firstAfter(index.events, time);
  const earliest = time - index.longest - tail;
  for (let i = stop - 1; i >= 0; i -= 1) {
    const event = index.events[i];
    if (event === undefined || event.onset < earliest) break;
    if (time < soundingEnd(event) + tail) out.push(event);
  }
  return out.reverse();
}

/** The events that sound at `time`: `onset <= time < end`. */
export function soundingAt(index: EventIndex, time: number): StageEvent[] {
  return startedBefore(index, time, 0);
}

/** The events that start after `time` and no later than `time + window`, soonest first. */
export function comingAfter(index: EventIndex, time: number, window: number): StageEvent[] {
  const out: StageEvent[] = [];
  for (let i = firstAfter(index.events, time); i < index.events.length; i += 1) {
    const event = index.events[i];
    if (event === undefined || event.onset > time + window) break;
    out.push(event);
  }
  return out;
}

/** Two onsets this close are one moment: a chord whose notes carry different groups still starts together. */
const SAME_MOMENT_SECONDS = 1e-6;

/**
 * What is next: the events of the soonest start after `time`, however far away it is. They share
 * an onset, or a group with the first of them.
 */
export function nextAfter(index: EventIndex, time: number): StageEvent[] {
  const start = firstAfter(index.events, time);
  const first = index.events[start];
  if (first === undefined) return [];
  const out: StageEvent[] = [first];
  for (let i = start + 1; i < index.events.length; i += 1) {
    const event = index.events[i];
    if (event === undefined) break;
    const together =
      event.onset - first.onset <= SAME_MOMENT_SECONDS || (first.group !== undefined && event.group === first.group);
    if (!together) break;
    out.push(event);
  }
  return out;
}
