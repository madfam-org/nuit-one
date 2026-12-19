import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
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

serve({ fetch: app.fetch, port });
