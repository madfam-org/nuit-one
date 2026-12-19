# Jobs, the worker and schema migrations

> Last updated: 2026-12-19

## Jobs

Imports, stem separation, transcription, chord analysis and guitar intake take minutes and
gigabytes. The API does none of it: a request writes a row in the `jobs` table and answers with its
id. A worker claims the row, does the work and writes the results.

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
| `apps/api/src/worker.ts` | The process: scratch volume, health checks, signals |

Rules the code keeps:

- **Any API replica answers a poll.** The state is in the database, and a job is visible to the
  person who asked for it and to their workspace.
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
- A job that runs for more than two hours fails. Finished jobs are deleted after 30 days.

### Running it

`pnpm dev` starts the web app, the API and a worker. `pnpm --filter @nuit-one/api dev:worker` starts
a worker alone.

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | required | Where the queue is |
| `WORKER_PORT` | `3002` | `/health` (the process runs) and `/ready` (it can read the queue) |
| `WORKER_SCRATCH_DIR` | the system temporary directory | Where media is written. **Emptied when the worker starts**, so it must be a volume of its own |
| `NUIT_TRANSCRIBER_BIN` | unset | Guitar intake. See below |

**Guitar intake** is in the worker image and off. The API answers 503 until `NUIT_TRANSCRIBER_BIN` is
set on the API Deployment (`nuit-transcribe`), which says that the workers have the engine.

## The images

`apps/api/Dockerfile` builds both:

- `api` (the default target): Node only.
- `worker`: adds ffmpeg and one locked Python environment (`apps/transcriber/uv.lock`) with demucs,
  basic-pitch, yt-dlp and `nuit-transcribe`. Model weights are cached under `/opt/models`
  (`HF_HOME` and `TORCH_HOME`, set at build and at run time), readable by the runtime user, uid
  1001. The build loads them as that user and fails if it cannot.

`scripts/smoke-worker-image.sh <image>` runs real jobs in the image under production's limits, on a
network with no way out (so no imports), and kills a worker part-way to check that another finishes its job. CI does
this whenever something that goes into the image changes (`worker-image.yml`).

## Production

`infra/k8s/production` is what ArgoCD deploys and the only place that sets replicas and resources.
`deploy/enclii.yaml` describes the services and leaves those numbers out.

| Workload | Memory | Ephemeral storage | Notes |
|---|---|---|---|
| `nuit-one-api` | 96 MiB, limit 1 GiB | 128 MiB, limit 1 GiB | Two replicas |
| `nuit-one-worker` | 2 GiB, limit 4 GiB | 2 GiB, limit 12 GiB | `emptyDir` of 10 GiB at `/work` |

## Migrations

The schema is the SQL in `packages/db/src/migrations`, in order. `0000_baseline` is the schema as it
was when migrations began, `0001_jobs` adds the jobs table. To change the schema, edit
`packages/db/src/schema`, run `pnpm db:generate` and commit what it writes.

The migration tool is in both images as `node dist/migrate.js`:

| Command | Does |
|---|---|
| `status` | Read only. What is applied, what is pending, and how the schema differs from the baseline |
| `baseline` | On a database that had its tables before migrations existed: compares every table, column (type, nullability, whether it has a default) and key (primary, unique, foreign) with `0000_baseline` and records it as applied. Changes no application table; refuses if any of that differs. Extra tables and indexes are not looked at |
| `up` | Applies what is pending, all of it or none. Refuses a database that has tables and no record of migrations |

Locally: `pnpm --filter @nuit-one/db migrate:status`, `migrate:baseline` and `migrate`. A development
database made with `db:push` needs `migrate:baseline` once.

### In production

Nothing migrates on its own. Two suspended CronJobs (`infra/k8s/production/db-jobs.yaml`) hold the
commands, and an operator triggers them through Enclii. They run from the API image of the current
release. Without `--apply` each command only prints its plan.

Once, to adopt the existing database:

```bash
enclii ops jobs trigger nuit-one-db-baseline --project nuit-one -n nuit-one --apply --reason "Record the schema baseline"
```

For each release that has a new migration:

```bash
enclii ops jobs trigger nuit-one-db-migrate --project nuit-one -n nuit-one --apply --reason "Apply pending migrations"
```

Both print the status before they start and what they did.

A release that needs a migration runs ahead of its database until the second command is done,
because the migration ships in that release. For the jobs table that means: requests that queue or
poll a job answer 503, and the worker waits (`/ready` answers 503, it retries every ten seconds) and
starts on its own afterwards. Everything else works.

The release workflow pins every image that built. If `worker` failed to build and `api` did not, jobs
queue and nobody runs them until the next good build: check that `nuit-one-worker` is ready after a
release.
