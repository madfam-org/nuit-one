import { type AirHold, airHold, held } from './air.js';
import type { Channels, Field, Player, Settings, Voice } from './contract.js';
import { clamp } from './keys.js';

export interface Take {
  id: number;
  port: number;
  voice: Voice;
  at: (seconds: number, spatial?: boolean) => Field;
  channels: Channels;
  mid: Float32Array;
  filled: number;
  start: number;
  released: number;
  hold?: AirHold;
  fall: number;
  peak: number;
  crest: number;
  preview: boolean;
  gaps: number;
  settings?: Settings;
}

export function take(id: number, voice: Voice, api: Player, preview = false): Take {
  const n = voice.c.frames;
  let read: Take['at'] | undefined, spectrum: Take['at'] | undefined;
  return {
    id,
    voice,
    port: voice.index,
    at(seconds, spatial = true) {
      // Colour needs the full spectrum but no displacements. Leave the
      // per-point spatial projection to Inspect, using the same waves.
      if (!spatial) {
        spectrum ??= api.observer({ ...voice, ids: [], net: { ...voice.net, structure: undefined } });
        return spectrum(seconds);
      }
      read ??= api.observer(voice);
      return read(seconds);
    },
    channels: [new Float32Array(n), new Float32Array(n)],
    mid: new Float32Array(n),
    start: 0,
    filled: 0,
    released: n,
    fall: 0,
    peak: 0,
    crest: 0,
    preview,
    gaps: 0,
  };
}

export function gain(sample: Take, frame: number) {
  const elapsed = frame - sample.released;
  if (elapsed <= 0) return 1;
  if (sample.fall <= 0) return 0;
  const fade = Math.exp((-Math.log(1000) * elapsed) / sample.fall);
  return sample.hold ? fade * held(sample.hold, elapsed / sample.voice.c.rate) : fade;
}

export function position(sample: Take, now: number) {
  return clamp(Math.round((now - sample.start) * sample.voice.c.rate), 0, Math.max(0, sample.filled - 1));
}

export function limit(sample: Take) {
  return Math.max(0, Math.min(sample.filled, Math.ceil(sample.released + sample.fall * 1.8)) - 1);
}

export function release(sample: Take, frame: number, seconds: number) {
  const when = clamp(Math.round(frame), 0, sample.voice.c.frames);
  if (when >= sample.released) return;
  sample.released = when;
  sample.hold = airHold(sample.voice.c, when / sample.voice.c.rate);
  sample.fall = Math.max(1, Math.round(seconds * sample.voice.c.rate));
  // Samples already scheduled in Web Audio fade on their gain node. The
  // same exponential goes into the take so later inspection agrees.
  for (let i = when + 1; i < sample.filled; i++) {
    const multiplier = gain(sample, i);
    sample.mid[i] *= multiplier;
    sample.channels[0][i] *= multiplier;
    sample.channels[1][i] *= multiplier;
  }
  if (sample.crest > when) peak(sample);
}

function peak(sample: Take) {
  sample.peak = 0;
  sample.crest = 0;
  for (let i = 0; i < sample.filled; i++) {
    const p = Math.abs(sample.mid[i]);
    if (p > sample.peak) {
      sample.peak = p;
      sample.crest = i;
    }
  }
}

export function append(sample: Take, start: number, block: Channels, skip = 0) {
  const n = block[0].length;
  if (start !== sample.filled || block[1].length !== n || start + n > sample.mid.length)
    throw new RangeError('Audio block order');
  if (skip > 0) sample.gaps += Math.min(skip, n);
  for (let i = skip; i < n; i++) {
    const j = start + i;
    const v = gain(sample, j);
    const a = block[0][i] * v,
      b = block[1][i] * v;
    sample.channels[0][j] = a;
    sample.channels[1][j] = b;
    const m = (a + b) * 0.5;
    sample.mid[j] = m;
    if (Math.abs(m) > sample.peak) {
      sample.peak = Math.abs(m);
      sample.crest = j;
    }
  }
  sample.filled = start + n;
}

export function finish(sample: Take, now: number) {
  if (sample.preview) return;
  sample.filled = Math.min(sample.filled, position(sample, now) + 1);
  if (sample.crest >= sample.filled) peak(sample);
}
