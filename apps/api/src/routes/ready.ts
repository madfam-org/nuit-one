import type { Database } from '@nuit-one/db';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';

/**
 * Whether the database has what this release needs: the `jobs` table. Once it has been seen it is not
 * asked for again, so a database that goes away for a moment does not take the pods out of service.
 */
export function createReadyRoutes(getDb: () => Database) {
  let ready = false;
  return new Hono().get('/', async (c) => {
    if (!ready) {
      try {
        const [row] = await getDb().execute(sql`select to_regclass('public.jobs') is not null as present`);
        ready = row?.present === true;
      } catch (err) {
        console.error('[ready] the database did not answer:', err instanceof Error ? err.message : err);
      }
    }
    return ready ? c.json({ status: 'ready' }) : c.json({ status: 'waiting' }, 503);
  });
}
