import { and, eq } from 'drizzle-orm';
import type { Queryable } from './index.js';
import { contentSources, projects, stems, tracks } from './schema/index.js';

/**
 * Ownership checks shared by the API and the web app.
 *
 * Every helper answers «this row, if the caller may have it», and null otherwise, so a route can
 * give the same 404 for a row that does not exist and for one that is somebody else's. A route picks
 * the rule by name: the person who uploaded the track, or the workspace the track is in.
 */
export interface Caller {
  userId?: string | null;
  /** The workspace the caller's session is scoped to. */
  workspaceId?: string | null;
}

export type Track = typeof tracks.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Stem = typeof stems.$inferSelect;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids arrive from URLs and bodies; Postgres raises on a malformed uuid, so filter them first. */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** The project, if it is in the caller's workspace. */
export async function findOwnProject(db: Queryable, projectId: unknown, caller: Caller): Promise<Project | null> {
  if (!isUuid(projectId) || !isUuid(caller.workspaceId)) return null;
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), eq(projects.workspaceId, caller.workspaceId)),
  });
  return project ?? null;
}

/** A track with the workspace it is in. */
export type LocatedTrack = Track & { workspaceId: string };

async function findTrack(db: Queryable, trackId: unknown): Promise<LocatedTrack | null> {
  if (!isUuid(trackId)) return null;
  const [row] = await db
    .select({ track: tracks, workspaceId: projects.workspaceId })
    .from(tracks)
    .innerJoin(projects, eq(tracks.projectId, projects.id))
    .where(eq(tracks.id, trackId))
    .limit(1);
  return row ? { ...row.track, workspaceId: row.workspaceId } : null;
}

const isUploader = (track: Track, caller: Caller) => !!caller.userId && track.userId === caller.userId;
const isInWorkspace = (row: { workspaceId: string }, caller: Caller) =>
  !!caller.workspaceId && row.workspaceId === caller.workspaceId;

/** The track, if the caller uploaded or imported it. */
export async function findUserTrack(db: Queryable, trackId: unknown, caller: Caller): Promise<LocatedTrack | null> {
  const track = await findTrack(db, trackId);
  return track && isUploader(track, caller) ? track : null;
}

/** The track, if it is in the workspace the caller's session is scoped to. */
export async function findWorkspaceTrack(
  db: Queryable,
  trackId: unknown,
  caller: Caller,
): Promise<LocatedTrack | null> {
  const track = await findTrack(db, trackId);
  return track && isInWorkspace(track, caller) ? track : null;
}

/** A stem of this track: its own, or one of the imported content the track plays. */
export async function findTrackStem(db: Queryable, track: Track, stemId: unknown): Promise<Stem | null> {
  if (!isUuid(stemId)) return null;
  const stem = await db.query.stems.findFirst({ where: eq(stems.id, stemId) });
  if (!stem) return null;
  const ofContent = !!track.contentSourceId && stem.contentSourceId === track.contentSourceId;
  return stem.trackId === track.id || ofContent ? stem : null;
}

/** What a storage key names: `tracks/<track id>/<folder>/…` or `content/<content source id>/<folder>/…`. */
export function parseStorageKey(key: string): { area: 'tracks' | 'content'; id: string; folder: string } | null {
  const [area, id, ...rest] = key.split('/');
  if (area !== 'tracks' && area !== 'content') return null;
  const [folder] = rest;
  if (!isUuid(id) || folder === undefined || rest.length < 2) return null;
  if (rest.some((segment) => segment === '' || segment === '.' || segment === '..' || segment.includes('\0'))) {
    return null;
  }
  return { area, id, folder };
}

/** What a workspace shares of its tracks: the studio plays the stems, guitar intake is open to it. */
const SHARED_FOLDERS = new Set(['stems', 'guitar']);

/**
 * Whether the caller may hear or read a stored object: anything of a track they added or of imported
 * content such a track plays, and the shared folders of what is in their workspace.
 */
export async function canReadStorageKey(db: Queryable, key: string, caller: Caller): Promise<boolean> {
  const parsed = parseStorageKey(key);
  if (!parsed) return false;
  const shared = SHARED_FOLDERS.has(parsed.folder);
  if (parsed.area === 'tracks') {
    const track = await findTrack(db, parsed.id);
    return track !== null && (isUploader(track, caller) || (shared && isInWorkspace(track, caller)));
  }
  const source = await db.query.contentSources.findFirst({ where: eq(contentSources.id, parsed.id) });
  if (!source) return false;
  if (shared && isInWorkspace(source, caller)) return true;
  if (!isUuid(caller.userId)) return false;
  const ownTrack = await db.query.tracks.findFirst({
    where: and(eq(tracks.contentSourceId, source.id), eq(tracks.userId, caller.userId)),
  });
  return ownTrack !== undefined;
}
