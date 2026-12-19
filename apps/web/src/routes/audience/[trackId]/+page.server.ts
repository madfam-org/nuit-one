import { schema } from '@nuit-one/db';
import type { NoteEvent } from '@nuit-one/shared';
import { eq } from 'drizzle-orm';
import { requireUserTrack } from '$lib/server/access.js';
import { db } from '$lib/server/db.js';
import type { PageServerLoad } from './$types';

function validateNotes(data: unknown): NoteEvent[] {
  if (!Array.isArray(data)) return [];
  return data.filter(
    (n): n is NoteEvent =>
      typeof n === 'object' &&
      n !== null &&
      typeof n.startTime === 'number' &&
      typeof n.duration === 'number' &&
      typeof n.pitch === 'number' &&
      typeof n.velocity === 'number',
  );
}

export const load: PageServerLoad = async ({ params, locals }) => {
  const track = await requireUserTrack(locals, params.trackId);

  const trackStems = await db.select().from(schema.stems).where(eq(schema.stems.trackId, track.id));

  const stemsWithNotes: Record<string, { notes: NoteEvent[] }> = {};

  for (const stem of trackStems) {
    const name = stem.stemType ?? 'unknown';
    const notes = validateNotes(stem.midiData);
    if (notes.length > 0) {
      stemsWithNotes[name] = { notes };
    }
  }

  return {
    track: { id: track.id, title: track.title },
    stemsWithNotes,
  };
};
