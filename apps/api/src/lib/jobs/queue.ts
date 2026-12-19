import type { Caller, Database, JobKind, JobStage, Queryable, Transaction } from '@nuit-one/db';
import { isUuid, schema } from '@nuit-one/db';
import { and, eq, gte, inArray, lt, lte, or, sql } from 'drizzle-orm';

const { jobs } = schema;

export type Job = typeof jobs.$inferSelect;

/** How long a claim holds without being renewed. A job whose worker died is taken over after this. */
export const LEASE_SECONDS = 120;

const ACTIVE = ['queued', 'running'] as const;
const leaseFromNow = sql`now() + make_interval(secs => ${LEASE_SECONDS})`;

export interface EnqueueInput {
  kind: JobKind;
  payload: unknown;
  workspaceId: string;
  userId: string;
  trackId?: string;
}

/** Add a job. When the track already has an active job of this kind, that one is returned. */
export async function enqueueJob(db: Queryable, input: EnqueueInput): Promise<Job> {
  const [created] = await db.insert(jobs).values(input).onConflictDoNothing().returning();
  if (created) return created;
  const active = input.trackId
    ? await db.query.jobs.findFirst({
        where: and(eq(jobs.kind, input.kind), eq(jobs.trackId, input.trackId), inArray(jobs.state, [...ACTIVE])),
      })
    : undefined;
  // The active job finished between the two statements: its place is free again.
  if (!active) return enqueueJob(db, input);
  return active;
}

/** The job, if it belongs to the caller or their workspace. */
export async function findOwnJob(db: Database, jobId: string, caller: Caller): Promise<Job | null> {
  if (!isUuid(jobId)) return null;
  const job = await db.query.jobs.findFirst({ where: eq(jobs.id, jobId) });
  if (!job) return null;
  const own = job.userId === caller.userId || (!!caller.workspaceId && job.workspaceId === caller.workspaceId);
  return own ? job : null;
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

/** Tie a job to the track it created. Returns false when the claim is no longer held. */
export async function setJobTrack(tx: Transaction, job: Job, trackId: string): Promise<boolean> {
  const rows = await tx.update(jobs).set({ trackId }).where(heldBy(job)).returning({ id: jobs.id });
  return rows.length > 0;
}

async function finish(
  tx: Transaction,
  job: Job,
  values: Partial<typeof jobs.$inferInsert> & { state: 'complete' | 'error' },
): Promise<boolean> {
  const rows = await tx
    .update(jobs)
    .set({ ...values, stage: null, leaseExpiresAt: null, finishedAt: sql`now()`, updatedAt: sql`now()` })
    .where(heldBy(job))
    .returning({ id: jobs.id });
  return rows.length > 0;
}

export function completeJob(tx: Transaction, job: Job, result: unknown): Promise<boolean> {
  return finish(tx, job, { state: 'complete', progress: 100, result: result ?? null });
}

export function failJob(tx: Transaction, job: Job, error: string): Promise<boolean> {
  return finish(tx, job, { state: 'error', error });
}

/** Put a job back in the queue without counting the attempt: its worker is shutting down. */
export async function releaseJob(db: Database, job: Job): Promise<void> {
  await db
    .update(jobs)
    .set({
      state: 'queued',
      stage: null,
      progress: 0,
      attempts: sql`${jobs.attempts} - 1`,
      lockedBy: null,
      leaseExpiresAt: null,
      updatedAt: sql`now()`,
    })
    .where(heldBy(job));
}

/** Running jobs that lost their worker and have no attempts left, locked for the caller to fail. */
export async function lockExhaustedJobs(tx: Transaction): Promise<Job[]> {
  return tx
    .select()
    .from(jobs)
    .where(and(eq(jobs.state, 'running'), lte(jobs.leaseExpiresAt, sql`now()`), gte(jobs.attempts, jobs.maxAttempts)))
    .for('update', { skipLocked: true });
}

/** Delete jobs that finished more than `days` ago. */
export async function deleteFinishedJobs(db: Database, days: number): Promise<void> {
  await db.delete(jobs).where(lt(jobs.finishedAt, sql`now() - make_interval(days => ${days})`));
}
