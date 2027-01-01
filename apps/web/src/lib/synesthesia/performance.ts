import { getAudioContext } from '../audio/audio-context.js';
import { type Gesture, RATE } from './attack.js';
import { append, finish, limit, pendingLift, release, type Take, take } from './capture.js';
import type { AudioResult, Channels, Player, Program, Settings, Voice } from './contract.js';
import { chokeGroup } from './keys.js';
import { playerPath } from './load.js';
import { openings, SynthesisPool } from './pool.js';
import SynthesisWorker from './synth.worker.ts?worker&inline';

interface Part {
  id: number;
  key: string;
  port: number;
  launched: number;
  group: string;
  gate: number;
  choked?: boolean;
  sample?: Take;
  output?: GainNode;
  supply?: GainNode;
  nodes: Set<AudioBufferSourceNode>;
  quiet: boolean;
  lift?: ReturnType<typeof pendingLift>;
  settings: Settings;
}

interface Listener {
  ready: (s: Take) => void;
  onset: (s: Take) => void;
  updated: (s: Take) => void;
  error: (reason: 'sound' | 'worker' | 'render') => void;
}

const HISTORY = 20;
const MINIMUM_HOLD = 0.17;
const CHOKE = 0.043;

/** Each instrument owns a bounded pool. The audio context lasts across routes. */
export class Performance {
  readonly history: Take[] = [];
  private jobs = new Map<number, Part>();
  private synth: SynthesisPool;
  private primed?: { block: Extract<AudioResult, { type: 'ready' }>; sample: Take };
  private audio?: AudioContext;
  private output?: GainNode;
  private bus?: DynamicsCompressorNode;
  private last = 0;
  private volume = 0.82;
  private stopped = false;
  private repeat?: AudioBufferSourceNode;
  private repeatAt = 0;
  private ratio = 1;
  private from = 0;

  constructor(
    readonly program: Program,
    readonly api: Player,
    private listener: Listener,
    preview: Gesture,
  ) {
    // The bundled worker inherits the page's cross-origin isolation policy.
    // Static worker files on adapter-node do not pass through the header hook.
    this.synth = new SynthesisPool(
      program,
      playerPath(),
      preview,
      openings(program.instrument, preview.port, window.innerWidth),
      () => new SynthesisWorker(),
      (event) => this.result(event),
      navigator.hardwareConcurrency,
    );
    // While the worker prepares its preview, allow a visible practice room
    // to initialise Web Audio. No output, resume or playback until a gesture.
    if (document.visibilityState === 'visible') {
      try {
        getAudioContext();
      } catch {
        // A browser can require a gesture even for construction. open() retries.
      }
    }
  }
  setVolume(value: number) {
    this.volume = value;
    if (this.output && this.audio) this.output.gain.setTargetAtTime(value, this.audio.currentTime, 0.012);
  }
  private open() {
    this.audio ??= getAudioContext();
    const ctx = this.audio;
    if (!this.output) {
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -4;
      limiter.knee.value = 4;
      limiter.ratio.value = 18;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.095;
      this.output = ctx.createGain();
      this.output.gain.value = this.volume;
      this.bus = limiter;
      this.output.connect(limiter).connect(ctx.destination);
    }
    if (ctx.state !== 'running') void ctx.resume().catch(() => this.listener.error('sound'));
    return ctx;
  }
  get now() {
    const ctx = this.audio;
    if (!ctx) return 0;
    const stamp = ctx.getOutputTimestamp?.();
    const fallback = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0.01);
    return Math.max(
      0,
      (stamp?.contextTime && stamp.performanceTime !== undefined && Math.abs(stamp.contextTime - ctx.currentTime) < 0.4
        ? stamp.contextTime + Math.max(0, (performance.now() - stamp.performanceTime) * 0.001)
        : fallback) - 0.006,
    );
  }

  strike(port: number, key: string, settings: Settings) {
    if (this.stopped) return;
    this.stopReplay();
    let ctx: AudioContext;
    try {
      ctx = this.open();
    } catch {
      this.listener.error('sound');
      return;
    }
    const net = this.program.instrument;
    const group = chokeGroup(net, port);
    // Changing positions on a shared course damps its old excitation.
    for (const job of this.jobs.values()) {
      if (job.group === group || job.key === key) {
        if (!job.sample) {
          job.choked = true;
          continue;
        }
        this.end(job, CHOKE);
      }
    }
    while (this.jobs.size >= 12) {
      const oldest = this.jobs.values().next().value;
      if (!oldest) break;
      this.remove(oldest, true);
    }
    const id = ++this.last;
    const task = {
      id,
      port,
      key,
      group,
      gate: 0,
      launched: ctx.currentTime,
      nodes: new Set<AudioBufferSourceNode>(),
      quiet: false,
      settings,
    };
    this.jobs.set(id, task);
    this.synth.play(id, port, settings);
  }

  lift(key: string) {
    if (!this.audio) return;
    for (const job of this.jobs.values()) {
      if (job.key !== key || job.quiet || job.gate) continue;
      const held = this.program.instrument.actuator.sustain;
      if (!held) continue;
      if (!job.sample) {
        job.gate = Math.max(MINIMUM_HOLD, this.audio.currentTime - job.launched);
        continue;
      }
      if (job.sample.voice.c.sustain) this.end(job, job.sample.voice.c.release, MINIMUM_HOLD);
    }
  }

  private end(job: Part, seconds: number, min = 0.042) {
    const s = job.sample,
      ctx = this.audio;
    if (!s || !ctx || !job.output) return;
    const frame = Math.round(Math.max(min, ctx.currentTime + 0.003 - s.start) * RATE);
    if (frame >= s.released) return;
    const cut = s.start + frame / RATE;
    if (job.quiet) {
      if (!job.lift) return;
      // A new excitation beats the scheduled key lift. Both automation
      // events are still in the future, including the air supply curve.
      job.output.gain.cancelScheduledValues(cut);
      job.supply?.gain.cancelScheduledValues(cut);
      job.lift.restore();
      job.lift = undefined;
    } else if (min >= MINIMUM_HOLD && cut > ctx.currentTime + 0.003) {
      job.lift = pendingLift(s, frame);
    }
    job.quiet = true;
    release(s, frame, seconds);
    const tau = s.fall / (RATE * Math.log(1000));
    if (s.hold && job.supply) job.supply.gain.setValueCurveAtTime(s.hold.points, cut, s.hold.duration);
    job.output.gain.setTargetAtTime(0, cut, tau);
    if (s.filled >= s.released + 1.8 * s.fall) this.synth.cancel(job.id);
  }

  private remove(job: Part, trim = false) {
    this.synth.cancel(job.id);
    this.jobs.delete(job.id);
    if (trim && job.sample) finish(job.sample, this.now);
    const t = this.audio?.currentTime ?? 0;
    if (job.output) {
      job.output.gain.cancelScheduledValues(t);
      job.output.gain.setTargetAtTime(0, t, 0.002);
    }
    for (const node of job.nodes) node.stop(t + 0.013);
    if (!job.nodes.size) {
      job.output?.disconnect();
      job.supply?.disconnect();
    }
  }

  private result(result: AudioResult) {
    if (this.stopped) return;
    if (result.type === 'ready') {
      const { header, channels } = result;
      const net = this.program.instrument;
      const v: Voice = {
        ...header,
        net,
        system: net.systems[header.ids[0]],
        port: net.ports[header.index],
        texture: [],
      };
      const sample = take(0, v, this.api, true);
      append(sample, 0, channels);
      this.primed = { block: result, sample };
      this.listener.ready(sample);
      return;
    }
    if (result.type === 'fault') {
      const job = this.jobs.get(result.id);
      if (job) this.remove(job, true);
      if (job || result.id < 0) this.listener.error(result.id < 0 ? 'worker' : 'render');
      return;
    }
    const job = this.jobs.get(result.id),
      ctx = this.audio;
    if (!job || !ctx || !this.output) return;
    const { channels, start, header } = result;
    const prepared = this.primed?.block.channels === channels ? this.primed.sample : undefined;
    if (header && this.primed?.sample.port === job.port) this.primed = undefined;
    try {
      if (header) {
        const net = this.program.instrument;
        const v: Voice = { ...header, net, system: net.systems[header.ids[0]], port: net.ports[job.port], texture: [] };
        // The preview owns an unplayed, full-length take. Promote it once
        // without copying the first block or rebuilding its observer.
        const s = prepared ? { ...prepared, id: result.id, preview: false } : take(result.id, v, this.api);
        s.settings = { ...job.settings, seed: v.c.seed };
        job.sample = s;
        job.output = ctx.createGain();
        if (v.c.airRise) {
          // A separate curve lets a choke or stop interrupt the fade
          // without colliding with value-curve automation.
          job.supply = ctx.createGain();
          job.output.connect(job.supply);
          job.supply.connect(this.output);
        } else job.output.connect(this.output);
        this.history.unshift(s);
        if (this.history.length > HISTORY) this.history.pop();
      }
      const s = job.sample;
      if (!s || !job.output) throw new Error('Missing attack');
      // Read the audio clock after buffer allocation. Even a late block
      // must meet its successor on the same sample in the recorded take.
      const node = this.source(ctx, channels, RATE);
      if (header) {
        s.start = ctx.currentTime + 0.012;
        if (job.choked) this.end(job, CHOKE);
        else if (job.gate && s.voice.c.sustain) this.end(job, s.voice.c.release, job.gate);
      }
      const due = s.start + start / RATE;
      const missed = Math.ceil(Math.max(0, ctx.currentTime + 0.002 - due) * RATE);
      if (missed < channels[0].length) {
        job.nodes.add(node);
        node.connect(job.output);
        node.onended = () => {
          node.disconnect();
          job.nodes.delete(node);
          if (
            !job.nodes.size &&
            (!this.jobs.has(job.id) || s.filled >= Math.min(s.mid.length, s.released + s.fall * 1.8))
          ) {
            this.jobs.delete(job.id);
            job.output?.disconnect();
            job.supply?.disconnect();
          }
        };
        node.start(due + missed / RATE, missed / RATE);
      }
      if (!prepared) {
        if (job.lift && ctx.currentTime >= s.start + s.released / RATE) job.lift = undefined;
        job.lift?.keep(start, channels, missed);
        append(s, start, channels, missed);
      }
      if (s.filled >= s.released + s.fall * 1.8) {
        this.synth.cancel(job.id);
        if (!job.nodes.size) this.remove(job);
      }
      if (header) this.listener.onset(s);
      this.listener.updated(s);
    } catch {
      this.remove(job, true);
      this.listener.error('render');
    }
  }

  private source(ctx: AudioContext, channels: Channels, rate: number) {
    const buffer = ctx.createBuffer(2, channels[0].length, rate);
    buffer.copyToChannel(channels[0], 0);
    buffer.copyToChannel(channels[1], 1);
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    return node;
  }

  freeze() {
    this.primed = undefined;
    this.synth.stop();
    this.stopReplay();
    for (const job of this.jobs.values()) this.remove(job, true);
  }

  replay(s: Take, frame = 0, speed = 1) {
    this.freeze();
    const ctx = this.open();
    const n = limit(s) + 1;
    if (n < 2 || !this.output) return false;
    const node = this.source(ctx, [s.channels[0].subarray(0, n), s.channels[1].subarray(0, n)], s.voice.c.rate);
    node.connect(this.output);
    node.playbackRate.value = speed;
    this.repeatAt = ctx.currentTime + 0.012;
    this.ratio = speed;
    this.from = frame;
    node.onended = () => {
      node.disconnect();
      if (this.repeat === node) this.repeat = undefined;
    };
    this.repeat = node;
    node.start(this.repeatAt, frame / s.voice.c.rate);
    return true;
  }
  playhead() {
    if (!this.repeat) return null;
    return this.from + Math.round(Math.max(0, this.now - this.repeatAt) * RATE * this.ratio);
  }
  stopReplay() {
    this.repeat?.stop();
    this.repeat = undefined;
  }
  close() {
    this.freeze();
    this.synth.close();
    this.stopped = true;
    this.output?.disconnect();
    this.bus?.disconnect();
    this.history.length = 0;
  }
}
