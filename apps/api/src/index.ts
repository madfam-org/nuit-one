import { setTimeout } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { isMigrationPending } from './lib/errors.js';
import { apiRunsJobs } from './lib/jobs/api-runs-jobs.js';
import { createWorker } from './lib/jobs/create-worker.js';
import { jwtAuth } from './middleware/auth.js';
import { dbMiddleware, getDb } from './middleware/db.js';
import { adminRoutes } from './routes/admin.js';
import { analysisRoutes } from './routes/analysis.js';
import { guitarRoutes } from './routes/guitar.js';
import { healthRoutes } from './routes/health.js';
import { importRoutes } from './routes/import.js';
import { performanceRoutes } from './routes/performances.js';
import { createReadyRoutes } from './routes/ready.js';
import { stemRoutes } from './routes/stems.js';

const app = new Hono();

// Global middleware
app.use('*', logger());
app.use(
  '*',
  cors({
    origin: process.env.PUBLIC_APP_URL ?? 'http://localhost:5173',
    credentials: true,
  }),
);

app.onError((err, c) => {
  if (isMigrationPending(err)) {
    console.error('A database migration is pending:', err.message);
    return c.json({ error: 'Processing is not available yet. Please try again later.' }, 503);
  }
  console.error(err);
  return c.json({ error: 'Internal server error' }, 500);
});

// Public routes
app.route('/health', healthRoutes);
app.route('/ready', createReadyRoutes(getDb));

// Protected routes
app.use('/api/*', jwtAuth);
app.route('/api/admin', adminRoutes);
app.use('/api/*', dbMiddleware);
app.route('/api/stems', stemRoutes);
app.route('/api/import', importRoutes);
app.route('/api/performances', performanceRoutes);
app.route('/api/analysis', analysisRoutes);
app.route('/api/guitar', guitarRoutes);

const port = parseInt(process.env.API_PORT ?? '3001', 10);
console.log(`Nuit One API running on port ${port}`);

const server = serve({ fetch: app.fetch, port });

// Queued jobs run here unless the deployment has workers of its own (`API_RUNS_JOBS=false`).
const worker = apiRunsJobs() && process.env.DATABASE_URL ? createWorker(getDb()) : null;
const working = worker?.start();

/** After SIGTERM, how long requests are still served: the pod is being taken out of its Service. */
const DRAIN_MS = 10_000;

async function shutDown(drainMs: number): Promise<void> {
  worker?.stop();
  await Promise.all([working, setTimeout(drainMs)]);
  // Requests under way are finished; connections that stay open do not hold the exit for long.
  server.close(() => process.exit(0));
  await setTimeout(5_000);
  process.exit(0);
}
process.once('SIGTERM', () => void shutDown(DRAIN_MS));
process.once('SIGINT', () => void shutDown(0));
