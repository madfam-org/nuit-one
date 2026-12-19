# Jobs and workers

> Last updated: 2026-12-19

## Jobs

Imports, stem separation, transcription, chord analysis and guitar intake take minutes and
gigabytes. A request writes a row in the `jobs` table and answers with its id. A worker claims the row,
does the work and writes the results.

```
browser ─► web ─► API ── insert ──► jobs (Postgres) ◄── claim ── worker ─► demucs · basic-pitch
                   ▲                  │  ▲                         │        yt-dlp · nuit-transcribe
                   └──── poll ────────┘  └── progress, result ─────┘
```

| Where | What |
|---|---|
| `packages/db/src/schema/jobs.ts` | The table: kind, state, stage, progress, payload, result, error, owner, lease, timestamps |
| `apps/api/src/lib/jobs/queue.ts` | Enqueue, claim, renew, complete, fail, release |
| `apps/api/src/lib/jobs/worker.ts` | The loop: one job at a time, lease renewal, shutdown |
| `apps/api/src/lib/jobs/handlers.ts` | What each kind does |
| `apps/api/src/worker.ts` | A process that only runs jobs: scratch volume, health checks, signals |
| `apps/api/src/index.ts` | The API, with a worker of its own unless `API_RUNS_JOBS=false` |

Rules the code keeps:

- **Any API replica answers a poll.** The state is in the database, and a job is visible to the
  person who asked for it (guitar intake, to their workspace).
- **One claim at a time.** Workers claim with `FOR UPDATE SKIP LOCKED`, so adding replicas is safe.
- **A job outlives its worker.** A claim is a lease of 120 seconds, renewed every 15. When a worker
  dies the lease runs out and the next claim takes the job over. A job whose database or storage went
  away part-way is tried again the same way. After three attempts the job fails, so one that exhausts
  the memory cannot loop for ever.
- **A deploy loses nothing.** On `SIGTERM` the worker stops its tools and returns the job to the
  queue. That does not use up an attempt, the first five times.
- **Results land once.** A job's rows are written in the transaction that marks it complete, and
  that transaction checks the claim. A worker that lost its lease writes nothing.
- **Nothing is locked by a job that is gone.** An import left at `processing` with no job behind it
  starts again when its URL is imported again. An uploaded track does when `POST /api/stems/split` is
  called for it; the web app has no button for that yet.
- **Asking twice is the same as asking once.** A track has at most one active job of each kind.
- **Errors are safe to show.** A failed job says what failed in words written for people; what the tool
  printed goes to the log.
- **Tools get no settings.** Every media program runs with a short list of variables (`childEnv` in
  `apps/api/src/lib/run-process.ts`): none of the database, storage or sign-in settings.
- A job that runs for more than two hours fails. Finished jobs are deleted after 30 days.

### Who runs them

The API runs jobs itself, one at a time per replica, beside serving requests. A deployment with workers of its
own, as production has, sets `API_RUNS_JOBS=false` on the API, which then only queues and answers polls. Both can run at once: they
claim from the same table.

Locally, `pnpm dev` is enough. `pnpm --filter @nuit-one/api dev:worker` starts a worker alone.

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | required | Where the queue is |
| `API_RUNS_JOBS` | `true` | `false`: the API leaves the jobs to workers |
| `WORKER_PORT` | `3002` | `/health` (the process runs) and `/ready` (it can read the queue) |
| `WORKER_SCRATCH_DIR` | the system temporary directory | Where media is written. **Emptied when the worker starts**, so it must be a volume of its own |
| `NUIT_TRANSCRIBER_BIN` | unset | Guitar intake. See below |

**Guitar intake** is in the image and off. `POST /api/guitar/intake` answers 503 until `NUIT_TRANSCRIBER_BIN` is
set on the API (`nuit-transcribe`).

## The image

`apps/api/Dockerfile` builds one image for the API, the workers and the migrations, so that they are always the
same release. It has ffmpeg and one locked Python environment (`apps/transcriber/uv.lock`) with demucs,
basic-pitch, yt-dlp and `nuit-transcribe`. Model weights are cached under `/opt/models` (`HF_HOME` and
`TORCH_HOME`, set at build and at run time), readable by the runtime user, uid 1001. The build loads them as that
user and fails if it cannot.

`scripts/smoke-jobs.sh <image>` runs real jobs in the image under production's limits, on a network with no way
out (so no imports), and kills a worker part-way to check that another finishes its job. CI does this whenever
something that goes into the image changes (`api-image.yml`).

## Production

`infra/k8s/production` is what ArgoCD deploys and the only place that sets replicas and resources.
`deploy/enclii.yaml` describes the services and leaves those numbers out.

| Workload | Memory | Ephemeral storage | Runs |
|---|---|---|---|
| `nuit-one-api` | 96 MiB, limit 1 GiB | 128 MiB, limit 1 GiB | Requests. Queues jobs |
| `nuit-one-worker` | 2 GiB, limit 4 GiB | 2 GiB, limit 12 GiB | Jobs, one at a time. `emptyDir` of 10 GiB at `/work` |

- **Both run one image**, pinned by one digest: a build that fails moves neither.
- **The worker goes first.** It is in an earlier ArgoCD sync wave, so a release reaches the API only once the
  worker is healthy. When the worker is not, the API goes on as it was, and the sync shows as failed.
- The worker receives the database and storage settings and no others.
- To go back to the API running the jobs, revert the commit that set `API_RUNS_JOBS=false`. It changes manifests
  only, so ArgoCD applies it at once, and queued jobs are kept.

The jobs need the `jobs` table: see
[migrations.md](./migrations.md) for how it gets there and how a release is taken back. Without the table,
requests that queue or poll a job answer 503, the worker waits, and everything else works.
