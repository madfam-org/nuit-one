import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Attacks, liveSettings, RATE, sameGesture } from './attack.js';
import { sampleDisc } from './circle.js';
import type { Catalogue, Program, Span } from './contract.js';
import { defaults, settings } from './gesture.js';
import { chokeGroup, familyName, grid, initial, note, pageFor } from './keys.js';
import { getPlayer } from './load.js';

const dir = new URL('../../../static/instruments/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dir));
const catalogue: Catalogue = JSON.parse(read('catalogue.json').toString());
function program(slug: string): Program {
  return JSON.parse(gunzipSync(read(`programs/${slug}.json.gz`)).toString());
}
const guitar = program('classical-guitar');

describe('released programs', () => {
  it('lists every ranked instrument and companion with a unique identity', () => {
    const entries = catalogue.instruments;
    expect(entries.length).toBeGreaterThanOrEqual(62);
    expect(entries.filter((row) => row.rank !== null).map((row) => row.rank)).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 1),
    );
    expect(entries.reduce((sum, row) => sum + row.ports, 0)).toBeGreaterThanOrEqual(3575);
    expect(new Set(entries.map((it) => it.slug)).size).toBe(entries.length);
    expect(entries.find((it) => it.rank === 1)?.slug).toBe('classical-guitar');
  });

  it.each(catalogue.instruments)('loads a complete, digest-checked program and credits for $slug', (item) => {
    const body = gunzipSync(read(`programs/${item.slug}.json.gz`));
    expect(createHash('sha256').update(body).digest('hex')).toBe(item.sha256);
    expect(body.length).toBe(item.bytes);
    const { instrument: net } = program(item.slug);
    expect(net.origin.commit).toBe(item.assembly);
    expect(net.origin.status).toBe('unmeasured');
    expect(net.origin.slug).toBe(item.slug);
    expect(net.ports.length).toBe(item.ports);
    expect(net.systems.length).toBe(item.elements);
    expect(net.ports[initial(net)]).toBeDefined();
    expect(read(`credits/${item.slug}.md`).toString()).toContain(item.name.en);
    expect(familyName(net.family, 'es')).not.toContain('-');
  });

  it('observes the same note as the streamed attack and an independent full render', async () => {
    const api = await getPlayer(new URL('player/', dir).href);
    const net = guitar.instrument;
    const args = { ...settings(defaults(net)), live: true, rate: 48000, seconds: 0.32 };
    const voice = api.prepare(guitar, 0, args);
    expect(note(api.pitchColour(voice.f0).note)).toBe('E4');
    const reader = new api.Renderer(voice);
    const a = reader.read(4560),
      b = reader.read(reader.remaining);
    const all = api.render(api.prepare(guitar, 0, args));
    expect([...a[0], ...b[0]]).toEqual([...all[0]]);
    expect([...a[1], ...b[1]]).toEqual([...all[1]]);
    const observe = api.observer(voice);
    const first = observe(0.021);
    expect(first.frame).toEqual(1008);
    expect(first.span[0].kind).toBe('wire');
    const pts = first.board?.points.slice();
    expect(pts?.some((x) => x !== 0)).toBeTruthy();
    observe(0.2);
    expect(observe(0.021).board?.points).toEqual(pts);
  });
  it('continues the prepared attack sample-for-sample across the transferable boundary', async () => {
    const api = await getPlayer(new URL('player/', dir).href);
    const pool = new Attacks(api, guitar);
    const args = liveSettings(settings(defaults(guitar.instrument)), 1);
    const gesture = { port: 0, settings: args };
    const preview = pool.preview(gesture);
    const shown = structuredClone(preview, { transfer: preview.channels.map((c) => c.buffer) });
    expect(preview.channels[0].length).toBe(0);
    const note = { ...gesture, settings: Object.fromEntries(Object.entries(args).reverse()) };
    expect(sameGesture(note, gesture)).toBe(true);
    const part = pool.continue(note, shown.channels[0].length);
    expect(part.cursor).toBe(0.42 * RATE);
    expect(part.rate).toBe(RATE);
    expect(shown.channels[0]).toHaveLength(0.42 * RATE);
    expect(shown.header.c.frames).toBe(4.8 * RATE);
    const sent = shown.channels;
    const tail = part.source.read(part.source.remaining);
    const full = api.render(api.prepare(guitar, 0, args));
    for (const side of [0, 1]) {
      const n = sent[side].length;
      const pcm = (a: Float32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
      expect(pcm(sent[side]).equals(pcm(full[side].subarray(0, n)))).toBe(true);
      expect(pcm(tail[side]).equals(pcm(full[side].subarray(n)))).toBe(true);
    }
    expect(() => pool.continue(gesture, part.cursor)).toThrow('Stale instrument preview');
  });

  const args = liveSettings(settings(defaults(guitar.instrument)), 1);
  const first = { port: 0, settings: args };
  it.each([
    { change: 'position', gesture: { ...first, port: 1 } },
    { change: 'velocity', gesture: { port: 0, settings: { ...args, velocity: 0.24 } } },
    { change: 'contact', gesture: { port: 0, settings: { ...args, contact: 0.15 } } },
    { change: 'seed', gesture: { port: 0, settings: liveSettings(args, 2) } },
  ])('invalidates a prepared attack on a change of $change', async ({ gesture }) => {
    const api = await getPlayer(new URL('player/', dir).href);
    const pool = new Attacks(api, guitar);
    expect(sameGesture(first, gesture)).toBe(false);
    const peek = pool.preview(first);
    expect(() => pool.continue(gesture, peek.channels[0].length)).toThrow('Stale instrument preview');
    pool.preview(first);
    const attack = pool.strike(gesture);
    expect(() => pool.continue(first, peek.channels[0].length)).toThrow('Stale instrument preview');
    expect(attack.channels).not.toBe(peek.channels);
    expect(attack.header.index).toBe(gesture.port);
    expect(attack.header.c.seed).toBe(gesture.settings.seed);
  });

  it('invalidates a prepared attack after cancellation or a mismatched cursor', async () => {
    const api = await getPlayer(new URL('player/', dir).href);
    const pool = new Attacks(api, guitar);
    const peek = pool.preview(first);
    pool.cancel();
    expect(() => pool.continue(first, peek.channels[0].length)).toThrow('Stale instrument preview');
    pool.preview(first);
    expect(() => pool.continue(first, peek.channels[0].length - 1)).toThrow('Stale instrument preview');
    expect(pool.strike(first).channels).not.toBe(peek.channels);
  });

  it('evaluates circular fields like the player through order 48, at arbitrary strike angles', async () => {
    const api = await getPlayer(new URL('player/', dir).href);
    const size = 37;
    for (const [angle, modes, n] of [
      [0, 49, 65],
      [1.93, 49, 65],
      [1.93, 24, 129],
      [-1.1, 1, 129],
    ]) {
      const rows = Array.from({ length: modes }, (_, i) =>
        Float32Array.from({ length: n }, (_, j) => Math.sin(i * 0.37 + j * 0.5)),
      );
      const span = { radial: rows, angle } as Span;
      const at = sampleDisc(rows, angle, size, 0.8);
      let worst = 0;
      for (let j = 0; j < size; j++) {
        for (let i = 0; i < size; i++) {
          const x = ((i + 0.5) * 2) / size - 1;
          const y = 1 - ((j + 0.5) * 2) / size;
          const r = Math.hypot(x, y);
          const value = at(i, j);
          if (r > 1) expect(value).toBeNull();
          else {
            const expected = api.radial(span, r, Math.atan2(y, x)) * 0.8;
            worst = Math.max(worst, Math.abs((value ?? Number.NaN) - expected));
          }
        }
      }
      expect(worst).toBeLessThan(1e-10);
    }
  });

  it('keeps all positions on one course and distinguishes stops from alternate strings', () => {
    const g = guitar.instrument;
    expect(grid(g).map((row) => row.keys.length)).toEqual([20, 20, 20, 20, 20, 20]);
    expect(chokeGroup(g, 0)).toBe(chokeGroup(g, 1));
    expect(chokeGroup(g, 0)).not.toBe(chokeGroup(g, 20));
    expect(pageFor(g, 0, 6)).toBe(0);
    expect(pageFor(g, 16, 6)).toBeGreaterThan(8);
    expect(note(-1)).toBe('B-2');
    expect(initial(g)).toBe(0);
  });
});
