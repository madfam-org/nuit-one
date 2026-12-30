import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Catalogue } from './contract.js';
import { getProgram } from './load.js';

const dir = new URL('../../../static/instruments/', import.meta.url);
const catalogue: Catalogue = JSON.parse(readFileSync(new URL('catalogue.json', dir), 'utf8'));
const bar = catalogue.instruments.find((item) => item.slug === 'xylophone');
if (!bar) throw new Error('Missing xylophone fixture');
const row = bar;
const key = `/instruments/programs/${row.slug}.json.gz`;
const raw = Uint8Array.from(readFileSync(new URL('programs/xylophone.json.gz', dir)));
const expanded = Uint8Array.from(gunzipSync(raw));

function mockStorage() {
  const entries = new Map<string, Response>();
  const read = vi.fn(async (path: string) => entries.get(path)?.clone());
  const write = vi.fn(async (path: string, entry: Response) => {
    entries.set(path, entry);
  });
  const open = vi.fn(async () => ({ match: read, put: write }));
  vi.stubGlobal('caches', { open });
  const request = vi.fn(async () => new Response(raw));
  vi.stubGlobal('fetch', request);
  return { read, write, request, entries };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('selected instrument storage', () => {
  it('loads only the requested program and can reopen it offline', async () => {
    const { request, entries } = mockStorage();
    const model = await getProgram(row);
    expect(model.instrument.origin.slug).toBe(row.slug);
    expect(request).toHaveBeenCalledWith(`${key}?v=${row.sha256}`, expect.objectContaining({ mode: 'same-origin' }));
    expect([...entries.keys()]).toEqual([key]);
    expect((await entries.get(key)?.clone().arrayBuffer())?.byteLength).toBe(raw.byteLength);
    request.mockRejectedValue(new Error('offline'));
    expect((await getProgram(row)).instrument.ports).toEqual(model.instrument.ports);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('rechecks cached bytes even when the revision label matches', async () => {
    const { entries, request, write } = mockStorage();
    const bad = expanded.slice();
    bad[0] ^= 1;
    entries.set(key, new Response(bad, { headers: { 'X-Program-SHA256': row.sha256 } }));
    request.mockResolvedValue(new Response(expanded));
    expect((await getProgram(row)).instrument.origin.slug).toBe(row.slug);
    expect(request).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledOnce();
  });
  it('does not accept a previous program or store a failed download', async () => {
    const { entries, request, write } = mockStorage();
    entries.set(key, new Response(raw, { headers: { 'X-Program-SHA256': '0'.repeat(64) } }));
    request.mockResolvedValueOnce(new Response('{}'));
    await expect(getProgram(row)).rejects.toThrow('instrument size');
    expect(write).not.toHaveBeenCalled();
    expect((await getProgram(row)).instrument.origin.slug).toBe(row.slug);
    expect(request).toHaveBeenCalledTimes(2);
    expect(entries.size).toBe(1);
  });
  it('keeps working without Cache Storage or room to write', async () => {
    const { request, write } = mockStorage();
    write.mockRejectedValue(new Error('quota'));
    expect((await getProgram(row)).instrument.origin.slug).toBe(row.slug);
    vi.stubGlobal('caches', undefined);
    expect((await getProgram(row)).instrument.origin.slug).toBe(row.slug);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('cancels a superseded selection during a cache lookup', async () => {
    const { request, read, write } = mockStorage();
    const controller = new AbortController();
    read.mockImplementationOnce(async () => {
      controller.abort();
      return undefined;
    });
    await expect(getProgram(row, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(request).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});
