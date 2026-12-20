import { findWorkspaceTrack, schema } from '@nuit-one/db';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { guitarIntakeAvailable, guitarPrefix, readPerformance } from '../lib/guitar-intake.js';
import type { JobPayloads } from '../lib/jobs/handlers.js';
import { enqueueJob } from '../lib/jobs/queue.js';
import { downloadFile } from '../lib/storage.js';
import { urlImportEnabled } from '../lib/url-import.js';

export const guitarRoutes = new Hono();

// GET /api/guitar/:trackId: the track's guitar performance document, if transcribed
guitarRoutes.get('/:trackId', async (c) => {
  const track = await findWorkspaceTrack(c.get('db'), c.req.param('trackId'), c.get('auth'));
  if (!track) return c.json({ error: 'Track not found' }, 404);
  const performance = await readPerformance(guitarPrefix(track.id, track.contentSourceId), downloadFile);
  return c.json({ performance, available: guitarIntakeAvailable() });
});

// POST /api/guitar/intake: queue a transcription of a track's guitar part (string, fret, fingering, techniques)
guitarRoutes.post('/intake', async (c) => {
  const auth = c.get('auth');
  const { trackId } = await c.req.json<{ trackId?: string }>();
  if (!trackId) return c.json({ error: 'Missing trackId' }, 400);

  const db = c.get('db');
  const track = await findWorkspaceTrack(db, trackId, auth);
  if (!track) return c.json({ error: 'Track not found' }, 404);

  if (!guitarIntakeAvailable()) {
    return c.json({ error: 'Guitar intake is not available on this server' }, 503);
  }

  // The link has the picture of the neck, which the stored audio has not. Without links the audio has to do.
  let sourceUrl: string | null = null;
  if (track.contentSourceId && urlImportEnabled()) {
    const source = await db.query.contentSources.findFirst({
      where: eq(schema.contentSources.id, track.contentSourceId),
    });
    sourceUrl = source?.originalUrl ?? null;
  }
  if (!sourceUrl && !track.r2Key) return c.json({ error: 'Track has no media to transcribe' }, 400);

  const payload: JobPayloads['guitar'] = {
    sourceUrl,
    r2Key: track.r2Key,
    prefix: guitarPrefix(track.id, track.contentSourceId),
  };
  const job = await enqueueJob(db, {
    kind: 'guitar',
    payload,
    workspaceId: track.workspaceId,
    userId: auth.userId,
    trackId: track.id,
  });

  return c.json({ jobId: job.id, trackId: track.id });
});
