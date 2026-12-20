import { type Database, isUuid, schema } from '@nuit-one/db';
import { createTestDb } from '@nuit-one/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEMO_TRACKS } from '$lib/data/demo-tracks.js';
import { seedDemoTracks } from './demo-seed.js';

let db: Database;
let close: () => Promise<void>;
let person: string;
let workspace: string;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
}, 60_000);
afterAll(() => close());
beforeEach(() => {
  person = crypto.randomUUID();
  workspace = crypto.randomUUID();
});

const songsOf = (userId: string) => db.query.tracks.findMany({ where: eq(schema.tracks.userId, userId) });

describe('seedDemoTracks', () => {
  it('gives a person ready songs with their notes, in a project of their workspace', async () => {
    const first = await seedDemoTracks(db, person, workspace);
    expect(isUuid(first)).toBe(true);
    const songs = await songsOf(person);
    expect(songs.map((song) => song.title).sort()).toEqual(DEMO_TRACKS.map((song) => song.title).sort());
    expect(songs.find((song) => song.id === first)).toMatchObject({ title: DEMO_TRACKS[0]?.title, status: 'ready' });
    const project = await db.query.projects.findFirst({
      where: eq(schema.projects.id, songs[0]?.projectId as string),
    });
    expect(project).toMatchObject({ workspaceId: workspace, createdBy: person });
    const stems = await db.query.stems.findMany({ where: eq(schema.stems.trackId, first) });
    expect(stems.map((stem) => stem.stemType).sort()).toEqual(['bass', 'drums', 'other', 'vocals']);
    expect(stems.every((stem) => Array.isArray(stem.midiData) && stem.midiData.length > 0)).toBe(true);
  });

  it('finds the same songs when asked again, or twice at once', async () => {
    const answers = await Promise.all([1, 2, 3].map(() => seedDemoTracks(db, person, workspace)));
    expect(new Set([...answers, await seedDemoTracks(db, person, workspace)]).size).toBe(1);
    expect(await songsOf(person)).toHaveLength(DEMO_TRACKS.length);
    const stems = await db.query.stems.findMany({ where: eq(schema.stems.createdBy, person) });
    expect(stems).toHaveLength(DEMO_TRACKS.length * 4);
  });

  it('shares nothing between two people of a workspace, or two workspaces of a person', async () => {
    const mate = crypto.randomUUID();
    const ids = [
      await seedDemoTracks(db, person, workspace),
      await seedDemoTracks(db, mate, workspace),
      await seedDemoTracks(db, person, crypto.randomUUID()),
    ];
    expect(new Set(ids).size).toBe(3);
    expect(await songsOf(mate)).toHaveLength(DEMO_TRACKS.length);
  });

  it('brings back a song that was deleted', async () => {
    const first = await seedDemoTracks(db, person, workspace);
    await db.delete(schema.tracks).where(eq(schema.tracks.id, first));
    expect(await seedDemoTracks(db, person, workspace)).toBe(first);
    expect(await db.query.stems.findMany({ where: eq(schema.stems.trackId, first) })).toHaveLength(4);
  });
});
