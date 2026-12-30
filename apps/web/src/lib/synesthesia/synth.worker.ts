import { Attacks } from './attack.js';
import type { AudioRequest, AudioResult, Channels, Projection, Reader, RequestNote } from './contract.js';
import { getPlayer } from './load.js';

const attacks: Attacks[] = [];
const repeats = new Map<number, RequestNote>();
interface Task {
  id: number;
  cursor: number;
  source: Reader;
  started: number;
  rate: number;
}
const queue: RequestNote[] = [];
const active: Task[] = [];
let pending = false;
let wake: ReturnType<typeof setTimeout> | undefined;
const aheadMs = 1150;

function send(result: AudioResult, transfer: Transferable[] = []) {
  self.postMessage(result, { transfer });
}

// Yield to incoming key and cancellation events between blocks. A channel
// avoids the nested timer delay accumulating on long or polyphonic notes.
const turn = new MessageChannel();
turn.port1.onmessage = work;
function request() {
  if (wake !== undefined) {
    clearTimeout(wake);
    wake = undefined;
  }
  if (pending || !(queue.length || active.length || repeats.size)) return;
  pending = true;
  turn.port2.postMessage(null);
}

function stream(task: Task, channels: Channels, header?: Projection) {
  const start = task.cursor;
  // Advance before transferring ownership of the buffers.
  task.cursor += channels[0].length;
  send({ type: 'chunk', id: task.id, channels, start, header }, [channels[0].buffer, channels[1].buffer]);
  if (task.source.remaining) active.push(task);
}

function work() {
  pending = false;
  const next = queue.shift();
  let id = next?.id ?? -1;
  try {
    if (next?.primedFrames !== undefined) {
      active.push({ id, ...attacks[next.slot].continue(next, next.primedFrames), started: performance.now() });
    } else if (next) {
      const { header, source, channels } = attacks[next.slot].strike(
        next,
        next.busy || active.length > 0 || queue.length > 0,
      );
      stream({ id, cursor: 0, source, rate: header.c.rate, started: performance.now() }, channels, header);
    } else {
      // A new attack comes first, then the stream with least scheduled audio.
      active.sort((a, b) => a.started + (1000 * a.cursor) / a.rate - (b.started + (1000 * b.cursor) / b.rate));
      const task = active[0];
      const lead = task
        ? task.started + (1000 * task.cursor) / task.rate - performance.now()
        : Number.POSITIVE_INFINITY;
      // Use spare time for the next distinct excitation of the same key.
      // A prediction can never preempt a queued onset or a low buffer.
      const repeat = repeats.values().next().value;
      if (repeat && lead >= attacks[repeat.slot].headroomMs) {
        repeats.delete(repeat.slot);
        try {
          const { header, channels } = attacks[repeat.slot].preview({ port: repeat.port, settings: repeat.next }, true);
          // Copy only the predicted attack so a simultaneous keydown can
          // claim it here even before the page has seen this message.
          send({ type: 'ready', slot: repeat.slot, after: repeat.id, header, channels });
        } catch {
          attacks[repeat.slot].cancel();
        }
        request();
        return;
      }
      if (!task) return;
      // Leave capacity for new gestures once enough sound is scheduled.
      // A new attack wakes the worker immediately, even during a long tail.
      const rest = lead - aheadMs;
      if (rest > 12) {
        wake = setTimeout(request, rest);
        return;
      }
      active.shift();
      id = task.id;
      const size = task.cursor < 0.38 * task.rate ? 0.084 : 0.142;
      stream(task, task.source.read(Math.round(task.rate * size)));
    }
    if (next) repeats.set(next.slot, next);
  } catch (error) {
    send({ type: 'fault', id, message: error instanceof Error ? error.message : 'synthesis' });
  }
  request();
}

self.onmessage = async ({ data }: MessageEvent<AudioRequest>) => {
  if (data.type === 'load') {
    try {
      const player = await getPlayer(data.root);
      for (const [slot, note] of [data.preview, ...data.more].entries()) {
        const attack = new Attacks(player, data.program);
        attacks.push(attack);
        const { header, channels } = attack.preview(note);
        send({ type: 'ready', slot, after: 0, header, channels }, [channels[0].buffer, channels[1].buffer]);
      }
    } catch {
      send({ type: 'fault', id: -1, message: 'player' });
    }
    return;
  }
  if (data.type === 'stop') {
    for (const attack of attacks) attack.cancel();
    repeats.clear();
    queue.length = active.length = 0;
    request();
  } else if (data.type === 'play') {
    queue.push(data);
    request();
  } else {
    const i = active.findIndex((t) => t.id === data.id);
    if (i >= 0) active.splice(i, 1);
    const j = queue.findIndex((t) => t.id === data.id);
    if (j >= 0) queue.splice(j, 1);
    request();
  }
};
