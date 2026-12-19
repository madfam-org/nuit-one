import type { Database } from '@nuit-one/db';
import { createDb } from '@nuit-one/db';
import { createMiddleware } from 'hono/factory';

declare module 'hono' {
  interface ContextVariableMap {
    db: Database;
  }
}

let _db: Database;

/** This process's connection pool, made on first use. */
export function getDb(): Database {
  if (!_db) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL environment variable is required');
    _db = createDb(url);
  }
  return _db;
}

export const dbMiddleware = createMiddleware(async (c, next) => {
  c.set('db', getDb());
  await next();
});
