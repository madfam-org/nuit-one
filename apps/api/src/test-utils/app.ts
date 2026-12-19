import type { Database } from '@nuit-one/db';
import { Hono } from 'hono';

/** The given routes behind a signed-in caller and a real database. */
export function createTestApp(routes: Hono, db: Database, caller: { userId: string; workspaceId?: string }) {
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('auth', { userId: caller.userId, workspaceId: caller.workspaceId });
    c.set('db', db);
    await next();
  });
  app.route('/', routes);
  return {
    get: (path: string) => app.request(path),
    post: (path: string, body: unknown = {}) =>
      app.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
  };
}
