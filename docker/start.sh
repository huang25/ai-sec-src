#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

compose=(docker compose --env-file .env -f docker/compose.yml)
if [ ! -f .env ]; then
  echo 'Copy .env.example to .env and set the deployment credentials.' >&2
  exit 1
fi
"${compose[@]}" config --quiet
# Resolve the same interpolation environment used by Compose.
image=$("${compose[@]}" config --environment | awk '/^NEWAPI_IMAGE=/{print substr($0, index($0, "=") + 1)}')
image=${image:-ai-sec-src-new-api:local}
if ! platform=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image" 2>/dev/null); then
  printf 'new-api image %s is not available locally. See new-api/docs/deploy.md.\n' "$image" >&2
  exit 1
fi
server_platform=$(docker version --format '{{.Server.Os}}/{{.Server.Arch}}')
if [ "$platform" != "$server_platform" ]; then
  printf 'new-api image %s is %s, but the server is %s. Rebuild it for the server architecture.\n' "$image" "$platform" "$server_platform" >&2
  exit 1
fi
"${compose[@]}" build nest-admin web
"${compose[@]}" up -d --no-build --wait --wait-timeout 180 new-api
"${compose[@]}" run --rm --no-deps -T --entrypoint node nest-admin - < docker/init-newapi.cjs
"${compose[@]}" up -d --no-build --wait --wait-timeout 240
"${compose[@]}" ps
