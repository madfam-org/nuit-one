/** Whether the API runs queued jobs beside serving requests: yes, unless the deployment has workers. */
export function apiRunsJobs(): boolean {
  return process.env.API_RUNS_JOBS !== 'false';
}
