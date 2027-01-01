import { describe, expect, it } from 'vitest';
import { DURATION, RATE } from './attack.js';
import type { AudioRequest, AudioResult, Channels, Network, Program, Projection } from './contract.js';
import { openings, SynthesisPool, serial } from './pool.js';

function instrument(keys: number, courses = 0) {
  const net = {
    origin: { slug: 'test' },
    ports: Array.from({ length: keys }, (_, i) => ({
      controls: courses ? { course: Math.floor(i / courses) + 1, position: i % courses } : {},
      sources: [0],
    })),
    systems: [{}],
  };
  return net as unknown as Network;
}

const model = { instrument: instrument(8), reference_hz: 440 };
const settings = { velocity: 0.8 };
const channels = (n = 12): Channels => [new Float32Array(n), new Float32Array(n)];
const header = (index: number) => ({ index }) as Projection;

class Thread {
  sent: AudioRequest[] = [];
  onmessage?: (event: { data: AudioResult }) => void;
  onerror?: () => void;
  stopped = false;
  postMessage(event: AudioRequest) {
    this.sent.push(event);
  }
  terminate() {
    this.stopped = true;
  }
  loaded() {
    const m = this.sent[0];
    if (m.type !== 'load') throw new Error('Missing program');
    for (const [slot, input] of [m.preview, ...m.more].entries())
      this.onmessage?.({ data: { type: 'ready', slot, after: 0, header: header(input.port), channels: channels() } });
    return m.preview;
  }
  refill(request: number) {
    const m = this.sent[request];
    if (m.type !== 'play') throw new Error('No strike');
    this.onmessage?.({
      data: { type: 'ready', slot: m.slot, after: m.id, header: header(m.port), channels: channels(48) },
    });
    return m;
  }
  supply(id: number, start = 0, n = 12) {
    this.onmessage?.({ data: { type: 'chunk', id, start, channels: channels(n) } });
  }
}

function session(program: Program = model, limit = 3, cores = 6) {
  const threads: Thread[] = [];
  const log: AudioResult[] = [];
  const pool = new SynthesisPool(
    program,
    '/',
    { port: 3, settings },
    [3, 0, 5],
    () => {
      if (threads.length >= limit) throw new Error('Quota');
      const thread = new Thread();
      threads.push(thread);
      return thread as unknown as Worker;
    },
    (msg) => log.push(msg),
    cores,
  );
  const ids = () => log.flatMap((r) => (r.type === 'chunk' ? [r.id] : []));
  return { pool, threads, log, ids };
}

describe('full-resolution voice dispatch', () => {
  it('bounds the pool by cores, accessible positions and independent courses', () => {
    const neck = instrument(120, 20);
    expect(openings(neck, 0, 1360)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(openings(neck, 62, 320)).toEqual([62, 0, 20, 40, 60, 80]);
    expect(openings(instrument(2), 1, 960)).toEqual([1, 0]);
    const keys = instrument(88);
    const prepared = openings(keys, 39, 1240);
    expect(prepared).toEqual([39, 32, 34, 36, 38, 40]);
    expect(openings({ ...keys, family: 'brass' }, 39, 1240)).toEqual([39]);
    expect(openings(keys, 87, 320).every((port) => port >= 83 && port < 88)).toBe(true);
  });

  it.each([1, 2])('shares the same prepared notes across %d available workers', (cores) => {
    const { pool, threads, log, ids } = session(model, 3, cores);
    expect(threads).toHaveLength(cores);
    for (const worker of threads) worker.loaded();
    expect(log).toHaveLength(1);
    pool.play(1, 5, settings);
    pool.play(2, 3, settings);
    pool.play(3, 0, settings);
    expect(ids()).toEqual([1, 2, 3]);
    pool.close();
  });

  it('repeats deterministically without sharing a seed between gestures', () => {
    expect(serial(3, 3, 8, 0)).toBe(1);
    const strikes = new Set<number>();
    for (let port = 0; port < 8; port++) for (let i = 0; i < 60; i++) strikes.add(serial(port, 3, 8, i));
    expect(strikes.size).toBe(8 * 60);
  });

  it('lets the selected note sound while a secondary worker is still loading', () => {
    const { pool, threads, log, ids } = session();
    threads[0].loaded();
    expect(log).toMatchObject([{ type: 'ready', header: { index: 3 } }]);
    pool.play(1, 3, settings);
    expect(ids()).toEqual([1]);
    const second = threads[1].loaded();
    pool.play(2, 0, settings);
    expect(threads[1].sent[1]).toMatchObject({ ...second, type: 'play', primedFrames: 12 });
    expect(ids()).toEqual([1, 2]);
    threads[2].loaded();
    expect(log.filter((m) => m.type === 'ready')).toHaveLength(1);
    pool.close();
  });

  it('presents just the selection and consumes each matching opening once', () => {
    const { pool, threads, log, ids } = session();
    const second = threads[1].loaded();
    threads[2].loaded();
    expect(log).toEqual([]);
    threads[0].loaded();
    expect(log).toHaveLength(1);
    pool.play(1, 0, settings);
    pool.play(2, 3, settings);
    pool.play(3, 5, settings);
    expect(ids()).toEqual([1, 2, 3]);
    expect(threads[1].sent[1]).toMatchObject({ ...second, type: 'play', primedFrames: 12 });
    threads[1].supply(1, 12, DURATION * RATE - 12);
    pool.play(4, 0, settings);
    expect(threads[1].sent.at(-1)).toMatchObject({ type: 'play', id: 4, primedFrames: undefined });
    expect(ids()).toEqual([1, 2, 3, 1]);
  });

  it('replenishes once per key with the next seed and rejects late predictions', () => {
    const { pool, threads, ids, log } = session();
    for (const thread of threads) thread.loaded();
    const thread = threads[0];
    pool.play(1, 3, settings);
    const first = thread.refill(1);
    expect(first.settings.seed).not.toBe(first.next.seed);
    expect(log).toHaveLength(2);
    pool.cancel(1);
    pool.play(2, 3, settings);
    expect(thread.sent.at(-1)).toMatchObject({ id: 2, settings: first.next, primedFrames: 48 });
    pool.cancel(2);
    thread.refill(1);
    pool.play(3, 3, settings);
    expect(thread.sent.at(-1)).toMatchObject({ id: 3, primedFrames: undefined });
    expect(ids()).toEqual([1, 2]);
    pool.stop();
    thread.refill(5);
    pool.play(4, 3, settings);
    expect(thread.sent.at(-1)).toMatchObject({ id: 4, primedFrames: undefined });
  });

  it('preserves gesture order without blocking a running voice on a later key', () => {
    const { pool, threads, ids } = session();
    for (const thread of threads) thread.loaded();
    pool.play(1, 3, settings);
    pool.play(2, 0, { velocity: 0.6 });
    pool.play(3, 5, settings);
    expect(threads[1].sent[1]).toMatchObject({ primedFrames: undefined });
    threads[2].supply(3, 12);
    threads[0].supply(1, 12);
    expect(ids()).toEqual([1, 1]);
    threads[1].supply(2);
    expect(ids()).toEqual([1, 1, 2, 3, 3]);
    pool.cancel(3);
    threads[2].supply(3, 24);
    expect(threads[2].sent.at(-1)).toEqual({ type: 'cancel', id: 3 });
    expect(ids()).toEqual([1, 1, 2, 3, 3]);
  });

  it('forgets waiting attacks on freeze, even when workers are still loading', () => {
    const { pool, threads, ids, log } = session();
    threads[0].loaded();
    threads[1].loaded();
    expect(log.splice(0)).toMatchObject([{ type: 'ready', header: { index: 3 } }]);
    pool.play(1, 3, { velocity: 0.3 });
    pool.play(2, 0, settings);
    pool.stop();
    threads[0].supply(1);
    threads[2].loaded();
    expect(log).toHaveLength(0);
    pool.play(3, 5, settings);
    expect(ids()).toEqual([]);
    expect(threads[2].sent.at(-1)).toMatchObject({ type: 'play', id: 3, primedFrames: undefined });
    expect(threads.every((t) => t.sent.some((m) => m.type === 'stop'))).toBe(true);
    pool.close();
    expect(threads.every((t) => t.stopped)).toBe(true);
    threads[0].supply(3);
    expect(ids()).toEqual([]);
  });

  it('never displays an auxiliary key when the requested preview fails', () => {
    const { threads, log } = session();
    threads[1].loaded();
    threads[0].onerror?.();
    threads[2].loaded();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ type: 'fault', id: -1 });
    expect(threads.every((worker) => worker.stopped)).toBe(true);
  });

  it('keeps healthy workers usable and releases a blocked onset after a fault', () => {
    const { pool, threads, ids, log } = session(model, 2);
    expect(threads).toHaveLength(2);
    for (const thread of threads) thread.loaded();
    pool.play(1, 0, { velocity: 0.25 });
    pool.play(2, 3, settings);
    threads[1].onerror?.();
    expect(threads[1].stopped).toBe(true);
    expect(log[1]).toMatchObject({ type: 'fault', id: 1 });
    expect(ids()).toEqual([2]);
    pool.play(3, 5, settings);
    expect(threads[0].sent.at(-1)).toMatchObject({ type: 'play', id: 3 });
    threads[0].onerror?.();
    expect(log.at(-1)).toMatchObject({ type: 'fault', id: -1 });
  });
});
