#!/usr/bin/env bash
# Starts the API on the given runtime (bun or node), checks it answers, and stops it with SIGTERM.
# Proves the entry point, not just the app, runs on both runtimes (ADR-0004).
set -euo pipefail

runtime="${1:?usage: scripts/smoke-api.sh bun|node}"
port="${PORT:-8790}"
log="$(mktemp)"

PORT="$port" "$runtime" apps/api/src/server.ts >"$log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; rm -f "$log"' EXIT

for _ in $(seq 1 100); do
  curl -fsS -o /dev/null "http://127.0.0.1:$port/healthz" 2>/dev/null && break
  sleep 0.1
done

curl -fsS "http://127.0.0.1:$port/healthz" | grep -q '"ok":true'
summary="$(curl -fsS "http://127.0.0.1:$port/v1/projects/reference/financial-summary")"
grep -q '"eac":{"amount":"4300000"' <<<"$summary"
status="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/v1/projects/missing/financial-summary")"
[ "$status" = "404" ]

kill -TERM "$pid"
wait "$pid"
echo "smoke ok on $(head -1 "$log")"
