import type { NoteEvent } from '@nuit-one/shared';

/**
 * The demo songs: two short original pieces made for this repository, whose recordings are in
 * `static/demo/<slug>`. The notes here are the notes of those recordings (`demo-tracks.test.ts` listens
 * to them), since they are what a player is scored against.
 */
interface DemoSong {
  slug: string;
  title: string;
  bpm: number;
  /** Length of the recordings. */
  seconds: number;
  bassRoot: number;
  /** Root, third and fifth, two beats each chord. */
  chords: number[][];
  /** [pitch, beats], after a bar of rest. */
  melody: Array<[pitch: number, beats: number]>;
}

const NEON_GROOVE: DemoSong = {
  slug: 'neon-groove',
  title: 'Neon Groove (Demo)',
  bpm: 120,
  seconds: 10,
  bassRoot: 40, // E2
  chords: [
    [52, 56, 59], // E
    [55, 59, 62], // G
    [57, 61, 64], // A
    [52, 56, 59], // E
  ],
  melody: [
    [64, 2],
    [67, 1],
    [69, 1],
    [71, 2],
    [74, 1],
    [64, 1],
    [67, 2],
    [69, 1],
    [71, 1],
    [74, 2],
  ],
};

const MIDNIGHT_RIFF: DemoSong = {
  slug: 'midnight-riff',
  title: 'Midnight Riff (Demo)',
  bpm: 90,
  seconds: 12,
  bassRoot: 33, // A1
  chords: [
    [45, 48, 52], // Am
    [48, 51, 55], // Cm
    [50, 53, 57], // Dm
    [45, 48, 52], // Am
  ],
  melody: [
    [57, 2],
    [60, 1],
    [62, 1],
    [64, 1],
    [67, 2],
    [57, 1],
    [60, 1],
    [62, 1],
    [64, 2],
    [67, 1],
  ],
};

/** Eighth notes. */
function bassLine({ bpm, seconds, bassRoot }: DemoSong): NoteEvent[] {
  const eighth = 30 / bpm;
  const steps = [0, 0, 7, 0, 3, 3, 7, 3];
  return Array.from({ length: Math.floor(seconds / eighth + 1e-6) }, (_, i) => ({
    startTime: i * eighth,
    duration: eighth * 0.9,
    pitch: bassRoot + (steps[i % steps.length] ?? 0),
    velocity: 80 + Math.round(Math.sin(i * 0.7) * 20),
  }));
}

/** Kick on 1 and 3, snare on 2 and 4. */
function drumPattern({ bpm, seconds }: DemoSong): NoteEvent[] {
  const beat = 60 / bpm;
  return Array.from({ length: Math.floor(seconds / beat + 1e-6) }, (_, i) => ({
    startTime: i * beat,
    duration: 0.1,
    pitch: i % 2 === 0 ? 36 : 38,
    velocity: i % 2 === 0 ? 100 : 90,
  }));
}

function melodyLine({ bpm, melody }: DemoSong): NoteEvent[] {
  const beat = 60 / bpm;
  let at = 4;
  return melody.map(([pitch, beats], i) => {
    const startTime = at * beat;
    at += beats;
    return { startTime, duration: beats * beat * 0.9, pitch, velocity: 85 + Math.round(Math.sin(i * 0.5) * 15) };
  });
}

function chordProgression({ bpm, seconds, chords }: DemoSong): NoteEvent[] {
  const length = 120 / bpm;
  return Array.from({ length: Math.ceil(seconds / length - 1e-6) }, (_, i) => {
    const startTime = i * length;
    const duration = Math.min(length * 0.9, seconds - startTime);
    return (chords[i % chords.length] ?? []).map((pitch, voice) => ({
      startTime,
      duration,
      pitch,
      velocity: voice === 0 ? 75 : 70,
    }));
  }).flat();
}

export const DEMO_TRACKS = [NEON_GROOVE, MIDNIGHT_RIFF].map((song) => ({
  slug: song.slug,
  title: song.title,
  seconds: song.seconds,
  stems: [
    { stemType: 'bass' as const, notes: bassLine(song) },
    { stemType: 'drums' as const, notes: drumPattern(song) },
    { stemType: 'vocals' as const, notes: melodyLine(song) },
    { stemType: 'other' as const, notes: chordProgression(song) },
  ].map((stem) => ({ ...stem, r2Key: `demo/${song.slug}/${stem.stemType}.wav` })),
}));
