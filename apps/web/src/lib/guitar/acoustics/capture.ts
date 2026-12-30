/** Touch, keyboard and sweep all enter as timed string gestures. */
import type { Setup } from './instrument.js';
import type { Performance } from './score.js';
import { MAX_DURATION, MAX_NOTES } from './solver.js';
import type { Stroke } from './string.js';

const BY_TIME = (a: Stroke, b: Stroke) => a.onset - b.onset;

/** The same clock schedules the speaker and the exported score. No microphone. */
export class Capture {
  private origin: number | null = null;
  private hits: Stroke[] = [];

  constructor(private readonly setup: Setup) {}

  get count() {
    return this.hits.length;
  }
  elapsed(now: number) {
    return this.origin === null ? 0 : Math.max(0, now - this.origin);
  }
  full(now: number) {
    return this.count >= MAX_NOTES || this.elapsed(now) >= MAX_DURATION;
  }

  /** A sweep may already have scheduled notes ahead of a second hand. */
  add(now: number, group: readonly Stroke[]) {
    if (!group.length || this.full(now)) return [];
    this.origin ??= now;
    const offset = this.elapsed(now);
    const accepted: Stroke[] = [];
    for (const h of group) {
      const onset = offset + h.onset;
      if (onset > MAX_DURATION || this.count >= MAX_NOTES) break;
      if (this.hits.some((p) => p.string === h.string && Math.abs(p.onset - onset) < 0.005)) continue;
      this.hits.push({ ...h, onset });
      accepted.push(h);
    }
    return accepted;
  }

  /** Damping also cancels the rest of an unfinished sweep. */
  damp(now: number) {
    const end = this.elapsed(now);
    this.hits = this.hits.filter((h) => h.onset <= end);
    for (const h of this.hits) h.duration = Math.max(0.006, Math.min(h.duration, end - h.onset));
    if (!this.count) this.origin = null;
  }

  finish(): Performance {
    const hits = this.hits.slice().sort(BY_TIME);
    // Each course has one speaking length. The next attack ends the last one.
    const last = new Map<number, Stroke>();
    for (const h of hits) {
      const prev = last.get(h.string);
      if (prev) prev.duration = Math.min(prev.duration, h.onset - prev.onset);
      last.set(h.string, h);
    }
    return { setup: { ...this.setup }, hits };
  }
}
