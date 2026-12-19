import { runMigrationCli } from './migrate-cli.js';

process.exitCode = await runMigrationCli(process.argv[2], './src/migrations');
