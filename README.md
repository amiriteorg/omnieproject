# Omnie Project

Project financial controlling for Danish project-based contractors. Omnie Project answers, for each
project and across the portfolio: what did we sell it for, what did we budget, where are we today,
where will we end, and why?

It keeps operational baselines, budget revisions, forecasts, change orders, commitments and monthly
close. The accounting system stays authoritative for bookkeeping.

## Omnie Project and Omnie Connect

```text
e-conomic ─┬─▶ Omnie Connect ──(Connect API, read-only)──▶ Omnie Project ──▶ portfolio, forecasts, close
Excel ─────┘   live reads, file parsing, provenance        budgets, approvals, reports
```

Omnie Project never talks to e-conomic or spreadsheets itself. **Omnie Connect** gathers the
data, normalizes it and reports how fresh and complete it is. Omnie Project interprets it financially.
The boundary is in [ADR-0001](docs/decisions/0001-project-uses-connect.md).

## Status

Omnie Project is in active development and used in a pilot. The desktop app is released for macOS (signed and
notarized) and Windows (not yet signed), with signed in-app updates. The web version runs the same app in the browser,
with everything the person keeps staying in the browser ([ADR-0009](docs/decisions/0009-local-first-web-portal.md)).

## Security and licence

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). The code is open source under the
[MIT licence](LICENSE), Copyright (c) 2026 Amirite. The name Omnie, the octopus app icon and the other brand assets
(`apps/desktop/src-tauri/icons`, `apps/desktop/public`) are Amirite's and not covered by the licence: a fork must use
its own name and icon.

## Development

You need Bun 1.4 and Node.js 26. Bun runs everything by default; Node 26 is the tested fallback
([ADR-0004](docs/decisions/0004-runtime-tooling-and-layout.md)).

```sh
bun install                 # frozen in CI; refuses packages younger than 3 days (bunfig.toml)
bun run check               # Biome, typecheck, tests on Node (Vitest), the same tests on Bun
bun run dev:api             # API on http://127.0.0.1:8080, reloads on change
bun run start:api:node      # the same API on Node
scripts/smoke-api.sh bun    # start, probe and stop the API (also: node)
bun run db:start            # PostgreSQL 18 in Docker on localhost:54329, for the database tests
OMNIE_TEST_DATABASE_URL=$(scripts/dev-db.sh url) bun run test:db      # on Node; test:db:bun on Bun
```

| Path                      | What it is                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `apps/api`                | HTTP API (Hono). `src/server.ts` is the only runtime-specific file.                |
| `packages/finance`        | Financial engine: exact money, DB/DG, change orders, EAC, variance, portfolio.     |
| `packages/localization`   | Danish and English: language choice, catalogues, glossary, formatting.             |
| `packages/contracts`      | API schemas (Zod).                                                                 |
| `packages/domain`         | Domain rules and ports: change-order lifecycle, repository and source interfaces.  |
| `packages/connect-client` | The only way to source data: Omnie Connect's vendored contract and a typed client. |
| `packages/database`       | PostgreSQL: control plane, one database per organization, migrations, commands.    |
| `packages/budgetark`      | Reads the pilot's budget workbooks (.xlsx), with cell-level import exceptions.     |
| `packages/demo`           | The demo organization: in-memory workspace and a stand-in for Omnie Connect.       |
| `apps/web`                | The web app (React, Vite, TanStack Router/Query, Tailwind), Danish and English.    |
| `tests/integration`       | Tests against a real PostgreSQL, on Node and on Bun.                               |

### The Rust core and the desktop app

Omnie Project is becoming a Rust and Tauri desktop app ([ADR-0008](docs/decisions/0008-rust-tauri-desktop-app.md)).
The Cargo workspace sits next to the Bun one. You need the Rust toolchain `rust-toolchain.toml` names (`rustup toolchain install` installs it
from that file) and `cargo-deny`.

```sh
cargo fmt --all --check && cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo deny --locked check           # advisories, licences, crates.io only
bun scripts/contract-cases.ts       # after a contract change: what zod accepts, for the Rust tests
bun scripts/budgetark-cases.ts      # after a Budgetark parser change: what TypeScript reads, for the Rust port
scripts/cargo-lock.sh               # after a dependency change: resolve from crates at least 3 days old
```

| Path                     | What it is                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| `crates/omnie-core`      | Pure core: exact money (`i128`, 12 fraction digits), Connect API v1 types, the read model. |
| `crates/omnie-connect`   | The Omnie Connect client (HTTPS, timeouts, errors as values) and the live settings folder. |
| `crates/omnie-files`     | Local files (IMP-003): Excel, ODS, CSV and JSON readers, and the Budgetark parser.         |
| `crates/omnie-workspace` | An organization's pairings, live reads through Connect, pairing by number.                 |
| `crates/omnie-ai`        | AI-001: model providers, what a question may send, keys in the keychain, the MCP server.   |
| `crates/omnie-fs`        | Reading a local file bounded: only a regular file, within a limit, never waited on (std).  |
| `apps/desktop`           | The Tauri app: five places, the Budgetark folder, export, AI and agents.                   |

#### Running the desktop app

```sh
bun run desktop     # Tauri dev: the app, reading the same Connect settings folder as bun run live
```

Choose the Budgetark folder under **Kilder**. Each spreadsheet is read in its own short-lived process with a
20 s and 512 MiB limit, so a broken or hostile file costs only that file.

The app has five places, ⌘1–⌘5, and **Gå til** (⌘K) finds a project or a place by number or name:

- **Projekter**: the portfolio's key figures and one list, filtered by status or to **Til underskrift**, and
  sorted by any column. A project's page shows what to fix in its Budgetark, its key figures, budget left, left to
  invoice, and dækningsbidrag and dækningsgrad on the original budget. It also lists the changes still to be
  signed, its costs by type and month (**Økonomi**), and its pairing with an e-conomic project. Where its workbook has
  them, it shows the payment plan (Faktureringsskema), the hours (Timeregistrering) and the offer it was sold on
  (**Tilbud**: the price table, schedule, option prices and terms, with the calculation's cost, DB and DG from
  Budgetfordeling or Gearing). The customer's contact details on those sheets are never read.
- **Tidslinje**: every project by its Budgetark's months, with all projects month by month under it (or only
  those under way, with **Kun i gang**).
- **Til rettelse**: every Budgetark's problems in one place, in sentences that quote the sheet and name the cell
  where there is one.
- **Bemanding**: who works on which project, week by week, with anyone on two projects at once named; on a
  project's page, who is on it; and an export. The plan is kept on this computer only, in its own file beside the
  settings; it never goes to e-conomic, Connect or an AI.
- **Kilder**: the Budgetark folder, e-conomic through Connect, AI providers and agents.

Amounts are exact (no floating point). A figure that can't be trusted is never 0. It is a dash or a "?" with its
reason, for example where:

- a cell holds an error;
- the lines don't add up to the sheet's own total.

From a Budgetark, Solgt counts the contract and its signed changes only (FIN-007); what it leaves out is said
under it. The list, a project's Økonomi, the timeline and Til rettelse export as an Excel workbook or CSV.

#### AI and agents (T3 Code, Invincible, Claude Code, Codex)

- **Ask AI** (Projekter): a question about the list goes to a provider set up under **Kilder → AI**. That can
  be Anthropic or any OpenAI-compatible API (OpenAI, Mistral, OpenRouter, or a local Ollama or LM Studio).
  - The app shows the exact request before anything is sent.
  - Keys live in the system keychain.
  - A provider on the internet needs the organization's consent.
- **Agents** read Omnie Project through its MCP server, the app's own binary started with `--mcp`. It is
  read-only, opens no window and listens on no network port. Kilder shows the exact command. For T3 Code,
  Invincible and Claude Code:

  ```json
  { "mcpServers": { "omnie-project": { "command": "/Applications/Omnie Project.app/Contents/MacOS/omnie-desktop", "args": ["--mcp"] } } }
  ```

  It serves nothing until the organization consents under Kilder → Agenter.
- **Until e-conomic approves AI use (D-5)**, nothing read from e-conomic goes to any model or agent, not even
  one on this computer. They get the Budgetark's figures (ADR-0008 decision 8).

The API has no sign-in yet (ID-001), so it can't tell which organization's database to use. It serves only synthetic
reference projects built from plan §2.3 and the demo organization, and listens on localhost. Don't expose it.

## Demo

The whole product on one organization, in the browser: portfolio, project workspace (finances by cost
category, budget versions, forecast, entries, change orders, history), change orders, monthly close,
estimate accuracy and integrations, in Danish and English, light and dark. The project list filters by text,
phase and what needs a look (under budget, under the sale, category overrun, forecast not approved, and
more); the filters live in the link and can be saved as views, and the overview's focus counts open the list
filtered to them
([ADR-0006](docs/decisions/0006-web-app-and-demo.md)).

```sh
bun run demo                          # invented data: http://127.0.0.1:4791
bun run demo -- ~/path/to/Budgetark   # your own Budgetark workbooks (.xlsx), read into memory only
bun run dev:web                       # the web app with hot reload; run the API with OMNIE_DEMO=1 bun run dev:api
```

Keep client workbooks outside this repository: the demo refuses a folder inside it, and `.gitignore`
refuses spreadsheet files. The sidebar can simulate an e-conomic outage (every source figure turns unknown,
never zero) and reset the demo.

The **Import** page reads more workbooks while the demo runs. Drop .xlsx files and each one gets a preview:

- what was read, against the sheet's own totals;
- which checks pass;
- where each column and month was found;
- what would change for a project that's already there.

Nothing changes until you import a preview. Files are read in memory and not kept
([ADR-0007](docs/decisions/0007-importing-budgetark-in-the-app.md)). An example workbook to try it with can be
downloaded from the page.

### The desktop app's demo, on the web

The desktop app's interface, built for the browser and answered from an invented company, Eksempel Altaner A/S
([apps/desktop/src/lib/demo/portfolio.ts](apps/desktop/src/lib/demo/portfolio.ts)): seven Budgetarks and an e-conomic
agreement, with cost lines, months, payment plans, change orders, phases, a crew plan and commitments. Every figure is
exact and adds up as the Rust core's would (its tests hold that), and the months are placed around today. It reads no
Budgetark and no e-conomic. What a person changes (budget edits, phases, Bemanding, commitments, a monthly close) is kept
in the page's memory until it is closed, and nothing is sent anywhere. Every place says it is an example.

```sh
bun run --cwd apps/desktop build:demo                                      # WebAssembly, then dist-demo with its _headers
bunx --cwd apps/desktop vite preview --mode demo --outDir dist-demo        # serve it locally under the web CSP
bunx --cwd apps/portal wrangler deploy --config ../desktop/wrangler.demo.jsonc   # static files at demo.omnie.dk: owner's approval
```

### One organization, live

`bun run live -- [<folder>]` runs Omnie Project for one real organization on this machine, rather than the demo.

- Its projects are its e-conomic projects, read live through Omnie Connect.
- A Budgetark, from `<folder>` or through Import, pairs with the e-conomic project of the same number (001 is 1)
  and brings that project's budget, forecast and margin. Such pairings are marked "paired by number" so they can
  be checked. A hand pairing always wins, and a pairing removed by hand stays removed. Nothing is paired while a
  connection can't be read
  ([decision](docs/discovery/economic-project-data.md)).
- e-conomic projects without a Budgetark are listed under Projects with their fixed price, cost and invoiced to
  date, and what's left to invoice. Their budget figures are never shown as zero.
- There are no demo controls. The organization is named after its e-conomic company. The overview's totals cover
  the projects with a Budgetark only, and it says so.
- **Only the pairings are saved.** Forecasts, approvals and imported Budgetarks are kept in memory until a
  database exists (DB-001), so they're gone after a restart. The sidebar says so. Keep the Budgetarks in the
  folder.
- Booked cost and invoicing on a project come from its Budgetark's month columns until e-conomic's cost by type
  and month is connected (INT-003), and the app says so.

It uses the live configuration below, with pairings of its own (data set `organization`).

### Live e-conomic beside the workbooks

`bun run demo -- <folder> --live` also reads the organization's e-conomic through Omnie Connect (INT-002).

- **Integrations** lists the e-conomic projects with their cost, invoicing and fixed price to date. Pair each one
  with its workbook project there and save; pairing is one to one, and choosing a workbook project that's paired
  elsewhere moves it in one step.
- **A paired project's overview** shows e-conomic's figures beside the workbook's, both to date (the workbook
  through its latest month), with the exact difference.
- **The workbooks stay the source of the demo's figures.** e-conomic is read when a page opens, and nothing read is
  stored.

It's configured on this machine only, never in the repository. The folder is `~/.config/omnieproject`, or
`OMNIE_CONNECT_DIR`:

- `connect.json`: `{"url": "https://e-conomic.omnie.dk", "organizationId": "<uuid>"}`, the organization Connect has
  bound the e-conomic agreement to.
- `connect-token`: Omnie Project's Connect service token. It must be readable by you only (`chmod 600`), or the demo
  won't start. Connect holds only its SHA-256.
- `live-links.<organization>.<data set>.json`: the pairings, written by the app (mode 600), one file per organization
  and kind of demo data (invented, or workbooks), so the invented demo projects never share pairings with real
  workbooks. Project numbers only.
  Pairings that point at nothing shown are listed under Integrations and can be removed there.

The folder must be outside the repository: `demo.sh` refuses one inside it, and `.gitignore` refuses
`connect-token` and pairing files as a backstop.

The desktop app can write `connect.json` and `connect-token` itself, from a **setup code** pasted under Kilder (the
token file readable by its owner only, both written as a pair: the folder holds the old pair, the new one, or neither, never a mix). Make a code with
`bun scripts/connect-setup-code.ts --url https://e-conomic.omnie.dk --organization <uuid> --token-file <path>
[--name "Firma ApS"]`; the token is read from a file, never an argument, and goes only into the printed code. A code
holds the key: hand it over as the key itself. Before writing anything the app shows the host and organization a code
points at, and the person sets it up from there. Put the organization's own token in a code: Omnie Connect issues one
per organization, which reads and starts connections for that organization alone and can be revoked (how to issue and
revoke one: Omnie Connect's README; its tokens begin `omnie-pt-`). The code's `--organization` must be the one the
token was issued for: Connect refuses a token under any other, as it does an unknown one. The script refuses the service token, which reads any organization whose ID it is given,
unless told `--any-organization`; a code with it is for your own machines only.

Without `--live`, or without that folder, the demo is as before.

## Documents

- [docs/MASTER_PLAN.md](docs/MASTER_PLAN.md): product, financial model, architecture, security,
  roadmap and open decisions (revision 1.2).
- [docs/decisions/](docs/decisions/): architecture decision records.
- [AGENTS.md](AGENTS.md): rules for agents working here.

## Status

Foundation stage. These exist:

- The workspace and CI.
- The financial engine, checked against the plan's reference fixture.
- Danish and English catalogues.
- The API contract and an API skeleton.
- The PostgreSQL layer: one database per organization, immutability enforced by the database, and
  audited commands (ADR-0005).

- The Connect client and source links (CONTRACT-002).
- The web app and workspace API on a demo organization (WEB-001, ADR-0006), on invented data or the
  pilot's own budget workbooks.
- The Rust core for the desktop app (ADR-0008): exact money, the Connect contract checked against zod
  case by case, and the Connect client.
- The desktop app (ADR-0008), described above under "Running the desktop app":
  - its five places;
  - the Budgetark folder read in isolated processes;
  - e-conomic through Connect;
  - export to Excel and CSV;
  - AI providers and an MCP server for agents.

There is no sign-in yet (ID-001). Connect serves e-conomic's connections and projects with their figures to date
(INT-002, started); figures by period and the rest of the live read path are next (INT-003, plan §11.1).
