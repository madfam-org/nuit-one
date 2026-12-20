#!/usr/bin/env bash
# Runs a worker from the image the way production does (uid 1001, no capabilities, the memory limit, a
# scratch volume) on a network with no way out, and gives it a separation of a four-minute piece, a
# transcription, an analysis and a guitar intake (imports need the network). Part-way through the first job the worker is killed; a second one must finish it. Then the API, from the same
# image, runs a job itself, and leaves one alone when it is told that there are workers.
#
#   scripts/smoke-jobs.sh <image>
#
# The music is the repository's own synthetic étude.
set -euo pipefail

image=$1
run=nuit-smoke-$$
# The worker's limits, and the API's while it runs the jobs itself
worker_limits=(--memory 4g --memory-swap 4g --cpus 2 -e OMP_NUM_THREADS=2)
api_limits=(--memory 3g --memory-swap 3g --cpus 1 -e OMP_NUM_THREADS=1)
track=00000000-0000-4000-8000-00000000000a
stem=00000000-0000-4000-8000-00000000000b

cleanup() {
  docker rm -f "$run-db" "$run-first" "$run-second" "$run-api" >/dev/null 2>&1 || true
  docker volume rm -f "$run-storage" "$run-work" >/dev/null 2>&1 || true
  docker network rm "$run" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "FAILED: $*" >&2
  sql "select kind, state, stage, progress, attempts, error from jobs" >&2 || true
  docker logs "$run-second" 2>&1 | tail -40 >&2 || docker logs "$run-first" 2>&1 | tail -40 >&2 || true
  exit 1
}
sql() { docker exec "$run-db" psql -U postgres -At -F ' | ' -c "$1"; }

# Waits until a query answers a value: wait_for <seconds> <value> <query>
wait_for() {
  local deadline=$((SECONDS + $1))
  until [ "$(sql "$3")" = "$2" ]; do
    [ $SECONDS -lt $deadline ] || fail "waited $1 s for «$2» from: $3"
    sleep 1
  done
}

start() { # start <name> <docker options and command...>, with the image where the options end: --
  local name=$1 options=()
  shift
  while [ "$1" != -- ]; do options+=("$1"); shift; done
  shift
  docker run -d --name "$name" --network "$run" --user 1001 --cap-drop ALL --security-opt no-new-privileges \
    -v "$run-storage:/storage" -e STORAGE_MODE=local -e LOCAL_STORAGE_PATH=/storage \
    -e DATABASE_URL="postgres://postgres@$run-db:5432/postgres" "${options[@]}" "$image" "$@" >/dev/null
}
# NUIT_OFFLINE=1 as in production: the guitar engine tracks beats with librosa.
worker() {
  start "$1" "${worker_limits[@]}" -v "$run-work:/work" -e WORKER_SCRATCH_DIR=/work -e NUIT_OFFLINE=1 -- \
    node dist/worker.js
}

docker network create --internal "$run" >/dev/null
docker run -d --name "$run-db" --network "$run" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16 >/dev/null
until sql 'select 1' >/dev/null 2>&1; do
  [ $SECONDS -lt 60 ] || fail "the database did not start"
  sleep 1
done

echo "== migrations, from the image"
docker run --rm --network "$run" -e DATABASE_URL="postgres://postgres@$run-db:5432/postgres" \
  "$image" node dist/migrate.js up

echo "== an original étude in storage"
docker run --rm --user 0 -v "$run-storage:/storage" -v "$run-work:/work" "$image" sh -c "
  mkdir -p /storage/tracks/$track/original /storage/tracks/$track/stems
  python - <<'PY'
import numpy as np
import soundfile
from nuit_transcriber.synthetic import performance_doc, render_audio
audio = render_audio(performance_doc())
song = np.tile(audio, int(np.ceil(240 * 44100 / len(audio))))
song = np.stack([song, song], axis=1)
soundfile.write('/storage/tracks/$track/original/song.wav', song, 44100)
soundfile.write('/storage/tracks/$track/original/etude.wav', audio, 44100)
soundfile.write('/storage/tracks/$track/stems/bass.wav', audio, 44100)
print(f'song {len(song) / 44100:.0f} s, étude {len(audio) / 44100:.0f} s')
PY
  chown -R 1001 /storage /work"

workspace=00000000-0000-4000-8000-000000000001
user=00000000-0000-4000-8000-000000000002
project=00000000-0000-4000-8000-000000000003
enqueue() { # enqueue <kind> <payload>
  sql "insert into jobs (kind, payload, workspace_id, user_id, track_id)
       values ('$1', '$2', '$workspace', '$user', '$track')" >/dev/null
}
sql "insert into projects (id, workspace_id, name, created_by) values ('$project', '$workspace', 'Smoke', '$user');
     insert into tracks (id, project_id, user_id, title, status)
       values ('$track', '$project', '$user', 'Synthetic étude', 'processing');
     insert into stems (id, track_id, stem_type, r2_key, created_by)
       values ('$stem', '$track', 'bass', 'tracks/$track/stems/bass.wav', '$user')" >/dev/null
original="tracks/$track/original/etude.wav"
enqueue split "{\"trackId\":\"$track\",\"r2Key\":\"tracks/$track/original/song.wav\"}"

echo "== the first worker dies part-way through a separation"
worker "$run-first"
wait_for 60 'running | processing' "select state, stage from jobs where kind = 'split'"
docker kill "$run-first" >/dev/null

echo "== the second one takes the job over when the lease runs out"
enqueue transcribe "{\"stemId\":\"$stem\",\"r2Key\":\"tracks/$track/stems/bass.wav\"}"
enqueue analysis "{\"trackId\":\"$track\",\"r2Key\":\"$original\"}"
enqueue guitar "{\"sourceUrl\":null,\"r2Key\":\"$original\",\"prefix\":\"tracks/$track/guitar\"}"
worker "$run-second"
wait_for 1800 0 "select count(*) from jobs where state in ('queued', 'running')"

echo "== results"
sql "select kind, state, attempts, extract(epoch from finished_at - started_at)::int || ' s', error from jobs order by created_at"
[ "$(sql "select count(*) from jobs where state = 'complete'")" = 4 ] || fail "not every job completed"
[ "$(sql "select attempts from jobs where kind = 'split'")" = 2 ] || fail "the separation was not taken over"
[ "$(sql "select count(*) from stems where source = 'demucs'")" = 4 ] || fail "four stems expected"
[ "$(sql "select count(*) from stems where source = 'demucs' and midi_data is not null")" = 4 ] ||
  fail "a separated stem was not transcribed"
[ "$(sql "select status from tracks where id = '$track'")" = ready ] || fail "the track is not ready"
notes=$(sql "select jsonb_array_length(midi_data) from stems where id = '$stem'")
[ "${notes:-0}" -gt 0 ] || fail "no notes transcribed"
[ "$(sql "select count(*) from track_analysis")" = 1 ] || fail "no analysis stored"
docker exec "$run-second" sh -c "ls -l /storage/tracks/$track/stems /storage/tracks/$track/guitar"
docker exec "$run-second" test -s "/storage/tracks/$track/guitar/performance.json" || fail "no guitar document"
docker exec "$run-second" python -c "
import json
models = json.load(open('/storage/tracks/$track/guitar/performance.json'))['engine']['models']
assert models['beats'] == 'librosa', models" || fail "the guitar engine did not track beats with librosa"
[ -z "$(docker exec "$run-second" ls -A /work)" ] || fail "the scratch volume was not cleaned"
docker exec "$run-second" sh -c 'wget -qO- localhost:3002/ready 2>/dev/null || node -e "fetch(\"http://localhost:3002/ready\").then(async r=>{console.log(r.status, await r.text()); process.exit(r.ok?0:1)})"'
peak=$(docker exec "$run-second" cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo 0)
echo "notes: $notes; peak memory of the worker: $((peak / 1024 / 1024)) MiB"
docker stop -t 30 "$run-second" >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' "$run-second")" = 0 ] || fail "the worker did not stop cleanly"

api_health() {
  local deadline=$((SECONDS + 60))
  until docker exec "$run-api" node -e 'fetch("http://localhost:3001/health").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))'; do
    [ $SECONDS -lt $deadline ] || fail "the API did not start"
    sleep 1
  done
}

api_drains() {
  echo "-- it goes on answering for a moment after it is told to stop"
  docker kill --signal TERM "$run-api" >/dev/null
  sleep 3 # well inside the drain, long after an idle worker has stopped
  api_health
  [ "$(docker wait "$run-api")" = 0 ] || fail "the API did not stop cleanly"
}

echo "== the API leaves jobs alone when there are workers"
enqueue transcribe "{\"stemId\":\"$stem\",\"r2Key\":\"tracks/$track/stems/bass.wav\"}"
start "$run-api" "${api_limits[@]}" -e API_RUNS_JOBS=false --
api_health
sleep 5 # two polls of a worker, had there been one
[ "$(sql "select count(*) from jobs where state = 'queued' and attempts = 0")" = 1 ] || fail "the API took a job"
api_drains
docker rm "$run-api" >/dev/null

echo "== and runs them itself otherwise, a whole song included, while it answers"
enqueue split "{\"trackId\":\"$track\",\"r2Key\":\"tracks/$track/original/song.wav\"}"
start "$run-api" "${api_limits[@]}" --
api_health
asked=0 slow=0 row=0 worst=0
deadline=$((SECONDS + 1500))
while [ "$(sql "select count(*) from jobs where state in ('queued', 'running')")" != 0 ]; do
  [ $SECONDS -lt $deadline ] || fail "the API did not finish the jobs"
  asked=$((asked + 1))
  # What the kubelet asks: an answer within a second. Three misses in a row restart the pod.
  if docker exec "$run-api" node -e 'fetch("http://localhost:3001/health", { signal: AbortSignal.timeout(1000) }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))'; then
    row=0
  else
    slow=$((slow + 1)) row=$((row + 1))
    [ $row -le $worst ] || worst=$row
  fi
  sleep 2
done
sql "select kind, state, attempts, extract(epoch from finished_at - started_at)::int || ' s', error from jobs order by created_at desc limit 2"
[ "$(sql "select count(*) from jobs where state = 'complete' and attempts = 1")" = 5 ] || fail "the API did not complete its two jobs at the first attempt"
[ "$worst" -lt 3 ] || fail "the API missed $worst health checks in a row"
peak=$(docker exec "$run-api" cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo 0)
echo "health checks: $asked asked, $slow missed; peak memory of the API: $((peak / 1024 / 1024)) MiB"

api_drains
echo "OK"
