import { randomUUID } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { createDb } from '@nuit-one/db';
import { Hono } from 'hono';
import { jobHandlers } from './lib/jobs/handlers.js';
import { Worker } from './lib/jobs/worker.js';

// Claims jobs from the database and runs them: imports, stem separation, transcription, analysis
// and guitar intake. Serves no API; its port answers health checks only.

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL environment variable is required');

// Every tool below writes its media under the system temporary directory. In production that is a
// volume of this worker's own, so whatever a killed process left there is removed on start.
const scratch = process.env.WORKER_SCRATCH_DIR;
if (scratch) {
  for (const entry of await readdir(scratch)) await rm(join(scratch, entry), { recursive: true, force: true });
  process.env.TMPDIR = scratch;
}

const worker = new Worker({
  db: createDb(url),
  handlers: jobHandlers,
  // Unique per process: a restarted container must not be mistaken for the one it replaces.
  workerId: `${hostname()}-${randomUUID().slice(0, 8)}`,
});

const health = new Hono();
health.get('/health', (c) => c.json({ status: 'ok', service: 'nuit-one-worker' }));
health.get('/ready', (c) => (worker.ready ? c.json({ status: 'ready' }) : c.json({ status: 'waiting' }, 503)));
const port = parseInt(process.env.WORKER_PORT ?? '3002', 10);
serve({ fetch: health.fetch, port });

for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => worker.stop());

console.log(`Nuit One worker running, health checks on port ${port}`);
await worker.start();
console.log('Nuit One worker stopped');
process.exit(0);
