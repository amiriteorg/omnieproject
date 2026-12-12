#!/usr/bin/env bash
# Parity between the native reader and the wasm build (ADR-0009 W1). Needs the wasm32-unknown-unknown target,
# wasm-bindgen-cli at the version Cargo.lock holds (cargo install wasm-bindgen-cli --version <it> --locked) and node.
# Builds into a temporary directory outside the repository.
set -euo pipefail
cd "$(dirname "$0")/.."
version="$(awk '/^name = "wasm-bindgen"$/ { getline; gsub(/[^0-9.]/, "", $0); print; exit }' Cargo.lock)"
if ! command -v wasm-bindgen >/dev/null || [ "$(wasm-bindgen --version | awk '{print $2}')" != "$version" ]; then
  echo "wasm-bindgen-cli $version is needed: cargo install wasm-bindgen-cli --version $version --locked" >&2
  echo "If it is installed, check that ~/.cargo/bin is on PATH (this shell may not have it)." >&2
  exit 1
fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cargo run --locked -q -p omnie-wasm --example parity_fixtures -- "$work/fixtures"
cargo build --locked -q --release --target wasm32-unknown-unknown -p omnie-wasm
wasm-bindgen --target nodejs --out-dir "$work/wasm" target/wasm32-unknown-unknown/release/omnie_wasm.wasm
node crates/omnie-wasm/tests/parity.mjs "$work/wasm" "$work/fixtures"
