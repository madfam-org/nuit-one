import postgres from 'postgres';
import { markBaseline, migrationStatus, resetProcessing, runMigrations } from './migrations.js';

const USAGE = `usage: migrate <status|baseline|up|reset-processing [--force]>
  status    read only: what is applied, what is pending, and how the schema compares with the baseline
  baseline  record migration 0000 as applied on a database that already has that schema
  up        apply every pending migration (the default)
  reset-processing
            after a release was taken back: free the tracks, content and jobs it left unfinished.
            Refuses while a worker holds a job, unless --force is given`;

/** Entry point of the migration tool. Returns the process exit code. */
export async function runMigrationCli([command, ...flags]: string[], folder: string): Promise<number> {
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
