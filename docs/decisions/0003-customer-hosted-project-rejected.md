# ADR-0003: Customer-hosted Omnie Project (rejected)

- **Status:** Rejected, 2026-11-26, by the product owner.
- **Related:** D-2 in [MASTER_PLAN.md](../MASTER_PLAN.md) §14 and
  [ADR-0002](0002-live-reads-no-parallel-database.md).

## Context

The product owner asked whether Omnie could keep a database of its own without it becoming a
parallel database. The proposal was to put that database with the customer who installs Omnie Project,
instead of on the operator's servers or Workers, so that the operator would hold no customer data.

## Findings

- **Location doesn't change e-conomic's terms.** §6.2(b)(5) binds the partner's app, wherever its
  storage runs. If Omnie's software kept a copy of the ledger in a customer's installation, it would
  still be a parallel register. Every installation would be under the same limits as ADR-0002.
- **The app secret can't ship.** The e-conomic app secret token belongs to the operator's registered app
  and must stay secret, so it can't be built into software customers install. A relay on the operator's
  Workers would still be needed, and e-conomic data would still pass through it.
- **What it would buy:** the operator would hold no budgets, forecasts or cache. **What it would cost:**
  installing, updating, securing and supporting many environments the operator doesn't control.

## Decision

Rejected. Everything runs on the operator's infrastructure, as D-2 says: Omnie Connect on Cloudflare
Workers with EU storage, and Omnie Project on the dedicated EU servers.

ADR-0002, as amended, answers the database question within that setup. Omnie's own data is kept
permanently. Of the source data, Omnie keeps identifiers and an expiring cache, plus approved close
figures once e-conomic consents.

## Revisit if

- A customer's contract requires on-premises hosting.
- The operator decides it must not process customers' project financials.

The design sketched here is then the starting point: a relay for the vendor secrets, with everything
else in the customer's environment.
