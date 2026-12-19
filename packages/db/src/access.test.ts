import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  canReadStorageKey,
  findOwnProject,
  findTrackStem,
  findUserTrack,
  findWorkspaceTrack,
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
  it('tells the uploader of a track from the workspace it is in', async () => {
    const { mate, elsewhere, anonymous } = callers();
    const answers = async (find: typeof findUserTrack) =>
      Promise.all(
        [owner, mate, elsewhere, stranger, anonymous].map(async (who) => (await find(db, owner.trackId, who)) !== null),
      );
    //                                            owner, mate, elsewhere, stranger, anonymous
    expect(await answers(findUserTrack)).toEqual([true, false, true, false, false]);
    expect(await answers(findWorkspaceTrack)).toEqual([true, true, false, false, false]);
    expect(await findUserTrack(db, owner.trackId, owner)).toMatchObject({ workspaceId: owner.workspaceId });
    expect(await findUserTrack(db, 'not-a-uuid', owner)).toBeNull();
  });

  it('gives a project to its workspace only', async () => {
    const { mate, elsewhere, anonymous } = callers();
    expect(await findOwnProject(db, owner.projectId, mate)).not.toBeNull();
    for (const caller of [elsewhere, stranger, anonymous]) {
      expect(await findOwnProject(db, owner.projectId, caller)).toBeNull();
    }
  });

  it('matches a stem with its track or the content the track plays', async () => {
    const track = await findUserTrack(db, owner.trackId, owner);
    if (!track) throw new Error('missing');
    expect(await findTrackStem(db, track, owner.stemId)).not.toBeNull();
    expect(await findTrackStem(db, track, stranger.stemId)).toBeNull();
  });

  it('lets whoever added a track read all of it, and their workspace its stems and guitar part', async () => {
    const { mate, elsewhere, anonymous } = callers();
    for (const owned of [`tracks/${owner.trackId}`, `content/${contentId}`]) {
      for (const file of ['stems/bass.wav', 'guitar/performance.json', 'original/Étude #1.wav']) {
        const key = `${owned}/${file}`;
        for (const who of [owner, elsewhere]) expect(await canReadStorageKey(db, key, who)).toBe(true);
        for (const who of [stranger, anonymous]) expect(await canReadStorageKey(db, key, who)).toBe(false);
        expect(await canReadStorageKey(db, key, mate)).toBe(!file.startsWith('original/'));
      }
    }
  });
});

describe('parseStorageKey', () => {
  const id = '00000000-0000-4000-8000-000000000001';

  it('reads the owner', () => {
    expect(parseStorageKey(`tracks/${id}/stems/bass.wav`)).toEqual({ area: 'tracks', id, folder: 'stems' });
  });

  it.each([
    `tracks/${id}`,
    `tracks/${id}/`,
    `tracks/${id}/original`,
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
