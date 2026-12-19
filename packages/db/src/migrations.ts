import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type postgres from 'postgres';

/**
 * Schema changes are the SQL files in `src/migrations`, applied in order and recorded in
 * `drizzle.__drizzle_migrations` (Drizzle's own ledger).
 *
 * Migration 0000 is the baseline: the schema as it was when migrations began. A database that
 * already had that schema is adopted with `markBaseline`, which records 0000 as applied after
 * comparing every table and column, and runs no DDL on the application's tables.
 */
export interface MigrationFile {
  tag: string;
  when: number;
  hash: string;
  statements: string[];
}

interface SnapshotColumn {
  name: string;
  type: string;
  notNull: boolean;
  primaryKey: boolean;
  default?: unknown;
}

interface SnapshotTable {
  name: string;
  columns: Record<string, SnapshotColumn>;
  foreignKeys: Record<string, { columnsFrom: string[]; tableTo: string; columnsTo: string[]; onDelete: string }>;
  uniqueConstraints: Record<string, { columns: string[] }>;
}

interface Snapshot {
  tables: Record<string, SnapshotTable>;
}

// Serialises concurrent runs of this tool against one database. Held by a transaction, not by the
// session, so it also works through a connection pooler.
const ADVISORY_LOCK = 7_206_010_620;

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf-8')) as T;
}

export function readMigrations(folder: string): MigrationFile[] {
  const journal = readJson<{ entries: { tag: string; when: number }[] }>(join(folder, 'meta/_journal.json'));
  return journal.entries.map(({ tag, when }) => {
    const text = readFileSync(join(folder, `${tag}.sql`), 'utf-8');
    return {
      tag,
      when,
      hash: createHash('sha256').update(text).digest('hex'),
      statements: text.split('--> statement-breakpoint').filter((statement) => statement.trim() !== ''),
    };
  });
}

export interface MigrationStatus {
  /** Application tables present in the `public` schema. */
  tables: string[];
  /** Tags already recorded as applied. */
  applied: string[];
  /** Tags a migrate run would apply. */
  pending: string[];
  /** What the baseline has and the database lacks or has otherwise; empty when it matches. */
  baselineDifferences: string[];
  /** What the database has besides the baseline. It does not stop the baseline being recorded. */
  notInBaseline: string[];
  /** Whether the connected role may create what the migrations need. */
  canCreate: boolean;
}

async function lastApplied(sql: postgres.Sql): Promise<number | null> {
  const [ledger] = await sql`select to_regclass('drizzle.__drizzle_migrations') is not null as present`;
  if (!ledger?.present) return null;
  const [row] = await sql`select max(created_at)::text as last from drizzle.__drizzle_migrations`;
  return row?.last == null ? null : Number(row.last);
}

/** `information_schema` spells types its own way; these are the ones the snapshot writes differently. */
function normaliseType(type: string): string {
  return type === 'timestamp' ? 'timestamp without time zone' : type;
}

/** Postgres writes a default with its type (`'4/4'::text`); the snapshot leaves it out. */
export function normaliseDefault(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  // Two spellings of one function.
  if (/^current_timestamp$/i.test(String(value))) return 'now()';
  return String(value)
    .replace(/::[a-z][a-z0-9_ "]*(\(\d+(,\d+)?\))?(\[\])?$/i, '')
    .trim();
}

/** Constraints are compared by what they do; their names may differ between databases. */
function describeConstraint(kind: string, table: string, columns: string[], target = ''): string {
  return `${kind} on ${table} (${[...columns].sort().join(', ')})${target}`;
}

function describeTarget(table: string, columns: string[], onDelete: string): string {
  return ` to ${table} (${[...columns].sort().join(', ')}), on delete ${onDelete}`;
}

function expectedConstraints(table: SnapshotTable): string[] {
  const keys = Object.values(table.columns).filter((column) => column.primaryKey);
  return [
    describeConstraint(
      'primary key',
      table.name,
      keys.map((column) => column.name),
    ),
    ...Object.values(table.uniqueConstraints).map(({ columns }) => describeConstraint('unique', table.name, columns)),
    ...Object.values(table.foreignKeys).map(({ columnsFrom, tableTo, columnsTo, onDelete }) =>
      describeConstraint('foreign key', table.name, columnsFrom, describeTarget(tableTo, columnsTo, onDelete)),
    ),
  ];
}

interface ConstraintRow {
  kind: string;
  table: string;
  columns: string[];
  target: string | null;
  target_columns: string[];
  on_delete: string;
  valid: boolean;
}

/** Primary, unique and foreign keys, by table. A plain unique index does what a unique key does. */
async function readConstraints(sql: postgres.Sql): Promise<{ table: string; description: string }[]> {
  const rows = await sql<ConstraintRow[]>`
    select case c.contype when 'p' then 'primary key' when 'u' then 'unique' else 'foreign key' end as kind,
           t.relname as table,
           array(select a.attname::text from pg_attribute a where a.attrelid = t.oid and a.attnum = any(c.conkey)) as columns,
           f.relname as target,
           array(select a.attname::text from pg_attribute a where a.attrelid = f.oid and a.attnum = any(c.confkey)) as target_columns,
           case c.confdeltype when 'c' then 'cascade' when 'n' then 'set null' when 'r' then 'restrict'
             when 'd' then 'set default' else 'no action' end as on_delete,
           c.convalidated as valid
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    left join pg_class f on f.oid = c.confrelid
    where t.relnamespace = 'public'::regnamespace and c.contype in ('p', 'u', 'f')
    union all
    select 'unique', t.relname,
           array(select a.attname::text from pg_attribute a where a.attrelid = t.oid and a.attnum = any(x.indkey::int2[])),
           null, null, null, true
    from pg_index x
    join pg_class t on t.oid = x.indrelid
    where t.relnamespace = 'public'::regnamespace and x.indisunique and x.indisvalid
      and x.indpred is null and x.indexprs is null
      and not exists (select 1 from pg_constraint c where c.conindid = x.indexrelid)`;
  return rows.map((row) => ({
    table: row.table,
    description:
      describeConstraint(
        row.kind,
        row.table,
        row.columns,
        row.target ? describeTarget(row.target, row.target_columns, row.on_delete) : '',
      ) + (row.valid ? '' : ', not validated'),
  }));
}

/** Objects of the public schema that the baseline never has: reported, because they may matter. */
async function readOtherObjects(sql: postgres.Sql): Promise<string[]> {
  const rows = await sql<{ description: string }[]>`
    select 'index ' || i.relname || ' on ' || t.relname || ': ' || pg_get_indexdef(i.oid) as description
      from pg_index x join pg_class i on i.oid = x.indexrelid join pg_class t on t.oid = x.indrelid
      where t.relnamespace = 'public'::regnamespace
        and not exists (select 1 from pg_constraint c where c.conindid = x.indexrelid and c.contype in ('p', 'u', 'x'))
    union all
    select 'check ' || c.conname || ' on ' || t.relname || ': ' || pg_get_constraintdef(c.oid)
      from pg_constraint c join pg_class t on t.oid = c.conrelid
      where t.relnamespace = 'public'::regnamespace and c.contype in ('c', 'x')
    union all
    select 'trigger ' || g.tgname || ' on ' || t.relname
      from pg_trigger g join pg_class t on t.oid = g.tgrelid
      where t.relnamespace = 'public'::regnamespace and not g.tgisinternal
    union all
    select 'row security on ' || t.relname || case when t.relforcerowsecurity then ', forced' else '' end
      from pg_class t where t.relnamespace = 'public'::regnamespace and t.relrowsecurity
    order by 1`;
  return rows.map((row) => row.description);
}

interface ColumnRow {
  table: string;
  column: string;
  type: string;
  nullable: boolean;
  default: string | null;
}

async function compareWithBaseline(
  sql: postgres.Sql,
  folder: string,
): Promise<Pick<MigrationStatus, 'baselineDifferences' | 'notInBaseline'>> {
  const snapshot = readJson<Snapshot>(join(folder, 'meta/0000_snapshot.json'));
  const expectedTables = new Set(Object.values(snapshot.tables).map((table) => table.name));
  const rows = await sql<ColumnRow[]>`
    select c.table_name as table, c.column_name as column, c.data_type as type,
           c.is_nullable = 'YES' as nullable, c.column_default as default
    from information_schema.columns c
    join information_schema.tables t using (table_schema, table_name)
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE'`;
  const constraints = await readConstraints(sql);
  const actualTables = new Set(rows.map((row) => row.table));

  const differences: string[] = [];
  const extras = [...actualTables].filter((table) => !expectedTables.has(table)).map((table) => `table ${table}`);

  for (const table of Object.values(snapshot.tables)) {
    if (!actualTables.has(table.name)) {
      differences.push(`table ${table.name} is missing`);
      continue;
    }
    const actual = new Map(rows.filter((row) => row.table === table.name).map((row) => [row.column, row]));
    for (const column of Object.values(table.columns)) {
      const key = `${table.name}.${column.name}`;
      const found = actual.get(column.name);
      if (!found) {
        differences.push(`column ${key} is missing`);
        continue;
      }
      actual.delete(column.name);
      const type = normaliseType(column.type);
      if (found.type !== type) differences.push(`column ${key} is ${found.type}, expected ${type}`);
      if (found.nullable === column.notNull) {
        const [is, expected] = found.nullable ? ['nullable', 'not null'] : ['not null', 'nullable'];
        differences.push(`column ${key} is ${is}, expected ${expected}`);
      }
      const [actualDefault, expectedDefault] = [normaliseDefault(found.default), normaliseDefault(column.default)];
      if (actualDefault !== expectedDefault) {
        differences.push(`column ${key} has default ${actualDefault ?? 'none'}, expected ${expectedDefault ?? 'none'}`);
      }
    }
    // An extra column stops the baseline only when the code could not insert a row without it.
    for (const { column, nullable, default: value } of actual.values()) {
      const key = `column ${table.name}.${column}`;
      if (nullable || value !== null) extras.push(key);
      else differences.push(`${key} is not in the baseline and rows cannot be inserted without it`);
    }

    const present = new Set(constraints.filter((c) => c.table === table.name).map((c) => c.description));
    for (const constraint of expectedConstraints(table)) {
      if (!present.delete(constraint)) differences.push(`constraint is missing: ${constraint}`);
    }
    extras.push(...[...present].map((constraint) => `constraint ${constraint}`));
  }
  return {
    baselineDifferences: differences.sort(),
    notInBaseline: [...extras.sort(), ...(await readOtherObjects(sql))],
  };
}

/** Read-only: where this database stands. */
export async function migrationStatus(sql: postgres.Sql, folder: string): Promise<MigrationStatus> {
  const files = readMigrations(folder);
  const last = await lastApplied(sql);
  const tables = await sql<{ table_name: string }[]>`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`;
  const [privileges] = await sql`
    select (has_database_privilege(current_database(), 'CREATE') or to_regnamespace('drizzle') is not null)
       and has_schema_privilege('public', 'CREATE') as can_create`;
  return {
    tables: tables.map((row) => row.table_name),
    applied: files.filter((file) => last !== null && file.when <= last).map((file) => file.tag),
    pending: files.filter((file) => last === null || file.when > last).map((file) => file.tag),
    ...(await compareWithBaseline(sql, folder)),
    canCreate: privileges?.can_create === true,
  };
}

/** One transaction under the tool's lock. Its type lacks the call signature it has at run time. */
async function locked<T>(sql: postgres.Sql, run: (tx: postgres.Sql) => Promise<T>): Promise<T> {
  const result = await sql.begin(async (transaction) => {
    const tx = transaction as unknown as postgres.Sql;
    await tx`select pg_advisory_xact_lock(${ADVISORY_LOCK}::bigint)`;
    return run(tx);
  });
  return result as T;
}

/** The ledger Drizzle's own migrator creates and reads. */
async function record(tx: postgres.Sql, file: MigrationFile): Promise<void> {
  // Each only when it is absent: `if not exists` still asks for the right to create.
  const [ledger] = await tx`
    select to_regnamespace('drizzle') is not null as schema, to_regclass('drizzle.__drizzle_migrations') is not null as table`;
  if (!ledger?.schema) await tx`create schema drizzle`;
  if (!ledger?.table) {
    await tx`create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)`;
  }
  await tx`insert into drizzle.__drizzle_migrations (hash, created_at) values (${file.hash}, ${file.when})`;
}

/**
 * Record migration 0000 as applied on a database that already holds its schema.
 * Returns false when it was already recorded; throws when the schema does not match.
 */
export async function markBaseline(sql: postgres.Sql, folder: string): Promise<boolean> {
  return locked(sql, async (tx) => {
    if ((await lastApplied(tx)) !== null) return false;
    const [baseline] = readMigrations(folder);
    if (!baseline) throw new Error(`No migrations in ${folder}`);
    const { baselineDifferences: differences } = await compareWithBaseline(tx, folder);
    if (differences.length > 0) {
      throw new Error(
        `The database does not match ${baseline.tag}; nothing was recorded:\n- ${differences.join('\n- ')}`,
      );
    }
    await record(tx, baseline);
    return true;
  });
}

/**
 * Apply every pending migration, all of them or none, and return their tags. Refuses a populated
 * database whose baseline was never recorded.
 */
export async function runMigrations(sql: postgres.Sql, folder: string): Promise<string[]> {
  return locked(sql, async (tx) => {
    const last = await lastApplied(tx);
    if (last === null) {
      const [existing] = await tx`
        select count(*)::int as count from information_schema.tables
        where table_schema = 'public' and table_type = 'BASE TABLE'`;
      if (existing?.count > 0) {
        throw new Error('This database has tables but no migration ledger. Run `baseline` first.');
      }
    }
    const pending = readMigrations(folder).filter((file) => last === null || file.when > last);
    for (const file of pending) {
      for (const statement of file.statements) await tx.unsafe(statement);
      await record(tx, file);
    }
    return pending.map((file) => file.tag);
  });
}

export interface ResetCounts {
  jobs: number;
  tracks: number;
  contentSources: number;
}

/**
 * After a release that processes tracks was taken back: whatever it left at `processing` has nobody
 * working on it. Uploaded tracks go back to `uploaded`, so they can be processed again; imported
 * content goes to `error`, so importing its URL starts over and brings its tracks back; unfinished
 * jobs are closed, so they do not start when the release returns. Refuses while a worker holds a job,
 * unless forced.
 */
export async function resetProcessing(sql: postgres.Sql, force = false): Promise<ResetCounts> {
  return locked(sql, async (tx) => {
    const [table] = await tx`select to_regclass('public.jobs') is not null as present`;
    if (table?.present && !force) {
      const [live] = await tx`
        select count(*)::int as count from jobs where state = 'running' and lease_expires_at > now()`;
      if (live?.count > 0) {
        throw new Error(
          `${live?.count} job(s) are being worked on; nothing was reset. A job whose worker is gone is free ` +
            'within two minutes. To reset all the same, add --force.',
        );
      }
    }
    const jobs = table?.present
      ? await tx`
          update jobs set state = 'error', error = 'Stopped. Please try again.', stage = null,
                          lease_expires_at = null, finished_at = now(), updated_at = now()
          where state in ('queued', 'running')`
      : { count: 0 };
    const tracks = await tx`
      update tracks set status = 'uploaded'
      where status = 'processing' and content_source_id is null and r2_key is not null`;
    const contentSources = await tx`update content_sources set status = 'error' where status = 'processing'`;
    return { jobs: jobs.count, tracks: tracks.count, contentSources: contentSources.count };
  });
}
