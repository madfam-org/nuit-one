import type { Caller, Database, JobKind, JobStage, Queryable, Transaction } from '@nuit-one/db';
import { isUuid, schema } from '@nuit-one/db';
import { and, eq, gte, inArray, lt, lte, or, sql } from 'drizzle-orm';
import { apiRunsJobs } from './api-runs-jobs.js';

const { jobs } = schema;

export type Job = typeof jobs.$inferSelect;

/** How long a claim holds without being renewed. A job whose worker died is taken over after this. */
export const LEASE_SECONDS = 120;

const ACTIVE = ['queued', 'running'] as const;
const leaseFromNow = sql`now() + make_interval(secs => ${LEASE_SECONDS})`;

/**
 * Separations get one attempt while the API runs them: one that needs more memory than there is takes
 * the process down, and with it the requests it was serving. Once is enough.
 */
const ONCE_IN_THE_API: ReadonlySet<JobKind> = new Set(['split', 'import']);

export interface EnqueueInput {
  kind: JobKind;
  payload: unknown;
  workspaceId: string;
  userId: string;
  trackId?: string;
}

const MAX_FREE_RELEASES = 5;

/** The job of this kind that is waiting or running for a track, if any. */
export async function findActiveJob(db: Queryable, kind: JobKind, trackId: string): Promise<Job | undefined> {
  return db.query.jobs.findFirst({
    where: and(eq(jobs.kind, kind), eq(jobs.trackId, trackId), inArray(jobs.state, [...ACTIVE])),
  });
}

/** Whether an import of this content is waiting or running. */
export async function hasActiveImport(db: Queryable, contentSourceId: string): Promise<boolean> {
  const job = await db.query.jobs.findFirst({
    where: and(
      eq(jobs.kind, 'import'),
      inArray(jobs.state, [...ACTIVE]),
      eq(sql`${jobs.payload}->>'contentSourceId'`, contentSourceId),
    ),
  });
  return job !== undefined;
}

/** Add a job. When the track already has an active job of this kind, that one is returned. */
export async function enqueueJob(db: Queryable, input: EnqueueInput): Promise<Job> {
  const maxAttempts = apiRunsJobs() && ONCE_IN_THE_API.has(input.kind) ? 1 : undefined;
  const [created] = await db
    .insert(jobs)
    .values({ ...input, maxAttempts })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  const active = input.trackId ? await findActiveJob(db, input.kind, input.trackId) : undefined;
  // The active job finished between the two statements: its place is free again.
  if (!active) return enqueueJob(db, input);
  return active;
}

/**
 * The job, if the caller asked for it. Guitar intake is offered to the whole workspace, and asking
 * for one already under way answers that one, so its workspace may poll it too.
 */
export async function findOwnJob(db: Database, jobId: string, caller: Caller): Promise<Job | null> {
  if (!isUuid(jobId)) return null;
  const job = await db.query.jobs.findFirst({ where: eq(jobs.id, jobId) });
  if (!job) return null;
  if (job.userId === caller.userId) return job;
  return job.kind === 'guitar' && !!caller.workspaceId && job.workspaceId === caller.workspaceId ? job : null;
}

/** What the polling endpoints answer. `status` is the stage while a job runs, else its state. */
export function jobView(job: Job) {
  return {
    id: job.id,
    trackId: job.trackId ?? undefined,
    status: job.state === 'running' ? (job.stage ?? 'processing') : job.state,
    progress: job.progress,
    error: job.error ?? undefined,
    createdAt: job.createdAt.getTime(),
  };
}

/**
 * Take the oldest job that is waiting, or whose worker stopped renewing its lease. Any number of
 * workers may call this at once: a row being claimed by one is skipped by the others.
 */
export async function claimJob(db: Database, workerId: string): Promise<Job | null> {
  const next = db
    .select({ id: jobs.id })
    .from(jobs)
    .where(
      and(
        lt(jobs.attempts, jobs.maxAttempts),
        or(eq(jobs.state, 'queued'), and(eq(jobs.state, 'running'), lte(jobs.leaseExpiresAt, sql`now()`))),
      ),
    )
    .orderBy(jobs.createdAt)
    .limit(1)
    .for('update', { skipLocked: true });
  const [claimed] = await db
    .update(jobs)
    .set({
      state: 'running',
      stage: null,
      progress: 0,
      attempts: sql`${jobs.attempts} + 1`,
      lockedBy: workerId,
      leaseExpiresAt: leaseFromNow,
      startedAt: sql`coalesce(${jobs.startedAt}, now())`,
      updatedAt: sql`now()`,
    })
    // A scalar subquery is evaluated once, so exactly one row is locked and claimed.
    .where(eq(jobs.id, sql`(${next})`))
    .returning();
  return claimed ?? null;
}

/** A claim: this worker, this attempt. Writes made under an older claim match nothing. */
function heldBy(job: Job) {
  return and(
    eq(jobs.id, job.id),
    eq(jobs.state, 'running'),
    eq(jobs.lockedBy, job.lockedBy ?? ''),
    eq(jobs.attempts, job.attempts),
  );
}

/** Renew the lease and store progress. Returns false when the claim is no longer held. */
export async function renewJob(
  db: Database,
  job: Job,
  update: { stage?: JobStage; progress?: number } = {},
): Promise<boolean> {
  const rows = await db
    .update(jobs)
    .set({ ...update, leaseExpiresAt: leaseFromNow, updatedAt: sql`now()` })
    .where(heldBy(job))
    .returning({ id: jobs.id });
  return rows.length > 0;
}

/**
 * Tie a job to its track. Returns false when the claim is no longer held; otherwise the row stays
 * locked until the transaction ends, so whatever else it writes is covered by the claim.
 */
export async function setJobTrack(tx: Transaction, job: Job, trackId: string): Promise<boolean> {
  const rows = await tx.update(jobs).set({ trackId }).where(heldBy(job)).returning({ id: jobs.id });
  return rows.length > 0;
}

async function finish(
  tx: Transaction,
  job: Job,
  values: Partial<typeof jobs.$inferInsert> & { state: 'complete' | 'error' },
  condition = heldBy(job),
): Promise<boolean> {
  const rows = await tx
    .update(jobs)
    .set({ ...values, stage: null, leaseExpiresAt: null, finishedAt: sql`now()`, updatedAt: sql`now()` })
    .where(condition)
    .returning({ id: jobs.id });
  return rows.length > 0;
}

export function completeJob(tx: Transaction, job: Job, result: unknown): Promise<boolean> {
  return finish(tx, job, { state: 'complete', progress: 100, result: result ?? null });
}

export function failJob(tx: Transaction, job: Job, error: string): Promise<boolean> {
  return finish(tx, job, { state: 'error', error });
}

/** Fail a job that nobody holds; the caller has its row locked. */
export function failLockedJob(tx: Transaction, job: Job, error: string): Promise<boolean> {
  return finish(tx, job, { state: 'error', error }, eq(jobs.id, job.id));
}

/**
 * Put a job back in the queue: its worker is shutting down. The attempt does not count, so deploys
 * never use a job up, until it has happened so often that the job itself is the likely reason (an
 * eviction for filling the disk also begins as a shutdown).
 */
export async function releaseJob(db: Database, job: Job): Promise<void> {
  await db
    .update(jobs)
    .set({
      state: 'queued',
      stage: null,
      progress: 0,
      attempts: sql`case when ${jobs.releases} < ${MAX_FREE_RELEASES} then ${jobs.attempts} - 1 else ${jobs.attempts} end`,
      releases: sql`${jobs.releases} + 1`,
      lockedBy: null,
      leaseExpiresAt: null,
      updatedAt: sql`now()`,
    })
    .where(heldBy(job));
}

/** An unfinished job that no worker holds and that has no attempts left, locked for the caller to fail. */
export async function lockExhaustedJob(tx: Transaction): Promise<Job | undefined> {
  const [job] = await tx
    .select()
    .from(jobs)
    .where(
      and(
        gte(jobs.attempts, jobs.maxAttempts),
        or(eq(jobs.state, 'queued'), and(eq(jobs.state, 'running'), lte(jobs.leaseExpiresAt, sql`now()`))),
      ),
    )
    .limit(1)
    .for('update', { skipLocked: true });
  return job;
}

/** Delete jobs that finished more than `days` ago. */
export async function deleteFinishedJobs(db: Database, days: number): Promise<void> {
  await db.delete(jobs).where(lt(jobs.finishedAt, sql`now() - make_interval(days => ${days})`));
}
