import { getAudioContext } from '../../audio/audio-context.js';
import type { Instrument } from './instrument.js';
import type { Performance } from './score.js';
import { type Command, PerformanceStream } from './stream.js';
import type { Stroke } from './string.js';

const modules = new WeakMap<AudioContext, Promise<void>>();

interface Sink {
  send: (command: Command) => void;
  close: () => void;
}

async function openPort(context: AudioContext, url: string, failed: () => void): Promise<Sink> {
  let loading = modules.get(context);
  if (!loading) {
    loading = context.audioWorklet.addModule(url);
    modules.set(context, loading);
  }
  try {
    await loading;
  } catch (error) {
    modules.delete(context);
    throw error;
  }
  const node = new AudioWorkletNode(context, 'nuit-classical-650', {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
  });
  node.onprocessorerror = failed;
  node.connect(context.destination);
  return {
    send: (command) => node.port.postMessage(command),
    close() {
      node.onprocessorerror = null;
      node.port.postMessage({ kind: 'dispose' });
      node.port.close();
      node.disconnect();
    },
  };
}

/** Some embedded browsers allow local files but do not expose AudioWorklet. */
function compatibility(context: AudioContext): Sink {
  const stream = new PerformanceStream(context.sampleRate);
  const node = context.createScriptProcessor(1024, 0, 2);
  node.onaudioprocess = ({ outputBuffer, playbackTime }) => {
    stream.render(
      outputBuffer.getChannelData(0),
      outputBuffer.getChannelData(1),
      Math.round(playbackTime * context.sampleRate),
    );
  };
  node.connect(context.destination);
  return {
    send: (command) => stream.send(command),
    close() {
      node.onaudioprocess = null;
      node.disconnect();
    },
  };
}

/** One instrument on Nuit's shared context. Only a user gesture may start it. */
export class GuitarPlayer {
  private context: AudioContext | null = null;
  private sink: Sink | null = null;
  private loading: Promise<void> | null = null;
  private model: Instrument | null = null;
  private closed = false;
  private start = 0;
  private from = 0;
  private speed = 1;
  private paused = false;
  fallback = false;
  constructor(
    private readonly processor: string,
    private readonly failed: () => void,
  ) {}

  private async attach(context: AudioContext) {
    let sink: Sink;
    try {
      sink = await openPort(context, this.processor, () => {
        this.sink?.close();
        this.sink = null;
        this.model = null;
        this.loading = null;
        this.failed();
      });
    } catch {
      // No network, microphone or downloaded sound as a fallback.
      this.fallback = true;
      sink = compatibility(context);
    }
    if (this.closed) sink.close();
    else this.sink = sink;
  }

  async ready() {
    if (this.closed) return;
    this.context ??= getAudioContext();
    const context = this.context;
    const resume = context.state === 'running' ? undefined : context.resume();
    this.loading ??= this.attach(context);
    try {
      await Promise.all([this.loading, resume]);
    } catch (error) {
      if (!this.sink) this.loading = null;
      throw error;
    }
  }

  private select(model: Instrument) {
    if (this.model === model) return;
    this.sink?.send({ kind: 'setup', instrument: model });
    this.model = model;
    this.paused = false;
  }

  now() {
    return this.context?.currentTime ?? 0;
  }
  position() {
    return this.paused ? this.from : this.from + Math.max(0, this.now() - this.start) * this.speed;
  }
  play(model: Instrument, score: Performance, from: number, speed: number) {
    this.select(model);
    this.start = this.now() + 0.024;
    this.from = from;
    this.speed = speed;
    this.paused = false;
    this.sink?.send({ kind: 'play', at: this.start, hits: score.hits, taps: score.taps ?? [], from, speed });
  }
  pause() {
    this.from = this.position();
    this.paused = true;
    this.sink?.send({ kind: 'pause' });
    return this.from;
  }
  resume() {
    this.start = this.now();
    this.paused = false;
    this.sink?.send({ kind: 'resume' });
  }
  stop() {
    this.sink?.send({ kind: 'stop' });
    this.paused = false;
  }
  strike(model: Instrument, hits: Stroke[], now: number) {
    this.select(model);
    this.sink?.send({ kind: 'live', hits, at: now + 0.008 });
  }
  damp() {
    this.sink?.send({ kind: 'damp' });
  }

  dispose() {
    this.closed = true;
    this.sink?.close();
    this.sink = null;
    this.context = null;
  }
}
