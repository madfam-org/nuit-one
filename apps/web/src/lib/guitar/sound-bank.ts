/** The guitar view of instrument.sound.v1. The keystone owns the schema and resolves the modes.
 * Resolve targets through the stage's twin index, never through MIDI alone. */
import { indexTwin, isTwinData, type StageTarget } from '@nuit-one/stage';

export const SAMPLE_RATE = 48000;
type Mode = { hz: number; gain: number; t60_s: number };
export interface Voice {
  target: StageTarget;
  node: string;
  role: 'string';
  note: number;
  length_mm: number;
  fundamental_hz: number;
  attack_ms: number;
  modes: Mode[];
}

export interface GuitarSound {
  slug: string;
  name: string;
  distance: number;
  rows: Voice[][];
}

function between(value: number, low: number, high: number): boolean {
  return Number.isFinite(value) && value >= low && value <= high;
}

function checkVoice(voice: Voice) {
  if (
    !between(voice.attack_ms, 0.1, 50) ||
    !Array.isArray(voice.modes) ||
    !between(voice.modes.length, 1, 32) ||
    voice.modes[0]?.hz !== voice.fundamental_hz ||
    !voice.modes.every(
      (m) =>
        between(m.hz, 1, SAMPLE_RATE / 2) &&
        m.hz < SAMPLE_RATE / 2 &&
        between(m.gain, 0, 1) &&
        m.gain > 0 &&
        between(m.t60_s, 0.06, 8),
    ) ||
    voice.modes.reduce((sum, mode) => sum + mode.gain, 0) > 1
  )
    throw new Error('Invalid spectrum');
}

interface Bank {
  contract: string;
  sample_rate: number;
  reference_hz: number;
  status: string;
  geometry: { slug: string; preset: string; status: string; commit: string; twin_sha256: string; model_sha256: string };
  complexes: {
    source: { name: { en: string }; slug: string; excitation: { kind: string; role: string; from_saddle_mm: number } };
    voices: Voice[];
  }[];
}

/** For the local demo only. Rebuilding with ho-sound verify remains the source integrity check. */
export function readGuitarSounds(data: unknown, pack: unknown, provenance: unknown): GuitarSound[] {
  const bank = data as Bank;
  const proof = provenance as { twin: { sha256: string }; source: { commit: string } };
  const geo = bank.geometry;
  if (
    !isTwinData(pack) ||
    bank.contract !== 'instrument.sound.v1' ||
    bank.sample_rate !== SAMPLE_RATE ||
    !between(bank.reference_hz, 400, 480) ||
    bank.status !== 'simulated' ||
    geo.status !== pack.status ||
    geo.slug !== pack.slug ||
    geo.preset !== pack.preset ||
    geo.model_sha256 !== pack.model.sha256 ||
    geo.twin_sha256 !== proof.twin.sha256 ||
    geo.commit !== proof.source.commit ||
    !Array.isArray(bank.complexes) ||
    !bank.complexes.length
  )
    throw new Error('This bank belongs to a different twin');
  const index = indexTwin(pack);
  const names = new Set<string>();
  return bank.complexes.map(({ source, voices }) => {
    const { slug, name, excitation } = source;
    if (
      typeof slug !== 'string' ||
      !/^[a-z0-9-]+$/.test(slug) ||
      names.has(slug) ||
      typeof name.en !== 'string' ||
      excitation.role !== 'string' ||
      excitation.kind !== 'pluck' ||
      !Array.isArray(voices) ||
      !index.strings.length ||
      voices.length !== index.strings.length * (1 + index.frets.length)
    )
      throw new Error('Invalid pluck');
    names.add(slug);
    const rows = index.strings.map<Voice[]>(() => []);
    for (const voice of voices) {
      const string = index.string(voice.target.playable);
      const fret = voice.target.fret === undefined ? null : index.fret(voice.target.fret);
      const stop = string && fret ? string.fretById.get(fret.id) : null;
      if (
        !string ||
        fret === undefined ||
        (fret && !stop) ||
        string.playable.node !== voice.node ||
        voice.role !== 'string' ||
        voice.note !== (stop ? stop.note : string.playable.sound?.open_note) ||
        !Number.isFinite(voice.fundamental_hz) ||
        Math.abs(voice.fundamental_hz - bank.reference_hz * 2 ** ((voice.note - 69) / 12)) > 1e-6
      )
        throw new Error('Voice does not match the named string and fret');
      const from = stop ? stop.point : string.nut;
      const span = Math.hypot(...string.saddle.map((x, i) => x - (from[i] ?? 0)));
      const row = rows[index.strings.indexOf(string)];
      const column = stop?.index ?? 0;
      if (
        !row ||
        row[column] ||
        column > index.frets.length ||
        !Number.isFinite(voice.length_mm) ||
        Math.abs(voice.length_mm - span) > 1e-6 ||
        !between(excitation.from_saddle_mm, 0, span) ||
        excitation.from_saddle_mm === 0 ||
        excitation.from_saddle_mm === span
      )
        throw new Error('Invalid stop');
      checkVoice(voice);
      row[column] = voice;
    }
    return { slug, name: name.en, distance: excitation.from_saddle_mm, rows };
  });
}

export function noteName(note: number): string {
  return (
    ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][note % 12] + String(Math.floor(note / 12) - 1)
  );
}

/** Match the keystone's render_wav at velocity 0.8. The browser resamples on playback only. */
export function renderVoice(voice: Voice): Int16Array {
  checkVoice(voice);
  const frames = Math.ceil(Math.max(...voice.modes.map((mode) => mode.t60_s)) * SAMPLE_RATE);
  const attack = (voice.attack_ms * SAMPLE_RATE) / 1000;
  const pcm = new Int16Array(frames);
  const modes = voice.modes.map(({ hz, gain, t60_s }) => ({
    step: (2 * Math.PI * hz) / SAMPLE_RATE,
    gain,
    decay: Math.log(0.001) / (t60_s * SAMPLE_RATE),
  }));
  for (let i = 0; i < frames; i++) {
    let signal = 0;
    for (const { step, gain, decay } of modes) signal += gain * Math.sin(step * i) * Math.exp(decay * i);
    pcm[i] = Math.round(32767 * 0.8 * Math.min(1, i / attack, (frames - 1 - i) / 480) * signal);
  }
  return pcm;
}

export function wav(pcm: Int16Array): ArrayBuffer {
  const result = new ArrayBuffer(44 + pcm.byteLength);
  const view = new DataView(result);
  const bytes = new Uint8Array(result);
  bytes.set(new TextEncoder().encode('RIFF'));
  view.setUint32(4, result.byteLength - 8, true);
  bytes.set(new TextEncoder().encode('WAVEfmt '), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set(new TextEncoder().encode('data'), 36);
  view.setUint32(40, pcm.byteLength, true);
  for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, pcm[i] ?? 0, true);
  return result;
}
