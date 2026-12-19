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
  foreignKeys: Record<string, { columnsFrom: string[]; tableTo: string; onDelete: string }>;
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
  /** Differences between the database and the baseline schema; empty when it matches. */
  baselineDifferences: string[];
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

/** Constraints are compared by what they do; their names may differ between databases. */
function describeConstraint(kind: string, table: string, columns: string[], target = ''): string {
  return `${kind} on ${table} (${[...columns].sort().join(', ')})${target}`;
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
    ...Object.values(table.foreignKeys).map(({ columnsFrom, tableTo, onDelete }) =>
      describeConstraint('foreign key', table.name, columnsFrom, ` to ${tableTo}, on delete ${onDelete}`),
    ),
  ];
}

async function readConstraints(sql: postgres.Sql): Promise<Set<string>> {
  const rows = await sql<
    { kind: string; table: string; columns: string[]; target: string | null; on_delete: string }[]
  >`
    select case c.contype when 'p' then 'primary key' when 'u' then 'unique' else 'foreign key' end as kind,
           t.relname as table,
           array(select a.attname::text from pg_attribute a where a.attrelid = t.oid and a.attnum = any(c.conkey)) as columns,
           f.relname as target,
           case c.confdeltype when 'c' then 'cascade' when 'n' then 'set null' when 'r' then 'restrict'
             when 'd' then 'set default' else 'no action' end as on_delete
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    left join pg_class f on f.oid = c.confrelid
    where n.nspname = 'public' and c.contype in ('p', 'u', 'f')`;
  return new Set(
    rows.map((row) =>
      describeConstraint(
        row.kind,
        row.table,
        row.columns,
        row.target ? ` to ${row.target}, on delete ${row.on_delete}` : '',
      ),
    ),
  );
}

async function compareWithBaseline(sql: postgres.Sql, folder: string): Promise<string[]> {
  const snapshot = readJson<Snapshot>(join(folder, 'meta/0000_snapshot.json'));
  const rows = await sql<
    { table_name: string; column_name: string; data_type: string; is_nullable: string; has_default: boolean }[]
  >`
    select table_name, column_name, data_type, is_nullable, column_default is not null as has_default
    from information_schema.columns
    where table_schema = 'public'`;
  const actual = new Map(rows.map((row) => [`${row.table_name}.${row.column_name}`, row]));
  const actualTables = new Set(rows.map((row) => row.table_name));
  const actualConstraints = await readConstraints(sql);

  const differences: string[] = [];
  for (const table of Object.values(snapshot.tables)) {
    if (!actualTables.has(table.name)) {
      differences.push(`table ${table.name} is missing`);
      continue;
    }
    const expected = new Set<string>();
    for (const column of Object.values(table.columns)) {
      const key = `${table.name}.${column.name}`;
      expected.add(key);
      const found = actual.get(key);
      if (!found) {
        differences.push(`column ${key} is missing`);
        continue;
      }
      if (found.data_type !== normaliseType(column.type)) {
        differences.push(`column ${key} is ${found.data_type}, expected ${normaliseType(column.type)}`);
      }
      if ((found.is_nullable === 'NO') !== column.notNull) {
        differences.push(
          `column ${key} is ${found.is_nullable === 'NO' ? 'not null' : 'nullable'}, expected the other`,
        );
      }
      if (found.has_default !== (column.default !== undefined)) {
        differences.push(`column ${key} ${found.has_default ? 'has a default, expected none' : 'lacks its default'}`);
      }
    }
    for (const constraint of expectedConstraints(table)) {
      if (!actualConstraints.has(constraint)) differences.push(`constraint is missing: ${constraint}`);
    }
    for (const row of rows) {
      const key = `${row.table_name}.${row.column_name}`;
      if (row.table_name === table.name && !expected.has(key)) differences.push(`column ${key} is not in the baseline`);
    }
  }
  return differences;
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
    baselineDifferences: await compareWithBaseline(sql, folder),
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
    const differences = await compareWithBaseline(tx, folder);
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
