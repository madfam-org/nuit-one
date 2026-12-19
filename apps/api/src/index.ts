import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { isMigrationPending } from './lib/errors.js';
import { createWorker } from './lib/jobs/create-worker.js';
import { jwtAuth } from './middleware/auth.js';
import { dbMiddleware, getDb } from './middleware/db.js';
import { adminRoutes } from './routes/admin.js';
import { analysisRoutes } from './routes/analysis.js';
import { guitarRoutes } from './routes/guitar.js';
import { healthRoutes } from './routes/health.js';
import { importRoutes } from './routes/import.js';
import { performanceRoutes } from './routes/performances.js';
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

serve({ fetch: app.fetch, port });

// Queued jobs run here unless the deployment has workers of its own (`API_RUNS_JOBS=false`).
if (process.env.API_RUNS_JOBS !== 'false' && process.env.DATABASE_URL) {
  const worker = createWorker(getDb());
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => worker.stop());
  await worker.start();
  process.exit(0);
}
