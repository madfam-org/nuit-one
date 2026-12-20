import { createHash } from 'node:crypto';
import { type Database, schema } from '@nuit-one/db';
import { DEMO_TRACKS } from '$lib/data/demo-tracks.js';

/**
 * The id of one person's copy of something in the demo. Always the same for that person in that
 * workspace, so asking twice, or twice at once, finds the rows instead of adding more.
 */
function demoId(userId: string, workspaceId: string, name: string): string {
  const hex = createHash('sha256').update(`nuit-one demo/${workspaceId}/${userId}/${name}`).digest('hex');
  // RFC 9562 version 8: a UUID whose content is the application's own.
  const variant = ((Number.parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

/** Gives the person their own copy of the demo songs, or what is missing of it. Answers the first one's id. */
export async function seedDemoTracks(db: Database, userId: string, workspaceId: string): Promise<string> {
  const projectId = demoId(userId, workspaceId, 'project');
  const trackIds = DEMO_TRACKS.map((song) => demoId(userId, workspaceId, song.slug));

  await db.transaction(async (tx) => {
    await tx
      .insert(schema.projects)
      .values({ id: projectId, workspaceId, name: 'Demo Songs', createdBy: userId })
      .onConflictDoNothing();

    for (const [index, song] of DEMO_TRACKS.entries()) {
      const trackId = trackIds[index] as string;
      const created = await tx
        .insert(schema.tracks)
        .values({ id: trackId, projectId, userId, title: song.title, instrument: 'full_mix', status: 'ready' })
        .onConflictDoNothing()
        .returning({ id: schema.tracks.id });
      if (created.length === 0) continue;
      await tx.insert(schema.stems).values(
        song.stems.map((stem) => ({
          trackId,
          stemType: stem.stemType,
          r2Key: stem.r2Key,
          durationSeconds: song.seconds,
          source: 'upload' as const,
          midiData: stem.notes,
          createdBy: userId,
        })),
      );
    }
  });

  return trackIds[0] as string;
}
