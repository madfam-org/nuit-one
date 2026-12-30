import type { Instrument } from './instrument.js';
import { FILE_RATE, framesFor, GuitarModel, type Tap } from './solver.js';
import type { Stroke } from './string.js';

export interface AudioFrames {
  left: Float32Array;
  right: Float32Array;
  rate: number;
}

export function renderTake(
  instrument: Instrument,
  hits: readonly Stroke[],
  taps: readonly Tap[] = [],
  rate = FILE_RATE,
): AudioFrames {
  const solver = new GuitarModel(instrument, rate);
  solver.schedule(hits, taps);
  const frames = framesFor(hits, rate, taps);
  const left = new Float32Array(frames),
    right = new Float32Array(frames);
  solver.render(left, right);
  return { left, right, rate };
}

/** Preserve relative dynamics. Playback and the file share the same protective knee. */
export function waveFile({ left, right, rate }: AudioFrames): ArrayBuffer {
  const length = left.length;
  if (!length || right.length !== length) throw new Error('Expected a stereo performance.');
  const bytes = new ArrayBuffer(44 + length * 6);
  const out = new DataView(bytes);
  const ascii = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) out.setUint8(offset + i, s.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  out.setUint32(4, bytes.byteLength - 8, true);
  ascii(8, 'WAVEfmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 2, true);
  out.setUint32(24, rate, true);
  out.setUint32(28, rate * 6, true);
  out.setUint16(32, 6, true);
  out.setUint16(34, 24, true);
  ascii(36, 'data');
  out.setUint32(40, length * 6, true);
  function put(offset: number, sample: number) {
    if (!Number.isFinite(sample) || Math.abs(sample) > 1) throw new Error('Signal out of range.');
    const v = Math.round(sample * 8388607);
    out.setUint16(offset, v & 65535, true);
    out.setUint8(offset + 2, v >> 16);
  }
  for (let i = 0; i < length; i++) {
    put(44 + i * 6, left[i]);
    put(47 + i * 6, right[i]);
  }
  return bytes;
}
