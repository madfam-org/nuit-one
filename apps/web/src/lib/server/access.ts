import {
  canReadStorageKey,
  findOwnProject,
  findUserTrack,
  findWorkspaceTrack,
  type Project,
  parseStorageKey,
  type Track,
} from '@nuit-one/db';
import { error } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';

/**
 * Ownership checks for page loads, form actions and API routes. Each answers 404 when the caller may
 * not have the thing, the same answer as for one that does not exist.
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

/** The track, when the caller uploaded or imported it. */
export async function requireUserTrack(locals: App.Locals, trackId: unknown): Promise<Track> {
  const track = await findUserTrack(db, trackId, caller(locals));
  if (!track) throw error(404, 'Track not found');
  return track;
}

/** The track, when it is in the caller's workspace. */
export async function requireWorkspaceTrack(locals: App.Locals, trackId: unknown): Promise<Track> {
  const track = await findWorkspaceTrack(db, trackId, caller(locals));
  if (!track) throw error(404, 'Track not found');
  return track;
}

/** Refuses to read a stored object that is not the caller's, nor their workspace's. */
export async function requireReadableKey(locals: App.Locals, key: string): Promise<void> {
  if (!(await canReadStorageKey(db, key, caller(locals)))) throw error(404, 'Audio file not found');
}

/** Refuses to write anywhere but under a track of the caller's. */
export async function requireWritableKey(locals: App.Locals, key: string): Promise<void> {
  const parsed = parseStorageKey(key);
  if (parsed?.area !== 'tracks') throw error(404, 'Track not found');
  await requireUserTrack(locals, parsed.id);
}
