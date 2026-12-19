import type { Database, JobKind, JobStage, Transaction } from '@nuit-one/db';
import { isConnectionFault, UserFacingError } from '../errors.js';
import {
  claimJob,
  completeJob,
  deleteFinishedJobs,
  failJob,
  failLockedJob,
  type Job,
  LEASE_SECONDS,
  lockExhaustedJob,
  releaseJob,
  renewJob,
} from './queue.js';
import type { JobHandler } from './types.js';

class LeaseLostError extends Error {
  override name = 'LeaseLostError';
}
class ShutdownError extends Error {
  override name = 'ShutdownError';
}

export interface WorkerOptions {
  db: Database;
  handlers: Record<JobKind, JobHandler>;
  workerId: string;
  /** Wait between polls of an empty queue. */
  pollMs?: number;
  /** How often a running job's lease is renewed; well under the lease. */
  renewMs?: number;
  /** A job still running after this is stopped and failed. */
  jobTimeoutMs?: number;
}

const RETENTION_DAYS = 30;
const CLEANUP_EVERY_MS = 60 * 60 * 1000;

/** Claims jobs one at a time and runs them until told to stop. */
export class Worker {
  private readonly db: Database;
  private readonly handlers: Record<JobKind, JobHandler>;
  private readonly workerId: string;
  private readonly pollMs: number;
  private readonly renewMs: number;
  private readonly jobTimeoutMs: number;
  private readonly stopping = new AbortController();
  private lastCleanup = 0;
  /** Whether the last look at the queue worked. */
  ready = false;

  constructor(options: WorkerOptions) {
    this.db = options.db;
    this.handlers = options.handlers;
    this.workerId = options.workerId;
    this.pollMs = options.pollMs ?? 2_000;
    this.renewMs = options.renewMs ?? 15_000;
    this.jobTimeoutMs = options.jobTimeoutMs ?? 2 * 60 * 60 * 1000;
  }

  /** Runs until `stop`. A database that is down, or not migrated yet, is retried, not fatal. */
  async start(): Promise<void> {
    while (!this.stopping.signal.aborted) {
      let worked = false;
      try {
        worked = await this.runOnce();
      } catch (err) {
        this.ready = false;
        console.error('[worker] the job queue is not reachable:', err instanceof Error ? err.message : err);
      }
      if (!worked) await this.pause(this.ready ? this.pollMs : this.pollMs * 5);
    }
  }

  /** Stop claiming, and hand a running job back to the queue. */
  stop(): void {
    this.stopping.abort(new ShutdownError('The worker is shutting down'));
  }

  /** Claim and run one job. Returns false when there was none. */
  async runOnce(): Promise<boolean> {
    await this.failExhausted();
    await this.cleanUp();
    const job = await claimJob(this.db, this.workerId);
    // The queue answered. A job may now run for a long time, and the worker is ready all along.
    this.ready = true;
    if (!job) return false;
    await this.run(job);
    return true;
  }

  private async run(job: Job): Promise<void> {
    console.log(`[worker] ${job.kind} ${job.id} started (attempt ${job.attempts} of ${job.maxAttempts})`);
    const handler = this.handlers[job.kind];
    const lost = new AbortController();
    const timeout = AbortSignal.timeout(this.jobTimeoutMs);
    const signal = AbortSignal.any([lost.signal, timeout, this.stopping.signal]);

    // One renewal at a time, each carrying the latest progress.
    let progress: { stage: JobStage; progress: number } | undefined;
    let renewedAt = Date.now();
    let renewing = false;
    const renew = async () => {
      if (renewing || signal.aborted) return;
      renewing = true;
      try {
        if (await renewJob(this.db, job, progress)) renewedAt = Date.now();
        else lost.abort(new LeaseLostError('Another worker holds this job'));
      } catch (err) {
        console.error(`[worker] could not renew ${job.id}:`, err instanceof Error ? err.message : err);
      } finally {
        renewing = false;
      }
    };
    const timer = setInterval(() => {
      // Work goes on through a short outage, but never past the point where the lease has lapsed,
      // not even when a renewal is still waiting for its answer.
      if (Date.now() - renewedAt > LEASE_SECONDS * 1000) lost.abort(new LeaseLostError('The lease lapsed'));
      else void renew();
    }, this.renewMs);

    try {
      const outcome = await handler.run({
        db: this.db,
        job,
        signal,
        report: (stage, fraction) => {
          const next = { stage, progress: Math.round(Math.min(Math.max(fraction, 0), 1) * 100) };
          if (next.stage === progress?.stage && next.progress === progress.progress) return;
          progress = next;
          void renew();
        },
      });
      signal.throwIfAborted();
      await this.db.transaction(async (tx) => {
        // First: from here on the row is locked, so nobody can take the job over.
        if (!(await completeJob(tx, job, outcome.result))) throw new LeaseLostError('Another worker holds this job');
        await outcome.commit?.(tx);
      });
      console.log(`[worker] ${job.kind} ${job.id} complete`);
    } catch (err) {
      await this.settle(job, signal.aborted ? signal.reason : err);
    } finally {
      clearInterval(timer);
    }
  }

  private async settle(job: Job, reason: unknown): Promise<void> {
    if (reason instanceof LeaseLostError) {
      console.warn(`[worker] ${job.kind} ${job.id} given up: ${reason.message}`);
      return;
    }
    if (reason instanceof ShutdownError) {
      await releaseJob(this.db, job);
      console.log(`[worker] ${job.kind} ${job.id} returned to the queue`);
      return;
    }
    console.error(`[worker] ${job.kind} ${job.id} failed:`, reason);
    if (isConnectionFault(reason)) {
      // Not the job's fault. Its lease runs out in a moment and it is claimed again, as an attempt.
      console.warn(`[worker] ${job.kind} ${job.id} will be tried again`);
      return;
    }
    const timedOut = reason instanceof DOMException && reason.name === 'TimeoutError';
    const failure = this.handlers[job.kind]?.failure ?? 'Processing failed';
    await this.fail(
      job,
      timedOut ? 'The job took too long' : reason instanceof UserFacingError ? reason.message : failure,
    );
  }

  private async fail(job: Job, message: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      if (await failJob(tx, job, message)) await this.recordFailure(tx, job);
    });
  }

  /**
   * What the failure means for the job's track or content. In a savepoint: the job is over even when
   * this cannot be written, or it would come back for ever and nothing behind it would run.
   */
  private async recordFailure(tx: Transaction, job: Job): Promise<void> {
    try {
      await tx.transaction(async (savepoint) => this.handlers[job.kind]?.onFailed?.(savepoint, job));
    } catch (err) {
      if (isConnectionFault(err)) throw err;
      console.error(`[worker] could not record what the failure of ${job.id} means:`, err);
    }
  }

  private async failExhausted(): Promise<void> {
    const failNext = () =>
      this.db.transaction(async (tx) => {
        const job = await lockExhaustedJob(tx);
        if (!job) return false;
        console.error(`[worker] ${job.kind} ${job.id} lost its worker ${job.attempts} times`);
        await failLockedJob(tx, job, 'Processing stopped unexpectedly. Please try again.');
        await this.recordFailure(tx, job);
        return true;
      });
    while (await failNext());
  }

  private async cleanUp(): Promise<void> {
    if (Date.now() - this.lastCleanup < CLEANUP_EVERY_MS) return;
    await deleteFinishedJobs(this.db, RETENTION_DAYS);
    this.lastCleanup = Date.now();
  }

  private pause(ms: number): Promise<void> {
    const { signal } = this.stopping;
    return new Promise((resolve) => {
      if (signal.aborted) return resolve();
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener('abort', done, { once: true });
    });
  }
}
