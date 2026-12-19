import postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { markBaseline, migrationStatus, readMigrations, runMigrations } from './migrations.js';
import { createServerDatabase, createTestDb, migrationsFolder, seedTenant } from './testing.js';

describe('committed migrations', () => {
  it('start with the baseline and record the jobs table after it', () => {
    expect(readMigrations(migrationsFolder).map((file) => file.tag)).toEqual(['0000_baseline', '0001_jobs']);
  });

  it('build the schema the code expects', async () => {
    const { db, close } = await createTestDb();
    const tenant = await seedTenant(db);
    expect(await db.query.jobs.findMany()).toEqual([]);
    expect((await db.query.tracks.findFirst())?.id).toBe(tenant.trackId);
    await close();
  });
});

const server = process.env.TEST_DATABASE_URL;

describe.skipIf(!server)('migration tool', () => {
  let sql: postgres.Sql;
  let drop: () => Promise<void>;

  beforeEach(async () => {
    const database = await createServerDatabase(server as string);
    drop = database.drop;
    sql = postgres(database.url, { max: 1, prepare: false, onnotice: () => {} });
  });
  afterEach(async () => {
    await sql.end();
    await drop();
  });

  /** A database built before migrations existed: the tables, and no ledger. */
  async function createUnrecorded() {
    const [baseline] = readMigrations(migrationsFolder);
    for (const statement of baseline?.statements ?? []) await sql.unsafe(statement);
  }

  it('builds an empty database, once', async () => {
    expect(await runMigrations(sql, migrationsFolder)).toEqual(['0000_baseline', '0001_jobs']);
    expect(await runMigrations(sql, migrationsFolder)).toEqual([]);
    expect(await migrationStatus(sql, migrationsFolder)).toMatchObject({
      applied: ['0000_baseline', '0001_jobs'],
      pending: [],
      baselineDifferences: [],
      canCreate: true,
    });
  });

  it('adopts a database that already has the schema, then adds only what is new', async () => {
    await createUnrecorded();
    await sql`insert into projects (workspace_id, name, created_by) values (gen_random_uuid(), 'Kept', gen_random_uuid())`;

    await expect(runMigrations(sql, migrationsFolder)).rejects.toThrow('Run `baseline` first');
    expect(await markBaseline(sql, migrationsFolder)).toBe(true);
    expect(await markBaseline(sql, migrationsFolder)).toBe(false);
    expect((await migrationStatus(sql, migrationsFolder)).pending).toEqual(['0001_jobs']);

    expect(await runMigrations(sql, migrationsFolder)).toEqual(['0001_jobs']);
    expect(await sql`select name from projects`).toMatchObject([{ name: 'Kept' }]);
    expect(await sql`select count(*)::int as count from jobs`).toMatchObject([{ count: 0 }]);
  });

  it('refuses to record the baseline over a different schema, and changes nothing', async () => {
    await createUnrecorded();
    await sql`alter table tracks drop column sort_order`;
    await sql`alter table projects alter column name drop not null`;
    await sql`drop table catalog_tracks`;
    await sql`alter table workspace_members drop constraint workspace_members_workspace_id_user_id_unique`;
    await sql`alter table stems drop constraint stems_track_id_tracks_id_fk`;
    await sql`alter table stems add foreign key (track_id) references tracks (id)`;
    await sql`alter table tracks alter column id drop default`;

    const { baselineDifferences } = await migrationStatus(sql, migrationsFolder);
    expect(baselineDifferences.sort()).toEqual([
      'column projects.name is nullable, expected the other',
      'column tracks.id lacks its default',
      'column tracks.sort_order is missing',
      'constraint is missing: foreign key on stems (track_id) to tracks, on delete cascade',
      'constraint is missing: unique on workspace_members (user_id, workspace_id)',
      'table catalog_tracks is missing',
    ]);
    await expect(markBaseline(sql, migrationsFolder)).rejects.toThrow('nothing was recorded');
    expect((await migrationStatus(sql, migrationsFolder)).applied).toEqual([]);
  });

  it('refuses to record the baseline on an empty database', async () => {
    await expect(markBaseline(sql, migrationsFolder)).rejects.toThrow('is missing');
  });

  it('records the baseline for a role that may not create schemas, once the ledger is there', async () => {
    await createUnrecorded();
    await sql`create schema drizzle`;
    await sql`create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)`;
    const role = `nuit_test_role_${crypto.randomUUID().slice(0, 8)}`;
    await sql.unsafe(`create role ${role};
      grant usage on schema drizzle to ${role}; grant all on all tables in schema drizzle to ${role};
      grant all on all sequences in schema drizzle to ${role}; grant select on all tables in schema public to ${role}`);
    try {
      await sql.unsafe(`set role ${role}`);
      expect(await markBaseline(sql, migrationsFolder)).toBe(true);
    } finally {
      await sql.unsafe(`reset role; drop owned by ${role}; drop role ${role}`);
    }
  });

  it('applies all pending migrations or none', async () => {
    await createUnrecorded();
    await markBaseline(sql, migrationsFolder);
    await sql`create table jobs_claim_idx (id int)`;
    await expect(runMigrations(sql, migrationsFolder)).rejects.toThrow('already exists');
    const [jobs] = await sql`select to_regclass('public.jobs') is null as absent`;
    expect(jobs?.absent).toBe(true);
  });
});
