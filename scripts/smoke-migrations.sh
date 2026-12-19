#!/usr/bin/env bash
# Runs the migration commands from a built image the way the production CronJobs do (uid 1001, no
# capabilities, only the database address), against a database that predates migrations.
#
#   scripts/smoke-migrations.sh <image>
set -euo pipefail

image=$1
run=nuit-migrate-$$
trap 'docker rm -f "$run-db" "$run-api" >/dev/null 2>&1; docker network rm "$run" >/dev/null 2>&1 || true' EXIT

sql() { docker exec -i "$run-db" psql -U postgres -Atq -v ON_ERROR_STOP=1 "$@"; }
migrate() {
  docker run --rm --network "$run" --user 1001 --cap-drop ALL --security-opt no-new-privileges --memory 256m \
    -e DATABASE_URL="postgres://postgres@$run-db:5432/postgres" "$image" node dist/migrate.js "$1" | tee /dev/stderr
}
expect() {
  local output
  output=$(cat)
  grep -qF "$1" <<<"$output" || { echo "FAILED: expected «$1»" >&2; exit 1; }
}

docker network create --internal "$run" >/dev/null
docker run -d --name "$run-db" --network "$run" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16 >/dev/null
until sql -h localhost -c 'select 1' >/dev/null 2>&1; do
  [ $SECONDS -lt 60 ] || { echo "the database did not start" >&2; exit 1; }
  sleep 1
done
sql < packages/db/src/migrations/0000_baseline.sql

# What GET /ready answers: ready <status>
ready() {
  local deadline=$((SECONDS + 60)) got=
  until [ "$got" = "$1" ]; do
    [ $SECONDS -lt $deadline ] || { echo "FAILED: /ready answers «$got», expected $1" >&2; exit 1; }
    got=$(docker exec "$run-api" node -e 'fetch("http://localhost:3001/ready").then((r) => console.log(r.status), () => {})') || true
  done
  echo "/ready answers $1"
}
docker run -d --name "$run-api" --network "$run" --user 1001 \
  -e DATABASE_URL="postgres://postgres@$run-db:5432/postgres" "$image" >/dev/null
ready 503

migrate status | expect '"baselineDifferences": []'
migrate baseline | expect 'Baseline recorded as applied'
migrate up | expect 'Applied: 0001_jobs'
ready 200
migrate status | expect '"pending": []'
migrate reset-processing | expect 'Reset: {"jobs":0,"tracks":0,"contentSources":0}'
echo OK
