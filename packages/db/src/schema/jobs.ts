import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const JOB_KINDS = ['import', 'split', 'transcribe', 'analysis', 'guitar'] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const JOB_STATES = ['queued', 'running', 'complete', 'error'] as const;
export type JobState = (typeof JOB_STATES)[number];

/** What a running job is doing; what a person sees while `state` is `running`. */
export const JOB_STAGES = ['downloading', 'processing', 'uploading'] as const;
export type JobStage = (typeof JOB_STAGES)[number];

/**
 * Heavy work, one row per request. The API inserts rows; workers claim them with
 * `FOR UPDATE SKIP LOCKED` and hold them under a lease. A running row whose lease has
 * expired belongs to a worker that died, and the next claim takes it over.
 */
export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind', { enum: JOB_KINDS }).notNull(),
    state: text('state', { enum: JOB_STATES }).notNull().default('queued'),
    stage: text('stage', { enum: JOB_STAGES }),
    progress: integer('progress').notNull().default(0),
    payload: jsonb('payload').notNull(),
    result: jsonb('result'),
    error: text('error'),
    // Owner. Both are Janua ids, like every other owner column in this schema.
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    // Plain id, no foreign key: a job outlives the track it was about.
    trackId: uuid('track_id'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    // Times a worker that was shutting down handed the job back.
    releases: integer('releases').notNull().default(0),
    lockedBy: text('locked_by'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('jobs_claim_idx').on(table.createdAt).where(sql`${table.state} in ('queued', 'running')`),
    index('jobs_workspace_idx').on(table.workspaceId, table.createdAt),
    // One active job of a kind per track: asking twice returns the job already under way.
    uniqueIndex('jobs_active_track_idx')
      .on(table.kind, table.trackId)
      .where(sql`${table.state} in ('queued', 'running')`),
  ],
);
