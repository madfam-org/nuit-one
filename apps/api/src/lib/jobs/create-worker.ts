import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { Database } from '@nuit-one/db';
import { jobHandlers } from './handlers.js';
import { Worker } from './worker.js';

/** A worker for this process. Its id is never reused: a restarted container is another worker. */
export function createWorker(db: Database): Worker {
  return new Worker({ db, handlers: jobHandlers, workerId: `${hostname()}-${randomUUID().slice(0, 8)}` });
}
