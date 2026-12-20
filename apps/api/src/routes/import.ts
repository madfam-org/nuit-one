import { schema } from '@nuit-one/db';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { JobPayloads } from '../lib/jobs/handlers.js';
import { enqueueJob, hasActiveImport } from '../lib/jobs/queue.js';
import { getOrCreateProject } from '../lib/projects.js';
import { URL_IMPORT_OFF, urlImportEnabled } from '../lib/url-import.js';
import { normalizeUrl } from '../lib/url-normalizer.js';

export const importRoutes = new Hono();

// POST /api/import/youtube — Queue an import of audio from any URL via yt-dlp, where that is switched on
importRoutes.post('/youtube', async (c) => {
  if (!urlImportEnabled()) return c.json({ error: URL_IMPORT_OFF }, 403);

  const auth = c.get('auth');
  const { url } = await c.req.json<{ url: string }>();

  if (!url) return c.json({ error: 'Missing url' }, 400);
  try {
    new URL(url);
  } catch {
    return c.json({ error: 'Invalid URL' }, 400);
  }

  const db = c.get('db');
  const { workspaceId } = auth;
  if (!workspaceId) return c.json({ error: 'No workspace in this session' }, 403);

  // Normalize URL for dedup
  const { normalizedUrl, sourceType, sourceId } = normalizeUrl(url);

  const newId = crypto.randomUUID();
  const answer = await db.transaction(async (tx) => {
    await tx
      .insert(schema.contentSources)
      .values({
        id: newId,
        workspaceId,
        normalizedUrl,
        sourceType,
        sourceId: sourceId ?? '',
        originalUrl: url,
        title: 'Processing...',
        importedBy: auth.userId,
        r2KeyPrefix: `content/${newId}`,
        status: 'processing',
      })
      .onConflictDoNothing();

    // The workspace's content for this URL, locked: an import that is finishing waits for this
    // answer, so a track added here is never missed.
    const [source] = await tx
      .select()
      .from(schema.contentSources)
      .where(
        and(eq(schema.contentSources.workspaceId, workspaceId), eq(schema.contentSources.normalizedUrl, normalizedUrl)),
      )
      .for('update');
    if (!source) throw new Error('The content source was not created');

    const ready = source.status === 'ready';
    if (ready || (source.status === 'processing' && (await hasActiveImport(tx, source.id)))) {
      // Dedup hit — add a track that plays the existing content, now or when its import ends
      const project = await getOrCreateProject(tx, workspaceId, auth.userId);
      const trackId = crypto.randomUUID();
      await tx.insert(schema.tracks).values({
        id: trackId,
        projectId: project.id,
        userId: auth.userId,
        title: source.title,
        instrument: 'full_mix',
        status: ready ? 'ready' : 'processing',
        contentSourceId: source.id,
      });
      if (!ready) return { trackId: 'pending', processing: true, contentSourceId: source.id };
      await tx
        .update(schema.contentSources)
        .set({ lastAccessedAt: new Date() })
        .where(eq(schema.contentSources.id, source.id));
      return { trackId, cached: true };
    }

    // New, failed or expired content, or an import whose job is gone: (re)start it
    await tx.update(schema.contentSources).set({ status: 'processing' }).where(eq(schema.contentSources.id, source.id));
    const payload: JobPayloads['import'] = { url, contentSourceId: source.id };
    const job = await enqueueJob(tx, { kind: 'import', payload, workspaceId, userId: auth.userId });
    return { jobId: job.id };
  });

  return c.json(answer);
});
