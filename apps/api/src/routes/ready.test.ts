import { createDb } from '@nuit-one/db';
import { createServerDatabase } from '@nuit-one/db/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { createReadyRoutes } from './ready.js';

const server = process.env.TEST_DATABASE_URL;

describe.skipIf(!server)('GET /ready', () => {
  it('waits for the jobs table, then stays ready through an outage', async () => {
    const database = await createServerDatabase(server as string);
    const db = createDb(database.url);
    const routes = createReadyRoutes(() => db);
    const status = async () => (await routes.request('/')).status;
    try {
      expect(await status()).toBe(503);
      await db.execute(sql`create table jobs (id int)`);
      expect(await status()).toBe(200);
    } finally {
      await db.$client.end();
      await database.drop();
    }
    expect(await status()).toBe(200);
  });
});

it('is not ready while the database cannot be reached', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const routes = createReadyRoutes(() => {
    throw new Error('DATABASE_URL environment variable is required');
  });
  expect((await routes.request('/')).status).toBe(503);
});
