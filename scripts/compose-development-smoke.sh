#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT="kinora-smoke-${UID:-1000}-$$"
WEB_PORT="${KINORA_WEB_PORT:-5199}"
FIXTURE_PORT="${KINORA_FIXTURE_PORT:-18765}"
COMPOSE=(docker compose --project-directory "$ROOT" --project-name "$PROJECT" -f "$ROOT/docker-compose.yml")

cleanup() {
  "${COMPOSE[@]}" down --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

command -v docker >/dev/null || { echo 'docker is required' >&2; exit 2; }
docker compose version >/dev/null || { echo 'Docker Compose v2 is required' >&2; exit 2; }
command -v curl >/dev/null || { echo 'curl is required' >&2; exit 2; }

export WEB_PORT FIXTURE_PORT
"${COMPOSE[@]}" config --quiet
"${COMPOSE[@]}" up --build --detach fixtures web

fixture_binding="$("${COMPOSE[@]}" port fixtures 18765)"
web_binding="$("${COMPOSE[@]}" port web 5199)"
[[ "$fixture_binding" == "127.0.0.1:${FIXTURE_PORT}" ]] || {
  echo "fixture port is not loopback-only: ${fixture_binding}" >&2
  exit 1
}
[[ "$web_binding" == "127.0.0.1:${WEB_PORT}" ]] || {
  echo "web port is not loopback-only: ${web_binding}" >&2
  exit 1
}

for attempt in $(seq 1 40); do
  if curl --fail --silent --show-error "http://127.0.0.1:${FIXTURE_PORT}/health" >/dev/null 2>&1 \
    && curl --fail --silent --show-error "http://127.0.0.1:${WEB_PORT}/" >/dev/null 2>&1; then
    break
  fi
  if [[ "$attempt" == 40 ]]; then
    "${COMPOSE[@]}" ps
    echo 'web-dev and fixture health did not become ready within 80 seconds' >&2
    exit 1
  fi
  sleep 2
done

fixture_uid="$("${COMPOSE[@]}" exec --no-TTY fixtures id -u)"
web_uid="$("${COMPOSE[@]}" exec --no-TTY web id -u)"
[[ "$fixture_uid" != 0 && "$web_uid" != 0 ]] || {
  echo "expected non-root services (fixtures uid=${fixture_uid}, web uid=${web_uid})" >&2
  exit 1
}

printf 'Compose config: valid\nProject: %s\nPublished host bindings: fixtures=%s web=%s\nFixtures /health: HTTP 200\nweb-dev /: HTTP 200\nRuntime UIDs: fixtures=%s web=%s\nProfiles started: fixtures, web-dev only\n' \
  "$PROJECT" "$fixture_binding" "$web_binding" "$fixture_uid" "$web_uid"
