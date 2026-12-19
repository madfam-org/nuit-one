import postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  markBaseline,
  migrationStatus,
  normaliseDefault,
  readMigrations,
  resetProcessing,
  runMigrations,
} from './migrations.js';
import { createServerDatabase, createTestDb, migrationsFolder, seedTenant } from './testing.js';

describe('committed migrations', () => {
  it('start with the baseline and record the jobs table after it', () => {
    const tags = readMigrations(migrationsFolder).map((file) => file.tag);
    expect(tags[0]).toBe('0000_baseline');
    expect(tags.some((tag) => tag.endsWith('_jobs'))).toBe(true);
  });

  it('build the schema the code expects', async () => {
    const { db, close } = await createTestDb();
    const tenant = await seedTenant(db);
    expect(await db.query.jobs.findMany()).toEqual([]);
    expect((await db.query.tracks.findFirst())?.id).toBe(tenant.trackId);
    await close();
  });
});

describe('normaliseDefault', () => {
  it.each([
    ["'4/4'::text", "'4/4'"],
    ["'full_mix'::character varying(20)", "'full_mix'"],
    ['gen_random_uuid()', 'gen_random_uuid()'],
    ['now()', 'now()'],
    ['CURRENT_TIMESTAMP', 'now()'],
    [120, '120'],
    [true, 'true'],
    [null, null],
    [undefined, null],
  ])('%j', (value, expected) => {
    expect(normaliseDefault(value)).toBe(expected);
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
    await sql`alter table projects alter column time_signature set default '3/4'`;
    await sql`alter table performances add column strict int not null`;

    const { baselineDifferences } = await migrationStatus(sql, migrationsFolder);
    expect(baselineDifferences).toEqual([
      'column performances.strict is not in the baseline and rows cannot be inserted without it',
      'column projects.name is nullable, expected not null',
      "column projects.time_signature has default '3/4', expected '4/4'",
      'column tracks.id has default none, expected gen_random_uuid()',
      'column tracks.sort_order is missing',
      'constraint is missing: foreign key on stems (track_id) to tracks (id), on delete cascade',
      'constraint is missing: unique on workspace_members (user_id, workspace_id)',
      'table catalog_tracks is missing',
    ]);
    await expect(markBaseline(sql, migrationsFolder)).rejects.toThrow('nothing was recorded');
    expect((await migrationStatus(sql, migrationsFolder)).applied).toEqual([]);
  });

  it('reports what the database has besides the baseline, and records it all the same', async () => {
    await createUnrecorded();
    await sql`create table leftovers (id int primary key)`;
    await sql`alter table tracks add column mood text`;
    await sql`create index tracks_title_idx on tracks (title)`;
    await sql`alter table projects add constraint tempo_positive check (tempo_bpm > 0)`;
    await sql`alter table projects add constraint one_name unique (workspace_id, name)`;
    await sql`alter table stems enable row level security`;
    const status = await migrationStatus(sql, migrationsFolder);
    expect(status.baselineDifferences).toEqual([]);
    expect(status.notInBaseline).toEqual([
      'column tracks.mood',
      'constraint unique on projects (name, workspace_id)',
      'table leftovers',
      'check tempo_positive on projects: CHECK ((tempo_bpm > 0))',
      'index tracks_title_idx on tracks: CREATE INDEX tracks_title_idx ON public.tracks USING btree (title)',
      'row security on stems',
    ]);
    expect(await markBaseline(sql, migrationsFolder)).toBe(true);
  });

  it('accepts another spelling of the same schema', async () => {
    await createUnrecorded();
    await sql`alter table projects alter column created_at set default current_timestamp`;
    await sql`alter table workspace_invitations drop constraint workspace_invitations_token_unique`;
    await sql`create unique index invitation_token on workspace_invitations (token)`;
    expect((await migrationStatus(sql, migrationsFolder)).baselineDifferences).toEqual([]);

    await sql`drop index invitation_token`;
    await sql`create unique index invitation_token on workspace_invitations (token) where accepted_at is null`;
    expect((await migrationStatus(sql, migrationsFolder)).baselineDifferences).toEqual([
      'constraint is missing: unique on workspace_invitations (token)',
    ]);
  });

  it('frees what a withdrawn release left unfinished, and nothing else', async () => {
    const id = () => crypto.randomUUID();
    const [me, p, up, busy, waiting, done, cs] = [id(), id(), id(), id(), id(), id(), id()];
    await runMigrations(sql, migrationsFolder);
    await sql`insert into projects (id, workspace_id, name, created_by) values (${p}, ${me}, 'P', ${me})`;
    await sql`insert into content_sources (id, workspace_id, normalized_url, source_type, original_url, title, r2_key_prefix, imported_by)
      values (${cs}, ${me}, 'u', 'x', 'u', 't', 'k', ${me})`;
    await sql`insert into tracks (id, project_id, user_id, title, status, r2_key, content_source_id) values
      (${up}, ${p}, ${me}, 'never confirmed', 'processing', null, null),
      (${busy}, ${p}, ${me}, 'uploaded', 'processing', 'k', null),
      (${waiting}, ${p}, ${me}, 'imported', 'processing', 'k', ${cs}),
      (${done}, ${p}, ${me}, 'finished', 'ready', 'k', null)`;
    await sql`insert into jobs (kind, payload, workspace_id, user_id, state)
      values ('split', '{}', ${me}, ${me}, 'running'), ('split', '{}', ${me}, ${me}, 'complete')`;

    expect(await resetProcessing(sql)).toEqual({ jobs: 1, tracks: 1, contentSources: 1 });
    const status = await sql`select title, status from tracks order by title`;
    expect(status.map((row) => [row.title, row.status])).toEqual([
      ['finished', 'ready'],
      ['imported', 'processing'],
      ['never confirmed', 'processing'],
      ['uploaded', 'uploaded'],
    ]);
    expect(await resetProcessing(sql)).toEqual({ jobs: 0, tracks: 0, contentSources: 0 });
  });

  it('does not reset work that a worker holds, unless forced', async () => {
    await runMigrations(sql, migrationsFolder);
    const hold = (lease: string) => sql`
      insert into jobs (kind, payload, workspace_id, user_id, state, lease_expires_at)
      values ('split', '{}', gen_random_uuid(), gen_random_uuid(), 'running', now() + ${lease}::interval)`;
    await hold('-1 second');
    await hold('1 minute');
    await expect(resetProcessing(sql)).rejects.toThrow('1 job(s) are being worked on; nothing was reset');
    expect(await sql`select count(*)::int as count from jobs where state = 'running'`).toMatchObject([{ count: 2 }]);
    expect(await resetProcessing(sql, true)).toMatchObject({ jobs: 2 });
    // A lease that ran out holds nothing.
    await hold('-1 second');
    expect(await resetProcessing(sql)).toMatchObject({ jobs: 1 });
  });

  it('resets a database that has no jobs table yet', async () => {
    await createUnrecorded();
    expect(await resetProcessing(sql)).toEqual({ jobs: 0, tracks: 0, contentSources: 0 });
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
