import { type Database, schema } from '@nuit-one/db';
import { createTestDb, seedTenant, type Tenant } from '@nuit-one/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../test-utils/app.js';
import { stemRoutes } from './stems.js';

let db: Database;
let close: () => Promise<void>;
let owner: Tenant;
let stranger: Tenant;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  stranger = await seedTenant(db);
});
afterAll(() => close());
beforeEach(async () => {
  owner = await seedTenant(db);
});

const unknownId = '00000000-0000-4000-8000-000000000000';
const trackStatus = async (id: string) =>
  (await db.query.tracks.findFirst({ where: eq(schema.tracks.id, id) }))?.status;

describe('POST /split', () => {
  it('requires a trackId', async () => {
    const res = await createTestApp(stemRoutes, db, owner).post('/split');
    expect(res.status).toBe(400);
  });

  it.each([unknownId, 'not-a-uuid'])('answers 404 for track %s', async (trackId) => {
    const res = await createTestApp(stemRoutes, db, owner).post('/split', { trackId });
    expect(res.status).toBe(404);
  });

  it('answers 404 to a caller from another workspace and queues nothing', async () => {
    const res = await createTestApp(stemRoutes, db, stranger).post('/split', { trackId: owner.trackId });
    expect(res.status).toBe(404);
    expect(await trackStatus(owner.trackId)).toBe('uploaded');
    expect(await db.query.jobs.findFirst({ where: eq(schema.jobs.trackId, owner.trackId) })).toBeUndefined();
  });

  it('queues one job, owned by the caller, and marks the track', async () => {
    const app = createTestApp(stemRoutes, db, owner);
    const res = await app.post('/split', { trackId: owner.trackId });
    expect(res.status).toBe(200);
    const { jobId } = await res.json();
    const job = await db.query.jobs.findFirst({ where: eq(schema.jobs.id, jobId) });
    expect(job).toMatchObject({
      kind: 'split',
      state: 'queued',
      trackId: owner.trackId,
      workspaceId: owner.workspaceId,
      userId: owner.userId,
      payload: { trackId: owner.trackId, r2Key: `tracks/${owner.trackId}/original/etude.wav` },
    });
    expect(await trackStatus(owner.trackId)).toBe('processing');
    // Already under way
    expect((await app.post('/split', { trackId: owner.trackId })).status).toBe(400);
  });
});

describe('POST /split on a track left at processing', () => {
  it('starts again when no job is behind it', async () => {
    await db.update(schema.tracks).set({ status: 'processing' }).where(eq(schema.tracks.id, owner.trackId));
    const app = createTestApp(stemRoutes, db, owner);
    expect((await app.post('/split', { trackId: owner.trackId })).status).toBe(200);
    expect((await app.post('/split', { trackId: owner.trackId })).status).toBe(400);
  });
});

describe('POST /transcribe', () => {
  it('requires a trackId', async () => {
    const res = await createTestApp(stemRoutes, db, owner).post('/transcribe');
    expect(res.status).toBe(400);
  });

  it('answers 404 to a caller from another workspace', async () => {
    const res = await createTestApp(stemRoutes, db, stranger).post('/transcribe', { trackId: owner.trackId });
    expect(res.status).toBe(404);
  });

  it('answers 404 when the track has no bass stem', async () => {
    await db.delete(schema.stems).where(eq(schema.stems.id, owner.stemId));
    const res = await createTestApp(stemRoutes, db, owner).post('/transcribe', { trackId: owner.trackId });
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('No bass stem found');
  });

  it('answers the job already under way when asked twice', async () => {
    const app = createTestApp(stemRoutes, db, owner);
    const first = await (await app.post('/transcribe', { trackId: owner.trackId })).json();
    const second = await (await app.post('/transcribe', { trackId: owner.trackId })).json();
    expect(first.jobId).toBeDefined();
    expect(second).toEqual(first);
  });
});

describe('a workspace mate', () => {
  it("cannot process somebody else's track, nor poll their job", async () => {
    const mate = createTestApp(stemRoutes, db, { userId: crypto.randomUUID(), workspaceId: owner.workspaceId });
    expect((await mate.post('/split', { trackId: owner.trackId })).status).toBe(404);
    expect((await mate.post('/transcribe', { trackId: owner.trackId })).status).toBe(404);
    const { jobId } = await (
      await createTestApp(stemRoutes, db, owner).post('/split', { trackId: owner.trackId })
    ).json();
    expect((await mate.get(`/jobs/${jobId}`)).status).toBe(404);
  });
});

describe('GET /jobs/:jobId', () => {
  it.each([unknownId, 'nonexistent-job-id'])('answers 404 for job %s', async (id) => {
    const res = await createTestApp(stemRoutes, db, owner).get(`/jobs/${id}`);
    expect(res.status).toBe(404);
  });

  it('shows the job to its owner and answers 404 to a caller from another workspace', async () => {
    const app = createTestApp(stemRoutes, db, owner);
    const { jobId } = await (await app.post('/split', { trackId: owner.trackId })).json();
    const res = await app.get(`/jobs/${jobId}`);
    expect(await res.json()).toEqual({
      id: jobId,
      trackId: owner.trackId,
      status: 'queued',
      progress: 0,
      createdAt: expect.any(Number),
    });
    expect((await createTestApp(stemRoutes, db, stranger).get(`/jobs/${jobId}`)).status).toBe(404);
  });
});
