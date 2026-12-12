# Discovery: where e-conomic keeps a project's cost

- **Checked:** 2026-11-26, against e-conomic's public demo agreement (the `demo` tokens, GET only).
  This is not customer data, and the method is repeatable: see "How to repeat".
- **Plan items:** INT-001 (vendor capabilities, verified), INT-003 (the e-conomic read path) and
  CONTRACT-002 (`cost-totals`).
- **Corrects:** the method in ADR-0002 decision 3 and plan §4.2: "project actuals = booked entries
  filtered by `projectNumber` and date, summed by `costTypeNumber`". That method gives wrong figures.

## What the demo agreement shows

| Demo project | Project-tagged booked entries | Their sum | Projects API `costPrice` | `invoicedTotal` |
|---|---|---|---|---|
| 1 | 6 (accounts 1010, 1021, 1025, 3130) | −560.00 | 4,080.00 | 4,640.00 |
| 7 | 8 (accounts 1020, 1021, 1025, 3130, 6903) | 0.00 | 920.00 | none |

- **Both legs carry the project.** A time entry (entry type 9) posts both its legs with the project
  number, for example 1021 +350 and 3130 −350. A sum over a project's entries therefore cancels out.
- **`costTypeNumber` is optional and rare.** The booked-entries schema (`bookedEntriesapi` v7) has the
  field, but only 2 of the agreement's first 138 entries carry it.
- **The ledger doesn't reconcile with the project card.** In both projects, the project-tagged ledger
  entries differ from `costPrice`.
- **The Projects API has the totals.** `projectsapi` v1.1.1 `Projects` returns each project's
  `costPrice`, `salesPrice`, `invoicedTotal` and `fixedPrice`. These are the figures of the project
  card (*Projektkort*), from the project module's own registrations. The API also lists `CostTypes`
  (number, name, group), `TimeEntries` and `Mileages`.

## What follows

1. **Use the project card's totals for project-to-date figures.** Booked cost to date and invoiced to
   date come from `Projects.costPrice` and `Projects.invoicedTotal`. One paged call covers every
   project, which suits the rate limit.
2. **The breakdown by cost type and period isn't settled.** The plan needs it for the budget mapping
   (pilot finding 6) and for monthly closes.
   - Candidates: time entries priced at cost; booked entries that carry `costTypeNumber`, counting
     only the cost leg; and the REST API's project endpoints.
   - Decide this with the pilot's own agreement, where purchases are booked with cost types. The
     demo agreement has too few registrations to show it.
3. **Booked entries stay** for drill-down and for account-level views. They are never used as
   project totals unless they reconcile.
4. **The close fingerprint needs a stable basis.** If project totals come from the project card,
   the fingerprint has to cover the registrations behind it, not ledger legs.
5. **Contract impact:** `cost-totals` stays provider-neutral. Connect 1.0.1 stopped describing the
   e-conomic method.
   - A connection that can only give project-to-date totals must say so through its capabilities,
     for example by not offering per-period cost totals. It must not return a period breakdown it
     can't back up.
   - Adding a project-to-date endpoint is a minor contract version.

## What the pilot's agreement shows (2026-12-04)

A read-only test read through Connect, requested by the owner. Only the structure is recorded here, never names
or amounts.

- **Project numbers: the workbooks compared on 2026-12-04 weren't the pilot's own.** Their case numbers never
  matched the pilot's e-conomic projects, by number, name or fixed price. The owner confirmed on 2026-12-04 that
  they belong to another company. The pilot's own Budgetark is numbered like its e-conomic project (001 is
  project 1).
- **Decision (owner, 2026-12-04): an organization's Budgetarks pair with its e-conomic projects by number.**
  - This applies in organization mode (`bun run live`) only.
  - It pairs only on a complete read of every connection, and only where exactly one workbook and exactly one
    e-conomic project have the number.
  - Each such pairing is marked as made by number and shown that way, so a person can check it.
  - A hand pairing always wins. A pairing a person removes stays removed.
  - The demo never pairs by number. Pairing workbooks from elsewhere stays a deliberate choice made by hand.
- **Cost type numbers differ from the workbooks' category numbers.** 3 of e-conomic's 13 cost types have the
  number of the workbook category with the same meaning. The rest match by name under other numbers, and a few
  workbook categories have no e-conomic cost type. Category-to-cost-type mapping (FIN-003) has to be an explicit
  table. The demo's stand-in, which maps by number, doesn't show this.
- **The project card's totals are available.** The Projects API gives cost, invoiced and fixed price to date per
  project, which is what Connect serves as `project-to-date`. Figures by cost type and period are still to be
  verified (INT-003).

## How to repeat

```sh
H='-H X-AppSecretToken:demo -H X-AgreementGrantToken:demo'
curl -s $H 'https://apis.e-conomic.com/bookedEntriesapi/v7.0.0/booked-entries?filter=projectNumber$eq:7&pagesize=1000'
curl -s $H 'https://apis.e-conomic.com/projectsapi/v1.1.1/Projects?pagesize=100'
curl -s $H 'https://apis.e-conomic.com/projectsapi/openapi.json'     # Projects API schema
curl -s $H 'https://apis.e-conomic.com/bookedEntriesapi/openapi.json' # booked-entries schema
```
