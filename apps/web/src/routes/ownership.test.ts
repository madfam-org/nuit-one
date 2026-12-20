import { type Database, schema } from '@nuit-one/db';
import { createTestDb, seedTenant, type Tenant } from '@nuit-one/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Every page load, form action and API route of the web app that reads or changes a track, a stem,
// a project, stored audio or an analysis: the owner gets it, a caller from another workspace gets
// 404. (Routes that only forward to the API are covered by the API's own tests.)

const state = vi.hoisted(() => ({ db: undefined as unknown }));
const storage = vi.hoisted(() => ({
  isLocalStorage: vi.fn(() => true),
  readLocalFile: vi.fn(async () => new Uint8Array([1, 2, 3])),
  writeLocalFile: vi.fn(async () => {}),
  getUploadUrl: vi.fn(async (key: string) => `https://storage.example.test/${key}`),
  getDownloadUrl: vi.fn(),
}));
vi.mock('$env/dynamic/private', () => ({ env: {} }));
vi.mock('$lib/server/storage.js', () => storage);
vi.mock('$lib/server/pusher.js', () => ({ getPusher: () => ({ authorizeChannel: () => ({ auth: 'signed' }) }) }));
vi.mock('$lib/server/db.js', () => ({
  get db() {
    return state.db;
  },
}));

let db: Database;
let close: () => Promise<void>;
let owner: Tenant;
let stranger: Tenant;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  state.db = db;
  stranger = await seedTenant(db);
}, 60_000);
afterAll(() => close());
beforeEach(async () => {
  vi.clearAllMocks();
  owner = await seedTenant(db, { status: 'ready' });
});

interface Call {
  params?: Record<string, string>;
  query?: string;
  json?: unknown;
  form?: Record<string, string>;
  method?: string;
}

/** Call a load function, an action or a route handler as `who`; answers its HTTP status. */
async function statusAs(who: Tenant, handler: unknown, { params = {}, query = '', json, form, method }: Call) {
  const url = new URL(`https://nuit.example.test/${query}`);
  const body = form ? new URLSearchParams(form) : json === undefined ? undefined : JSON.stringify(json);
  const event = {
    params,
    url,
    request: new Request(url, { method: method ?? (body ? 'POST' : 'GET'), body }),
    locals: { userId: who.userId, workspaceId: who.workspaceId, accessToken: 'fixture-token', roles: [] },
  };
  try {
    const result = await (handler as (event: unknown) => unknown)(event);
    return result instanceof Response ? result.status : 200;
  } catch (thrown) {
    const status = (thrown as { status?: number }).status;
    if (status === undefined) throw thrown;
    return status;
  }
}

const load = (module: unknown) => (module as { load: unknown }).load;
const action = (module: unknown, name: string) => (module as { actions: Record<string, unknown> }).actions[name];
const project = async () => db.query.projects.findFirst({ where: eq(schema.projects.id, owner.projectId) });

type Case = [name: string, import: () => Promise<unknown>, pick: (module: unknown) => unknown, call: () => Call];

const cases: Case[] = [
  [
    '/perform/[trackId]',
    () => import('./(app)/perform/[trackId]/+page.server.js'),
    load,
    () => ({ params: { trackId: owner.trackId } }),
  ],
  [
    '/practice/guitar/[trackId]',
    () => import('./(app)/practice/guitar/[trackId]/+page.server.js'),
    load,
    () => ({ params: { trackId: owner.trackId } }),
  ],
  [
    '/tracks/[id]',
    () => import('./(app)/tracks/[id]/+page.server.js'),
    load,
    () => ({ params: { id: owner.trackId } }),
  ],
  [
    '/tracks/[id]/stats',
    () => import('./(app)/tracks/[id]/stats/+page.server.js'),
    load,
    () => ({ params: { id: owner.trackId } }),
  ],
  [
    '/audience/[trackId]',
    () => import('./audience/[trackId]/+page.server.js'),
    load,
    () => ({ params: { trackId: owner.trackId } }),
  ],
  [
    '/studio/[projectId]',
    () => import('./(app)/studio/[projectId]/+page.server.js'),
    load,
    () => ({ params: { projectId: owner.projectId } }),
  ],
  [
    '/studio/[projectId]/settings',
    () => import('./(app)/studio/[projectId]/settings/+page.server.js'),
    load,
    () => ({ params: { projectId: owner.projectId } }),
  ],
  [
    '/projects/[id]/settings',
    () => import('./(app)/projects/[id]/settings/+page.server.js'),
    load,
    () => ({ params: { id: owner.projectId } }),
  ],
  [
    'GET /api/analysis',
    () => import('./api/analysis/+server.js'),
    (m) => (m as { GET: unknown }).GET,
    () => ({ query: `?trackId=${owner.trackId}` }),
  ],
  [
    'GET /api/audio (track)',
    () => import('./api/audio/[...path]/+server.js'),
    (m) => (m as { GET: unknown }).GET,
    () => ({ params: { path: `tracks/${owner.trackId}/stems/bass.wav` } }),
  ],
  [
    'PUT /api/storage/upload',
    () => import('./api/storage/upload/+server.js'),
    (m) => (m as { PUT: unknown }).PUT,
    () => ({ method: 'PUT', json: {}, query: `?key=tracks/${owner.trackId}/original/etude.wav` }),
  ],
  [
    'POST /api/upload',
    () => import('./api/upload/+server.js'),
    (m) => (m as { POST: unknown }).POST,
    () => ({ json: { filename: 'etude.wav', contentType: 'audio/wav', size: 10, projectId: owner.projectId } }),
  ],
];

describe('ownership', () => {
  // Who else may have it: a workspace mate, or the uploader in a session of another workspace.
  const rules: Record<string, { mate: number; elsewhere: number }> = {
    '/perform/[trackId]': { mate: 404, elsewhere: 200 },
    '/practice/guitar/[trackId]': { mate: 404, elsewhere: 200 },
    '/tracks/[id]': { mate: 404, elsewhere: 200 },
    '/tracks/[id]/stats': { mate: 200, elsewhere: 404 },
    '/audience/[trackId]': { mate: 404, elsewhere: 200 },
    '/studio/[projectId]': { mate: 200, elsewhere: 404 },
    '/studio/[projectId]/settings': { mate: 200, elsewhere: 404 },
    '/projects/[id]/settings': { mate: 200, elsewhere: 404 },
    'GET /api/analysis': { mate: 404, elsewhere: 200 },
    'GET /api/audio (track)': { mate: 200, elsewhere: 200 },
    'PUT /api/storage/upload': { mate: 404, elsewhere: 200 },
    'POST /api/upload': { mate: 200, elsewhere: 404 },
  };

  it('has a rule for every case', () => {
    expect(Object.keys(rules).sort()).toEqual(cases.map(([name]) => name).sort());
  });

  it.each(cases)('%s: a workspace mate, the uploader elsewhere, a malformed id', async (name, module, pick, call) => {
    const handler = pick(await module());
    const mate = { ...owner, userId: crypto.randomUUID() };
    const elsewhere = { ...owner, workspaceId: stranger.workspaceId };
    expect(await statusAs(mate, handler, call())).toBe(rules[name]?.mate);
    expect(await statusAs(elsewhere, handler, call())).toBe(rules[name]?.elsewhere);
    const text = JSON.stringify(call()).replaceAll(owner.trackId, 'nope').replaceAll(owner.projectId, 'nope');
    expect(await statusAs(owner, handler, JSON.parse(text))).toBe(404);
  });

  it.each(cases)('%s', async (_name, module, pick, call) => {
    const handler = pick(await module());
    expect(await statusAs(owner, handler, call())).toBe(200);
    expect(await statusAs(stranger, handler, call())).toBe(404);
  });

  it('POST /api/analysis', async () => {
    const { POST } = await import('./api/analysis/+server.js');
    const call = { json: { trackId: owner.trackId, key: 'A minor' } };
    expect(await statusAs(stranger, POST, call)).toBe(404);
    expect(await statusAs({ ...owner, userId: crypto.randomUUID() }, POST, call)).toBe(404);
    expect(await db.query.trackAnalysis.findMany()).toEqual([]);
    expect(await statusAs(owner, POST, call)).toBe(201);
  });

  it('POST /api/upload/confirm', async () => {
    const { POST } = await import('./api/upload/confirm/+server.js');
    await db.update(schema.tracks).set({ status: 'pending_upload' }).where(eq(schema.tracks.id, owner.trackId));
    const call = { json: { trackId: owner.trackId } };
    expect(await statusAs(stranger, POST, call)).toBe(404);
    expect(await statusAs({ ...owner, userId: crypto.randomUUID() }, POST, call)).toBe(404);
    expect(await statusAs(owner, POST, call)).toBe(200);
  });

  it('GET /api/audio (imported content)', async () => {
    const { GET } = await import('./api/audio/[...path]/+server.js');
    const id = crypto.randomUUID();
    await db.insert(schema.contentSources).values({
      id,
      workspaceId: owner.workspaceId,
      normalizedUrl: `example.com/${id}`,
      sourceType: 'example',
      originalUrl: 'https://example.com/etude',
      title: 'Original étude',
      r2KeyPrefix: `content/${id}`,
      importedBy: owner.userId,
    });
    const call = { params: { path: `content/${id}/stems/bass.wav` } };
    expect(await statusAs(owner, GET, call)).toBe(200);
    expect(await statusAs(stranger, GET, call)).toBe(404);
    expect(storage.readLocalFile).toHaveBeenCalledTimes(1);
  });

  it('GET /api/audio answers a demo recording with its static file, and nothing else under demo/', async () => {
    const { GET } = await import('./api/audio/[...path]/+server.js');
    const at = (path: string) => statusAs(stranger, GET, { params: { path } });
    expect(await at('demo/neon-groove/bass.wav')).toBe(307);
    expect(await at('demo//example.test/bass.wav')).toBe(403);
    expect(await at('demo/neon-groove/bass.wav/more')).toBe(403);
    expect(await at('demo/../secret/bass.wav')).toBe(403);
  });

  it('POST /api/demo/seed gives a song that its person may open and others may not', async () => {
    const { POST } = await import('./api/demo/seed/+server.js');
    const perform = await import('./(app)/perform/[trackId]/+page.server.js');
    expect(await statusAs({ ...owner, workspaceId: '' }, POST, { method: 'POST' })).toBe(403);
    expect(await statusAs(owner, POST, { method: 'POST' })).toBe(200);
    const [demo] = (await db.query.tracks.findMany({ where: eq(schema.tracks.userId, owner.userId) })).filter((track) =>
      track.title.includes('Demo'),
    );
    const call = { params: { trackId: demo?.id ?? '' } };
    expect(await statusAs(owner, load(perform), call)).toBe(200);
    expect(await statusAs(stranger, load(perform), call)).toBe(404);
  });

  it('GET /api/audio keeps the original recording to whoever added the track', async () => {
    const { GET } = await import('./api/audio/[...path]/+server.js');
    const original = { params: { path: `tracks/${owner.trackId}/original/etude.wav` } };
    expect(await statusAs(owner, GET, original)).toBe(200);
    expect(await statusAs({ ...owner, userId: crypto.randomUUID() }, GET, original)).toBe(404);
    expect(await statusAs(stranger, GET, original)).toBe(404);
  });

  it('PUT /api/storage/upload exists only in the local storage mode', async () => {
    const { PUT } = await import('./api/storage/upload/+server.js');
    storage.isLocalStorage.mockReturnValueOnce(false);
    const call = { method: 'PUT', json: {}, query: `?key=tracks/${owner.trackId}/original/etude.wav` };
    expect(await statusAs(owner, PUT, call)).toBe(404);
    expect(storage.writeLocalFile).not.toHaveBeenCalled();
  });

  it('POST /api/pusher/auth signs the channels of the caller workspace only', async () => {
    const { POST } = await import('./api/pusher/auth/+server.js');
    for (const kind of ['presence', 'private']) {
      const call = { form: { socket_id: '1.2', channel_name: `${kind}-workspace-${owner.workspaceId}` } };
      expect(await statusAs(owner, POST, call)).toBe(200);
      expect(await statusAs(stranger, POST, call)).toBe(403);
    }
  });

  it.each([
    ['./(app)/projects/[id]/settings/+page.server.js', () => import('./(app)/projects/[id]/settings/+page.server.js')],
    [
      './(app)/studio/[projectId]/settings/+page.server.js',
      () => import('./(app)/studio/[projectId]/settings/+page.server.js'),
    ],
  ])('the actions of %s', async (_name, module) => {
    const settings = await module();
    const params = { id: owner.projectId, projectId: owner.projectId };
    const tempo = { params, form: { tempoBpm: '90' } };
    const signature = { params, form: { timeSignature: '3/4' } };
    expect(await statusAs(stranger, action(settings, 'updateTempo'), tempo)).toBe(404);
    expect(await statusAs(stranger, action(settings, 'updateTimeSignature'), signature)).toBe(404);
    expect(await project()).toMatchObject({ tempoBpm: 120, timeSignature: '4/4' });
    await statusAs(owner, action(settings, 'updateTempo'), tempo);
    await statusAs(owner, action(settings, 'updateTimeSignature'), signature);
    expect(await project()).toMatchObject({ tempoBpm: 90, timeSignature: '3/4' });
  });

  it('the rename and delete actions of /projects', async () => {
    const projects = await import('./(app)/projects/+page.server.js');
    const rename = { form: { id: owner.projectId, name: 'Renamed' } };
    const remove = { form: { id: owner.projectId } };
    expect(await statusAs(stranger, action(projects, 'rename'), rename)).toBe(404);
    expect(await statusAs(stranger, action(projects, 'delete'), remove)).toBe(404);
    expect((await project())?.name).toBe('Practice');
    await statusAs(owner, action(projects, 'rename'), rename);
    expect((await project())?.name).toBe('Renamed');
    await statusAs(owner, action(projects, 'delete'), remove);
    expect(await project()).toBeUndefined();
  });
});
