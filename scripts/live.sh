#!/usr/bin/env bash
# Runs Omnie Project for one real organization on this machine: its live e-conomic through Omnie Connect,
# and its Budgetark workbooks (plan §5.2). Not the demo: no demo controls, and nothing invented.
#
#   bun run live                    the organization's e-conomic projects; Budgetarks come in through Import
#   bun run live -- <folder>        also its Budgetark workbooks (.xlsx) from <folder>, read into memory only
#
# The organization, its Connect URL and token are configured in ~/.config/omnieproject (OMNIE_CONNECT_DIR;
# see apps/api/src/live.ts), outside this repository. Workbooks are never written anywhere, and a folder
# inside the repository is refused. Listens on 127.0.0.1 only; PORT defaults to 4792.
set -euo pipefail
cd "$(dirname "$0")/.."
repo="$(pwd -P)"
folder=""
for arg in "$@"; do
  case "$arg" in
    -*) echo "Unknown option: $arg" >&2; exit 2 ;;
    *) [ -z "$folder" ] || { echo "One folder only" >&2; exit 2; }; folder="$arg" ;;
  esac
done

inside() {
  case "$1/" in "$repo"/*) return 0 ;; *) return 1 ;; esac
}

# Only the folder given here: never one left in the shell's environment, which skipped the check below.
unset OMNIE_DEMO_WORKBOOKS
if [ -n "$folder" ]; then
  [ -d "$folder" ] || { echo "No such folder: $folder" >&2; exit 2; }
  abs="$(cd "$folder" && pwd -P)"
  if inside "$abs"; then echo "Keep client workbooks outside the repository ($abs is inside it)." >&2; exit 2; fi
  export OMNIE_DEMO_WORKBOOKS="$abs"
fi

cfg="${OMNIE_CONNECT_DIR:-$HOME/.config/omnieproject}"
[ -d "$cfg" ] || { echo "No live configuration folder: $cfg (see apps/api/src/live.ts)" >&2; exit 2; }
cfgabs="$(cd "$cfg" && pwd -P)"
if inside "$cfgabs"; then echo "Keep the live configuration outside the repository ($cfgabs is inside it)." >&2; exit 2; fi
export OMNIE_CONNECT_DIR="$cfgabs" OMNIE_ORGANIZATION=1

bun run --cwd apps/web build >/dev/null
export OMNIE_WEB_DIST=apps/web/dist PORT="${PORT:-4792}" HOST=127.0.0.1
echo "Omnie Project on http://127.0.0.1:$PORT"
exec bun apps/api/src/server.ts
