#!/usr/bin/env bash
# Runs the Omnie Project demo: builds the web app and serves it with the API on one origin (plan §5.2).
#
#   bun run demo                    invented data (synthetic Budgetark sheets)
#   bun run demo -- <folder>        your own Budgetark workbooks (.xlsx) from <folder>
#   bun run demo -- <folder> --live also your live e-conomic through Omnie Connect, beside the workbooks;
#                                   configured in ~/.config/omnieproject (see apps/api/src/live.ts)
#
# Workbooks are read into memory at start-up and never written anywhere. Keep them outside this
# repository: the script refuses a folder inside it. Listens on 127.0.0.1 only; PORT defaults to 4791.
set -euo pipefail
cd "$(dirname "$0")/.."
repo="$(pwd -P)"
folder=""
for arg in "$@"; do
  case "$arg" in
    --live) export OMNIE_CONNECT_LIVE=1 ;;
    -*) echo "Unknown option: $arg" >&2; exit 2 ;;
    *) [ -z "$folder" ] || { echo "One folder only" >&2; exit 2; }; folder="$arg" ;;
  esac
done

# Only the folder given here: never one left in the shell's environment, which would skip the check below.
unset OMNIE_DEMO_WORKBOOKS
if [ -n "$folder" ]; then
  [ -d "$folder" ] || { echo "No such folder: $folder" >&2; exit 2; }
  abs="$(cd "$folder" && pwd -P)"
  case "$abs/" in
    "$repo"/*) echo "Keep client workbooks outside the repository ($abs is inside it)." >&2; exit 2 ;;
  esac
  export OMNIE_DEMO_WORKBOOKS="$abs"
else
  export OMNIE_DEMO=1
fi

if [ "${OMNIE_CONNECT_LIVE:-}" = "1" ]; then
  # The live configuration holds a token: it must live outside the repository.
  cfg="${OMNIE_CONNECT_DIR:-$HOME/.config/omnieproject}"
  [ -d "$cfg" ] || { echo "No live configuration folder: $cfg (see apps/api/src/live.ts)" >&2; exit 2; }
  cfgabs="$(cd "$cfg" && pwd -P)"
  case "$cfgabs/" in
    "$repo"/*) echo "Keep the live configuration outside the repository ($cfgabs is inside it)." >&2; exit 2 ;;
  esac
  export OMNIE_CONNECT_DIR="$cfgabs"
fi

bun run --cwd apps/web build >/dev/null
export OMNIE_WEB_DIST=apps/web/dist PORT="${PORT:-4791}" HOST=127.0.0.1
echo "Omnie Project demo on http://127.0.0.1:$PORT"
exec bun apps/api/src/server.ts
