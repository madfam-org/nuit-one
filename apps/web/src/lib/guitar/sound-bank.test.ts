import { readFileSync } from 'node:fs';
import { isTwinData, type Vec3 } from '@nuit-one/stage';
import { describe, expect, it } from 'vitest';
import { noteName, readGuitarSounds, renderVoice, type Voice, wav } from './sound-bank.js';
import { FRETTED_NECK_PROVENANCE_URL, FRETTED_NECK_TWIN_URL } from './twin.js';

function localJson(url: string): unknown {
  return JSON.parse(readFileSync(new URL(`../../../static${url}`, import.meta.url), 'utf8'));
}

const pack = localJson(FRETTED_NECK_TWIN_URL);
if (!isTwinData(pack)) throw new Error('Expected the committed guitar twin');
const proof = localJson(FRETTED_NECK_PROVENANCE_URL) as { twin: { sha256: string }; source: { commit: string } };
const geometry = {
  slug: pack.slug,
  preset: pack.preset,
  status: pack.status,
  model_sha256: pack.model.sha256,
  twin_sha256: proof.twin.sha256,
  commit: proof.source.commit,
};

// A synthetic single-mode pluck at every target of the real, pinned neck.
const voices = pack.playables.flatMap((part) => {
  if (part.role !== 'string') return [];
  const saddle = part.saddle;
  const open = part.sound?.open_note;
  if (!saddle || open === undefined) throw new Error('Missing string endpoints or tuning');
  const at = (note: number, point: Vec3, fret?: string): Voice => {
    const hz = 440 * 2 ** ((note - 69) / 12);
    return {
      role: 'string',
      target: { playable: `neck/${part.id}`, ...(fret && { fret: `fingerboard/${fret}` }) },
      node: part.node,
      note,
      length_mm: Math.hypot(...saddle.map((x, i) => x - (point[i] ?? 0))),
      fundamental_hz: hz,
      attack_ms: 2.5,
      modes: [{ hz, gain: 0.9, t60_s: 0.125 }],
    };
  };
  return [at(open, part.contact.origin), ...(part.frets ?? []).map((f) => at(f.note, f.point, f.fret))];
});
const excitation = { kind: 'pluck', role: 'string', from_saddle_mm: 80 };
const source = { slug: 'test-pluck', name: { en: 'Test pluck' }, excitation };
const bank = {
  contract: 'instrument.sound.v1',
  status: 'simulated',
  sample_rate: 48000,
  reference_hz: 440,
  geometry,
  complexes: [{ source, voices }],
};

function read(rows: unknown[], cartridge = source) {
  return readGuitarSounds({ ...bank, complexes: [{ source: cartridge, voices: rows }] }, pack, proof);
}

function retune(hz: number) {
  const retuned = voices.map((voice) => ({
    ...voice,
    fundamental_hz: (voice.fundamental_hz * hz) / 440,
    modes: voice.modes.map((mode) => ({ ...mode, hz: (mode.hz * hz) / 440 })),
  }));
  return { ...bank, reference_hz: hz, complexes: [{ source, voices: retuned }] };
}

describe('readGuitarSounds on classical-650', () => {
  it('orders by the twin even when voices arrive backwards, keeping unisons separate', () => {
    const [pluck] = read([...voices].reverse());
    expect(pluck).toMatchObject({ slug: 'test-pluck', name: 'Test pluck', distance: 80 });
    expect(pluck?.rows.map((row) => row.length)).toEqual([20, 20, 20, 20, 20, 20]);
    expect(pluck?.rows[0]?.[0]).toMatchObject({ node: 'string_1', note: 64 });
    expect(pluck?.rows[1]?.[5]).toMatchObject({ node: 'string_2', note: 64 });
    expect(pluck?.rows[2]?.[5]).toMatchObject({ target: { fret: 'fingerboard/fret_5' }, note: 60 });
    expect(noteName(60)).toBe('C4');
  });

  it.each([
    { slug: 'another' },
    { preset: 'another' },
    { status: 'measured' },
    { commit: '0'.repeat(40) },
    { twin_sha256: '0'.repeat(64) },
    { model_sha256: '0'.repeat(64) },
  ])('refuses stale or mismatched geometry %o', (change) => {
    expect(() => readGuitarSounds({ ...bank, geometry: { ...geometry, ...change } }, pack, proof)).toThrow();
  });

  it.each([400, 432, 480])('checks pitch at A4 = %i Hz without changing the twin or MIDI notes', (hz) => {
    const adjusted = retune(hz);
    const [pluck] = readGuitarSounds(adjusted, pack, proof);
    expect(pluck?.rows[0]?.[5]).toMatchObject({ note: 69, fundamental_hz: hz });
    expect(() => readGuitarSounds({ ...adjusted, reference_hz: 440 }, pack, proof)).toThrow();
  });

  it.each([399, 481])('refuses an out-of-range reference of %i Hz even with matching pitches', (hz) => {
    expect(() => readGuitarSounds(retune(hz), pack, proof)).toThrow();
  });

  it('requires a simulated 48 kHz bank and unique plucks with complete coverage', () => {
    for (const change of [
      { contract: 'instrument.sound.v2' },
      { status: 'measured' },
      { sample_rate: 44100 },
      { reference_hz: undefined },
      { complexes: [] },
      { complexes: [...bank.complexes, ...bank.complexes] },
    ]) {
      expect(() => readGuitarSounds({ ...bank, ...change }, pack, proof)).toThrow();
    }
    expect(() => read(voices.slice(1))).toThrow();
    expect(() => read([voices[1], ...voices.slice(1)])).toThrow();
  });

  it.each([
    { role: 'key' },
    { kind: 'strike' },
    { from_saddle_mm: 0 },
    { from_saddle_mm: 300 },
  ])('refuses invalid excitation %o, including a pluck beyond a short stop', (change) => {
    expect(() => read(voices, { ...source, excitation: { ...excitation, ...change } })).toThrow();
  });

  it.each([
    { role: 'tine' },
    { node: 'string_2' },
    { note: 63 },
    { length_mm: 650 },
    { fundamental_hz: 450 },
    { target: { playable: 'neck/string_7' } },
    { target: { playable: 'string_1', fret: 'fret_20' } },
    { modes: [] },
  ])('rejects a mismatched open voice %o', (change) => {
    expect(() => read([{ ...voices[0], ...change }, ...voices.slice(1)])).toThrow();
  });
});

describe('guitar audition', () => {
  const mode = { hz: 440, gain: 0.9, t60_s: 0.125 };
  const voice: Voice = {
    target: { playable: 'string_1', fret: 'fret_5' },
    role: 'string',
    node: 'string_1',
    length_mm: 487,
    note: 69,
    fundamental_hz: 440,
    attack_ms: 2.5,
    modes: [mode],
  };

  it('renders 55 cycles of A4 with the reference attack, decay, velocity and final fade', () => {
    const pcm = renderVoice(voice);
    expect(pcm.length).toBe(6000);
    let rising = 0;
    for (let i = 1; i < pcm.length; i++) {
      if (pcm[i - 1] <= 0 && pcm[i] > 0) rising++;
    }
    expect(rising).toBe(55);
    for (const i of [0, 27, 82, 120, 571, 2615, 5519, 5645, 5999]) {
      const envelope = Math.min(1, i / 120, (5999 - i) / 480);
      const sine = Math.sin((2 * Math.PI * 440 * i) / 48000);
      expect(pcm[i]).toBe(Math.round(32767 * 0.8 * 0.9 * envelope * sine * 10 ** ((-3 * i) / 6000)) || 0);
    }
  });

  it('rejects mismatched, excessive, aliased or non-finite modes before playback', () => {
    for (const modes of [
      [],
      [{ ...mode, hz: 441 }],
      [{ ...mode, gain: 0 }],
      [{ ...mode, gain: Number.NaN }],
      [{ ...mode, t60_s: 8.01 }],
      [mode, { ...mode, hz: 880 }],
      [mode, { ...mode, hz: 24000, gain: 0.05 }],
      Array(33).fill({ ...mode, gain: 0.01 }),
    ]) {
      expect(() => renderVoice({ ...voice, modes })).toThrow();
    }
    expect(() => renderVoice({ ...voice, attack_ms: 0 })).toThrow();
  });

  it('exports little-endian 16-bit mono PCM with a 48 kHz RIFF header', () => {
    const buffer = wav(new Int16Array([0, -32768, 32767, -1]));
    const data = new DataView(buffer);
    const text = (at: number, n: number) => new TextDecoder().decode(buffer.slice(at, at + n));
    expect(text(0, 4)).toBe('RIFF');
    expect(data.getUint32(4, true)).toBe(buffer.byteLength - 8);
    expect(text(8, 8)).toBe('WAVEfmt ');
    expect(data.getUint32(16, true)).toBe(16);
    expect(data.getUint16(20, true)).toBe(1);
    expect(data.getUint16(22, true)).toBe(1);
    expect(data.getUint32(24, true)).toBe(48000);
    expect(data.getUint32(28, true)).toBe(96000);
    expect(data.getUint16(32, true)).toBe(2);
    expect(data.getUint16(34, true)).toBe(16);
    expect(text(36, 4)).toBe('data');
    expect(data.getUint32(40, true)).toBe(8);
    expect([...new Uint8Array(buffer, 44)]).toEqual([0, 0, 0, 128, 255, 127, 255, 255]);
  });
});
