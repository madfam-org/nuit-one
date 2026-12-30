#!/usr/bin/env bash
# Runs the web image and opens the demo the way a person does: the song is created, its page names the
# recordings, and every recording arrives. The unit tests run in the repository, whose folders the image
# does not have.
#
#   scripts/smoke-web.sh <image>
set -euo pipefail
cd "$(dirname "$0")/.."

image=$1
run=nuit-web-smoke-$$
jar=$(mktemp)

cleanup() {
  docker rm -f "$run-db" "$run-web" >/dev/null 2>&1 || true
  docker network rm "$run" >/dev/null 2>&1 || true
  rm -f "$jar"
}
trap cleanup EXIT

fail() {
  echo "FAILED: $*" >&2
  docker logs "$run-web" 2>&1 | tail -40 >&2 || true
  exit 1
}
# Waits up to a minute for a command to succeed: wait_for <what> <command...>
wait_for() {
  local what=$1 deadline=$((SECONDS + 60))
  shift
  until "$@" >/dev/null 2>&1; do
    [ $SECONDS -lt $deadline ] || fail "$what did not start"
    sleep 1
  done
}

docker network create "$run" >/dev/null
docker run -d --name "$run-db" --network "$run" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16 >/dev/null
# Over TCP: the server that first runs the image's own setup listens on the socket only.
wait_for "the database" docker exec "$run-db" psql -h 127.0.0.1 -U postgres -c 'select 1'
for file in packages/db/src/migrations/*.sql; do
  docker exec -i "$run-db" psql -U postgres -q -v ON_ERROR_STOP=1 <"$file"
done

# Outside production the web signs a local person in by itself, so this needs no identity provider.
docker run -d --name "$run-web" --network "$run" -p 127.0.0.1::3000 -e NODE_ENV=development \
  -e DATABASE_URL="postgres://postgres@$run-db:5432/postgres" "$image" >/dev/null
site=http://$(docker port "$run-web" 3000/tcp | head -1)
web() { curl -sS --fail -b "$jar" -c "$jar" "$@"; }
wait_for "the web" web "$site/"

echo "== the page's icon is there"
icon=$(web "$site/" | sed -n 's/.*rel="icon" href="\([^"]*\)".*/\1/p' | head -1)
[ -n "$icon" ] || fail "the page names no icon"
web -o /dev/null "$site/${icon#./}" || fail "the icon $icon is missing"

echo "== the offline installer includes the player and catalogue but skips instrument programs"
installer=$(web "$site/service-worker.js?build=smoke") || fail "the installer is missing"
grep -q '/instruments/catalogue.json' <<<"$installer" || fail "the instrument catalogue is missing"
grep -q '/instruments/player/perform.mjs' <<<"$installer" || fail "the instrument player is missing"
if grep -q '/instruments/programs/' <<<"$installer"; then fail "the shell preloads unselected instruments"; fi

echo "== every twin pack arrives as its provenance says"
# Without a session: the model is a file of the site, like its icon, not a page behind the sign-in.
packs=(apps/web/static/twins/*/*/PROVENANCE.json)
[ -f "${packs[0]}" ] || fail "the repository holds no twin pack"
for provenance in "${packs[@]}"; do
  folder=${provenance#apps/web/static/}
  folder=${folder%/PROVENANCE.json}
  for kind in model twin; do
    file=$(jq -r ".$kind.file" "$provenance")
    want=$(jq -r ".$kind.sha256" "$provenance")
    got=$(curl -sS --fail "$site/$folder/$file" | sha256sum | cut -d' ' -f1) || fail "$folder/$file did not arrive"
    [ "$got" = "$want" ] || fail "$folder/$file arrived as $got, not $want"
    echo "$folder/$file $got"
  done
  for file in PROVENANCE.json NOTICE.md; do
    curl -sS --fail -o /dev/null "$site/$folder/$file" || fail "$folder/$file did not arrive"
  done
done
curl -sS --fail -o /dev/null "$site/twins/CERN-OHL-W-2.0.txt" || fail "the packs' licence did not arrive"

echo "== the guitar demo opens, with the flat fretboard: the 3D stage is off unless it is switched on"
guitar=$(web "$site/practice/guitar/demo") || fail "the guitar demo did not open"
grep -q 'aria-label="Guitar fretboard"' <<<"$guitar" || fail "the guitar demo has no fretboard"
if grep -q 'Guitar neck in 3D' <<<"$guitar"; then fail "the guitar demo shows the 3D stage with the switch unset"; fi

echo "== the demo is created once"
create() { web -X POST -H 'Content-Type: application/json' "$site/api/demo/seed" | sed -n 's/.*"trackId":"\([0-9a-f-]*\)".*/\1/p'; }
track=$(create) || fail "the demo was not created"
[ -n "$track" ] || fail "no song was answered"
[ "$(create)" = "$track" ] || fail "asking again answered another song"

echo "== its page names four recordings, and each arrives"
recordings=$(web "$site/perform/$track" | grep -o '/api/audio/demo/[a-z/-]*\.wav' | sort -u)
[ "$(wc -l <<<"$recordings")" = 4 ] || fail "the page names: ${recordings:-nothing}"
for path in $recordings; do
  answer=$(web -L -o /dev/null -w '%{http_code} %{content_type} %{size_download}' "$site$path") || fail "$path: $answer"
  echo "$path $answer"
  read -r _ type size <<<"$answer"
  [[ $type == audio/* ]] || fail "$path is $type"
  [ "$size" -gt 100000 ] || fail "$path has $size bytes"
done
echo "OK"
