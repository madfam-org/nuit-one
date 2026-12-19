import type { Context } from 'hono';
import { findOwnJob, jobView } from '../lib/jobs/queue.js';

/** Poll a job. Any API replica can answer: the state is in the database. */
export async function getJobStatus(c: Context) {
  const job = await findOwnJob(c.get('db'), c.req.param('jobId') ?? '', c.get('auth'));
  if (!job) return c.json({ error: 'Job not found' }, 404);
  return c.json(jobView(job));
}
