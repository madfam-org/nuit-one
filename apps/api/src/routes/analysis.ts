import { findUserTrack, schema } from '@nuit-one/db';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { ANALYSIS_VERSION } from '../lib/analysis.js';
import type { JobPayloads } from '../lib/jobs/handlers.js';
import { enqueueJob } from '../lib/jobs/queue.js';
import { getJobStatus } from './jobs.js';

export const analysisRoutes = new Hono();

// POST /api/analysis/:trackId — Queue chord/key/BPM analysis
analysisRoutes.post('/:trackId', async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');

  const track = await findUserTrack(db, c.req.param('trackId'), auth);
  if (!track) return c.json({ error: 'Track not found' }, 404);
  if (!track.r2Key) return c.json({ error: 'Track has no uploaded file' }, 400);

  // Check if analysis already exists for this version
  const existing = await db.query.trackAnalysis.findFirst({
    where: eq(schema.trackAnalysis.trackId, track.id),
  });
  if (existing && existing.analysisVersion === ANALYSIS_VERSION) {
    return c.json({ id: existing.id, status: 'already_complete' });
  }

  const payload: JobPayloads['analysis'] = { trackId: track.id, r2Key: track.r2Key };
  const job = await enqueueJob(db, {
    kind: 'analysis',
    payload,
    workspaceId: track.workspaceId,
    userId: auth.userId,
    trackId: track.id,
  });

  return c.json({ jobId: job.id, trackId: track.id });
});

// GET /api/analysis/jobs/:jobId — Poll analysis job status
analysisRoutes.get('/jobs/:jobId', getJobStatus);

// GET /api/analysis/:trackId — Retrieve analysis results
analysisRoutes.get('/:trackId', async (c) => {
  const db = c.get('db');
  const track = await findUserTrack(db, c.req.param('trackId'), c.get('auth'));
  if (!track) return c.json({ error: 'Track not found' }, 404);

  const row = await db.query.trackAnalysis.findFirst({
    where: eq(schema.trackAnalysis.trackId, track.id),
  });
  if (!row) return c.json({ error: 'No analysis found for this track' }, 404);

  return c.json(row);
});
