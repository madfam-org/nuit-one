import { schema } from '@nuit-one/db';
import { and, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import type { JobPayloads } from '../lib/jobs/handlers.js';
import { enqueueJob } from '../lib/jobs/queue.js';
import { getOrCreateProject } from '../lib/projects.js';
import { normalizeUrl } from '../lib/url-normalizer.js';

export const importRoutes = new Hono();

// POST /api/import/youtube — Queue an import of audio from any URL via yt-dlp
importRoutes.post('/youtube', async (c) => {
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

  // Check for existing content in this workspace
  const existing = await db.query.contentSources.findFirst({
    where: and(
      eq(schema.contentSources.workspaceId, workspaceId),
      eq(schema.contentSources.normalizedUrl, normalizedUrl),
    ),
  });

  if (existing) {
    if (existing.status === 'ready') {
      // Dedup hit — create a track reference pointing to existing content
      const project = await getOrCreateProject(db, workspaceId, auth.userId);

      const [track] = await db
        .insert(schema.tracks)
        .values({
          projectId: project.id,
          userId: auth.userId,
          title: existing.title,
          instrument: 'full_mix',
          status: 'ready',
          contentSourceId: existing.id,
        })
        .returning();

      // Update last accessed timestamp
      await db
        .update(schema.contentSources)
        .set({ lastAccessedAt: new Date() })
        .where(eq(schema.contentSources.id, existing.id));

      return c.json({ trackId: track!.id, cached: true });
    }

    if (existing.status === 'processing') {
      // Already being processed — create track reference, return pending
      const project = await getOrCreateProject(db, workspaceId, auth.userId);

      await db.insert(schema.tracks).values({
        projectId: project.id,
        userId: auth.userId,
        title: existing.title,
        instrument: 'full_mix',
        status: 'processing',
        contentSourceId: existing.id,
      });

      return c.json({ trackId: 'pending', processing: true, contentSourceId: existing.id });
    }

    // Status is 'error' or 'expired' — re-process below
  }

  // The content source and its job are written together: content marked `processing` always has a job.
  const job = await db.transaction(async (tx) => {
    let contentSourceId = existing?.id;
    if (contentSourceId) {
      const restarted = await tx
        .update(schema.contentSources)
        .set({ status: 'processing' })
        .where(
          and(
            eq(schema.contentSources.id, contentSourceId),
            inArray(schema.contentSources.status, ['error', 'expired']),
          ),
        )
        .returning({ id: schema.contentSources.id });
      // Someone else asked for it a moment ago.
      if (restarted.length === 0) return null;
    } else {
      contentSourceId = crypto.randomUUID();
      await tx.insert(schema.contentSources).values({
        id: contentSourceId,
        workspaceId,
        normalizedUrl,
        sourceType,
        sourceId: sourceId ?? '',
        originalUrl: url,
        title: 'Processing...',
        importedBy: auth.userId,
        r2KeyPrefix: `content/${contentSourceId}`,
        status: 'processing',
      });
    }
    const payload: JobPayloads['import'] = { url, contentSourceId };
    return enqueueJob(tx, { kind: 'import', payload, workspaceId, userId: auth.userId });
  });

  if (!job) return c.json({ trackId: 'pending', processing: true, contentSourceId: existing?.id });
  return c.json({ jobId: job.id });
});
