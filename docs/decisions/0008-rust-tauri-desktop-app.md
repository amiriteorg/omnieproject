# ADR-0008: Omnie Project becomes a Rust and Tauri desktop app

- **Status:** accepted
- **Date:** 2026-12-06
- **Decided by:** the product owner, 2026-12-06: "make the UI way simpler/cleaner, and make it a
  rust/tauri app highly optimized to work with omnieconnect, other agent/ai model/providers, and
  excel/csv and many other fileformats/api's". The owner delegated the design choices ("you decide").
- **Plan items:** DESK-001 (brought forward from P1), IMP-003 (new: local file sources), AI-001 (new:
  model providers and agents), WEB-001 (its screens move into the desktop app)
- **Amends:**
  - [ADR-0001](0001-project-uses-connect.md): local file sources (decision 5).
  - [ADR-0004](0004-runtime-tooling-and-layout.md): the desktop app's runtime is Rust; Bun stays for the
    server until step 6.
  - [ADR-0006](0006-web-app-and-demo.md): the web app is replaced once the desktop app covers it, and
    decision 5's importer stays on the user's machine instead of moving to Connect (decision 5 here).
  - [ADR-0007](0007-importing-budgetark-in-the-app.md): a file on the user's disk isn't uploaded to Connect
    to be parsed (decision 5).
- **Holds unchanged:**
  - [ADR-0002](0002-live-reads-no-parallel-database.md);
  - [ADR-0003](0003-customer-hosted-project-rejected.md);
  - [ADR-0005](0005-database-and-tenant-isolation.md): its schema, its SQL and the rules the database
    enforces. Its TypeScript tooling (postgres.js, the migration runner, `ProjectCommands`, tests on Node
    and Bun) is for step 6's ADR to keep or replace.

  Omnie's own records stay in PostgreSQL on the operator's servers, and the desktop app is a client of
  them (decision 6).

## Context

Since ADR-0006, Omnie Project has been a Bun API with a React web app, run on the operator's machine
for the pilot. Plan §8 had Tauri as a later shell around the web app. The owner now wants three things:

1. A desktop app with a much simpler interface.
2. A Rust core that is fast and light.
3. The app working well with Omnie Connect, with other agents and AI model providers, and with Excel,
   CSV and many other file formats and APIs.

These constraints don't change:
- Client data never leaves the client's control without a reason they agreed to ("never upload
  publically client data").
- e-conomic's data is read live and never kept (ADR-0002).
- Money is exact.
- Everything a person reads is in Danish and English, with Danish as the default.

## Decision

### 1. A desktop app with a Rust core

- Omnie Project ships as a Tauri 2 app for macOS, Windows and Linux.
- The Rust core in the app does the reading:
  - it reads Omnie Connect and the local files;
  - it keeps the read model the screens and agents share.

  The webview only renders, and asks the core through Tauri commands.
- Omnie's records, and the commands that change them (imports committed, decisions, forecasts, close),
  stay on the Project server (decision 6). Today that is the Bun API. With step 6 it is a Rust server
  with its own ADR. The desktop app is their client and never their store.
- The webview loads nothing from the network. Its Content-Security-Policy allows only the app's own
  assets and its IPC.

The Bun API and the web app keep working until step 6 replaces the server and the desktop app covers the
web app's screens. The parity list is under Consequences.

### 2. Layout

The layout is a Cargo workspace at the repository root, next to the Bun workspace. Each crate arrives
with the first code that needs it:

| Path | Contents | Arrives with |
|---|---|---|
| `crates/omnie-core` | Pure code with no I/O and no async runtime: exact money, the Connect API v1 types and their validation, and the read model | this ADR |
| `crates/omnie-connect` | The Omnie Connect API client: HTTPS (rustls), timeouts, the organization header, and errors as values | this ADR |
| `crates/omnie-files` | Local file sources (IMP-003): xlsx, xlsm, xlsb, xls and ods, plus csv, tsv and json. Bounded readers, and the Budgetark template | the next change |
| `crates/omnie-ai` | Model providers and agents (AI-001): Anthropic, and the OpenAI-compatible APIs (OpenAI, Mistral, OpenRouter, a local Ollama or LM Studio). Also an MCP server for other agents | after the app |
| `apps/desktop` | The Tauri shell (`src-tauri`) and the simplified interface | after the file sources |

`omnie-core` must compile without a network, a file system or a clock. Code that has side effects
takes them as arguments, as `packages/` does today (ADR-0004).

### 3. Exact money in Rust

- An amount is an `i128` count of 10⁻¹² units. That is exact for every amount the Connect contract
  allows: at most 18 integer and 12 fraction digits, so a raw value below 10³⁰.
- It is also exact for sums of up to ten million of them.
- Arithmetic is checked. An overflow is an error, never a wrapped value.
- `rust_decimal` was rejected because it holds 28 significant digits, and the contract allows 30.
- Rounding happens only for display, half away from zero (ADR-0004 decision 6).
- Ratios, such as margins, come with the finance port (below). They will divide using 256-bit
  intermediates, never floating point.

### 4. One contract, checked from both sides

- The Rust types for Connect API v1 accept what the vendored zod contract
  (`packages/connect-client/src/contract.ts`) accepts, and refuse what it refuses.
- The known exceptions all fail closed: Rust refuses a few JSON texts zod would read. They are listed in
  `crates/omnie-core/src/strict.rs`. One of them, a lone UTF-16 surrogate escape (`\ud800`), can come from
  `JSON.stringify`. In Rust it makes the whole answer invalid, where the TypeScript client would show the
  text. Connect sending well-formed strings (`toWellFormed()`) closes that gap: omnieconnect
  issue #14.
- `scripts/contract-cases.ts` runs zod on a list of valid and invalid values and writes the outcomes
  to `crates/omnie-core/tests/contract-cases.json`. The Rust tests replay the file.
- CI regenerates the file and fails if it changed. So a contract change can't leave the Rust side
  behind unnoticed.

### 5. Local file sources: an amendment to ADR-0001

- Files are read on the user's machine by `omnie-files`. That crate is a local Connect adapter: it
  turns a file into the same provider-neutral records Connect serves.
- The controlling code still never sees a provider's shape or a file's layout. Only `omnie-files` knows
  them, just as only Connect knows e-conomic.
- Uploading a client's workbook to a server only to parse it would send client data off the machine
  for nothing. So IMP-001's upload to Connect is dropped for files on the user's disk. Connect keeps the
  sources that need its server: e-conomic and other APIs.
- Readers are bounded, as ADR-0006 and ADR-0007 require. They limit size, inflation, rows and columns,
  read cached values only, and never evaluate formulas or follow external links.

### 6. Where data lives doesn't change

This decision keeps ADR-0002, ADR-0003 and ADR-0005 exactly as accepted.

- **e-conomic's figures** stay in memory only (ADR-0002).
- **Omnie's own records** stay in PostgreSQL on the operator's servers (ADR-0002 decision 1, ADR-0005):
  budgets and revisions, forecasts, change orders, decisions, approvals and the audit trail. There is one
  database per organization, and the database enforces immutability. The desktop app is a client: it
  shows these records and asks for changes, but never holds them.
  - Until the Project server serves them to the app (step 6), they stay where they are today, in the Bun
    app.
  - A customer's installation therefore doesn't make the customer host Omnie's data. ADR-0003 rejected
    that, and this ADR doesn't revisit it.
- **On the user's disk**, readable by its owner only, are:
  - the app's settings;
  - for the operator's pilot installation only, what `bun run live` already keeps in
    `~/.config/omnieproject`:
    - the Connect settings and token, until the keychain (step 4a);
    - the pairing file.

  The pairing file is a pilot-only exception to ADR-0005 decision 8, which keeps the link from a project
  to its source in `source_link`, versioned and audited. The pairings move there with step 6.
- **The Budgetarks** are the customer's own files (ADR-0002 decision 2). They're read from the folder
  the person chooses, into memory. An imported Budgetark becomes Omnie's record only when it is approved,
  in the database.
- **Credentials** go into the operating system's keychain:
  - AI provider keys from the start, with AI-001 in step 4: no provider key is ever written to a file.
  - The Connect token in step 4a, its own change. `bun run live` reads the same `connect-token` file, so both
    readers move together. Until then the token stays in that file, readable by its owner only, as before
    AI-001. (Amended 2026-12-07; this ADR first had the token move in step 4 too.)

### 7. Distributing the app needs organization-scoped Connect tokens and sign-in first

- Project's Connect token is a service token: with it, any organization ID can be named.
- That is safe while the only installation is the operator's own machine.
- Before the app is installed for any customer, two things must exist, and the app must use them:
  - Connect tokens that can read one organization only (owned in omnieconnect);
  - sign-in (ID-001), so the Project server knows who is asking.

  Both are release conditions for DESK-001.

### 8. Agents and AI model providers (AI-001)

- AI is off by default and never required (plan §1.1).
- AI never approves anything (FIN-014) and never computes an authoritative figure. It answers through
  the same read model the screens use, and shows the figures it used.
- Each provider is configured by the user with their own key. A provider on this machine (Ollama, LM
  Studio) is a first-class choice.
- Sending client figures to a provider on the internet needs the organization's explicit consent,
  given per provider. The app shows what a question will send before it sends it.
- Figures read from e-conomic are bound by e-conomic's terms to the purpose e-conomic approves (D-5),
  so the organization's consent isn't enough for them. The request as drafted tells e-conomic that
  Omnie Project uses no generative AI in this phase. So, until e-conomic's answer covers AI:
  - nothing read from e-conomic goes to any model, not even one on this machine;
  - questions use the Budgetark's figures and Omnie's own alone.

  Once the answer covers AI, models on this machine may get e-conomic's figures. Providers on the
  internet get them only once the answer also covers that recipient. Each step is a reviewed change to
  one constant in `omnie-ai` (`ECONOMIC_DATA_TO_AI`, `ECONOMIC_DATA_MAY_LEAVE_THE_MACHINE`).
- Other agents (T3 Code, Invincible, Claude Code, Codex and others) reach Omnie through an MCP server on
  stdio, served by the app's own binary started with `--mcp`:
  - The user adds it to their agent host's MCP settings; the app shows the exact command.
  - It is read-only.
  - It never listens on a network port.
  - Those agents send what they read to their own model provider, usually on the internet. So the MCP
    server follows the same rules as a provider on the internet:
    - it is off by default;
    - it serves nothing until the organization has consented;
    - it serves the Budgetark's figures and Omnie's own only, and withholds figures read from e-conomic
      until e-conomic's answer to D-5 covers that.

### 9. A simpler interface

There are three places:
- **Projekter:** one list, with every project's sold, budget, cost to date, invoiced, left to invoice
  and status.
- **Projekt:** one page per project: the key figures, its sources and one chart.
- **Kilder:** Connect, files and AI.

**Amended 2026-12-07:** the product owner's goal is to run projects entirely from Omnie (budgets,
scheduling, timelines and finances), so the app grows by one place at a time, each reviewed:
- **Tidslinje** (DESK-003): every project over its Budgetark's month columns, earliest start first.
- **Projekt** shows its finances by cost type and month (DESK-002) as well as its key figures.
- **Eksportér** (DESK-004) on the list and on a project's finances saves a CSV file. The webview builds the
  text, with its labels and number formats; one command, `save_export`, asks where with the system's save
  dialog and writes that one file. The webview still has no file system access: it suggests a plain file name
  and nothing else. Each figure read from e-conomic carries when it was read, and a report a person exports
  is theirs (ADR-0002 decisions 5 and 7).

A new place still needs a reason in the owner's goal and the same review as any change; the interface
stays as small as that goal allows.

The UI is React 19 with Vite, which the repository already uses and reviewed, with no router or
component library. The texts and number formats come from `packages/localization`. The core returns
codes, never sentences.

### 10. Toolchain

- Rust 1.99.1 is pinned in `rust-toolchain.toml`.
- `Cargo.lock` is committed, and CI runs `--locked`.
- Direct dependencies are pinned to exact versions.
- Like `bunfig.toml`, the lockfile takes only releases at least three days old.
  `scripts/cargo-lock.sh` resolves it with Cargo's `--publish-time`.
- `cargo-deny` (`deny.toml`) checks advisories, licences and sources (crates.io only).
- CI also runs `cargo fmt --check`, `cargo clippy -D warnings` and `cargo test`.
- Property tests use `proptest`, as the TypeScript side uses fast-check.
- `unsafe` is forbidden in our crates.

## Order of work

Each step is one reviewed pull request:

1. This ADR, the Cargo workspace, `omnie-core` (money and the contract) and `omnie-connect`, with CI.
2. `omnie-files`: the tabular readers, and the Budgetark parser ported. The port is tested against the
   TypeScript parser on the synthetic sheets, never on client files.
3. `apps/desktop`: the Tauri shell and the three places, on Connect and local files. Organization mode
   from `bun run live` comes along: pairing by number, removals remembered, and stale pairings.
4. `omnie-ai`: providers, an Ask panel and the MCP server, and the keychain for their keys.
   - Step 4a: the Connect token into the keychain, for the desktop app and `bun run live` together.
5. Organization-scoped Connect tokens in omnieconnect.
6. The Project server in Rust, on the operator's servers. It keeps ADR-0005's PostgreSQL schema, its SQL
   and the rules the database enforces. The finance engine is ported to it (forecast, change orders, close) and must
   pass the golden fixture. The desktop app becomes its client. The Bun API and the web app are then
   removed. This step needs its own ADR and the owner's approval.

## Consequences

- **A second language in the repository.** The checks run in both languages: the Bun ones and the
  Cargo ones. CI gets a Rust job.
- **Parity before removal.** The web app keeps working until the desktop app covers:
  - the portfolio list and the project page;
  - Budgetark import with preview;
  - Connect figures with pairing;
  - Danish and English;
  - and, once step 6's server holds them: commits of imports, forecasts and decisions, and close.
- **The finance engine exists twice** until step 6. The TypeScript one stays authoritative until the
  Rust port passes the same golden fixture and property tests.
- **Plan §5.2's topology stays, with one interim step.** Until the Project server exists, the
  operator's pilot installation reads Connect directly, as `bun run live` does today. Afterwards the
  desktop app is the plan's Tauri client of the Project API.
- **Signing:** signed and notarized artifacts (DESK-001) need the owner's Apple and Windows signing
  identities. Until then, builds are for the operator's own machine.

## Rollback

- Steps 1 to 5 add code next to the Bun stack and remove nothing. Rolling back means deleting
  `crates/`, `apps/desktop`, `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml`, `deny.toml`, the CI job
  and this ADR.
- Step 6 is the point of no easy return, and it needs its own ADR and approval.
