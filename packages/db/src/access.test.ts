import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  findOwnContentSource,
  findOwnProject,
  findOwnTrack,
  findTrackStem,
  ownsStorageKey,
  parseStorageKey,
} from './access.js';
import { type Database, schema } from './index.js';
import { createTestDb, seedTenant, type Tenant } from './testing.js';

let db: Database;
let close: () => Promise<void>;
let owner: Tenant;
let stranger: Tenant;
let contentId: string;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  stranger = await seedTenant(db);
  contentId = crypto.randomUUID();
  owner = await seedTenant(db, { contentSourceId: contentId });
  await db.insert(schema.contentSources).values({
    id: contentId,
    workspaceId: owner.workspaceId,
    normalizedUrl: 'example.com/etude',
    sourceType: 'example',
    originalUrl: 'https://example.com/etude',
    title: 'Original étude',
    r2KeyPrefix: `content/${contentId}`,
    importedBy: owner.userId,
  });
});
afterAll(() => close());

const callers = () => ({
  owner,
  mate: { userId: crypto.randomUUID(), workspaceId: owner.workspaceId },
  elsewhere: { userId: owner.userId, workspaceId: stranger.workspaceId },
  stranger,
  anonymous: {},
});

describe('ownership', () => {
  it('gives a track to its uploader and their workspace only', async () => {
    const { mate, elsewhere, anonymous } = callers();
    expect(await findOwnTrack(db, owner.trackId, owner)).toMatchObject({ workspaceId: owner.workspaceId });
    expect(await findOwnTrack(db, owner.trackId, mate)).not.toBeNull();
    expect(await findOwnTrack(db, owner.trackId, elsewhere)).not.toBeNull();
    expect(await findOwnTrack(db, owner.trackId, stranger)).toBeNull();
    expect(await findOwnTrack(db, owner.trackId, anonymous)).toBeNull();
    expect(await findOwnTrack(db, 'not-a-uuid', owner)).toBeNull();
  });

  it('gives a project to its workspace only', async () => {
    const { mate, elsewhere, anonymous } = callers();
    expect(await findOwnProject(db, owner.projectId, mate)).not.toBeNull();
    for (const caller of [elsewhere, stranger, anonymous]) {
      expect(await findOwnProject(db, owner.projectId, caller)).toBeNull();
    }
  });

  it('gives imported content to its workspace and to whoever has a track that plays it', async () => {
    const { mate, elsewhere, anonymous } = callers();
    for (const caller of [owner, mate, elsewhere]) {
      expect(await findOwnContentSource(db, contentId, caller)).not.toBeNull();
    }
    for (const caller of [stranger, anonymous]) {
      expect(await findOwnContentSource(db, contentId, caller)).toBeNull();
    }
  });

  it('matches a stem with its track or the content the track plays', async () => {
    const track = await findOwnTrack(db, owner.trackId, owner);
    if (!track) throw new Error('missing');
    expect(await findTrackStem(db, track, owner.stemId)).not.toBeNull();
    expect(await findTrackStem(db, track, stranger.stemId)).toBeNull();
  });

  it('decides a storage key by the track or content it names', async () => {
    const keys = [`tracks/${owner.trackId}/stems/bass.wav`, `content/${contentId}/original/Étude #1.wav`];
    for (const key of keys) {
      expect(await ownsStorageKey(db, key, owner)).toBe(true);
      expect(await ownsStorageKey(db, key, stranger)).toBe(false);
    }
  });
});

describe('parseStorageKey', () => {
  const id = '00000000-0000-4000-8000-000000000001';

  it('reads the owner', () => {
    expect(parseStorageKey(`tracks/${id}/stems/bass.wav`)).toEqual({ area: 'tracks', id });
  });

  it.each([
    `tracks/${id}`,
    `tracks/${id}/`,
    `tracks/${id}/../other/stems/bass.wav`,
    `tracks/${id}//bass.wav`,
    `tracks/${id}/a\0b.wav`,
    `demo/${id}/bass.wav`,
    `/tracks/${id}/bass.wav`,
    'tracks/not-a-uuid/bass.wav',
    '',
  ])('refuses %j', (key) => {
    expect(parseStorageKey(key)).toBeNull();
  });
});
