# ADR-0001: Omnie Project gets source data through Omnie Connect

- **Status:** Accepted, 2026-11-26 (approved by the product owner).
- **Plan sections:** [MASTER_PLAN.md](../MASTER_PLAN.md) §1.3, §4, §5.1–5.4, §11.1, §14 (revision 1.1).

## Context

Master plan revision 1.0 describes Omnie as one system with the connectors inside it: an `integrations/`
tree in the monorepo and an integration worker that calls e-conomic directly.

On 2026-11-26 the product owner set a different direction. The project management, budgeting and
controlling tool is built as **Omnie Project**. It uses **Omnie Connect** to gather all its source
data, for example from e-conomic, Dinero and Excel sheets. Source control moves to sovware.io,
organization `amiriteorg`, instead of GitHub.

Omnie Connect already exists: the read-only e-conomic connector at `e-conomic.omnie.dk`
(`wckdboy/omnieconnect`, a Cloudflare Worker with D1 in the EU jurisdiction).

## Decision

1. Two products. Omnie Project owns controlling: projects, cost categories, account mappings, budget
   and forecast versions, change orders, commitments, approvals, monthly snapshots, reports and audit.
   Omnie Connect owns sources: connections, credentials, sync, file ingestion, normalization to
   canonical records, provenance, freshness and source totals.
2. Omnie Project never calls a vendor API or parses a source file. It reads through one versioned,
   provider-neutral Connect API (CONTRACT-002) with a generated `connect-client`. Provider DTOs stay
   inside Connect.
3. Omnie Connect does not interpret data financially. Mapping source accounts and dimensions to cost
   categories is Project configuration.
4. Omnie Project is the tenant authority. Each Connect connection belongs to one Project organization,
   and Connect checks that binding on every call.
5. Everything stays read-only towards source systems.
6. Repositories: `sovware.io/amiriteorg/omnieproject` (this one, private). `omnieconnect` moved to
   `sovware.io/amiriteorg/omnieconnect` on 2026-11-26 (D-4); its old GitHub home is no longer pushed to.

## Consequences

- Connectors are built, verified and released apart from Project. Vendor terms, credentials and
  outbound network access are confined to one service.
- Project's domain code has no knowledge of e-conomic, Dinero or spreadsheet formats, so adding a
  source does not touch the financial engine.
- There is a second contract to version and keep compatible, a network hop, and a second failure
  domain. Project must show stale, partial or missing Connect data explicitly (FIN-011), never as zero.
- Tenancy has to be bound across two services, and tested from both sides.

## Open decisions this ADR depends on

Recorded in the plan's §14: **D-1** whether accounting data may be stored at all, given Connect's
e-conomic survey commitments; **D-2** whether Connect stays on Cloudflare Workers; **D-3** which
product owns organizations, users and sign-in, given the uncommitted Connect hub work; **D-4** moving
`omnieconnect` to sovware.io.

## Rollback

Until code depends on the split, it is a documentation decision. Reverting this ADR and the revision
1.1 commit of the plan returns to revision 1.0's single-system design.
