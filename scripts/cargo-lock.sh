#!/usr/bin/env bash
# Resolves Cargo.lock from crates published at least three days ago, the same rule bunfig.toml sets
# for npm packages (ADR-0004, ADR-0008). Run it after changing a dependency in a Cargo.toml.
#
# Cargo's --publish-time is still unstable. RUSTC_BOOTSTRAP=1 enables it for this one command only,
# which only chooses versions; nothing is built with unstable features.
set -euo pipefail
cd "$(dirname "$0")/.."
days="${OMNIE_CRATE_MIN_AGE_DAYS:-3}"
if date -v-1d >/dev/null 2>&1; then
  cutoff="$(date -u -v-"${days}"d +%Y-%m-%dT%H:%M:%SZ)"
else
  cutoff="$(date -u -d "${days} days ago" +%Y-%m-%dT%H:%M:%SZ)"
fi
echo "Resolving Cargo.lock from crates published before ${cutoff}"
RUSTC_BOOTSTRAP=1 cargo generate-lockfile -Zunstable-options --publish-time "${cutoff}"
