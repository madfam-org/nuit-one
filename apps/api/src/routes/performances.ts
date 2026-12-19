import { findTrackStem, findUserTrack, schema } from '@nuit-one/db';
import type { SavePerformanceRequest } from '@nuit-one/shared';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';

export const performanceRoutes = new Hono();

// POST /api/performances — Save a performance result
performanceRoutes.post('/', async (c) => {
  const auth = c.get('auth');
  const body = await c.req.json<SavePerformanceRequest>();

  if (!body.trackId) return c.json({ error: 'Missing trackId' }, 400);
  if (typeof body.totalScore !== 'number') return c.json({ error: 'Missing totalScore' }, 400);
  if (typeof body.accuracy !== 'number') return c.json({ error: 'Missing accuracy' }, 400);

  const db = c.get('db');
  const track = await findUserTrack(db, body.trackId, auth);
  if (!track) return c.json({ error: 'Track not found' }, 404);
  if (body.stemId && !(await findTrackStem(db, track, body.stemId))) return c.json({ error: 'Stem not found' }, 404);

  const totalNotes = (body.perfectCount ?? 0) + (body.greatCount ?? 0) + (body.goodCount ?? 0) + (body.missCount ?? 0);
  const scoreOverall = totalNotes > 0 ? (body.totalScore / (totalNotes * 400)) * 100 : 0;
  const timingRatio =
    totalNotes > 0
      ? (((body.perfectCount ?? 0) + (body.greatCount ?? 0) * 0.75 + (body.goodCount ?? 0) * 0.5) / totalNotes) * 100
      : 0;

  const [row] = await db
    .insert(schema.performances)
    .values({
      trackId: track.id,
      userId: auth.userId,
      stemId: body.stemId ?? null,
      scorePitch: body.accuracy,
      scoreOverall: Math.min(scoreOverall, 100),
      scoreTiming: Math.min(timingRatio, 100),
      scoreDynamics: body.dynamicsScore ?? null,
      midiData: {
        totalScore: body.totalScore,
        maxCombo: body.maxCombo,
        perfectCount: body.perfectCount,
        greatCount: body.greatCount,
        goodCount: body.goodCount,
        missCount: body.missCount,
        accuracy: body.accuracy,
      },
    })
    .returning({ id: schema.performances.id });

  return c.json({ id: row?.id }, 201);
});

// GET /api/performances/:trackId — Get all performances for a track
performanceRoutes.get('/:trackId', async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const track = await findUserTrack(db, c.req.param('trackId'), auth);
  if (!track) return c.json({ error: 'Track not found' }, 404);

  const rows = await db
    .select()
    .from(schema.performances)
    .where(and(eq(schema.performances.trackId, track.id), eq(schema.performances.userId, auth.userId)))
    .orderBy(desc(schema.performances.createdAt));

  return c.json(rows);
});
