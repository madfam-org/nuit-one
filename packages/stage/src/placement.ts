/**
 * Where an event lands on the twin: the names of its target, resolved in the pack to a string, a
 * fret and a point.
 *
 * A stopped note is placed where its own string crosses the fret, the string's `frets[].point` in
 * the pack. The fret's own contact is the middle of the fret, which is where a barré lies and not
 * where one finger lands.
 */

import type { StageEvent } from './events.js';
import type { TwinFret, TwinIndex, TwinPlayable, TwinString, Vec3 } from './twin.js';

export type PlacementKind = 'open' | 'stop' | 'harmonic';

export interface Placement {
  readonly event: StageEvent;
  readonly kind: PlacementKind;
  readonly string: TwinString;
  /** The fret a stop is held at, or a harmonic is touched over. Absent on an open string. */
  readonly fret?: TwinFret;
  /** The fret playable that lights for a stop. */
  readonly fretPlayable?: TwinPlayable;
  /** Where the target is shown: the crossing of string and fret, or the string's nut end when open. */
  readonly point: Vec3;
  /** Millimetres from the nut end to where the vibrating length starts: 0 unless stopped. */
  readonly stopDistance: number;
  /** How many half-waves the string is drawn with: 1, or the partial a harmonic sounds. */
  readonly mode: number;
}

export interface PlacedEvents {
  readonly placed: readonly Placement[];
  readonly byEventId: ReadonlyMap<number, Placement>;
  /** Why an event with a target could not be placed, one line each. */
  readonly problems: readonly string[];
  /** Events with no target: a tap on the body, a rest. The stage has no place to show them. */
  readonly untargeted: number;
}

const HARMONIC_PARTIALS = [2, 3, 4, 5, 6, 7, 8] as const;
/** How far, in partial-lengths, a touched fret may lie from a node and still be that harmonic. */
const NODE_TOLERANCE = 0.06;

/**
 * The partial a natural harmonic sounds when the string is touched `fraction` of the way along it:
 * the lowest whose node lies there. 2 at the middle, 3 at a third, and so on. 1 when no node of a
 * low partial is near: the string is then drawn moving as a whole.
 */
export function harmonicPartial(fraction: number): number {
  for (const partial of HARMONIC_PARTIALS) {
    const nodes = fraction * partial;
    const nearest = Math.round(nodes);
    if (nearest > 0 && nearest < partial && Math.abs(nodes - nearest) <= NODE_TOLERANCE) return partial;
  }
  return 1;
}

function touchedFret(event: StageEvent): string | undefined {
  for (const technique of event.techniques ?? []) {
    if (technique.kind === 'harmonic' && technique.touch) return technique.touch;
  }
  return undefined;
}

/** `string_3` and `neck/string_3` both name the fret list's own ids without their component. */
function bareId(ref: string): string {
  const cut = ref.lastIndexOf('/');
  return cut === -1 ? ref : ref.slice(cut + 1);
}

function place(index: TwinIndex, event: StageEvent): Placement | string {
  const target = event.target;
  if (!target) return 'no target';
  const string = index.string(target.playable);
  if (!string) return `no string named ${target.playable} in the twin`;

  const stopRef = target.fret;
  const touchRef = stopRef === undefined ? touchedFret(event) : undefined;
  const fretRef = stopRef ?? touchRef;
  if (fretRef === undefined) {
    return { event, kind: 'open', string, point: string.nut, stopDistance: 0, mode: 1 };
  }

  const fretPlayable = index.fret(fretRef);
  const fret = fretPlayable ? string.fretById.get(fretPlayable.id) : string.fretById.get(bareId(fretRef));
  if (!fretPlayable || !fret) return `no fret named ${fretRef} on ${target.playable} in the twin`;

  if (stopRef !== undefined) {
    return { event, kind: 'stop', string, fret, fretPlayable, point: fret.point, stopDistance: fret.distance, mode: 1 };
  }
  return {
    event,
    kind: 'harmonic',
    string,
    fret,
    fretPlayable,
    point: fret.point,
    stopDistance: 0,
    mode: harmonicPartial(fret.distance / string.length),
  };
}

/** Resolves every event's target in the twin. An event that cannot be placed is reported, not guessed. */
export function placeEvents(index: TwinIndex, events: readonly StageEvent[]): PlacedEvents {
  const placed: Placement[] = [];
  const byEventId = new Map<number, Placement>();
  const problems: string[] = [];
  let untargeted = 0;
  for (const event of events) {
    if (!event.target) {
      untargeted += 1;
      continue;
    }
    const result = place(index, event);
    if (typeof result === 'string') {
      problems.push(`event ${event.id}: ${result}`);
      continue;
    }
    placed.push(result);
    byEventId.set(event.id, result);
  }
  return { placed, byEventId, problems, untargeted };
}
