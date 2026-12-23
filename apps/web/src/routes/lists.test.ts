import { type Database, schema } from '@nuit-one/db';
import { createTestDb, seedTenant, type Tenant } from '@nuit-one/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The lists count and look up rows of another table per row. A reference that loses its table name
// compares the inner table with itself: every project said "0 tracks" and the setlist offered nothing.

const state = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('$env/dynamic/private', () => ({ env: {} }));
vi.mock('$lib/server/db.js', () => ({
  get db() {
    return state.db;
  },
}));

let db: Database;
let close: () => Promise<void>;
let owner: Tenant;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  state.db = db;
}, 60_000);
afterAll(() => close());
beforeEach(async () => {
  owner = await seedTenant(db, { status: 'ready' });
});

async function load<T>(module: Promise<unknown>): Promise<T> {
  const { load } = (await module) as { load: (event: unknown) => Promise<T> };
  return load({ locals: { userId: owner.userId, workspaceId: owner.workspaceId, roles: [] } });
}

interface Listed {
  projects: { id: string; trackCount: number }[];
  tracks: { id: string; hasNotes?: boolean }[];
  availableTracks: { id: string }[];
}

/** Notes on a stem are what makes its track playable. */
const addNotes = () =>
  db
    .update(schema.stems)
    .set({ midiData: [{ startTime: 0, duration: 1, pitch: 40, velocity: 1 }] })
    .where(eq(schema.stems.id, owner.stemId));

describe('lists that look into another table', () => {
  it.each([
    ['projects', () => import('./(app)/projects/+page.server.js')],
    ['library', () => import('./(app)/library/+page.server.js')],
  ])('%s: a project counts its own tracks', async (_name, module) => {
    const { projects } = await load<Listed>(module());
    expect(projects.find((p) => p.id === owner.projectId)?.trackCount).toBe(1);
  });

  it('library: a track has notes only when one of its stems does', async () => {
    const hasNotes = async () => {
      const { tracks } = await load<Listed>(import('./(app)/library/+page.server.js'));
      return tracks.find((t) => t.id === owner.trackId)?.hasNotes;
    };
    expect(await hasNotes()).toBe(false);
    await addNotes();
    expect(await hasNotes()).toBe(true);
  });

  it('setlist: only a playable track is offered', async () => {
    const offered = async () => {
      const { availableTracks } = await load<Listed>(import('./(app)/setlist/+page.server.js'));
      return availableTracks.map((t) => t.id);
    };
    expect(await offered()).toEqual([]);
    await addNotes();
    expect(await offered()).toEqual([owner.trackId]);
  });
});
