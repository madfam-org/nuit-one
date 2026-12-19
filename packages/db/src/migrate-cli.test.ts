import { connect, createServer } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrationCli } from './migrate-cli.js';
import { createServerDatabase, migrationsFolder } from './testing.js';

let errors: string[];
beforeEach(() => {
  errors = [];
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation((text) => void errors.push(String(text)));
});
afterEach(() => vi.unstubAllEnvs());

/** A port nobody listens on. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

it('gives up on a database that never accepts a connection', async () => {
  vi.stubEnv('DATABASE_URL', `postgres://nobody@127.0.0.1:${await freePort()}/none`);
  expect(await runMigrationCli(['status'], migrationsFolder, 1_500)).toBe(1);
  expect(errors).toEqual([expect.stringContaining('waiting'), expect.stringContaining('ECONNREFUSED')]);
});

const server = process.env.TEST_DATABASE_URL;

describe.skipIf(!server)('with a server', () => {
  it('waits for a database that accepts connections a little later', async () => {
    const database = await createServerDatabase(server as string);
    const real = new URL(database.url);
    const port = await freePort();
    // Refuses at first, then passes everything to the real server.
    const gate = createServer((client) => {
      const upstream = connect(Number(real.port || 5432), real.hostname);
      client.pipe(upstream).pipe(client);
      for (const socket of [client, upstream]) socket.on('error', () => socket.destroy());
    });
    const opens = setTimeout(() => gate.listen(port, '127.0.0.1'), 1_200);
    const url = new URL(database.url);
    url.hostname = '127.0.0.1';
    url.port = String(port);
    vi.stubEnv('DATABASE_URL', url.href);
    try {
      expect(await runMigrationCli(['up'], migrationsFolder, 20_000)).toBe(0);
      expect(errors).toEqual([expect.stringContaining('ECONNREFUSED')]);
    } finally {
      clearTimeout(opens);
      await new Promise((resolve) => gate.close(resolve));
      await database.drop();
    }
  });

  it('does not wait when the database answers with a refusal of its own', async () => {
    const url = new URL(server as string);
    url.pathname = '/nuit_test_no_such_database';
    vi.stubEnv('DATABASE_URL', url.href);
    expect(await runMigrationCli(['status'], migrationsFolder, 60_000)).toBe(1);
    expect(errors).toEqual([expect.stringContaining('does not exist')]);
  });
});
