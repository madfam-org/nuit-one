import { findUserTrack, schema } from '@nuit-one/db';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { JobPayloads } from '../lib/jobs/handlers.js';
import { enqueueJob, findActiveJob } from '../lib/jobs/queue.js';
import { getJobStatus } from './jobs.js';

export const stemRoutes = new Hono();

// POST /api/stems/split — Queue Demucs stem splitting
stemRoutes.post('/split', async (c) => {
  const auth = c.get('auth');
  const { trackId } = await c.req.json<{ trackId: string }>();

  if (!trackId) return c.json({ error: 'Missing trackId' }, 400);

  const db = c.get('db');
  const track = await findUserTrack(db, trackId, auth);
  if (!track) return c.json({ error: 'Track not found' }, 404);
  const job = await db.transaction(async (tx) => {
    // Locked, so a separation that is finishing is seen either under way or done.
    const [current] = await tx
      .select({ status: schema.tracks.status, r2Key: schema.tracks.r2Key })
      .from(schema.tracks)
      .where(eq(schema.tracks.id, track.id))
      .for('update');
    if (!current) return { refusal: 'Track not found', code: 404 } as const;
    // A track can say `processing` with nothing under way: its job is gone, so it may start again.
    const stalled =
      current.status === 'processing' && !track.contentSourceId && !(await findActiveJob(tx, 'split', track.id));
    if (current.status !== 'uploaded' && !stalled) {
      return { refusal: `Track not ready for processing (status: ${current.status})`, code: 400 } as const;
    }
    if (!current.r2Key) return { refusal: 'Track has no uploaded file', code: 400 } as const;

    const payload: JobPayloads['split'] = { trackId: track.id, r2Key: current.r2Key };
    await tx.update(schema.tracks).set({ status: 'processing' }).where(eq(schema.tracks.id, track.id));
    return enqueueJob(tx, {
      kind: 'split',
      payload,
      workspaceId: track.workspaceId,
      userId: auth.userId,
      trackId: track.id,
    });
  });
  if ('refusal' in job) return c.json({ error: job.refusal }, job.code);

  return c.json({ jobId: job.id, trackId: track.id });
});

// GET /api/stems/jobs/:jobId — Poll job status
stemRoutes.get('/jobs/:jobId', getJobStatus);

// POST /api/stems/transcribe — Queue Basic Pitch audio-to-MIDI
stemRoutes.post('/transcribe', async (c) => {
  const auth = c.get('auth');
  const { trackId } = await c.req.json<{ trackId: string }>();

  if (!trackId) return c.json({ error: 'Missing trackId' }, 400);

  const db = c.get('db');
  const track = await findUserTrack(db, trackId, auth);
  if (!track) return c.json({ error: 'Track not found' }, 404);

  const bassStem = await db.query.stems.findFirst({
    where: and(eq(schema.stems.trackId, track.id), eq(schema.stems.stemType, 'bass')),
  });
  if (!bassStem) return c.json({ error: 'No bass stem found' }, 404);

  const payload: JobPayloads['transcribe'] = { stemId: bassStem.id, r2Key: bassStem.r2Key };
  const job = await enqueueJob(db, {
    kind: 'transcribe',
    payload,
    workspaceId: track.workspaceId,
    userId: auth.userId,
    trackId: track.id,
  });

  return c.json({ jobId: job.id, stemId: bassStem.id });
});
