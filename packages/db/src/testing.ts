import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import postgres from 'postgres';
import type { Database } from './index.js';
import * as schema from './schema/index.js';

export const migrationsFolder = fileURLToPath(new URL('./migrations', import.meta.url));

/**
 * A throwaway in-process Postgres with every committed migration applied. Tests only: the package
 * behind it is a development dependency.
 */
export async function createTestDb(): Promise<{ db: Database; close: () => Promise<void> }> {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder });
  // Same query surface as the postgres-js driver the services use.
  return { db: db as unknown as Database, close: () => client.close() };
}

/**
 * An empty database on a real server, for what one in-process connection cannot show: several
 * connections at once, and the migration tool. `TEST_DATABASE_URL` names a server where the role
 * may create databases.
 */
export async function createServerDatabase(serverUrl: string): Promise<{ url: string; drop: () => Promise<void> }> {
  const name = `nuit_test_${crypto.randomUUID().replaceAll('-', '')}`;
  const admin = postgres(serverUrl, { max: 1 });
  await admin.unsafe(`create database ${name}`);
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  return {
    url: url.href,
    drop: async () => {
      await admin.unsafe(`drop database if exists ${name} with (force)`);
      await admin.end();
    },
  };
}

export interface Tenant {
  userId: string;
  workspaceId: string;
  projectId: string;
  trackId: string;
  stemId: string;
}

/** One workspace with a project, an uploaded track (its file stored) and a bass stem. */
export async function seedTenant(db: Database, overrides: Partial<typeof schema.tracks.$inferInsert> = {}) {
  const userId = crypto.randomUUID();
  const workspaceId = crypto.randomUUID();
  const trackId = crypto.randomUUID();
  const [project] = await db
    .insert(schema.projects)
    .values({ workspaceId, name: 'Practice', createdBy: userId })
    .returning();
  if (!project) throw new Error('seed failed');
  await db.insert(schema.tracks).values({
    id: trackId,
    projectId: project.id,
    userId,
    title: 'Original étude',
    status: 'uploaded',
    r2Key: `tracks/${trackId}/original/etude.wav`,
    ...overrides,
  });
  const [stem] = await db
    .insert(schema.stems)
    .values({ trackId, stemType: 'bass', r2Key: `tracks/${trackId}/stems/bass.wav`, createdBy: userId })
    .returning();
  if (!stem) throw new Error('seed failed');
  return { userId, workspaceId, projectId: project.id, trackId, stemId: stem.id } satisfies Tenant;
}
