import type { Database, JobStage, Transaction } from '@nuit-one/db';
import type { Job } from './queue.js';

/** Progress of one step, 0 to 1. */
export type ReportProgress = (stage: JobStage, fraction: number) => void;

/** What the media tools take: how to stop, and where to say how far they are. */
export interface StepHooks {
  signal?: AbortSignal;
  report?: ReportProgress;
}

export interface JobContext {
  db: Database;
  job: Job;
  /** Aborted when the claim is lost, the worker is stopping or the job ran out of time. */
  signal: AbortSignal;
  report: ReportProgress;
}

export interface JobOutcome {
  result?: unknown;
  /**
   * Writes the job's rows. Runs in the transaction that marks the job complete, so the rows and
   * the job's state land together, or not at all when another worker took the job over.
   */
  commit?: (tx: Transaction) => Promise<void>;
}

/**
 * One kind of job. `run` may be repeated after a crash, so everything it does before returning
 * must be safe to repeat: storage keys are fixed per job, and rows are written in `commit`.
 */
export interface JobHandler {
  /** What people are told when it fails. The cause goes to the log, not to them. */
  failure: string;
  run(context: JobContext): Promise<JobOutcome>;
  /** Writes what the job's failure means for its track or content. Same transaction as the state. */
  onFailed?(tx: Transaction, job: Job): Promise<void>;
}

/** The share of a job's progress bar that one step fills. */
export function band(report: ReportProgress, from: number, to: number): ReportProgress {
  return (stage, fraction) => report(stage, from + Math.min(Math.max(fraction, 0), 1) * (to - from));
}
