# ADR-0004: Runtime, tooling and repository layout

- **Status:** Accepted, 2026-11-26. The product owner delegated the choice ("you decide on runtimes,
  project structure").
- **Covers:** the Bun vs Node part of SPIKE-001 (plan §11.1) that can be answered without a database,
  and the first layout of plan §5.3.
- **Depends on:** [ADR-0001](0001-project-uses-connect.md), [ADR-0002](0002-live-reads-no-parallel-database.md).

## Context

Plan §5.1 asks for Bun-first TypeScript with Node.js LTS compatibility, and a spike before Bun is
trusted in production. It forbids Bun-specific interfaces in pure domain packages and asks for one
default test runner, with a second only if compatibility needs one.

Spike, 2026-11-26, on Bun 1.4.2 and Node 26.8.1 (macOS), in a throwaway workspace:

- **Running TypeScript directly:** both runtimes run the same TypeScript sources across workspace
  packages without a build. Node 26 strips types natively, including in symlinked workspace packages.
  Results were identical, down to a 34-digit decimal.
- **Test runners:**
  - Vitest 5.1 passes on Node.
  - `bun --bun vitest` failed to start Vitest's forks worker pool.
  - `bun test` runs the same test files, written against Vitest's `describe`, `it` and `expect`, and
    passes.
- **Release age:** Bun honours `minimumReleaseAge` in `bunfig.toml`. It installed hono 4.13.19
  rather than 4.13.22, which was published the day before.
- **The real entry point:** the API's entry point (`apps/api/src/server.ts`) serves the same
  responses on both runtimes and exits 0 on SIGTERM (`scripts/smoke-api.sh`).

## Decision

1. **Runtime.**
   - Omnie Project's API, and later its worker, run on **Bun 1.4** by default.
   - **Node.js 26 LTS** is the supported fallback. CI tests it on every change with the same tests and
     the same entry point.
   - If the rest of SPIKE-001 (PostgreSQL driver, job queue, OIDC, load, memory) finds a problem with
     Bun, that process moves to Node and the domain code stays as it is.
2. **No build step for server code.** Bun runs TypeScript natively and Node 26 strips the types. The
   rules that make this work:
   - `erasableSyntaxOnly`: no enums, namespaces or parameter properties.
   - Explicit `.ts` extensions on relative imports.
   - `verbatimModuleSyntax`.
   - Each package exports its `src/index.ts`.

   The web app gets a Vite build when it exists.
3. **Package management.**
   - Bun workspaces, with a committed `bun.lock`; CI runs `bun install --frozen-lockfile`.
   - `bunfig.toml` pins exact versions and refuses releases younger than 3 days
     (`minimumReleaseAge = 259200`), the rule Omnie Connect enforces with pnpm.
   - `bun audit` runs in CI.
   - Renovate proposes updates once its collaborator is added.
4. **Tests.**
   - Vitest on Node is the default runner, and it is where property tests (fast-check) and the
     golden fixture run.
   - `bun test` runs the same files on Bun as the compatibility check.
   - Tests use only the API the two runners share: `describe`, `it`, `it.each` and `expect`. No
     `vi.mock`.
5. **Types and lint.**
   - TypeScript 7 (`tsc`) checks types and Biome lints and formats.
   - There are two TypeScript projects. Pure packages see no Node or Bun types; the API sees both.
   - Biome rejects `Bun`, `process`, `Buffer` and imports of Node and Bun built-ins under `packages/`.
     The pure packages' empty `types` makes `tsc` reject anything Biome misses, such as
     `globalThis.process`. The plan's rule against runtime-specific interfaces is checked, not just
     stated.
6. **Money.**
   - decimal.js 10.6 inside `packages/finance` only, as an isolated constructor: 34 significant
     digits, rounding half up.
   - Amounts are decimal strings on the wire and are never JSON numbers.
   - An amount has at most 18 integer and 12 fraction digits, so sums of up to 10,000 amounts stay
     exact within 34 digits.
   - These are checked at run time as well as by type: strings only, a known currency, and an
     explicit VAT basis. Data parsed from JSON can carry numbers.
   - Rounding happens only for display, half away from zero (`roundingMode: "halfExpand"`). That
     rounding policy is a default until finance approves one (plan §2.2).
7. **Layout now.** Each part was added because there is code that needs it now (plan §5.3: avoid
   package proliferation).

   | Path | Contents |
   |---|---|
   | `apps/api` | Hono HTTP API. `src/server.ts` is the only runtime-specific file. |
   | `packages/finance` | The financial engine: money, margins, change orders, forecast and EAC, variance, portfolio, project summary. |
   | `packages/localization` | Danish and English: language choice, typed catalogues, the domain glossary, da-DK/en-GB formatting. |
   | `packages/contracts` | Zod schemas for the API, the future source of its OpenAPI document. |
   | `scripts/`, `.forgejo/workflows/` | The smoke script and CI. |

   Each of these arrives with the work that needs it:

   | Path | Arrives with |
   |---|---|
   | `packages/database` | DB-001 |
   | `packages/connect-client` | CONTRACT-002, generated from omnieconnect's contract |
   | `packages/authorization` | ID-001 |
   | `packages/audit` | the first approval workflow |
   | `apps/worker`, `apps/web` | their first features |
   | `infrastructure/` | OPS-002 |
8. **Deviations from plan §5.1.**
   - **Turborepo is deferred** until build or test times justify caching. Bun's workspace scripts are
     enough for four packages.
   - **The test runner is Vitest**, from the plan's "Bun Test or Vitest", with `bun test` as the
     compatibility check.
9. **Omnie Connect.**
   - Its runtime stays Cloudflare Workers (D-2), and its tests stay on Vitest under Node.
   - Its package manager moves from pnpm to Bun in a separate omnieconnect change, so both
     repositories share one toolchain.

## Consequences

- **Deployments ship sources, not build output.** A container image carries the sources,
  `node_modules` and the runtime. A single-file `bun build` bundle is an option later.
- **Some TypeScript syntax is off-limits.** Enums, namespaces and parameter properties are rejected by
  the typecheck.
- **CI runs the tests twice,** once per runtime. Today each run takes well under a second.
- **SPIKE-001 is not finished.** The database, queue, OIDC, load and memory checks come with DB-001
  and ID-001. Until they pass, Bun's production status is "default, with a tested fallback", not
  "proven".

## Rollback

Going Node-only takes three steps. Drop `test:bun` and the Bun smoke step, start the entry point with
`node`, and keep Bun only as the package manager. Nothing in `packages/` depends on Bun.
