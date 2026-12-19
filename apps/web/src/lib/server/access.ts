import { findOwnProject, findOwnTrack, ownsStorageKey, type Project, type Track } from '@nuit-one/db';
import { error } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';

/**
 * Ownership checks for page loads, form actions and API routes. Each answers 404 when the thing is
 * not the caller's, the same answer as for one that does not exist.
 */
function caller(locals: App.Locals) {
  if (!locals.userId) throw error(401, 'Unauthorized');
  return { userId: locals.userId, workspaceId: locals.workspaceId };
}

/** The project, when it is in the caller's workspace. */
export async function requireProject(locals: App.Locals, projectId: unknown): Promise<Project> {
  const project = await findOwnProject(db, projectId, caller(locals));
  if (!project) throw error(404, 'Project not found');
  return project;
}

/** The track, when it is the caller's own or in their workspace. */
export async function requireTrack(locals: App.Locals, trackId: unknown): Promise<Track> {
  const track = await findOwnTrack(db, trackId, caller(locals));
  if (!track) throw error(404, 'Track not found');
  return track;
}

/** Refuses a storage key whose track or imported content is not the caller's. */
export async function requireStorageKey(locals: App.Locals, key: string): Promise<void> {
  if (!(await ownsStorageKey(db, key, caller(locals)))) throw error(404, 'Audio file not found');
}
