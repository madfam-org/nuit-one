import { and, eq } from 'drizzle-orm';
import type { Database } from './index.js';
import { contentSources, projects, stems, tracks } from './schema/index.js';

/**
 * Ownership checks shared by the API and the web app.
 *
 * Every helper answers «this row, if it belongs to the caller», and null otherwise, so a route
 * can give the same 404 for a row that does not exist and for one that is somebody else's.
 */
export interface Caller {
  userId?: string | null;
  /** The workspace the caller's session is scoped to. */
  workspaceId?: string | null;
}

export type Track = typeof tracks.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Stem = typeof stems.$inferSelect;
export type ContentSource = typeof contentSources.$inferSelect;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids arrive from URLs and bodies; Postgres raises on a malformed uuid, so filter them first. */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** The project, if it is in the caller's workspace. */
export async function findOwnProject(db: Database, projectId: unknown, caller: Caller): Promise<Project | null> {
  if (!isUuid(projectId) || !isUuid(caller.workspaceId)) return null;
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), eq(projects.workspaceId, caller.workspaceId)),
  });
  return project ?? null;
}

/**
 * The track, if it is the caller's own or sits in a project of the caller's workspace, with the
 * workspace it belongs to.
 */
export async function findOwnTrack(
  db: Database,
  trackId: unknown,
  caller: Caller,
): Promise<(Track & { workspaceId: string }) | null> {
  if (!isUuid(trackId)) return null;
  const [row] = await db
    .select({ track: tracks, workspaceId: projects.workspaceId })
    .from(tracks)
    .innerJoin(projects, eq(tracks.projectId, projects.id))
    .where(eq(tracks.id, trackId))
    .limit(1);
  if (!row) return null;
  const own = !!caller.userId && row.track.userId === caller.userId;
  const inWorkspace = !!caller.workspaceId && row.workspaceId === caller.workspaceId;
  return own || inWorkspace ? { ...row.track, workspaceId: row.workspaceId } : null;
}

/** The content source, if it is in the caller's workspace or one of the caller's own tracks plays it. */
export async function findOwnContentSource(
  db: Database,
  contentSourceId: unknown,
  caller: Caller,
): Promise<ContentSource | null> {
  if (!isUuid(contentSourceId)) return null;
  const source = await db.query.contentSources.findFirst({ where: eq(contentSources.id, contentSourceId) });
  if (!source) return null;
  if (caller.workspaceId && source.workspaceId === caller.workspaceId) return source;
  if (!isUuid(caller.userId)) return null;
  const ownTrack = await db.query.tracks.findFirst({
    where: and(eq(tracks.contentSourceId, source.id), eq(tracks.userId, caller.userId)),
  });
  return ownTrack ? source : null;
}

/** A stem of this track: its own, or one of the imported content the track plays. */
export async function findTrackStem(db: Database, track: Track, stemId: unknown): Promise<Stem | null> {
  if (!isUuid(stemId)) return null;
  const stem = await db.query.stems.findFirst({ where: eq(stems.id, stemId) });
  if (!stem) return null;
  const ofContent = !!track.contentSourceId && stem.contentSourceId === track.contentSourceId;
  return stem.trackId === track.id || ofContent ? stem : null;
}

/** The owner a storage key names: `tracks/<track id>/…` or `content/<content source id>/…`. */
export function parseStorageKey(key: string): { area: 'tracks' | 'content'; id: string } | null {
  const [area, id, ...rest] = key.split('/');
  if (area !== 'tracks' && area !== 'content') return null;
  if (!isUuid(id) || rest.length === 0) return null;
  if (rest.some((segment) => segment === '' || segment === '.' || segment === '..' || segment.includes('\0'))) {
    return null;
  }
  return { area, id };
}

/** Whether a stored object (audio, stem, transcription) belongs to the caller. */
export async function ownsStorageKey(db: Database, key: string, caller: Caller): Promise<boolean> {
  const parsed = parseStorageKey(key);
  if (!parsed) return false;
  const owner =
    parsed.area === 'tracks'
      ? await findOwnTrack(db, parsed.id, caller)
      : await findOwnContentSource(db, parsed.id, caller);
  return owner !== null;
}
