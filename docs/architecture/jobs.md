# Jobs and workers

> Last updated: 2026-12-20

## Jobs

Imports, stem separation, transcription, chord analysis and guitar intake take minutes and
gigabytes. A request writes a row in the `jobs` table and answers with its id. A worker claims the row,
does the work and writes the results.

A separation transcribes every stem it makes, for an uploaded track as for an import, so a song is
ready together with the notes its play-along view reads. A stem that cannot be transcribed is stored
without notes and does not fail the job.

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
  starts again when its URL is imported again, where importing from a link is switched on
  (`URL_IMPORT_ENABLED`; off in production, where such a job fails without downloading). An uploaded track does when `POST /api/stems/split` is
  called for it; the web app has no button for that yet.
- **Asking twice is the same as asking once.** A track has at most one active job of each kind.
- **Errors are safe to show.** A failed job says what failed in words written for people; what the tool
  printed goes to the log.
- **Tools get no settings.** Every media program runs with a short list of variables (`childEnv` in
  `apps/api/src/lib/run-process.ts`): none of the database, storage or sign-in settings.
- A job that runs for more than two hours fails. Finished jobs are deleted after 30 days.

### Who runs them

The API runs jobs itself, one at a time per replica, beside serving requests. A deployment with workers of its
own, as production has, sets `API_RUNS_JOBS=false` on the API, which then only queues and answers polls. Both can run
at once: they claim from the same table. While an API runs them itself, a separation or an import gets one attempt
instead of three: one that needs more memory than there is takes the process down, with the requests it was serving.

Locally, `pnpm dev` is enough. `pnpm --filter @nuit-one/api dev:worker` starts a worker alone.

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | required | Where the queue is |
| `API_RUNS_JOBS` | `true` | `false`: the API leaves the jobs to workers |
| `WORKER_PORT` | `3002` | `/health` (the process runs) and `/ready` (it can read the queue) |
| `WORKER_SCRATCH_DIR` | the system temporary directory | Where media is written. **Emptied when the worker starts**, so it must be a volume of its own |
| `NUIT_TRANSCRIBER_BIN` | unset | Guitar intake. See below |
| `NUIT_OFFLINE` | unset | `1`, on the worker: the guitar engine tracks beats with librosa and loads no beat-tracking weights |

**Guitar intake** is in the image, and on where `NUIT_TRANSCRIBER_BIN` is set on the API (`nuit-transcribe`);
without it `POST /api/guitar/intake` answers 503. Production sets it. The engine reads the track's stored
audio, the whole mix and not one stem, and writes a performance document, MusicXML, MIDI and a chart under
the track's own prefix (under its content's, for a track that plays imported content). It refuses a file
longer than eight minutes: a file is decoded whole, and the worker's memory bounds its length. That limit is
provisional. Production's worker also sets `NUIT_OFFLINE=1`, and so does the image smoke test.

## The image

`apps/api/Dockerfile` builds one image for the API, the workers and the migrations, so that they are always the
same release. It has ffmpeg and one locked Python environment (`apps/transcriber/uv.lock`) with demucs,
basic-pitch, yt-dlp and `nuit-transcribe`. Model weights are cached under `/opt/models` (`HF_HOME` and
`TORCH_HOME`, set at build and at run time), readable by the runtime user, uid 1001. The build loads them as that
user and fails if it cannot.

`scripts/smoke-jobs.sh <image>` runs real jobs in the image, on a network with no way out (so no imports): in a
worker, which it kills part-way to check that another finishes its job, and in the API, which must answer its
health checks meanwhile. CI does this whenever something that goes into the image changes (`api-image.yml`).

## Production

`infra/k8s/production` is what ArgoCD deploys and the only place that sets replicas and resources.
`deploy/enclii.yaml` describes the services and leaves those numbers out.

| Workload | Memory | Ephemeral storage | Runs |
|---|---|---|---|
| `nuit-one-api` | 96 MiB, limit 1 GiB | 128 MiB, limit 1 GiB | Requests. Queues jobs |
| `nuit-one-worker` | 2 GiB, limit 4 GiB | 2 GiB, limit 12 GiB | Jobs, one at a time. `emptyDir` of 10 GiB at `/work` |

- **Both run one image**, pinned by one digest: a build that fails moves neither.
- **The worker goes first, and the old one stays until the new one is ready.** The worker is in an earlier ArgoCD
  sync wave, so a release reaches the API only once the new worker is healthy. When it is not, the API and the old
  worker go on as they were, and the sync fails after twenty minutes.
- **Every release needs room for a second worker for a moment**: 2 GiB of memory and 2 GiB of ephemeral storage on one node.
- **A change to the manifests rolls the pods twice.** ArgoCD applies the merge at once with the image already pinned; then
  the release workflow builds, commits a pin, and the worker, the API and the web roll again. That holds for the release
  that adds the worker and for its revert. Check the pods after the pin, not only after the merge.
- The worker receives the database and storage settings and no others.
- **The worker needs the bucket to exist first.** `enclii buckets create` makes it, with a key that opens only that
  bucket, and writes the settings into `nuit-one-secrets`; the endpoint is there as `R2_ENDPOINT_URL`. Without them the
  worker's pod does not start. The API and the web start without them and cannot reach any file.

```bash
enclii buckets create nuit-one-stems --project nuit-one --secret-name nuit-one-secrets
```

- **The browser uploads straight to the bucket**, so the bucket needs a CORS rule that allows `PUT` with the
  `Content-Type` header from `https://nuit.one`. Enclii does not set it. Downloads go through the web and need none.

**When a sync failed or is stuck** on the worker, fix or revert, and once the twenty minutes are over sync again: ArgoCD
may not try the same commit twice by itself.

```bash
enclii ops apps sync nuit-one-services --apply --reason "Sync again after the worker was fixed"
```

**To go back, in this order.** Each step is a pull request that reverts a merge commit, and each ends with a build and a pin
([migrations.md](./migrations.md), «Taking a release back»):

1. Revert the release that added the worker and set `API_RUNS_JOBS=false`. The worker hands its job back and the API runs
   the queue. Queued jobs are kept. Wait for the pin, and check that the API pods run it.
2. Only when that is done and healthy, revert the release that brought the queue, if that too has to go. The other way
   round the release stops half way: the earlier image has no program for the worker, so the new worker never becomes
   healthy and ArgoCD does not go on to the API. The old worker and the API stay as they were until the first step is done.
   Until the earlier image is built and pinned, separations may fail for lack of memory. Then run `reset-processing`
   ([migrations.md](./migrations.md)).

The jobs need the `jobs` table: see
[migrations.md](./migrations.md) for how it gets there and how a release is taken back. Without the table,
the API's pods do not become ready (`GET /ready`), so a release that came too early leaves the pods before it serving.
