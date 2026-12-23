import { schema } from '@nuit-one/db';
import { error } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { requireUserTrack } from '$lib/server/access.js';
import { db } from '$lib/server/db.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
  const track = await requireUserTrack(locals, params.id);
  if (track.status !== 'ready') throw error(400, 'Track is not ready for playback');

  // Load project for tempo/time sig
  const project = await db.query.projects.findFirst({
    where: eq(schema.projects.id, track.projectId),
  });

  // Get stems for this track
  const trackStems = await db.select().from(schema.stems).where(eq(schema.stems.trackId, track.id));

  // Build proxy URLs for each stem
  const stemUrls: Record<string, string> = {};
  const stemsData: Array<{
    id: string;
    stemType: string;
    r2Key: string;
    hasMidiData: boolean;
  }> = [];

  for (const stem of trackStems) {
    const name = stem.stemType ?? 'unknown';
    stemUrls[name] = `/api/audio/${stem.r2Key}`;
    stemsData.push({
      id: stem.id,
      stemType: stem.stemType,
      r2Key: stem.r2Key,
      hasMidiData: stem.midiData != null,
    });
  }

  return {
    track: {
      id: track.id,
      title: track.title,
      status: track.status,
      /** Guitar karaoke listens to the whole recording, which a demo track does not have. */
      hasRecording: track.r2Key !== null,
      tempoBpm: project?.tempoBpm ?? 120,
      timeSignature: project?.timeSignature ?? '4/4',
    },
    stemUrls,
    stems: stemsData,
  };
};
