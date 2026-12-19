# Schema migrations

> Last updated: 2026-12-19

The schema is the SQL in `packages/db/src/migrations`, in order. `0000_baseline` is the schema as it was
when migrations began; `0001_jobs` adds the `jobs` table. To change the schema, edit
`packages/db/src/schema`, run `pnpm db:generate` and commit what it writes.

The tool is in the API image as `node dist/migrate.js`:

| Command | Does |
|---|---|
| `status` | Read only. What is applied, what is pending, and how the database compares with the baseline |
| `baseline` | On a database that had its tables before migrations existed: records `0000_baseline` as applied if the database matches it. Changes no application table |
| `up` | Applies what is pending, all of it or none. Refuses a database that has tables and no record of migrations |
| `reset-processing` | After a release was taken back: frees what it left unfinished (see below) |

Every command prints the status first. Locally: `pnpm --filter @nuit-one/db migrate:status`,
`migrate:baseline` and `migrate`.

## What the comparison covers

`baselineDifferences` is what the baseline has and the database lacks or has otherwise. Any entry stops
`baseline`:

- tables and columns that are missing;
- a column's type, nullability and default value (without its type cast);
- primary, unique and foreign keys, by their columns, what they refer to and the delete rule. Names may differ,
  and a plain unique index counts as a unique key;
- an extra column that is required and has no default, because the code could not insert a row.

`notInBaseline` is what the database has besides: other tables, columns and keys, indexes, checks, triggers
and row security. It is reported and does not stop anything. Read it: row security in particular decides what
the service can see.

## In production

Nothing migrates on its own. Suspended CronJobs (`infra/k8s/production/db-jobs.yaml`) hold the commands, and
an operator triggers them through Enclii. Without `--apply` a command prints its plan. They receive only the
database address.

They run from the API image that is pinned, so first wait until the release that brings the migration is pinned and
its API pods run that digest. Before that the job runs the image before it, which fails with «Cannot find module».

```bash
enclii ops jobs trigger nuit-one-db-status --project nuit-one -n nuit-one --apply --reason "Read the schema status"
```

```bash
enclii ops jobs trigger nuit-one-db-baseline --project nuit-one -n nuit-one --apply --reason "Record the schema baseline"
```

```bash
enclii ops jobs trigger nuit-one-db-migrate --project nuit-one -n nuit-one --apply --reason "Apply pending migrations"
```

### Reading what a job printed

A trigger answers with the name of the job it created (`data.job`), not with its output. The pod's name starts with
it, and this lists the pods, with their phase and image:

```bash
enclii ops pods diagnose --project nuit-one -n nuit-one --json
```

The output is in the pod's log, which is read by the pod's name. Put that name in `POD`, then:

```bash
enclii ops pods logs "$POD" --project nuit-one -n nuit-one --tail 400
```

- `status`: go on only when `baselineDifferences` is empty and `canCreate` is `true`. If `canCreate` is `false`, stop: the
  service's role may not create what the migrations add.
- A line that says the database does not accept connections yet is normal at the start: a new pod is refused for some
  seconds, and the command waits up to 90.
- `baseline` ends with `Baseline recorded as applied`.
- `up` ends with `Applied: 0001_jobs`, or on an empty database with `Applied: 0000_baseline, 0001_jobs`.

### Order of releases

The migration goes out in an earlier release than the code that depends on it, and the second release is merged after
`status` shows the migration applied. `GET /ready` on the API answers 200 once the database has the table the code
needs, so a release that is merged too early does not take over: its pods never become ready and the old ones stay.

When the releases are stacked pull requests:

- **Use a merge commit, not a squash.** The way back below is `git revert -m 1`, which refuses a commit that is not a
  merge, and after a squash the next pull request conflicts with its own earlier commits.
- **Before each merge, confirm that the head is the commit whose checks passed.**
- **After each merge, set the next pull request's base to `main`** by hand. Merged branches are kept here, so GitHub does
  not do it. Changing the base does not run the checks again.
- **Never merge a pull request of the stack into the branch below it.** The first merge to `main` would then carry all of
  them at once, the code together with the migration it waits for.

## When `baseline` refuses

It has recorded nothing and the service is not affected. The list says how the database differs from
`0000_baseline`, and the baseline has to describe the database as it is. Until it is recorded somewhere, it can
still be corrected:

1. Edit `packages/db/src/schema` so that it describes the database: for each entry, make the schema say what the
   database has.
2. Delete everything in `packages/db/src/migrations`, put `{ "version": "7", "dialect": "postgresql", "entries": [] }`
   in `meta/_journal.json`, leave the `jobs` table out of `schema/index.ts` and run
   `pnpm db:generate --name baseline`.
3. Put the schema back as the code needs it, without `jobs`, and run `pnpm db:generate --name align`. This is the
   fix-up: it changes the database where the two differ. Read its SQL, above all anything that drops or
   tightens a column that holds rows.
4. Put `jobs` back and run `pnpm db:generate --name jobs`.
5. Release, then run `status`, `baseline` and the migration again.

An entry that says a table is missing for every table means the database is empty: run the migration, which builds it.

## Taking a release back

Revert its merge commit through a pull request: the Revert button on the merged pull request makes it, or
`git revert -m 1` on a branch. Merging that runs the checks, a build and a pin like any release, so wait for the pin and
for the API pods to run it. Do not revert the pin commit alone: the manifests would stay ahead of the image.

A schema change stays. Nothing earlier than the release reads what it added.

Whatever was being processed at that moment stays at `processing` with nobody working on it. Once the earlier
release is running, free it:

```bash
enclii ops jobs trigger nuit-one-db-reset-processing --project nuit-one -n nuit-one --apply --reason "Free what the withdrawn release left unfinished"
```

It runs, in one transaction:

```sql
update jobs set state = 'error', error = 'Stopped. Please try again.', stage = null,
                lease_expires_at = null, finished_at = now(), updated_at = now()
  where state in ('queued', 'running');
update tracks set status = 'uploaded'
  where status = 'processing' and content_source_id is null and r2_key is not null;
update content_sources set status = 'error' where status = 'processing';
```

An uploaded track can then be processed again, and importing a URL again starts over and brings its waiting
tracks back. It refuses while a worker holds a job; a job whose worker is gone is free within two minutes.
`node dist/migrate.js reset-processing --force` skips that check. A release from before the queue keeps its work in memory
and marks tracks `processing` while it separates or imports them, and the command cannot tell those from abandoned
ones: run it when nobody is importing or separating.
