import { createDb, type Database, type JobKind, schema } from '@nuit-one/db';
import { runMigrationCli } from '@nuit-one/db/migrate-cli';
import { createServerDatabase, createTestDb, migrationsFolder } from '@nuit-one/db/testing';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserFacingError } from '../errors.js';
import { claimJob, enqueueJob, type Job, jobView, releaseJob, renewJob } from './queue.js';
import type { JobHandler } from './types.js';
import { Worker } from './worker.js';

const { jobs } = schema;
const ids = { workspaceId: crypto.randomUUID(), userId: crypto.randomUUID() };

let db: Database;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(() => close());
beforeEach(async () => {
  await db.delete(jobs);
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});

const enqueue = (overrides: Partial<Parameters<typeof enqueueJob>[1]> = {}) =>
  enqueueJob(db, { kind: 'split', payload: {}, ...ids, trackId: crypto.randomUUID(), ...overrides });
const read = async (job: Job) => (await db.query.jobs.findFirst({ where: eq(jobs.id, job.id) })) as Job;
/** What a worker that died leaves behind, once its lease has run out. */
const expireLease = (job: Job) =>
  db.update(jobs).set({ leaseExpiresAt: sql`now() - interval '1 second'` }).where(eq(jobs.id, job.id));

function workerWith(
  steps: Omit<JobHandler, 'failure'>,
  options: Partial<ConstructorParameters<typeof Worker>[0]> = {},
) {
  const handler = { failure: 'Processing failed', ...steps };
  const handlers = new Proxy({} as Record<JobKind, JobHandler>, { get: () => handler });
  return new Worker({ db, handlers, workerId: 'worker-b', pollMs: 5, ...options });
}

describe('queue', () => {
  it('hands out jobs oldest first, each once', async () => {
    const first = await enqueue();
    const second = await enqueue();
    expect((await claimJob(db, 'a'))?.id).toBe(first.id);
    expect(await claimJob(db, 'b')).toMatchObject({ id: second.id, state: 'running', attempts: 1, lockedBy: 'b' });
    expect(await claimJob(db, 'c')).toBeNull();
  });

  it('gives a separation one attempt while the API runs the jobs', async () => {
    expect(await enqueue()).toMatchObject({ kind: 'split', maxAttempts: 3 });
    vi.stubEnv('API_RUNS_JOBS', '');
    expect(await enqueue()).toMatchObject({ kind: 'split', maxAttempts: 1 });
    expect(await enqueue({ kind: 'import' })).toMatchObject({ maxAttempts: 1 });
    expect(await enqueue({ kind: 'analysis' })).toMatchObject({ maxAttempts: 3 });
    vi.unstubAllEnvs();
  });

  it('takes over a job whose worker stopped renewing it, and locks the old worker out', async () => {
    await enqueue();
    const lost = (await claimJob(db, 'a')) as Job;
    expect(await renewJob(db, lost, { stage: 'processing', progress: 40 })).toBe(true);
    expect(jobView(await read(lost))).toMatchObject({ status: 'processing', progress: 40 });

    await expireLease(lost);
    expect(await claimJob(db, 'b')).toMatchObject({ id: lost.id, attempts: 2, lockedBy: 'b' });
    expect(await renewJob(db, lost, { progress: 90 })).toBe(false);
    await releaseJob(db, lost);
    expect(await read(lost)).toMatchObject({ state: 'running', lockedBy: 'b', progress: 0 });
  });
});

describe('worker', () => {
  it('runs a job and writes its rows with the result', async () => {
    const job = await enqueue();
    const worker = workerWith({
      run: async ({ report }) => {
        report('processing', 0.5);
        return {
          result: { stems: 4 },
          commit: async (tx) => {
            await tx
              .insert(schema.projects)
              .values({ workspaceId: ids.workspaceId, name: 'Done', createdBy: ids.userId });
          },
        };
      },
    });
    expect(await worker.runOnce()).toBe(true);
    expect(await worker.runOnce()).toBe(false);
    const done = await read(job);
    expect(done).toMatchObject({ state: 'complete', progress: 100, result: { stems: 4 }, leaseExpiresAt: null });
    expect(done.finishedAt).not.toBeNull();
    expect(await db.query.projects.findMany()).toHaveLength(1);
  });

  it('fails a job with its error, and lets the kind record what that means', async () => {
    const job = await enqueue();
    const onFailed = vi.fn().mockResolvedValue(undefined);
    await workerWith({ run: () => Promise.reject(new Error('stderr: /work/secret-path')), onFailed }).runOnce();
    expect(await read(job)).toMatchObject({ state: 'error', error: 'Processing failed' });
    expect(onFailed).toHaveBeenCalledOnce();
    // A failed job is finished: the same work can be asked for again.
    expect((await enqueue({ trackId: job.trackId ?? undefined })).id).not.toBe(job.id);
  });

  it('shows an error that was written for the person', async () => {
    const job = await enqueue();
    await workerWith({ run: () => Promise.reject(new UserFacingError('The track was deleted')) }).runOnce();
    expect(await read(job)).toMatchObject({ state: 'error', error: 'The track was deleted' });
  });

  it('writes nothing when another worker took the job over', async () => {
    const job = await enqueue();
    const commit = vi.fn();
    await workerWith({
      run: async (context) => {
        await expireLease(context.job);
        await claimJob(db, 'worker-c');
        return { commit };
      },
    }).runOnce();
    expect(commit).not.toHaveBeenCalled();
    expect(await read(job)).toMatchObject({ state: 'running', lockedBy: 'worker-c' });
  });

  it('is ready while it runs its first job', async () => {
    await enqueue();
    let ready = false;
    const worker: Worker = workerWith({
      run: async () => {
        ready = worker.ready;
        return {};
      },
    });
    expect(worker.ready).toBe(false);
    await worker.runOnce();
    expect(ready).toBe(true);
  });

  it('leaves a job to be tried again when the database or the storage failed it', async () => {
    const job = await enqueue();
    const onFailed = vi.fn();
    const outage = Object.assign(new Error('server closed the connection'), { code: 'CONNECTION_CLOSED' });
    await workerWith({ run: () => Promise.reject(outage), onFailed }).runOnce();
    expect(onFailed).not.toHaveBeenCalled();
    expect(await read(job)).toMatchObject({ state: 'running', attempts: 1 });
    await expireLease(job);
    await workerWith({ run: async () => ({}) }).runOnce();
    expect(await read(job)).toMatchObject({ state: 'complete', attempts: 2 });
  });

  it('keeps claiming when what a lost job means cannot be recorded', async () => {
    const jobs = [await enqueue(), await enqueue()];
    for (const job of jobs) await db.update(schema.jobs).set({ maxAttempts: 1 }).where(eq(schema.jobs.id, job.id));
    for (const job of jobs) {
      await claimJob(db, 'crashed');
      await expireLease(job);
    }
    const onFailed = vi.fn().mockRejectedValueOnce(new Error('broken'));
    const waiting = await enqueue();
    expect(await workerWith({ run: async () => ({}), onFailed }).runOnce()).toBe(true);
    const states = await Promise.all([...jobs, waiting].map(async (job) => (await read(job)).state));
    expect(states).toEqual(['error', 'error', 'complete']);
  });

  it('gives up on a job that keeps killing its worker', async () => {
    const job = await enqueue();
    for (let attempt = 1; attempt <= job.maxAttempts; attempt++) {
      expect(await claimJob(db, `crashed-${attempt}`)).toMatchObject({ attempts: attempt });
      await expireLease(job);
    }
    const run = vi.fn();
    const onFailed = vi.fn();
    expect(await workerWith({ run, onFailed }).runOnce()).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(onFailed).toHaveBeenCalledOnce();
    expect(await read(job)).toMatchObject({ state: 'error', error: expect.stringContaining('try again') });
  });

  it('renews the lease while a job runs, and stops work when the lease is gone', async () => {
    const job = await enqueue();
    let reason: unknown;
    await workerWith(
      {
        run: ({ signal }) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => {
              reason = signal.reason;
              reject(signal.reason);
            });
            void expireLease(job).then(() => claimJob(db, 'worker-c'));
          }),
      },
      { renewMs: 10 },
    ).runOnce();
    expect((reason as Error).name).toBe('LeaseLostError');
    expect(await read(job)).toMatchObject({ state: 'running', lockedBy: 'worker-c' });
  });

  it('fails a job that runs past its time', async () => {
    const job = await enqueue();
    const run: JobHandler['run'] = ({ signal }) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    await workerWith({ run }, { jobTimeoutMs: 20 }).runOnce();
    expect(await read(job)).toMatchObject({ state: 'error', error: 'The job took too long' });
  });

  it('returns a running job to the queue when it is told to stop', async () => {
    const job = await enqueue();
    const worker = workerWith({
      run: ({ signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
          worker.stop();
        }),
    });
    await worker.start();
    expect(await read(job)).toMatchObject({ state: 'queued', attempts: 0, lockedBy: null });
  });

  it('counts the attempt once a job has been returned again and again', async () => {
    const job = await enqueue();
    const attempts: number[] = [];
    for (let round = 0; round < 8; round++) {
      const claimed = await claimJob(db, 'evicted');
      if (!claimed) break;
      attempts.push(claimed.attempts);
      await releaseJob(db, claimed);
    }
    expect(attempts).toEqual([1, 1, 1, 1, 1, 1, 2, 3]);
    expect(await claimJob(db, 'next')).toBeNull();
    await workerWith({ run: vi.fn() }).runOnce();
    expect(await read(job)).toMatchObject({ state: 'error' });
  });

  it('waits for a database it cannot read, and recovers', async () => {
    const job = await enqueue();
    let outages = 2;
    const flaky = new Proxy(db, {
      get(target, property, receiver) {
        if (property === 'transaction' && outages-- > 0) throw new Error('relation "jobs" does not exist');
        return Reflect.get(target, property, receiver);
      },
    });
    const worker: Worker = workerWith(
      {
        run: async () => {
          setTimeout(() => worker.stop(), 0);
          return {};
        },
      },
      { db: flaky },
    );
    await worker.start();
    expect(await read(job)).toMatchObject({ state: 'complete' });
  });
});

const server = process.env.TEST_DATABASE_URL;

describe.skipIf(!server)('queue on several connections', { timeout: 30_000 }, () => {
  it('gives every job to exactly one of many workers claiming at once', async () => {
    const database = await createServerDatabase(server as string);
    vi.stubEnv('DATABASE_URL', database.url);
    expect(await runMigrationCli(['up'], migrationsFolder)).toBe(0);
    vi.unstubAllEnvs();
    const connected = createDb(database.url);
    try {
      const queued = await Promise.all(
        Array.from({ length: 40 }, () => enqueueJob(connected, { kind: 'analysis', payload: {}, ...ids })),
      );
      const claimed = await Promise.all(
        Array.from({ length: 8 }, async (_, worker) => {
          const mine: string[] = [];
          for (let job = await claimJob(connected, `w${worker}`); job; job = await claimJob(connected, `w${worker}`)) {
            mine.push(job.id);
          }
          return mine;
        }),
      );
      expect(claimed.flat().sort()).toEqual(queued.map((job) => job.id).sort());
    } finally {
      await connected.$client.end();
      await database.drop();
    }
  });

  it('queues one job when a track is asked for many times at once', async () => {
    const database = await createServerDatabase(server as string);
    vi.stubEnv('DATABASE_URL', database.url);
    await runMigrationCli(['up'], migrationsFolder);
    vi.unstubAllEnvs();
    const connected = createDb(database.url);
    try {
      const trackId = crypto.randomUUID();
      const asked = await Promise.all(
        Array.from({ length: 10 }, () => enqueueJob(connected, { kind: 'split', payload: {}, ...ids, trackId })),
      );
      expect(new Set(asked.map((job) => job.id)).size).toBe(1);
    } finally {
      await connected.$client.end();
      await database.drop();
    }
  });
});
