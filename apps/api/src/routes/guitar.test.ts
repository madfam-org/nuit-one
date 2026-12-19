import { type Database, schema } from '@nuit-one/db';
import { createTestDb, seedTenant, type Tenant } from '@nuit-one/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { guitarPrefix, parseProgressLine, resetGuitarIntakeAvailability } from '../lib/guitar-intake.js';
import { createTestApp } from '../test-utils/app.js';
import { guitarRoutes } from './guitar.js';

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
  // No engine on this machine, and nothing that says the workers have one.
  vi.stubEnv('PATH', '/nonexistent');
  vi.stubEnv('NUIT_TRANSCRIBER_BIN', '');
  resetGuitarIntakeAvailability();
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
