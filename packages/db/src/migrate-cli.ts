import { setTimeout } from 'node:timers/promises';
import postgres from 'postgres';
import { markBaseline, migrationStatus, resetProcessing, runMigrations } from './migrations.js';

const USAGE = `usage: migrate <status|baseline|up|reset-processing [--force]>
  status    read only: what is applied, what is pending, and how the schema compares with the baseline
  baseline  record migration 0000 as applied on a database that already has that schema
  up        apply every pending migration (the default)
  reset-processing
            after a release was taken back: free the tracks, content and jobs it left unfinished.
            Refuses while a worker holds a job, unless --force is given`;

const NOT_REACHABLE = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'CONNECT_TIMEOUT', '57P03']);

/**
 * Wait until the server accepts a connection. A pod that has just started is refused for some seconds,
 * until the cluster has applied the network rules that let it through. Any other answer, such as a wrong
 * password, is final.
 */
async function waitForDatabase(sql: postgres.Sql, waitMs: number): Promise<void> {
  const deadline = Date.now() + waitMs;
  for (let told = false; ; ) {
    try {
      await sql`select 1`;
      return;
    } catch (err) {
      const { code } = err as { code?: string };
      if (!code || !NOT_REACHABLE.has(code) || Date.now() >= deadline) throw err;
      if (!told) console.error(`The database does not accept connections yet (${code}); waiting`);
      told = true;
      await setTimeout(1_000);
    }
  }
}

/** Entry point of the migration tool. Returns the process exit code. */
export async function runMigrationCli([command, ...flags]: string[], folder: string, waitMs = 90_000): Promise<number> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL environment variable is required');
    return 1;
  }
  const force = command === 'reset-processing' && flags.length === 1 && flags[0] === '--force';
  if (!['status', 'baseline', 'up', 'reset-processing', undefined].includes(command) || (flags.length > 0 && !force)) {
    console.error(USAGE);
    return 2;
  }

  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  try {
    await waitForDatabase(sql, waitMs);
    console.log(JSON.stringify(await migrationStatus(sql, folder), null, 2));
    if (command === 'status') return 0;
    if (command === 'reset-processing') {
      console.log(`Reset: ${JSON.stringify(await resetProcessing(sql, force))}`);
      return 0;
    }
    if (command === 'baseline') {
      console.log((await markBaseline(sql, folder)) ? 'Baseline recorded as applied' : 'Baseline was already recorded');
    } else {
      const applied = await runMigrations(sql, folder);
      console.log(applied.length > 0 ? `Applied: ${applied.join(', ')}` : 'Nothing to apply');
    }
    return 0;
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    return 1;
  } finally {
    await sql.end();
  }
}
