import type { Channels, Player, Program, Projection, Reader, RequestNote, Settings } from './contract.js';

export const RATE = 48000;
const PREVIEW = 0.42;

export function liveSettings(settings: Settings, id: number): Settings {
  return {
    ...settings,
    rate: RATE,
    seconds: 4.8,
    live: true,
    seed: Math.imul(id + 31, 2654435761) >>> 0,
  };
}

export type Gesture = Pick<RequestNote, 'port' | 'settings'>;
interface Attack {
  header: Projection;
  source: Reader;
  channels: Channels;
}

export function sameGesture(a: Gesture, b: Gesture) {
  if (a.port !== b.port) return false;
  const keys = Object.keys(a.settings);
  return (
    keys.length === Object.keys(b.settings).length &&
    keys.every((k) => Object.hasOwn(b.settings, k) && Object.is(a.settings[k], b.settings[k]))
  );
}

/** Prepare the silent view from the first 420 ms of a full-duration gesture.
 * A matching strike consumes the same renderer once, including its RNG,
 * filter delays and resonator state. A change to any control starts afresh. */
export class Attacks {
  private prepared?: { gesture: Gesture; frames: number; rate: number; source: Reader };
  private reserve = 0.14;

  constructor(
    private api: Player,
    private program: Program,
  ) {}

  private begin(gesture: Gesture, seconds: number): Attack {
    const voice = this.api.prepare(this.program, gesture.port, gesture.settings);
    const { net, system, port, fit, texture, ...header } = voice;
    const source = new this.api.Renderer(voice);
    const channels = source.read(Math.round(seconds * voice.c.rate));
    return { header, source, channels };
  }

  preview(gesture: Gesture) {
    const before = performance.now();
    const attack = this.begin(gesture, PREVIEW);
    // Use measured synthesis time to cap cold attack work at roughly 24ms
    // on fast devices. Keep a floor for busy devices and yield for chords.
    this.reserve = Math.max(0.14, Math.min(0.28, (24 * PREVIEW) / Math.max(1, performance.now() - before)));
    const { header, channels, source } = attack;
    // Only the reader stays here. The first block moves to the audio thread's owner.
    this.prepared = { gesture, frames: channels[0].length, rate: header.c.rate, source };
    return { header, channels };
  }

  cancel() {
    this.prepared = undefined;
  }

  continue(gesture: Gesture, frames: number) {
    const ready = this.prepared;
    this.cancel();
    if (!ready || frames !== ready.frames || !sameGesture(ready.gesture, gesture))
      throw new RangeError('Stale instrument preview');
    return { cursor: frames, source: ready.source, rate: ready.rate };
  }

  strike(gesture: Gesture) {
    this.cancel();
    return this.begin(gesture, this.reserve);
  }
}
