#!/usr/bin/env bash
# Starts the demo (synthetic data, built web app) and checks the page and the workspace API answer on one
# origin, then stops it. Needs apps/web/dist (bun run build:web).
set -euo pipefail

port="${PORT:-8791}"
log="$(mktemp)"
OMNIE_DEMO=1 OMNIE_WEB_DIST=apps/web/dist PORT="$port" bun apps/api/src/server.ts >"$log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; rm -f "$log"' EXIT

for _ in $(seq 1 100); do
  curl -fsS -o /dev/null "http://127.0.0.1:$port/api/healthz" 2>/dev/null && break
  sleep 0.1
done

page="$(curl -fsS "http://127.0.0.1:$port/projects/p801/economy")"
grep -q '<div id="root">' <<<"$page"
csp="$(curl -fsS -D - -o /dev/null "http://127.0.0.1:$port/")"
grep -qi "content-security-policy: default-src 'self'" <<<"$csp"
portfolio="$(curl -fsS "http://127.0.0.1:$port/api/v1/portfolio")"
grep -q '"number":"801"' <<<"$portfolio"
grep -q '"status":"available"' <<<"$portfolio"
status="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: text/plain' "http://127.0.0.1:$port/api/v1/demo/reset")"
[ "$status" = "415" ]

kill -TERM "$pid"
wait "$pid"
echo "demo smoke ok: $(head -1 "$log")"
