import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { type Database, schema } from '@nuit-one/db';
import { createTestDb, seedTenant, type Tenant } from '@nuit-one/db/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The whole path of a job with the real queue, worker, storage and subprocesses. Only the media
// programs are replaced, by small scripts that honour the same command lines.

let root: string;
let db: Database;
let close: () => Promise<void>;
let owner: Tenant;
let queue: typeof import('./queue.js');
let runJobs: () => Promise<void>;

const DEMUCS = `#!/bin/sh
# demucs -n htdemucs -o OUT INPUT
[ -f "$(dirname "$0")/../fail-demucs" ] && { echo "out of memory" >&2; exit 1; }
dir="$4/htdemucs/input"; mkdir -p "$dir"
printf ' 50%%|#####     |\\r100%%|##########|\\n' >&2
for stem in vocals drums bass other; do cp "$5" "$dir/$stem.wav"; done`;
const BASIC_PITCH = `#!/bin/sh
[ -f "$(dirname "$0")/../fail-basic-pitch" ] && exit 1
# basic-pitch --save-note-events OUT INPUT
printf 'start_time_s,end_time_s,pitch_midi,velocity,pitch_bend\\n0.5,1.0,40,90\\n' > "$2/input_basic_pitch.csv"`;
const YT_DLP = `#!/bin/sh
touch "$(dirname "$0")/../yt-dlp-ran"
case "$1" in
--dump-json) echo '{"title":"Original étude","id":"abc","extractor":"example","duration":2}';;
*) while [ "$1" != "-o" ]; do shift; done; printf 'RIFF' > "$(dirname "$2")/audio.wav";;
esac`;
const TRANSCRIBE = `#!/bin/sh
# nuit-transcribe --out OUT … SOURCE
for source; do :; done; echo "$source" > "$(dirname "$0")/../transcribed"
echo '{"stage":"notes","progress":0.5}'
echo '{"schema":"nuit.guitar-performance/1"}' > "$2/performance.json"`;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'nuit-handlers-'));
  await mkdir(join(root, 'bin'));
  await mkdir(join(root, 'tmp'));
  const programs = { demucs: DEMUCS, 'basic-pitch': BASIC_PITCH, 'yt-dlp': YT_DLP, 'nuit-transcribe': TRANSCRIBE };
  for (const [name, script] of Object.entries(programs)) {
    await writeFile(join(root, 'bin', name), script);
    await chmod(join(root, 'bin', name), 0o755);
  }
  vi.stubEnv('PATH', [join(root, 'bin'), process.env.PATH].join(delimiter));
  vi.stubEnv('TMPDIR', join(root, 'tmp'));
  vi.stubEnv('STORAGE_MODE', 'local');
  vi.stubEnv('LOCAL_STORAGE_PATH', join(root, 'storage'));

  ({ db, close } = await createTestDb());
  // After the environment is set: the storage module reads it when it loads.
  const { jobHandlers } = await import('./handlers.js');
  const { Worker } = await import('./worker.js');
  queue = await import('./queue.js');
  const worker = new Worker({ db, handlers: jobHandlers, workerId: 'test' });
  runJobs = async () => {
    while (await worker.runOnce());
  };
});
afterAll(async () => {
  await close();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});
beforeEach(async () => {
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  for (const flag of ['fail-demucs', 'fail-basic-pitch', 'yt-dlp-ran', 'transcribed'])
    await rm(join(root, flag), { force: true });
  owner = await seedTenant(db, { status: 'processing' });
  await store(`tracks/${owner.trackId}/original/etude.wav`, silentWav());
  await store(`tracks/${owner.trackId}/stems/bass.wav`, silentWav());
});

async function store(key: string, data: Buffer) {
  const path = join(root, 'storage', key);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}

/** Three seconds of 16-bit mono silence. */
function silentWav(): Buffer {
  const header = Buffer.alloc(44);
  const size = 3 * 8000 * 2;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + size, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(16000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(size, 40);
  return Buffer.concat([header, Buffer.alloc(size)]);
}

const enqueue = (input: Pick<Parameters<typeof queue.enqueueJob>[1], 'kind' | 'payload' | 'trackId'>) =>
  queue.enqueueJob(db, { workspaceId: owner.workspaceId, userId: owner.userId, ...input });
const readJob = (id: string) => db.query.jobs.findFirst({ where: eq(schema.jobs.id, id) });
const readTrack = (id: string) => db.query.tracks.findFirst({ where: eq(schema.tracks.id, id) });

describe('split', () => {
  const split = () =>
    enqueue({
      kind: 'split',
      trackId: owner.trackId,
      payload: { trackId: owner.trackId, r2Key: `tracks/${owner.trackId}/original/etude.wav` },
    });

  // The tests of this file share one database: only this test's track counts.
  const stems = () =>
    db.query.stems.findMany({
      where: and(eq(schema.stems.trackId, owner.trackId), eq(schema.stems.source, 'demucs')),
    });

  it('stores four stems with their notes and marks the track ready', async () => {
    const job = await split();
    await runJobs();
    expect(await readJob(job.id)).toMatchObject({ state: 'complete', progress: 100 });
    expect((await readTrack(owner.trackId))?.status).toBe('ready');
    const stored = await stems();
    expect(stored.map((stem) => stem.stemType).sort()).toEqual(['bass', 'drums', 'other', 'vocals']);
    for (const stem of stored) {
      expect(stem).toMatchObject({
        trackId: owner.trackId,
        r2Key: `tracks/${owner.trackId}/stems/${stem.stemType}.wav`,
        // Every stem is transcribed, not only the bass: this is what the play-along view reads.
        midiData: [{ startTime: 0.5, duration: 0.5, pitch: 40, velocity: 90 }],
      });
      await readFile(join(root, 'storage', stem.r2Key));
    }
    // Nothing is left on the scratch volume.
    expect(await readdir(join(root, 'tmp'))).toEqual([]);
  });

  it('marks the track failed when separation fails', async () => {
    await writeFile(join(root, 'fail-demucs'), '');
    const job = await split();
    await runJobs();
    // The person is told it failed; the tool's own words go to the log.
    expect(await readJob(job.id)).toMatchObject({ state: 'error', error: 'Processing failed' });
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('failed'),
      expect.objectContaining({ message: 'demucs exited with code 1: out of memory' }),
    );
    expect((await readTrack(owner.trackId))?.status).toBe('error');
    expect(await readdir(join(root, 'tmp'))).toEqual([]);
  });

  it('finishes without notes when a stem cannot be transcribed, but tries again after an outage', async () => {
    await writeFile(join(root, 'fail-basic-pitch'), '');
    await split();
    await runJobs();
    expect((await readTrack(owner.trackId))?.status).toBe('ready');
    const stored = await stems();
    expect(stored).toHaveLength(4);
    expect(stored.every((stem) => stem.midiData === null)).toBe(true);

    const storage = await import('../storage.js');
    const outage = Object.assign(new Error('connection reset'), { code: 'ECONNRESET' });
    const { downloadFile } = storage;
    const download = vi
      .spyOn(storage, 'downloadFile')
      .mockImplementationOnce(downloadFile) // the separation's input
      .mockRejectedValueOnce(outage); // the first stem
    await db.update(schema.tracks).set({ status: 'processing' }).where(eq(schema.tracks.id, owner.trackId));
    const job = await split();
    await runJobs();
    download.mockRestore();
    // Not ready with no notes, and not failed: the claim runs out and the job is taken up again.
    expect(await readJob(job.id)).toMatchObject({ state: 'running', attempts: 1 });
    expect((await readTrack(owner.trackId))?.status).toBe('processing');
  });
});

it('transcribe stores the notes on the stem', async () => {
  await enqueue({
    kind: 'transcribe',
    trackId: owner.trackId,
    payload: { stemId: owner.stemId, r2Key: `tracks/${owner.trackId}/stems/bass.wav` },
  });
  await runJobs();
  const stem = await db.query.stems.findFirst({ where: eq(schema.stems.id, owner.stemId) });
  expect(stem?.midiData).toEqual([{ startTime: 0.5, duration: 0.5, pitch: 40, velocity: 90 }]);
});

it('analysis stores one row per track however often it runs', async () => {
  const payload = { trackId: owner.trackId, r2Key: `tracks/${owner.trackId}/original/etude.wav` };
  for (let run = 0; run < 2; run++) {
    await enqueue({ kind: 'analysis', trackId: owner.trackId, payload });
    await runJobs();
  }
  const rows = await db.query.trackAnalysis.findMany({ where: eq(schema.trackAnalysis.trackId, owner.trackId) });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ key: expect.any(String), analysisVersion: expect.any(String) });
});

it('guitar stores the performance document next to the track', async () => {
  const prefix = `tracks/${owner.trackId}/guitar`;
  const job = await enqueue({
    kind: 'guitar',
    trackId: owner.trackId,
    payload: { sourceUrl: null, r2Key: `tracks/${owner.trackId}/original/etude.wav`, prefix },
  });
  await runJobs();
  expect(await readJob(job.id)).toMatchObject({ state: 'complete', result: { keys: [`${prefix}/performance.json`] } });
  expect(await readFile(join(root, 'storage', prefix, 'performance.json'), 'utf-8')).toContain('nuit.guitar');
});

describe('a guitar intake whose song came from a link', () => {
  const link = 'https://example.com/etude';
  const intake = () =>
    enqueue({
      kind: 'guitar',
      trackId: owner.trackId,
      payload: {
        sourceUrl: link,
        r2Key: `tracks/${owner.trackId}/original/etude.wav`,
        prefix: `tracks/${owner.trackId}/guitar`,
      },
    });
  const transcribed = async () => (await readFile(join(root, 'transcribed'), 'utf-8')).trim();
  afterEach(() => vi.stubEnv('URL_IMPORT_ENABLED', ''));

  it('reads the stored audio and not the link, even when it was queued with one', async () => {
    const job = await intake();
    await runJobs();
    expect(await readJob(job.id)).toMatchObject({ state: 'complete' });
    expect(await transcribed()).toMatch(/\/source\.wav$/);
  });

  it('reads the link where links are switched on', async () => {
    vi.stubEnv('URL_IMPORT_ENABLED', 'true');
    await intake();
    await runJobs();
    expect(await transcribed()).toBe(link);
  });
});

describe('import', () => {
  let contentSourceId: string;
  afterEach(() => vi.stubEnv('URL_IMPORT_ENABLED', ''));
  beforeEach(async () => {
    vi.stubEnv('URL_IMPORT_ENABLED', 'true');
    contentSourceId = crypto.randomUUID();
    await db.insert(schema.contentSources).values({
      id: contentSourceId,
      workspaceId: owner.workspaceId,
      normalizedUrl: contentSourceId,
      sourceType: 'example',
      originalUrl: 'https://example.com/etude',
      title: 'Processing...',
      r2KeyPrefix: `content/${contentSourceId}`,
      importedBy: owner.userId,
    });
  });
  const importJob = () => enqueue({ kind: 'import', payload: { url: 'https://example.com/etude', contentSourceId } });
  const tracks = () => db.query.tracks.findMany({ where: eq(schema.tracks.contentSourceId, contentSourceId) });
  const source = () => db.query.contentSources.findFirst({ where: eq(schema.contentSources.id, contentSourceId) });

  it.each(['', 'false', '1'])('downloads nothing and says so when the switch is «%s»', async (value) => {
    vi.stubEnv('URL_IMPORT_ENABLED', value);
    const job = await importJob();
    await runJobs();
    expect(await readJob(job.id)).toMatchObject({
      state: 'error',
      error: 'Importing from a link is not available',
    });
    expect(await readdir(root)).not.toContain('yt-dlp-ran');
    expect((await source())?.status).toBe('error');
    expect(await tracks()).toEqual([]);
  });

  it('stores the audio, its stems and their notes, and frees every track that was waiting', async () => {
    await db
      .update(schema.tracks)
      .set({ contentSourceId, status: 'processing' })
      .where(eq(schema.tracks.id, owner.trackId));
    const job = await importJob();
    await runJobs();
    expect(await readdir(root)).toContain('yt-dlp-ran');
    expect(await source()).toMatchObject({ status: 'ready', title: 'Original étude' });
    // The importer already had a track waiting for this content: it is used, not doubled.
    expect((await tracks()).map((track) => track.status)).toEqual(['ready']);
    const done = await readJob(job.id);
    expect(done).toMatchObject({ state: 'complete', result: { trackId: done?.trackId } });
    const stems = await db.query.stems.findMany({ where: eq(schema.stems.contentSourceId, contentSourceId) });
    expect(stems).toHaveLength(4);
    expect(stems.every((stem) => Array.isArray(stem.midiData) && stem.trackId === done?.trackId)).toBe(true);
  });

  it('brings every track back when a new import succeeds after a failed one', async () => {
    const mate = await seedTenant(db, { contentSourceId, status: 'processing' });
    await importJob();
    await writeFile(join(root, 'fail-demucs'), '');
    await runJobs();
    expect((await tracks()).map((track) => track.status)).toEqual(['error', 'error']);

    await rm(join(root, 'fail-demucs'));
    await importJob();
    await runJobs();
    const after = await tracks();
    expect(after.map((track) => track.status)).toEqual(['ready', 'ready']);
    expect(after.map((track) => track.userId).sort()).toEqual([mate.userId, owner.userId].sort());
  });

  it('finishes without notes when a stem cannot be transcribed, but tries again after an outage', async () => {
    await writeFile(join(root, 'fail-basic-pitch'), '');
    await importJob();
    await runJobs();
    expect((await source())?.status).toBe('ready');

    const storage = await import('../storage.js');
    const outage = Object.assign(new Error('connection reset'), { code: 'ECONNRESET' });
    const { downloadFile } = storage;
    const download = vi
      .spyOn(storage, 'downloadFile')
      .mockImplementationOnce(downloadFile) // the separation's input
      .mockRejectedValueOnce(outage); // the first stem
    const job = await importJob();
    await db
      .update(schema.contentSources)
      .set({ status: 'processing' })
      .where(eq(schema.contentSources.id, contentSourceId));
    await runJobs();
    download.mockRestore();
    expect(await readJob(job.id)).toMatchObject({ state: 'running', attempts: 1 });
    expect((await source())?.status).toBe('processing');
  });

  it('does not bring back a track that was deleted under it', async () => {
    const job = await importJob();
    const gone = crypto.randomUUID();
    await db.update(schema.jobs).set({ trackId: gone }).where(eq(schema.jobs.id, job.id));
    await runJobs();
    expect(await readJob(job.id)).toMatchObject({ state: 'error', error: 'The track was deleted' });
    expect(await tracks()).toEqual([]);
    expect((await source())?.status).toBe('error');
  });

  it('keeps one track and one set of stems when it has to start over', async () => {
    const job = await importJob();
    await writeFile(join(root, 'fail-demucs'), '');
    await runJobs();
    expect(await source()).toMatchObject({ status: 'error' });
    expect((await tracks()).map((track) => track.status)).toEqual(['error']);

    // The same job claimed again, as after a worker died part-way.
    await rm(join(root, 'fail-demucs'));
    await db.update(schema.jobs).set({ state: 'queued' }).where(eq(schema.jobs.id, job.id));
    await runJobs();
    expect((await tracks()).map((track) => track.status)).toEqual(['ready']);
    expect(await db.query.stems.findMany({ where: eq(schema.stems.contentSourceId, contentSourceId) })).toHaveLength(4);
  });
});
