import { Attacks } from './attack.js';
import type { AudioRequest, AudioResult, Channels, Projection, Reader, RequestNote } from './contract.js';
import { getPlayer } from './load.js';

let attacks: Attacks;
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

function send(result: AudioResult, transfer: Transferable[] = []) {
  self.postMessage(result, { transfer });
}

// Yield to incoming key and cancellation events between blocks. A channel
// avoids the nested timer delay accumulating on long or polyphonic notes.
const turn = new MessageChannel();
turn.port1.onmessage = work;
function request() {
  if (pending || !(queue.length || active.length)) return;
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
      active.push({ id, ...attacks.continue(next, next.primedFrames), started: performance.now() });
    } else if (next) {
      const { header, source, channels } = attacks.strike(next);
      stream({ id, cursor: 0, source, rate: header.c.rate, started: performance.now() }, channels, header);
    } else {
      // A new attack comes first, then the stream with least scheduled audio.
      active.sort((a, b) => a.started + (1000 * a.cursor) / a.rate - (b.started + (1000 * b.cursor) / b.rate));
      const task = active.shift();
      if (!task) return;
      id = task.id;
      const size = task.cursor < 0.38 * task.rate ? 0.084 : 0.142;
      stream(task, task.source.read(Math.round(task.rate * size)));
    }
  } catch (error) {
    send({ type: 'fault', id, message: error instanceof Error ? error.message : 'synthesis' });
  }
  request();
}

self.onmessage = async ({ data }: MessageEvent<AudioRequest>) => {
  if (data.type === 'load') {
    try {
      attacks = new Attacks(await getPlayer(data.root), data.program);
      const { header, channels } = attacks.preview(data.preview);
      send({ type: 'ready', header, channels }, [channels[0].buffer, channels[1].buffer]);
    } catch {
      send({ type: 'fault', id: -1, message: 'player' });
    }
    return;
  }
  if (data.type === 'stop') {
    attacks?.cancel();
    queue.length = active.length = 0;
  } else if (data.type === 'play') {
    queue.push(data);
    request();
  } else {
    attacks?.cancel();
    const i = active.findIndex((t) => t.id === data.id);
    if (i >= 0) active.splice(i, 1);
    const j = queue.findIndex((t) => t.id === data.id);
    if (j >= 0) queue.splice(j, 1);
  }
};
