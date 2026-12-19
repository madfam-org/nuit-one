import { schema } from '@nuit-one/db';
import { error, json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { requireUserTrack } from '$lib/server/access.js';
import { db } from '$lib/server/db.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
  if (!locals.userId) throw error(401, 'Unauthorized');

  const { trackId } = (await request.json()) as { trackId: string };
  if (!trackId) throw error(400, 'Missing trackId');

  const track = await requireUserTrack(locals, trackId);
  if (track.status !== 'pending_upload') {
    throw error(400, `Track is not pending upload (status: ${track.status})`);
  }

  await db.update(schema.tracks).set({ status: 'uploaded' }).where(eq(schema.tracks.id, trackId));

  return json({ success: true, trackId });
};
