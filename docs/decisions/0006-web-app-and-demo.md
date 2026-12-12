# ADR-0006: The web app, the workspace API and the demo organization

- **Status:** accepted
- **Date:** 2026-11-26
- **Plan items:** WEB-001 (started), UX-001 (first cut), IMP-002 (first template), FIN-004/FIN-005
  (read model and close, in memory only)

## Context

The product owner asked for a full demo of Omnie Project, first on made-up data and then on the pilot
contractor's own budget workbooks (24 "Budgetark", one per project). The workbooks hold real
financials and must not enter the repository. Sign-in (ID-001) doesn't exist yet, so the API can't pick an
organization's database, and Connect's endpoints (INT-002/003) aren't built.

## Decision

1. **The demo is the product, not a mock-up.** The web app (`apps/web`), the workspace API
   (`apps/api/src/workspace`) and the finance engine are the real code. Only two pieces stand in:
   - an in-memory workspace store (`packages/demo`, `DemoWorkspace`) behind the `WorkspaceStore` port
     (`packages/domain/src/workspace.ts`), until the PostgreSQL implementation follows with FIN-002/004;
   - a stand-in for Omnie Connect that answers Connect API v1 from the workbooks' actuals. Project reads it
     through the real `ConnectClient`, so the demo runs the same contract checks, freshness rules and
     failure handling as production. Connect's 15-minute cache refresh is simulated, and "simulate e-conomic
     outage" shows every source figure as unknown, never zero.
2. **Web stack as the plan says (§5.1):** React 19, Vite 8, TanStack Router and Query, Tailwind 4. No
   component library yet: the few controls (tabs, segmented buttons, a native `<dialog>` for decisions) are
   plain, accessible HTML. Charts are hand-drawn SVG (waterfall bridge, monthly lines, estimate-accuracy
   bars), with exact figures on hover and in a table next to each one, instead of ECharts. It's
   desktop-first, dense and in the BLXMP visual language Connect uses, in light and dark, Danish and
   English (catalogue in `packages/localization/src/ui.ts`).
3. **Same origin.** The API server can serve the built app with the API under `/api`
   (`OMNIE_WEB_DIST`), with a strict Content-Security-Policy (no third-party origins, fonts self-hosted).
   Writes accept JSON only and refuse a foreign `Origin`, so a cross-site form can't post.
4. **The pilot's workbooks are read at start-up, into memory, from a folder outside the repository.**
   `bun run demo -- <folder>` refuses a folder inside the checkout, `.gitignore` refuses spreadsheet files,
   and nothing is written to disk. Remarks below a sheet's totals are never read: they can hold personal
   data and nothing needs them.
5. **The Budgetark importer (`packages/budgetark`)** is a bounded, dependency-free `.xlsx` reader
   (zip with CRC checks and size limits; the platform's `DecompressionStream`; XML read by pattern,
   no entity expansion; cached values only, formulas never evaluated) plus a template parser that finds
   columns by their headers. It reports anything that doesn't add up, can't be read or needs a decision as
   an import exception with its cell. It belongs to Connect's import pipeline (IMP-001) and moves there;
   it lives here to drive the demo. Synthetic sheets in exactly the same layout are generated in code and
   are what the tests and the default demo use.

## How the sheets map to Omnie's model

Decided with the product owner on 2026-11-26: **Budget PROJEKT is the approved budget, and approved revenue
is its revenue, not Revideret projekt's.** Budget reg. is the project manager's regulation, which is the
forecast, not an approval.

| Budgetark | Omnie |
|---|---|
| Entreprisesum (underskrevet), Budget PROJEKT | the signed contract sum |
| Budget SALG (if filled in) | sold baseline cost; otherwise the approved budget stands in, and the import says so |
| Budget PROJEKT | the approved budget, by category; its revenue lines (tillægsaftaler agreed by handover) are approved change orders |
| Budget reg. / Revideret projekt | a draft revision, not approved. On revenue lines (aftalesedler, parking and the like) its amount is forecast revenue on top of the contract: an approved forecast assumption, or a proposed one if the sheet says unsigned (FIN-007). On cost lines it is the estimate the forecast proposal works from |
| A line the sheet marks unsigned | undecided: neither contract value nor forecast revenue |
| Numbered cost lines | cost categories, mapped 1:1 to e-conomic cost types by number |
| Montage (Timeløn or Akkord) | in-house labour, without a cost type |
| A cost line without a number (e.g. Buffer) | a budget-only category: no source cost type feeds it |
| Monthly columns, Før opstart | the stand-in Connect's booked cost and invoicing, by month |
| Rest beløb til udførelse | the forecast proposal: remaining = regulated estimate − booked, per category |

So the variance against the approved budget shows the regulation, and the bridge from sold DB to forecast DB
shows it as forecast assumptions (revenue) and execution (cost).

Every project is also compared with what it was sold for: the sales calculation (Budget SALG, revenue and
cost from that column) against the forecast, which for a finished project is what it booked. Portfolio,
project and category views switch between "against budget" and "against sold"; where a sheet has no
sales calculation the signed contract and the approved budget's cost stand in and the screen says so, and
the estimate-accuracy analysis compares with the sale only the projects that have one. A sales calculation
is a contract value and costs in Budget SALG; half of one is reported and not used. With one, the bridge
shows the gap from the sale to the signed contract as a step of its own.

A decision on a change order or regulation takes effect from the period it is made in: earlier periods
show the record as it was, and a period with an approved forecast or close can't be changed (FIN-008).

A TOTAL row's members aren't in the sheet (they're in its formula), so a group is the longest run of
lines above it that adds up to it in every column. Month headers without a year get the year that puts
them nearest their neighbouring projects, reported as an exception to confirm; a new case whose only month
header is the template's placeholder has no months yet.

The importer keeps a project out, with the reason, when its sheet:
- has a figure cell holding an Excel error or text;
- has months that can't be dated;
- is empty (the template for new cases).

Two lines that would feed the same cost type are joined, with a warning. A title cell without a project
number takes the number from the file name, also with a warning.

## Consequences

- WEB-001's screens exist and are tested through the API (contract conformance for every period,
  decisions, forecasts, close, outage). Sign-in, the PostgreSQL workspace store and real Connect reads
  replace the two stand-ins without changing the screens.
- The phase shown is derived from the figures until phases are recorded (plan §3.2), and the forecast
  proposal is labelled as such until a project manager enters one.
- Payment schedule (PAY-001) and crew capacity (CREW-001) aren't in the Budgetark, so they're not in the
  demo yet; the invoicing schedule (Faktureringsskema) is the next importer.
- The bundle is ~180 kB gzipped, one chunk; split when the pages grow.
