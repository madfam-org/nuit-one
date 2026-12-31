import type { Instrument } from './instrument.js';
import { GuitarModel, MAX_NOTES, type Tap } from './solver.js';
import type { Stroke } from './string.js';

export type Command =
  | { kind: 'setup'; instrument: Instrument }
  | { kind: 'play'; hits: Stroke[]; taps: Tap[]; speed: number; from: number; at: number }
  | { kind: 'live'; hits: Stroke[]; at: number }
  | { kind: 'damp' | 'pause' | 'resume' | 'stop' | 'dispose' };

/** No DOM. The audio thread and the compatibility path run exactly this renderer. */
export class PerformanceStream {
  private guitar: GuitarModel | null = null;
  private pending: { frame: number; stroke: Stroke }[] = [];
  private mode: 'live' | 'score' | 'paused' | 'off' = 'off';
  private start = 0;
  private left = 0;
  private right = 0;
  private fade = 0;
  private fadeL = 0;
  private fadeR = 0;
  private readonly ramp: number;
  closed = false;

  constructor(private readonly rate: number) {
    this.ramp = Math.ceil(0.004 * rate);
  }

  private smooth() {
    this.fadeL = this.left;
    this.fadeR = this.right;
    this.fade = this.ramp;
  }

  send(command: Command) {
    if (this.closed) return;
    if (command.kind === 'dispose') {
      this.closed = true;
      this.guitar = null;
      this.pending.length = 0;
      return;
    }
    if (command.kind === 'setup') {
      this.smooth();
      this.guitar = new GuitarModel(command.instrument, this.rate);
      this.mode = 'off';
      this.pending.length = 0;
      return;
    }
    const g = this.guitar;
    if (!g) return;
    switch (command.kind) {
      case 'play':
        this.smooth();
        this.pending.length = 0;
        g.schedule(command.hits, command.taps, command.speed, command.from);
        this.start = Math.round(command.at * this.rate);
        this.mode = 'score';
        break;
      case 'pause':
        if (this.mode === 'score') {
          this.smooth();
          this.mode = 'paused';
        }
        break;
      case 'resume':
        if (this.mode === 'paused') {
          this.smooth();
          this.mode = 'score';
        }
        break;
      case 'stop':
        this.smooth();
        this.pending.length = 0;
        this.mode = 'off';
        break;
      case 'damp':
        this.pending.length = 0;
        g.mute();
        break;
      case 'live':
        if (this.mode !== 'live') {
          this.smooth();
          g.reset();
          this.mode = 'live';
        }
        for (const stroke of command.hits) {
          if (this.pending.length >= MAX_NOTES) break;
          const frame = Math.round((command.at + stroke.onset) * this.rate);
          const event = { frame, stroke };
          const at = this.pending.findIndex((h) => h.frame > frame);
          if (at === -1) this.pending.push(event);
          else this.pending.splice(at, 0, event);
        }
    }
  }

  render(left: Float32Array, right: Float32Array, frame: number) {
    const g = this.guitar;
    if (!g || this.mode === 'paused' || this.mode === 'off') {
      left.fill(0);
      right.fill(0);
    } else if (this.mode === 'score') {
      const i = Math.min(left.length, Math.max(0, this.start - frame));
      if (i) {
        left.fill(0, 0, i);
        right.fill(0, 0, i);
      }
      g.render(left, right, i);
    } else {
      let i = 0;
      while (this.pending.length && this.pending[0].frame < frame + left.length) {
        const { frame: at, stroke } = this.pending[0];
        const until = Math.max(i, at - frame);
        g.render(left, right, i, until);
        g.pluck(stroke);
        this.pending.shift();
        i = until;
      }
      g.render(left, right, i);
    }
    for (let i = 0; i < left.length && this.fade > 0; i++) {
      const k = this.fade-- / this.ramp;
      left[i] += k * (this.fadeL - left[i]);
      right[i] += k * (this.fadeR - right[i]);
    }
    this.left = left[left.length - 1];
    this.right = right[right.length - 1];
  }
}
