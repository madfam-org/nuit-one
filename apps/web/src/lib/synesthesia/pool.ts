import { DURATION, type Gesture, liveSettings, RATE, sameGesture } from './attack.js';
import type { AudioRequest, AudioResult, Network, Program, Settings } from './contract.js';
import { chokeGroup, grid, isEvent } from './keys.js';

type Opening = Extract<AudioResult, { type: 'ready' }>;
type Chunk = Extract<AudioResult, { type: 'chunk' }>;

interface Slot {
  gesture: Gesture;
  after: number;
  loaded?: boolean;
  opening?: Opening;
}

interface Lane {
  worker: Worker;
  slots: Slot[];
  ready: boolean;
  busy: Set<number>;
}

/** The first position stays available even on a single-core device. Prefer
 * open courses, pads and playable intervals on the first bank of keys. */
export function openings(net: Network, port: number, width: number) {
  const count = net.ports.length;
  const limit = Math.min(count, 6);
  const ports = new Set([port]);
  if (limit === 1 || chokeGroup(net, port) === 'solo') return [port];
  const rows = grid(net);
  if (rows.length) {
    for (const row of rows) ports.add(row.keys[0]);
  } else {
    const pads = isEvent(net);
    const visible = Math.min(count, pads ? 14 : Math.max(5, Math.min(15, Math.floor(width / 60))));
    const start = port < visible ? 0 : Math.min(port - Math.floor(visible / 2), count - visible);
    for (let n = 0; n < visible; n += pads ? 1 : 2) ports.add(start + n);
    for (let n = 0; n < visible; n++) ports.add(start + n);
  }
  return Array.from(ports).slice(0, limit);
}

/** Allocate a different deterministic excitation to every strike, independent
 * of which thread finishes first. A port's first seed can be computed ahead. */
export function serial(port: number, initial: number, size: number, previous: number) {
  return 1 + ((port - initial + size) % size) + previous * size;
}

/** Each worker owns its oscillators and filters. Share up to six silent
 * attacks among the available workers, even on one- and two-core devices.
 * Only the selected port publishes a preview to the player. */
export class SynthesisPool {
  private lanes: Lane[] = [];
  private attempts: Uint32Array;
  private ordered = new Map<number, Chunk[]>();
  private alive = true;
  private priming = true;
  private readonly initial: number;
  constructor(
    program: Program,
    root: string,
    preview: Gesture,
    ports: number[],
    spawn: () => Worker,
    private receive: (event: AudioResult) => void,
    cores = 6,
  ) {
    const n = program.instrument.ports.length;
    this.attempts = new Uint32Array(n);
    this.initial = preview.port;
    const workers = Math.min(6, ports.length, Math.max(1, Math.floor(cores) || 1));
    for (let i = 0; i < workers; i++) {
      try {
        const worker = spawn();
        const lane: Lane = { worker, slots: [], ready: false, busy: new Set() };
        this.lanes.push(lane);
        worker.onmessage = ({ data }: MessageEvent<AudioResult>) => this.message(lane, data);
        worker.onerror = () => this.failure(lane);
      } catch (e) {
        // Secondary workers are optional on constrained browsers.
        if (!this.lanes.length) throw e;
        break;
      }
    }
    for (const [i, port] of ports.entries()) {
      const note = { port, settings: liveSettings(preview.settings, serial(port, preview.port, n, 0)) };
      this.lanes[i % this.lanes.length].slots.push({ gesture: note, after: 0 });
    }
    try {
      for (const lane of this.lanes) {
        const [first, ...more] = lane.slots.map((slot) => slot.gesture);
        this.send(lane, { type: 'load', program, root, preview: first, more });
      }
    } catch (e) {
      this.close();
      throw e;
    }
  }

  private publish() {
    // The selected worker owns the preview. A cold secondary instrument
    // attack mustn't hold up a note the selected worker can already play.
    if (!this.priming || !this.lanes[0]?.ready) return;
    const opening = this.lanes[0]?.slots[0].opening;
    if (!opening) return;
    this.priming = false;
    this.receive(opening);
  }

  private send(lane: Lane, message: AudioRequest) {
    if (this.alive) lane.worker.postMessage(message);
  }

  play(id: number, port: number, settings: Settings) {
    const n = this.attempts.length;
    const index = serial(port, this.initial, n, this.attempts[port]++);
    const note = { port, settings: liveSettings(settings, index) };
    const ready = this.lanes.filter((lane) => lane.ready);
    const choices = ready.flatMap((lane) => lane.slots.map((slot, i) => ({ lane, slot, i })));
    // Match the complete excitation before considering load. Prefer the least
    // busy worker and the oldest prediction when the controls have changed.
    const hit = choices.find(({ slot }) => slot.after >= 0 && sameGesture(slot.gesture, note));
    const cost = ({ lane, slot }: (typeof choices)[number]) => 2 * lane.busy.size + Number(slot.gesture.port !== port);
    const best = hit ?? choices.sort((a, b) => cost(a) - cost(b) || a.slot.after - b.slot.after)[0];
    if (!best) {
      this.receive({ type: 'fault', id, message: 'No synthesis worker' });
      return;
    }
    const { lane, slot, i } = best;
    const first = hit?.slot.opening;
    const next = liveSettings(settings, index + n);
    const busy = slot.after > 0 || ready.some((other) => other.busy.size > 0);
    slot.opening = undefined;
    slot.gesture = { port, settings: next };
    slot.after = id;
    lane.busy.add(id);
    this.ordered.set(id, []);
    this.send(lane, { type: 'play', id, slot: i, next, busy, ...note, primedFrames: first?.channels[0].length });
    if (first) this.message(lane, { type: 'chunk', id, start: 0, header: first.header, channels: first.channels });
  }

  private message(lane: Lane, data: AudioResult) {
    if (!this.alive || !this.lanes.includes(lane)) return;
    if (data.type === 'ready') {
      const slot = lane.slots[data.slot];
      if (!slot) return;
      // A late worker can join dispatch even after the first preview or
      // a freeze. Loading the code and retaining an attack are separate.
      if (data.after === 0) {
        slot.loaded = true;
        lane.ready = lane.slots.every((s) => s.loaded);
      }
      // A later strike, freeze or change of instrument may have invalidated
      // a prediction while the worker was transferring its samples.
      if (slot.after !== data.after) return;
      slot.opening = data;
      this.publish();
      return;
    }
    if (data.type === 'fault' && data.id < 0) {
      this.failure(lane);
      return;
    }
    const { id } = data;
    if (!lane.busy.has(id)) return;
    if (data.type === 'fault') {
      lane.busy.delete(id);
      this.ordered.delete(id);
      this.receive(data);
      this.flush();
      return;
    }
    if (data.start + data.channels[0].length >= DURATION * RATE) lane.busy.delete(id);
    const wait = this.ordered.get(id);
    if (wait) {
      wait.push(data);
      this.flush();
    } else this.receive(data);
  }

  // Let a hot attack wait for an earlier, cold gesture. Once started, every
  // voice can schedule its continuation without waiting for later attacks.
  private flush() {
    for (const [id, blocks] of this.ordered) {
      if (!blocks.length) break;
      this.ordered.delete(id);
      for (const block of blocks) this.receive(block);
    }
  }

  private failure(lane: Lane) {
    if (!this.alive || !this.lanes.includes(lane)) return;
    const fatal = lane === this.lanes[0] && this.priming;
    this.lanes.splice(this.lanes.indexOf(lane), 1);
    lane.worker.terminate();
    for (const id of lane.busy) {
      this.ordered.delete(id);
      this.receive({ type: 'fault', id, message: 'Worker failed' });
    }
    if (fatal || !this.lanes.length) {
      this.close();
      this.receive({ type: 'fault', id: -1, message: 'Worker unavailable' });
      return;
    }
    this.publish();
    this.flush();
  }

  cancel(id: number) {
    for (const lane of this.lanes) {
      if (lane.busy.delete(id)) this.send(lane, { type: 'cancel', id });
    }
    if (this.ordered.delete(id)) this.flush();
  }

  stop() {
    this.priming = false;
    this.ordered.clear();
    for (const lane of this.lanes) {
      for (const slot of lane.slots) {
        slot.opening = undefined;
        slot.after = -1;
      }
      lane.busy.clear();
      this.send(lane, { type: 'stop' });
    }
  }

  close() {
    this.alive = false;
    this.ordered.clear();
    for (const lane of this.lanes) lane.worker.terminate();
    this.lanes = [];
  }
}
