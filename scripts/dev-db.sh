#!/usr/bin/env bash
# A local PostgreSQL for development and the database tests (ADR-0005). Uses the current Docker context;
# set DOCKER_CONTEXT to pick another. The container listens on localhost only and holds test data only.
set -euo pipefail

IMAGE="postgres:18.7-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71"
NAME="omnie-postgres"
PORT="${OMNIE_PG_PORT:-54329}"
URL="postgres://omnie:omnie@127.0.0.1:${PORT}/postgres"

case "${1:-}" in
  start)
    if ! docker ps --format '{{.Names}}' | grep -qx "$NAME"; then
      docker run -d --rm --name "$NAME" -e POSTGRES_USER=omnie -e POSTGRES_PASSWORD=omnie \
        -p "127.0.0.1:${PORT}:5432" "$IMAGE" >/dev/null
    fi
    # TCP readiness: the entrypoint's temporary init server listens on the socket only.
    for _ in $(seq 1 120); do
      docker exec "$NAME" pg_isready -h 127.0.0.1 -U omnie -q && break
      sleep 0.5
    done
    docker exec "$NAME" pg_isready -h 127.0.0.1 -U omnie -q
    echo "OMNIE_TEST_DATABASE_URL=$URL"
    ;;
  stop)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    ;;
  url)
    echo "$URL"
    ;;
  *)
    echo "usage: scripts/dev-db.sh start|stop|url" >&2
    exit 2
    ;;
esac
