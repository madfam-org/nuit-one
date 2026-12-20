/**
 * From a `nuit.guitar-performance/1` document to the events the 3D stage draws.
 *
 * A stand-in. The stage takes the event shape of the general contract, `nuit.performance/1`, in
 * which a place is a name of the twin pack. The transcriber still writes the guitar contract, and
 * the general contract's own schema, checker and converter are not in this repository yet. Until
 * they are, this carries only what the stage reads: when, which note, which string and fret by the
 * twin's names, the group, and the fingers.
 *
 * - String n is `string_n`, with string 1 the highest.
 * - Frets are counted from the nut: the guitar contract counts them from the capo, so the capo is
 *   added back. An open string has no fret.
 * - A natural harmonic is an open string touched over a fret. The guitar contract writes that fret
 *   as the note's fret.
 * - Left-hand fingers 1 to 4 from the index become 2 to 5, and p i m a c become 1 to 5: one
 *   numbering from the thumb on both hands.
 *
 * A tap on the body (`events[]` in the guitar contract) has no place on a neck and is left out.
 */

import type { GuitarNote, GuitarPerformance, RightHandFinger } from '@nuit-one/shared';
import type { StageContact, StageEvent, StageTechnique } from '@nuit-one/stage';

const RIGHT_HAND: Readonly<Record<RightHandFinger, { readonly with: string; readonly digit: number }>> = {
  p: { with: 'thumb', digit: 1 },
  i: { with: 'finger', digit: 2 },
  m: { with: 'finger', digit: 3 },
  a: { with: 'finger', digit: 4 },
  c: { with: 'finger', digit: 5 },
};

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function toStageEvent(note: GuitarNote, capo: number): StageEvent {
  const fretRef = (fret: number): string => `fret_${fret + capo}`;

  const techniques: StageTechnique[] = [];
  let touched: string | undefined;
  for (const technique of note.techniques ?? []) {
    if (isCount(technique.harmonicFret)) {
      touched = fretRef(technique.harmonicFret);
      techniques.push({ kind: technique.kind, touch: touched });
    } else {
      techniques.push({ kind: technique.kind });
    }
  }

  const base = {
    id: note.id,
    onset: note.onset,
    offset: note.offset,
    note: note.midi,
    velocity: note.velocity,
    ...(isCount(note.event) ? { group: note.event } : {}),
    ...(note.techniques ? { techniques } : {}),
  };
  if (!isCount(note.string) || note.string < 1 || !isCount(note.fret)) return base;

  const leftFinger = isCount(note.lhFinger) ? note.lhFinger : 0;
  const naturalHarmonic = touched !== undefined && leftFinger === 0;
  const stopped = note.fret > 0 && !naturalHarmonic;

  const by: StageContact[] = [];
  if (stopped && leftFinger >= 1 && leftFinger <= 4) {
    by.push({ action: 'stop', with: 'finger', side: 'left', digit: leftFinger + 1 });
  }
  const rightFinger = note.rhFinger ? RIGHT_HAND[note.rhFinger] : undefined;
  if (rightFinger) by.push({ action: 'sound', with: rightFinger.with, side: 'right', digit: rightFinger.digit });

  return {
    ...base,
    target: { playable: `string_${note.string}`, ...(stopped ? { fret: fretRef(note.fret) } : {}) },
    ...(by.length > 0 ? { by } : {}),
  };
}

/** The notes of a guitar performance as stage events, by onset and then id. */
export function toStageEvents(performance: GuitarPerformance): StageEvent[] {
  const capo = isCount(performance.instrument.tuning.capo) ? performance.instrument.tuning.capo : 0;
  return performance.notes.map((note) => toStageEvent(note, capo)).sort((a, b) => a.onset - b.onset || a.id - b.id);
}
