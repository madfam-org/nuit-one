import { runMigrationCli } from './migrate-cli.js';

process.exitCode = await runMigrationCli(process.argv.slice(2), './src/migrations');
