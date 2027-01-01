import type { Catalogue, Instrument, Network, Player, Program } from './contract.js';

const base = '/instruments';
const hex = /^[a-f0-9]{40}$/;
const hash = /^[a-f0-9]{64}$/;
const slug = /^[a-z][a-z0-9-]{1,55}$/;
const init = { mode: 'same-origin', redirect: 'error' } as const;
export async function getCatalogue(signal?: AbortSignal): Promise<Catalogue> {
  const response = await fetch(`${base}/catalogue.json`, { ...init, signal, cache: 'no-cache' });
  if (!response.ok) throw new Error('instrument catalogue');
  const data: Catalogue = await response.json();
  const seen = new Set<string>();
  if (
    !data?.instruments?.length ||
    data.instruments.length > 512 ||
    data.upstream !== 'https://github.com/madfam-org/sound-hyperobjects' ||
    !hex.test(data.revision) ||
    !hex.test(data.player_revision) ||
    !hex.test(data.compiler)
  )
    throw new Error('instrument release');
  for (const row of data.instruments) {
    if (
      !slug.test(row.slug) ||
      seen.has(row.slug) ||
      !hash.test(row.sha256) ||
      !hash.test(row.source) ||
      !hex.test(row.assembly) ||
      !row.name?.en ||
      !row.name?.es ||
      !(row.bytes > 0 && row.bytes < 8_388_608) ||
      !Number.isInteger(row.ports) ||
      row.ports < 1
    )
      throw new Error('instrument entry');
    seen.add(row.slug);
  }
  return data;
}

// Cache only a selected, verified public program. A stable key holds at
// most one revision per instrument. Never store a position or performance.
const programs = 'nuit-instruments-v1';

export async function getProgram(row: Instrument, signal?: AbortSignal): Promise<Program> {
  const path = `${base}/programs/${row.slug}.json.gz`;
  const url = `${path}?v=${row.sha256}`;
  signal?.throwIfAborted();
  let store: Cache | undefined;
  try {
    store = await globalThis.caches?.open(programs);
    const entry = await store?.match(path);
    if (entry?.headers.get('X-Program-SHA256') === row.sha256) {
      const program = await verifyProgram(row, await entry.arrayBuffer());
      signal?.throwIfAborted();
      return program;
    }
  } catch {
    // Storage may be unavailable. A damaged entry gets a fresh download.
  }
  signal?.throwIfAborted();
  const response = await fetch(url, { ...init, signal, cache: 'no-cache' });
  if (!response.ok) throw new Error('instrument program');
  const encoded = await response.arrayBuffer();
  const program = await verifyProgram(row, encoded);
  signal?.throwIfAborted();
  if (store) {
    // Keep the received representation. Storage errors must not prevent play.
    void remember(store, path, row.sha256, encoded);
  }
  return program;
}

async function remember(store: Cache, path: string, hash: string, encoded: ArrayBuffer) {
  try {
    await store.put(path, new Response(encoded, { headers: { 'X-Program-SHA256': hash } }));
  } catch {
    // Private sessions or an exhausted quota can prevent writes.
  }
}

async function verifyProgram(row: Instrument, encoded: ArrayBuffer): Promise<Program> {
  let data = encoded;
  const magic = new Uint8Array(data, 0, 2);
  // Some static servers already expand .gz using Content-Encoding.
  if (magic[0] === 31 && magic[1] === 139) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
    data = await new Response(stream).arrayBuffer();
  }
  if (data.byteLength !== row.bytes) throw new Error('instrument size');
  const digest = await crypto.subtle.digest('SHA-256', data);
  const actual = Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('');
  if (actual !== row.sha256) throw new Error('instrument digest');
  const parsed: Program = JSON.parse(new TextDecoder().decode(data));
  const net = parsed.instrument;
  if (
    net.origin.slug !== row.slug ||
    net.origin.commit !== row.assembly ||
    net.origin.status !== 'unmeasured' ||
    net.ports.length !== row.ports ||
    net.systems.length !== row.elements
  )
    throw new Error('instrument identity');
  return parsed;
}

export function playerPath() {
  return new URL(`${base}/player/`, location.origin).href;
}

export async function getPlayer(root = playerPath()): Promise<Player> {
  const [{ prepareGesture }, ...modules] = await Promise.all([
    import(/* @vite-ignore */ new URL('../playing/gesture.mjs', root).href),
    ...['audio', 'motion', 'perform', 'phrasing', 'noise', 'sources'].map(
      (name) => import(/* @vite-ignore */ `${root + name}.mjs`),
    ),
  ]);
  return Object.assign({}, ...modules, { prepare: prepareGesture }) as Player;
}

export function sourceLink(data: Catalogue, net: Network) {
  return `${data.upstream}/tree/${data.revision}/${net.origin.slug}/docs`;
}
