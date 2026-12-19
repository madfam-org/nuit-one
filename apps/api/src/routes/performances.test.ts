import { type Database, schema } from '@nuit-one/db';
import { createTestDb, seedTenant, type Tenant } from '@nuit-one/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from '../test-utils/app.js';
import { performanceRoutes } from './performances.js';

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

const score = { totalScore: 100, accuracy: 50 };

describe('POST /', () => {
  it.each([
    [{ totalScore: 100, accuracy: 50 }, 'Missing trackId'],
    [{ trackId: 'x', accuracy: 50 }, 'Missing totalScore'],
    [{ trackId: 'x', totalScore: 100 }, 'Missing accuracy'],
  ])('refuses %j', async (body, message) => {
    const res = await createTestApp(performanceRoutes, db, owner).post('/', body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(message);
  });

  it('answers 404 to a caller from another workspace and stores nothing', async () => {
    const res = await createTestApp(performanceRoutes, db, stranger).post('/', { trackId: owner.trackId, ...score });
    expect(res.status).toBe(404);
    expect(await db.query.performances.findMany()).toEqual([]);
  });

  it('answers 404 for a stem of another track', async () => {
    const body = { trackId: owner.trackId, stemId: stranger.stemId, ...score };
    expect((await createTestApp(performanceRoutes, db, owner).post('/', body)).status).toBe(404);
  });

  it("answers 404 for a workspace mate's track", async () => {
    const mate = { userId: crypto.randomUUID(), workspaceId: owner.workspaceId };
    const app = createTestApp(performanceRoutes, db, mate);
    expect((await app.post('/', { trackId: owner.trackId, ...score })).status).toBe(404);
    expect((await app.get(`/${owner.trackId}`)).status).toBe(404);
  });

  it('stores the performance of the player on their own track', async () => {
    const app = createTestApp(performanceRoutes, db, owner);
    const res = await app.post('/', { trackId: owner.trackId, stemId: owner.stemId, ...score });
    expect(res.status).toBe(201);
    const { id } = await res.json();
    const row = await db.query.performances.findFirst({ where: eq(schema.performances.id, id) });
    expect(row).toMatchObject({ trackId: owner.trackId, stemId: owner.stemId, userId: owner.userId });
    expect(await (await app.get(`/${owner.trackId}`)).json()).toHaveLength(1);
  });
});

describe('GET /:trackId', () => {
  it('answers an empty list before the caller has played', async () => {
    const tenant = await seedTenant(db);
    const res = await createTestApp(performanceRoutes, db, tenant).get(`/${tenant.trackId}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  it('answers 404 to a caller from another workspace', async () => {
    const res = await createTestApp(performanceRoutes, db, stranger).get(`/${owner.trackId}`);
    expect(res.status).toBe(404);
  });
});
