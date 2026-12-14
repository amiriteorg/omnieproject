# omnie-wasm

Omnie Project's core for the browser (ADR-0009 W1, W2, W2b). Two exports for reading, and eight for the person's own
records (below):

- `read_budgetark(bytes, file)` answers JSON, `{"ok": <Plan>}` or `{"error": "<code>"}`, the same `Plan` and codes the
  desktop sends its webview.
- `portfolio(plans_json)` takes a JSON array of the `Plan`s that answered `ok` and gives
  `{"projects": [...], "totals": {...}}`: the rows and totals the desktop builds with
  `omnie_core::overview::portfolio(&plans, None, |_| None, CURRENCY)` and `totals` when e-conomic isn't read, or
  `{"error": "invalid-plans"}`. Setting aside two files that name the same project (the desktop's `gather`) is the
  caller's, before this.

## The person's own records (W2b)

`budget_edits`, `budget_edit_set`, `budget_edit_remove`, `phases`, `phase_set`, `phase_remove`, `crew`, `crew_save`,
`commitments`, `commitments_save`, `closes` and `closes_save` (`src/local.rs`) are the desktop's rules for budget edits,
phases, the crew plan, the commitments and the monthly closes, which are `crates/omnie-local`'s.
Each takes the file's current text (`undefined` when there is no file yet), the change as the JSON the desktop's command
takes its arguments as, `closes` also takes the month its file is named for (a file holding another month's closes is unreadable), and, for
`budget_edit_set`, `phase_set` and `closes_save`, `now`: seconds since 1970 as a BigInt, which the
page reads from its own clock (`Math.floor(Date.now() / 1000)`). The module reads no clock and no file.

They answer `{"ok": {"file": "<the text to write>", "answer": <what the desktop's command answers>}}` (a read has no
`file`), or `{"error": "<code>"}` with the code the desktop sends: `budget-edits-unreadable`, `phases-unreadable`,
`crew-unreadable` (a file that can't be read, which the caller leaves as it is), `invalid-request`,
`budget-edit-invalid-amount`, `budget-edits-too-many`, `phase-unknown`, `phase-invalid-date`, `phases-too-many`,
`crew-too-large`, `commitments-changed` and `closes-changed` (a save made from an older revision of the file), `closes-immutable` (a save
that would change or drop a close kept) and the others in `omnie-local`. Keeping the file, locking it and telling the other tabs is the worker's.

## A trap leaves the instance unusable

On `wasm32-unknown-unknown` a Rust panic is an abort, not an unwind. `catch_unwind`, which `omnie-files` uses
around calamine so a malformed file is an error on the desktop, does nothing there. An abort reaches JavaScript
as a `WebAssembly.RuntimeError` (a trap), and the instance's memory is then in an unknown state.

The web worker that calls `read_budgetark` must therefore:

1. catch the `WebAssembly.RuntimeError`;
2. discard the instance, and instantiate a new one;
3. answer that file as `unreadable`.

It must never call into the instance that trapped. `tests/parity.mjs` shows the pattern: a trap fails the case
that caused it, with the case named, and the next case runs on a fresh instance.

## Size

Input over 20 MiB (`omnie_files::limits::FILE_BYTES`) answers `too-large` before it is read. Pass the bytes by
value and check their length before the call where you can: the wasm-bindgen glue copies them into wasm memory
once, before any Rust code runs.

## Tests

- `cargo test -p omnie-wasm`: the answer's shape, natively, and (`tests/local.rs`) the records' cases against the shared rules called directly.
- `bun run wasm:parity` (from the repository root): the same inputs through the native reader and the wasm build in
  Node, which must give the same JSON; the portfolio of the plans that read too, against the native one, and the records' cases (`tests/common/local_cases.rs`, written out by the example) with the same codes and the same file text. Needs `wasm-bindgen-cli` at the version `Cargo.lock` holds.
