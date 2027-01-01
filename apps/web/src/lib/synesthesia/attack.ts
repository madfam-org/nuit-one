import type { Channels, Player, Program, Projection, Reader, RequestNote, Settings, Voice } from './contract.js';
import { fixedWires, wireRenderer } from './resonance.js';

export const RATE = 48000;
// Cover both first-paint work and bursty input before the first continuation.
const PREVIEW = 0.75;
export const DURATION = 4.8;

export function liveSettings(settings: Settings, id: number): Settings {
  return {
    ...settings,
    rate: RATE,
    seconds: DURATION,
    live: false,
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
    keys.every((k) => {
      if (!Object.hasOwn(b.settings, k)) return false;
      if (k !== 'sweep') return Object.is(a.settings[k], b.settings[k]);
      // Structured cloning gives a fresh object to each worker.
      return a.settings.sweep?.to === b.settings.sweep?.to && a.settings.sweep?.ms === b.settings.sweep?.ms;
    })
  );
}

/** Prepare the silent view from the first 750 ms of a full-duration gesture.
 * A matching strike consumes the same renderer once, including its RNG,
 * filter delays and resonator state. A change to any control starts afresh. */
export class Attacks {
  private prepared?: { gesture: Gesture; frames: number; rate: number; source: Reader; repeat?: Attack };
  private previous?: { gesture: Gesture; voice: Voice };
  private readonly render: Player['Renderer'];
  private reserve = 0.18;
  headroomMs = 650;

  constructor(
    private api: Player,
    private program: Program,
  ) {
    this.render = wireRenderer(api);
  }

  private excite(gesture: Gesture) {
    const { port, settings } = gesture;
    const seed = settings.seed;
    // In the pinned player, an unbowed wire's modal solution is independent
    // of seed. All stochastic energy in this case comes from noiseBands.
    // Wind, impact, mixed and sustained sources always use prepare().
    if (this.previous && typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff) {
      const { gesture: old, voice } = this.previous;
      if (sameGesture(gesture, { port: old.port, settings: { ...old.settings, seed } })) {
        const { c, frequencies, times } = voice;
        const bands = this.api.noiseBands(frequencies, c.rate, c.limit, times.length, seed);
        const texture = voice.texture.map((b) => ({ ...b, seed: bands[b.index].seed }));
        return { ...voice, c: { ...c, seed }, texture };
      }
    }
    const voice = this.api.prepare(this.program, port, settings);
    this.previous = fixedWires(voice) ? { gesture, voice } : undefined;
    return voice;
  }

  private begin(gesture: Gesture, seconds: number): Attack {
    const voice = this.excite(gesture);
    const { net, system, port, fit, texture, ...header } = voice;
    const source = new this.render(voice);
    const channels = source.read(Math.round(seconds * voice.c.rate));
    // The fit contains functions. Only its actual presence crosses the
    // worker boundary, since low confidence can turn a requested fit off.
    return { header: { ...header, fitApplied: !!fit }, source, channels };
  }

  preview(gesture: Gesture, repeat = false) {
    const seconds = repeat ? 0.4 : PREVIEW;
    const before = performance.now();
    const attack = this.begin(gesture, seconds);
    // Use measured synthesis time to cap cold attack work at roughly 24ms
    // on fast devices. Keep a floor for busy devices and yield for chords.
    const elapsed = Math.max(1, performance.now() - before);
    this.reserve = Math.max(0.18, Math.min(0.24, (24 * seconds) / elapsed));
    // Keep a wider safety margin on devices that render near real time.
    this.headroomMs = Math.min(1100, Math.max(650, (elapsed * 0.8) / seconds));
    const { header, channels, source } = attack;
    // Keep one copy of a predicted repeat until acknowledged. The playing
    // gesture and the prepared samples can cross in transit.
    this.prepared = {
      gesture,
      frames: channels[0].length,
      rate: header.c.rate,
      source,
      repeat: repeat ? attack : undefined,
    };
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

  strike(gesture: Gesture, busy = false) {
    const ready = this.prepared;
    this.cancel();
    if (ready?.repeat && sameGesture(ready.gesture, gesture)) return ready.repeat;
    return this.begin(gesture, busy ? Math.max(this.reserve, 0.36) : this.reserve);
  }
}
