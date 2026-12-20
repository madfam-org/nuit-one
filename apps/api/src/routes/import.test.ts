import { type Database, schema } from '@nuit-one/db';
import { createTestDb, seedTenant, type Tenant } from '@nuit-one/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../test-utils/app.js';
import { importRoutes } from './import.js';

let db: Database;
let close: () => Promise<void>;
let owner: Tenant;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  owner = await seedTenant(db);
});
afterAll(() => close());
beforeEach(() => vi.stubEnv('URL_IMPORT_ENABLED', 'true'));
afterEach(() => vi.unstubAllEnvs());

const url = 'https://example.com/original-etude';

describe('POST /youtube', () => {
  it('refuses every link and writes nothing unless it is switched on', async () => {
    vi.stubEnv('URL_IMPORT_ENABLED', undefined);
    const tenant = await seedTenant(db);
    const res = await createTestApp(importRoutes, db, tenant).post('/youtube', { url });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Importing from a link is not available' });
    const { workspaceId } = tenant;
    expect(await db.query.jobs.findFirst({ where: eq(schema.jobs.workspaceId, workspaceId) })).toBeUndefined();
    expect(
      await db.query.contentSources.findFirst({ where: eq(schema.contentSources.workspaceId, workspaceId) }),
    ).toBeUndefined();
  });

  it.each([
    [{}, 400, 'Missing url'],
    [{ url: 'not-a-valid-url' }, 400, 'Invalid URL'],
  ])('refuses %j', async (body, status, message) => {
    const res = await createTestApp(importRoutes, db, owner).post('/youtube', body);
    expect(res.status).toBe(status);
    expect((await res.json()).error).toBe(message);
  });

  it('refuses a session without a workspace', async () => {
    const res = await createTestApp(importRoutes, db, { userId: owner.userId }).post('/youtube', { url });
    expect(res.status).toBe(403);
  });

  it('writes the content source and its job together, and queues again only after a failure', async () => {
    const app = createTestApp(importRoutes, db, owner);
    const { jobId } = await (await app.post('/youtube', { url })).json();
    const job = await db.query.jobs.findFirst({ where: eq(schema.jobs.id, jobId) });
    const source = await db.query.contentSources.findFirst({
      where: eq(schema.contentSources.workspaceId, owner.workspaceId),
    });
    expect(source).toMatchObject({ status: 'processing', r2KeyPrefix: `content/${source?.id}` });
    expect(job).toMatchObject({
      kind: 'import',
      workspaceId: owner.workspaceId,
      userId: owner.userId,
      payload: { url, contentSourceId: source?.id },
    });

    // Under way: no second job
    expect(await (await app.post('/youtube', { url })).json()).toMatchObject({ processing: true });
    expect(await db.query.jobs.findMany({ where: eq(schema.jobs.kind, 'import') })).toHaveLength(1);

    // ...but the asker gets a track that will play it
    const waiting = () => db.query.tracks.findMany({ where: eq(schema.tracks.contentSourceId, source?.id as string) });
    expect((await waiting()).map((track) => track.status)).toEqual(['processing']);

    await db.update(schema.contentSources).set({ status: 'error' });
    expect((await (await app.post('/youtube', { url })).json()).jobId).toBeDefined();
    expect(await db.query.jobs.findMany({ where: eq(schema.jobs.kind, 'import') })).toHaveLength(2);
  });

  it('starts again when the content says processing and no job is behind it', async () => {
    const app = createTestApp(importRoutes, db, await seedTenant(db));
    const { jobId } = await (await app.post('/youtube', { url })).json();
    await db.delete(schema.jobs).where(eq(schema.jobs.id, jobId));
    expect((await (await app.post('/youtube', { url })).json()).jobId).toBeDefined();
  });

  it('answers a track at once for content that is ready', async () => {
    const tenant = await seedTenant(db);
    const app = createTestApp(importRoutes, db, tenant);
    await app.post('/youtube', { url });
    await db
      .update(schema.contentSources)
      .set({ status: 'ready' })
      .where(eq(schema.contentSources.workspaceId, tenant.workspaceId));
    const answer = await (await app.post('/youtube', { url })).json();
    expect(answer).toEqual({ cached: true, trackId: expect.any(String) });
    expect(await db.query.tracks.findFirst({ where: eq(schema.tracks.id, answer.trackId) })).toMatchObject({
      status: 'ready',
      userId: tenant.userId,
    });
  });
});
