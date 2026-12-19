import { runMigrationCli } from '@nuit-one/db/migrate-cli';

// Shipped in the production images so that schema changes run from the release that needs them.
process.exitCode = await runMigrationCli(process.argv[2], process.env.MIGRATIONS_DIR ?? './migrations');
