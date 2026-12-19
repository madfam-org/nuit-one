import postgres from 'postgres';
import { markBaseline, migrationStatus, runMigrations } from './migrations.js';

const USAGE = `usage: migrate <status|baseline|up>
  status    read only: what is applied, what is pending, and how the schema compares with the baseline
  baseline  record migration 0000 as applied on a database that already has that schema
  up        apply every pending migration (the default)`;

/** Entry point of the migration tool. Returns the process exit code. */
export async function runMigrationCli(command: string | undefined, folder: string): Promise<number> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL environment variable is required');
    return 1;
  }
  if (!['status', 'baseline', 'up', undefined].includes(command)) {
    console.error(USAGE);
    return 2;
  }

  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  try {
    if (command === 'status') {
      console.log(JSON.stringify(await migrationStatus(sql, folder), null, 2));
    } else if (command === 'baseline') {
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
