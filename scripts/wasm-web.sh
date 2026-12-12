#!/usr/bin/env bash
# Builds omnie-wasm for the web build (ADR-0009 W2): release for wasm32, then wasm-bindgen --target web into
# apps/desktop/src/lib/web/pkg/. That directory is build output: git-ignored, never committed. Only `build:web` needs
# it; the desktop build neither builds nor carries it. Needs the wasm32-unknown-unknown target and wasm-bindgen-cli at
# the version Cargo.lock holds (see scripts/wasm-parity.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
version="$(awk '/^name = "wasm-bindgen"$/ { getline; gsub(/[^0-9.]/, "", $0); print; exit }' Cargo.lock)"
if ! command -v wasm-bindgen >/dev/null || [ "$(wasm-bindgen --version | awk '{print $2}')" != "$version" ]; then
  echo "wasm-bindgen-cli $version is needed: cargo install wasm-bindgen-cli --version $version --locked" >&2
  echo "If it is installed, check that ~/.cargo/bin is on PATH (this shell may not have it)." >&2
  exit 1
fi
out=apps/desktop/src/lib/web/pkg
cargo build --locked -q --release --target wasm32-unknown-unknown -p omnie-wasm
rm -rf "$out"
wasm-bindgen --target web --out-dir "$out" target/wasm32-unknown-unknown/release/omnie_wasm.wasm
# wasm-bindgen's `init` returns the first instance for ever. After a trap (a Rust panic is an abort on wasm) the instance
# is unusable and a new one is needed (crates/omnie-wasm/README.md), so the glue gets one export that forgets the
# instance. It reaches the glue's own module-level state, so it is appended to the file; a glue without that state fails here.
for state in "let wasmModule, wasmInstance, wasm;" "let __wbg_init_promise;"; do
  grep -qF "$state" "$out/omnie_wasm.js" || { echo "wasm-bindgen's glue no longer has '$state': update wasm-web.sh" >&2; exit 1; }
done
cat >> "$out/omnie_wasm.js" <<'JS'

export function discard() {
    wasm = undefined;
    wasmInstance = undefined;
    wasmModule = undefined;
    __wbg_init_promise = undefined;
    cachedDataViewMemory0 = null;
    cachedUint8ArrayMemory0 = null;
}
JS
# The worker's way to an instance, run twice here as it runs in the browser: `default({ module_or_path: bytes })`, a read of
# a synthetic Budgetark and the portfolio of its plan, then `discard()` and the same again on a new instance.
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cargo run --locked -q -p omnie-wasm --example parity_fixtures -- "$work/fixtures"
node --input-type=module -e '
import { readFileSync } from "node:fs";
const [glueFile, wasmFile, fixtures] = process.argv.slice(1);
const glue = await import(glueFile);
const wasm = readFileSync(wasmFile);
const manifest = JSON.parse(readFileSync(`${fixtures}/manifest.json`, "utf8"));
const first = manifest.find((m) => m.kind === "workbook");
const book = new Uint8Array(readFileSync(`${fixtures}/${first.id}.bin`));
const plans = readFileSync(`${fixtures}/portfolio.plans.json`, "utf8");
const seen = [];
for (const round of [1, 2]) {
  await glue.default({ module_or_path: wasm });
  const read = glue.read_budgetark(book, first.file);
  if (!read.startsWith("{\"ok\"")) throw new Error(`instance ${round} read ${read.slice(0, 80)}`);
  const rows = JSON.parse(glue.portfolio(plans));
  if (!Array.isArray(rows.projects) || rows.projects.length < 3) throw new Error(`instance ${round} gave ${JSON.stringify(rows).slice(0, 80)}`);
  // Own records of the person, with the time passed in as a BigInt of seconds (nothing in the module reads a clock).
  const phase = JSON.parse(glue.phase_set(undefined, JSON.stringify({ project: "1", projectName: "x", phase: "solgt", from: "2026-12-01" }), 1796985612n));
  if (phase.ok?.answer?.changes?.[0]?.at !== "2026-12-11T10:40:12Z") throw new Error(`instance ${round} phase_set gave ${JSON.stringify(phase).slice(0, 120)}`);
  if (JSON.parse(glue.crew(undefined)).ok?.answer?.people?.length !== 0) throw new Error(`instance ${round} crew gave something else`);
  seen.push(read);
  glue.discard();
}
if (seen[0] !== seen[1]) throw new Error("the second instance read differently from the first");
' "$PWD/$out/omnie_wasm.js" "$out/omnie_wasm_bg.wasm" "$work/fixtures"
ls -l "$out/omnie_wasm_bg.wasm" | awk '{print "omnie_wasm_bg.wasm: " $5 " bytes"}'
