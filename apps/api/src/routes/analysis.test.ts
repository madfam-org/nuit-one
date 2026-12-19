import { type Database, schema } from '@nuit-one/db';
import { createTestDb, seedTenant, type Tenant } from '@nuit-one/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANALYSIS_VERSION } from '../lib/analysis.js';
import { createTestApp } from '../test-utils/app.js';
import { analysisRoutes } from './analysis.js';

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

describe('analysis routes', () => {
  it('answer 404 to a caller from another workspace and to a workspace mate', async () => {
    for (const caller of [stranger, { userId: crypto.randomUUID(), workspaceId: owner.workspaceId }]) {
      const app = createTestApp(analysisRoutes, db, caller);
      expect((await app.post(`/${owner.trackId}`)).status).toBe(404);
      expect((await app.get(`/${owner.trackId}`)).status).toBe(404);
    }
  });

  it('queue a job whose state only the caller can poll', async () => {
    const app = createTestApp(analysisRoutes, db, owner);
    const res = await app.post(`/${owner.trackId}`);
    expect(res.status).toBe(200);
    const { jobId, trackId } = await res.json();
    expect(trackId).toBe(owner.trackId);
    expect((await (await app.get(`/jobs/${jobId}`)).json()).status).toBe('queued');
    expect((await createTestApp(analysisRoutes, db, stranger).get(`/jobs/${jobId}`)).status).toBe(404);
  });

  it('answer a stored analysis to its owner and to nobody else', async () => {
    await db.insert(schema.trackAnalysis).values({
      trackId: owner.trackId,
      key: 'A minor',
      analysisVersion: ANALYSIS_VERSION,
    });
    const app = createTestApp(analysisRoutes, db, owner);
    expect((await (await app.get(`/${owner.trackId}`)).json()).key).toBe('A minor');
    expect((await (await app.post(`/${owner.trackId}`)).json()).status).toBe('already_complete');
    expect((await createTestApp(analysisRoutes, db, stranger).get(`/${owner.trackId}`)).status).toBe(404);
  });
});
