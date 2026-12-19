import { schema } from '@nuit-one/db';
import { error, json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { requireUserTrack } from '$lib/server/access.js';
import { db } from '$lib/server/db.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, locals }) => {
  const trackId = url.searchParams.get('trackId');
  if (!trackId) throw error(400, 'Missing trackId');
  const track = await requireUserTrack(locals, trackId);

  const analysis = await db.query.trackAnalysis.findFirst({
    where: eq(schema.trackAnalysis.trackId, track.id),
  });

  if (!analysis) {
    return json({ analysis: null });
  }

  return json({
    analysis: {
      id: analysis.id,
      trackId: analysis.trackId,
      key: analysis.key,
      bpmDetected: analysis.bpmDetected,
      chords: analysis.chords,
      difficultyTier: analysis.difficultyTier,
      analysisVersion: analysis.analysisVersion,
      createdAt: analysis.createdAt?.toISOString() ?? '',
    },
  });
};

export const POST: RequestHandler = async ({ request, locals }) => {
  if (!locals.userId) throw error(401, 'Unauthorized');

  const body = await request.json();
  if (!body.trackId) throw error(400, 'Missing trackId');

  const track = await requireUserTrack(locals, body.trackId);

  // Upsert analysis
  const existing = await db.query.trackAnalysis.findFirst({
    where: eq(schema.trackAnalysis.trackId, track.id),
  });

  if (existing) {
    await db
      .update(schema.trackAnalysis)
      .set({
        key: body.key ?? null,
        bpmDetected: body.bpmDetected ?? null,
        chords: body.chords ?? null,
        difficultyTier: body.difficultyTier ?? null,
        analysisVersion: body.analysisVersion ?? 'client-v1',
      })
      .where(eq(schema.trackAnalysis.id, existing.id));

    return json({ id: existing.id });
  } else {
    const [inserted] = await db
      .insert(schema.trackAnalysis)
      .values({
        trackId: track.id,
        key: body.key ?? null,
        bpmDetected: body.bpmDetected ?? null,
        chords: body.chords ?? null,
        difficultyTier: body.difficultyTier ?? null,
        analysisVersion: body.analysisVersion ?? 'client-v1',
      })
      .returning();

    return json({ id: inserted?.id }, { status: 201 });
  }
};
