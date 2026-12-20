import { type Database, schema } from '@nuit-one/db';
import { createTestDb, seedTenant, type Tenant } from '@nuit-one/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { guitarPrefix, parseProgressLine } from '../lib/guitar-intake.js';
import { createTestApp } from '../test-utils/app.js';
import { guitarRoutes } from './guitar.js';
import { stemRoutes } from './stems.js';

vi.mock('../lib/storage.js', () => ({
  downloadFile: vi.fn().mockRejectedValue(new Error('not stored')),
  uploadFile: vi.fn().mockResolvedValue(undefined),
}));

let db: Database;
let close: () => Promise<void>;
let owner: Tenant;
let stranger: Tenant;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  owner = await seedTenant(db);
  stranger = await seedTenant(db);
});
afterAll(() => close());

beforeEach(() => {
  vi.stubEnv('NUIT_TRANSCRIBER_BIN', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('GET /:trackId', () => {
  it('answers 404 for an unknown track and to a caller from another workspace', async () => {
    expect((await createTestApp(guitarRoutes, db, owner).get('/track-1')).status).toBe(404);
    expect((await createTestApp(guitarRoutes, db, stranger).get(`/${owner.trackId}`)).status).toBe(404);
  });

  it('reports no performance yet and engine availability', async () => {
    const res = await createTestApp(guitarRoutes, db, owner).get(`/${owner.trackId}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ performance: null, available: false });
  });
});

describe('POST /intake', () => {
  it('requires a trackId', async () => {
    expect((await createTestApp(guitarRoutes, db, owner).post('/intake')).status).toBe(400);
  });

  it('answers 404 to a caller from another workspace', async () => {
    const res = await createTestApp(guitarRoutes, db, stranger).post('/intake', { trackId: owner.trackId });
    expect(res.status).toBe(404);
  });

  it('is open to the workspace of the track, who may all poll the job, and to no other session', async () => {
    vi.stubEnv('NUIT_TRANSCRIBER_BIN', 'nuit-transcribe');
    const track = await seedTenant(db);
    const ask = (caller: { userId: string; workspaceId: string }) =>
      createTestApp(guitarRoutes, db, caller).post('/intake', { trackId: track.trackId });
    const mate = { userId: crypto.randomUUID(), workspaceId: track.workspaceId };
    const asked = await ask(track);
    const { jobId } = await asked.json();
    expect((await (await ask(mate)).json()).jobId).toBe(jobId);
    expect((await createTestApp(stemRoutes, db, mate).get(`/jobs/${jobId}`)).status).toBe(200);
    expect((await createTestApp(stemRoutes, db, stranger).get(`/jobs/${jobId}`)).status).toBe(404);
    expect((await ask({ userId: track.userId, workspaceId: stranger.workspaceId })).status).toBe(404);
  });

  it('answers 503 by default', async () => {
    const res = await createTestApp(guitarRoutes, db, owner).post('/intake', { trackId: owner.trackId });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/not available/);
  });

  it('queues a job once the switch says the workers have the engine', async () => {
    vi.stubEnv('NUIT_TRANSCRIBER_BIN', 'nuit-transcribe');
    const res = await createTestApp(guitarRoutes, db, owner).post('/intake', { trackId: owner.trackId });
    expect(res.status).toBe(200);
    const { jobId } = await res.json();
    expect(await db.query.jobs.findFirst({ where: eq(schema.jobs.id, jobId) })).toMatchObject({
      kind: 'guitar',
      payload: {
        sourceUrl: null,
        r2Key: `tracks/${owner.trackId}/original/etude.wav`,
        prefix: `tracks/${owner.trackId}/guitar`,
      },
    });
  });

  it.each([
    ['', null],
    ['true', 'https://example.com/etude'],
  ])('queues an imported song with its link only where links are on («%s»)', async (value, sourceUrl) => {
    vi.stubEnv('NUIT_TRANSCRIBER_BIN', 'nuit-transcribe');
    vi.stubEnv('URL_IMPORT_ENABLED', value);
    const contentSourceId = crypto.randomUUID();
    const tenant = await seedTenant(db, { contentSourceId });
    await db.insert(schema.contentSources).values({
      id: contentSourceId,
      workspaceId: tenant.workspaceId,
      normalizedUrl: contentSourceId,
      sourceType: 'example',
      originalUrl: 'https://example.com/etude',
      title: 'Original étude',
      r2KeyPrefix: `content/${contentSourceId}`,
      importedBy: tenant.userId,
    });
    const res = await createTestApp(guitarRoutes, db, tenant).post('/intake', { trackId: tenant.trackId });
    const { jobId } = await res.json();
    expect(await db.query.jobs.findFirst({ where: eq(schema.jobs.id, jobId) })).toMatchObject({
      payload: { sourceUrl, r2Key: `tracks/${tenant.trackId}/original/etude.wav` },
    });
  });
});

describe('guitar intake helpers', () => {
  it('parses engine progress lines and ignores noise', () => {
    expect(parseProgressLine('{"stage": "notes", "progress": 0.25}')).toEqual({
      stage: 'notes',
      progress: 0.25,
      error: undefined,
    });
    expect(parseProgressLine('[ 4.1s] notes 5%')).toBeNull();
    expect(parseProgressLine('{"stage": 3}')).toBeNull();
    expect(parseProgressLine('{broken')).toBeNull();
  });

  it('stores outputs next to imported content, else under the track', () => {
    expect(guitarPrefix('t1', 'cs1')).toBe('content/cs1/guitar');
    expect(guitarPrefix('t1', null)).toBe('tracks/t1/guitar');
  });
});
