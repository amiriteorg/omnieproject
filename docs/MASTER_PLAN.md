# OMNIE — Product, Engineering & Implementation Master Plan

> **Working name:** Omnie (provisional; trademark and domain availability not checked).  
> **Products:** **Omnie Project**, the project financial controlling tool (budgets, forecasts, change orders, commitments, monthly close), and **Omnie Connect**, the integration layer that gathers source data (e-conomic and Excel first, other sources later). Omnie Project gets source data only through Omnie Connect (§1.3, ADR-0001).  
> **Status:** Proposed architecture and agent execution specification, revision 1.2 (1.1: Project/Connect split; 1.2: live reads instead of stored accounting data, Danish and English, decisions D-1 to D-6, pilot discovery).  
> **Market:** Danish project-based construction and contracting businesses.  
> **Deployment:** Dedicated EU servers, Cloudflare perimeter, self-hosted application and data plane.  
> **Platforms:** Web, Windows, macOS, Linux, iOS, Android.  
> **Source control:** GitHub organization `amiriteorg`: `omnieproject` is public since 2026-12-12 (its earlier history stays private on sovware.io); Omnie Connect stays on sovware.io.  
> **Engineering model:** Human-governed, parallel coding agents; Bun-first TypeScript.

## 0. How to use this plan

This document is the master product and engineering specification. It lives at `docs/MASTER_PLAN.md` in the repository `github.com/amiriteorg/omnieproject`. Where it says "Omnie" without a product name, it means the whole system: Omnie Project together with Omnie Connect. The orchestrator must derive issues, dependency graphs, architecture decision records (ADRs), test fixtures and release gates from it. Requirements marked MUST are release conditions; SHOULD indicates a recommended default; MAY indicates optional work. P0 is pilot-critical, P1 is operational expansion, P2 is commercial expansion. No agent may treat a proposed design as evidence of compliance or an unverified vendor capability as a working API.

The first goal is a trustworthy read-only financial controlling layer, not a replacement accounting system. A usable forecast, rather than a beautiful dashboard alone, is the first meaningful product milestone.

## 1. Product thesis and source requirements

Omnie connects what sales promised, what production expects, what accounting has recorded and what management needs to decide. The handwritten project-budget notes establish the following workflow:

1. Tilbudskalkulation with payment plan and dækningsgrad (DG).
2. Convert estimated expenses into an operational project budget.
3. Carry over the contract sum and distribute costs; reconcile DB and DG against the quotation.
4. Track contract sum, additions, options and project-manager change orders through budget revisions and revised forecasts.
5. Maintain a billing schedule and monthly realization across authority processing, building permit, commencement, execution and completion.

The handwritten abbreviations `MD`, `BT` and `Rev. Prog.` are interpreted as month, building permit and revised forecast respectively; confirm with the author. Commitment accounting, accruals, tenant isolation, cash flow, security and the technology stack are proposed extensions, not literal transcriptions.

**Core questions:** Hvad solgte vi det til? Hvad budgetterede vi? Hvor står vi i dag? Hvor ender vi? Hvorfor?

### 1.1 Positioning

- Danish-first, interoperable project financial controlling for firms such as balcony, facade, elevator and installation contractors, later general contractors and engineering firms.
- Existing ERP remains authoritative for bookkeeping; Omnie Project owns operational baselines, revisions, forecasts and controlling workflows, and Omnie Connect only reads from the ERP.
- Preserve financial history, surface uncertainty, provide traceability to every source record and make deviations actionable.
- Avoid rebuilding CRM, payroll, project scheduling, statutory bookkeeping or an invoicing network.
- No LLM is required for authoritative calculations or ordinary operation.

### 1.2 Users and jobs

| Role | Primary job |
|---|---|
| Management | Portfolio profitability, risks, forecast changes, intervention |
| Finance/controller | Reconciliation, mappings, monthly close, approval, exports |
| Project manager | Remaining-cost estimates, commitments, change orders, payment milestones |
| Sales | Original quotation, handover, estimate feedback |
| Auditor | Read-only evidence, history and reconciled reports |
| Platform operator | Availability, provisioning, backups; no default access to customer content |

### 1.3 Two products: Omnie Project and Omnie Connect

| | Omnie Project | Omnie Connect |
|---|---|---|
| Job | Project financial controlling: sold, budgeted, actual, committed, forecast, closed | Gather source data from accounting systems and files, with provenance |
| Owns | Projects, cost categories, account mappings, budget and forecast versions, change orders, commitments, approvals, monthly snapshots, reports, audit | Source connections, source credentials, the live read path with its rate-limit budget and expiring source cache (ADR-0002), file quarantine and parsing, normalization to canonical records, source totals, connection health |
| Sources | None directly | e-conomic (P0), Excel/XLSX/CSV (P0), the rest of §4.1 later (Dinero deferred) |
| Writes to sources | Never | Never in the initial scope; writeback needs its own scope (§4.2) |
| Languages | Danish and English (§3.3) | Danish and English (§3.3) |
| Users | Management, finance, project managers, sales, auditors | Integration administrators (connect, disconnect, reconnect), platform operator |

Boundary rules:

- Omnie Project never calls a vendor API and never parses an uploaded source file. It reads canonical records through the versioned Connect API (§4.3).
- Omnie Connect never interprets data financially: no cost categories, budgets, forecasts or approvals. It normalizes format (sign, dates, currency, VAT basis), records provenance, and reports freshness, completeness and source totals. Mapping source accounts and dimensions to Project cost categories is versioned Project configuration.
- Omnie Project is the tenant authority. Every Connect connection belongs to exactly one Project organization, and Connect checks that binding on every call rather than trusting a caller-supplied tenant.
- A Connect outage or a broken connection must not break Project. Project shows the affected data as stale or incomplete (FIN-011) and keeps working on what it has.
- Provider DTOs stay inside Connect. Project depends on the Connect contract, never on e-conomic or spreadsheet shapes.

Starting point: Omnie Connect already exists as the read-only e-conomic connector at `e-conomic.omnie.dk` (repository `sovware.io/amiriteorg/omnieconnect`: Cloudflare Worker, D1 in the EU jurisdiction, encrypted agreement grants, GET-only proxy, no accounting data stored). This plan grows it into the multi-source integration layer. That growth follows §14: source data is read live and kept only in an expiring cache (D-1, ADR-0002), everything runs on the operator's servers and Workers (D-2), and e-conomic must approve Omnie Project's use first (D-5).

## 2. Financial model (P0)

### 2.1 Distinct financial states

| State | Definition | Mutability |
|---|---|---|
| Tilbudskalkulation / solgt | Accepted quotation, contracted revenue and estimated direct costs | Immutable after acceptance |
| Oprindeligt projektbudget | Approved operational handover budget | Immutable after approval |
| Godkendt budget | Latest approved revision | New version only |
| Realiseret | Source accounting entries, read live through Omnie Connect (ADR-0002), and explicitly identified allocations | Not stored by Omnie Project. Connect keeps it only in an expiring cache; approved close figures are kept only if e-conomic consents (D-5). Corrections via source history, detected by fingerprint |
| Disponeret | Outstanding contractual commitments | Versioned and reconciled |
| Slutprognose | Expected total revenue and cost at completion | Draft editable; approved snapshots immutable |
| Afslutning | Approved final project accounts | Controlled corrections only |

Every comparison identifies baseline, period, currency, source freshness and approval status. Never present a missing value as zero. Distinguish accounting actuals, incurred but unbooked costs, committed costs, invoicing, payments and recognized revenue.

### 2.2 Calculation rules

Use PostgreSQL NUMERIC and Decimal.js; serialize monetary values as decimal strings. Define currency-specific rounding with finance, explicit VAT treatment, exchange-rate source/date, and sign normalization. No JS floating-point arithmetic for authoritative money. Use business dates and UTC event timestamps; display Europe/Copenhagen and da-DK by default.

- DB = revenue − direct costs; DG = DB / revenue × 100 (undefined for zero revenue; agreed policy for negative revenue).
- Approved contract revenue = original contract + approved net scope changes.
- Forecast revenue = approved revenue plus separately identified, explicitly approved forecast assumptions. Unapproved/disputed changes must not silently enter contract value.
- Expected final cost (EAC) = booked actuals + unbooked incurred costs + remaining outstanding commitments not already incurred + additional uncommitted remaining cost.
- Forecast DB = forecast revenue − EAC; forecast DG = forecast DB / forecast revenue × 100.
- DB variance = forecast DB − selected baseline DB; cost variance = EAC − baseline cost; DG variance in percentage points.
- Uninvoiced approved contract = approved contract − net invoiced value; distinguish negative values, credit notes and overbilling.
- Receivables = invoiced amounts minus allocated settlements; separate VAT-inclusive payment basis from VAT-exclusive profitability basis.
- Portfolio DG = sum(DB) / sum(revenue), not mean project DG.
- Cost progress = actual cost / EAC; never label it physical completion.

### 2.3 Reference fixture

All figures DKK excluding VAT. Sold revenue 5,000,000; sold cost 3,750,000; DB 1,250,000; DG 25%. Approved changes increase revenue to 5,500,000. Booked cost 2,100,000; unbooked incurred cost 100,000; outstanding commitments excluding incurred costs 1,300,000; uncommitted remaining costs 800,000. EAC 4,300,000; DB 1,200,000; DG 21.81818…%; DB deviation −50,000; DG deviation −3.1818… percentage points. This is a synthetic fixture, not client data.

### 2.4 Mandatory invariants

- FIN-001: Accepted sales baselines and approved budget versions cannot be overwritten.
- FIN-002: Approvals record identity, timestamp, rationale, source version and applicable authorization.
- FIN-003: Source entries are idempotent within organization, connection and source identifier; preserve revisions and reversals.
- FIN-004: Credit notes, corrections and reversals reconcile with original source records.
- FIN-005: Commitment allocations prevent booked/unbooked/remaining overlap; partial fulfillment is supported.
- FIN-006: Currency, VAT, rounding and accounting date are explicit; never add incompatible currency amounts.
- FIN-007: Unapproved scope cannot silently become approved contract value.
- FIN-008: Monthly closed snapshots are immutable; restatements are separately approved and linked.
- FIN-009: Project splits and shared costs reconcile to source totals.
- FIN-010: Portfolio margins are revenue-weighted; undefined denominators remain undefined.
- FIN-011: Stale, incomplete, unmapped and unreconciled data is visible.
- FIN-012: Every aggregate supports drill-down to source records and calculation version.
- FIN-013: Concurrent approval or revision conflicts are rejected or explicitly resolved.
- FIN-014: AI estimates cannot automatically approve financial records.
- FIN-015: No destructive action silently changes a signed-off report.

Implement invariants as unit, property-based and integration tests. Define approved labour rates, indirect costs, accrual rules and IGVA/WIP recognition with finance before claiming accounting equivalence. Omnie management profitability may differ from statutory recognized revenue; label both clearly.

## 3. Product scope and UX

### 3.1 Modules and acceptance

| Module | Product | Priority | Acceptance |
|---|---|---|---|
| Portfolio | Project | P0 | Filter by company, PM, salesperson, phase, risk; sort by DB/DG deviation; drill down |
| Project workspace | Project | P0 | Sold, budget, actual, commitments, forecast and deviations side by side |
| Quotation import | Connect parses; Project maps and approves | P0 | Map Excel columns, preview errors, reconcile totals, approve immutable baseline |
| Budgeting | Project | P0 | Category hierarchies, revisions, approvals, history and handover reconciliation |
| Accounting data | Connect reads live; Project shows freshness and exceptions | P0 | On-demand reads, source drill-down, freshness and reconciliation exceptions (ADR-0002) |
| Forecasting | Project | P0 | Remaining costs, commitments, incurred-unbooked costs, approval and variance bridge |
| Change orders | Project | P0 | Tillæg, tilvalg, aftalesedler; status, revenue, cost, evidence and approval |
| Commitment tracking | Project; imported commitments via Connect | P0 | Manual/imported commitments, invoice matching, outstanding balances |
| Payment schedule | Project | P0 | Contract milestones, planned/actual invoicing, payment and overdue status |
| Monthly close | Project | P0 | Period snapshot, exception handling, PM sign-off, finance approval |
| Reports | Project | P0 | Export reproducible Excel/PDF reports with date and calculation basis |
| Documents | Project; source links via Connect | P1 | Source links, controlled uploads, access checks, scanning |
| Cash-flow forecast | Project | P1 | Expected receipts and disbursements, distinguish accounting from cash |
| Crew capacity (Disponering) | Project | P1 | Crews (sjak) with weekly capacity, assigned to projects by week; over-allocation flagged; the cash-flow forecast spreads each project's remaining revenue and cost over its assigned weeks |
| Historical analysis | Project | P2 | Estimate accuracy by cost category, project type, phase, team |
| AI controller | Project | P2 | Read-only evidence-grounded explanations; no authoritative calculations |
| Connections | Connect | P0 | Connect, disconnect and reconnect a source per organization; capabilities, health, last successful read and last reconciled period visible |

### 3.2 Lifecycle

Configurable default: Tilbud → Solgt → Overdragelse → Myndighedsbehandling → Byggetilladelse → Opstart → Udførelse → Aflevering → Afsluttet → Garanti. Phase changes have actor/date and configurable financial review gates. Physical progress and financial progress are distinct.

### 3.3 Main interface

Desktop-first, compact, legible, neutral Scandinavian visual language, light and dark modes, tabular numerals, keyboard navigation, high-density virtualized tables, frozen headers/columns, saved filters, accessible contrast and semantic status indicators. Avoid charts that hide exact financial figures. Target WCAG 2.2 AA and validate keyboard/screen-reader flows.

**Languages (MUST, both products):** everything a user, customer or auditor sees in Omnie Project and Omnie Connect is available in Danish and English: UI, public and legal pages, emails, notifications, exported reports and their labels, user-facing error messages and help. Danish is the default. The user can switch at any time and the choice persists; without a choice, the browser's language decides between the two, falling back to Danish. Numbers, dates and money follow the chosen language (da-DK, or en-GB for English), and amounts stay in their own currency. Strings live in translation catalogues, never inline; CI fails when a key is missing in either language. Domain terms keep one agreed translation each, kept in a glossary next to the catalogues (for example DB = contribution margin, DG = contribution ratio, aftaleseddel = change order). Legal texts in both languages need legal review, including which version prevails. Engineering documents (this plan, ADRs, code comments) stay in English.

Navigation: Overblik, Projekter, Kalkulationer, Budgetter, Prognoser, Aftalesedler, Disponering, Fakturering, Likviditet, Månedsafslutning, Analyse, Integrationer, Administration. Integrationer is where an organization manages its Omnie Connect connections; the connection flow itself (vendor consent, callbacks) runs in Connect. Hide unreleased modules rather than showing dead controls.

Project tabs: Overblik, Økonomi, Budget, Prognose, Posteringer, Aftalesedler, Disponering, Fakturering, Dokumenter, Historik.

Portfolio indicators: total approved revenue, original/forecast DB and DG, DB variance, risk count, missing forecasts, unreconciled entries and data freshness. Project view: financial matrix, variance waterfall from sold DB to forecast DB, monthly trends and transaction drill-down. The waterfall must reconcile exactly and distinguish scope revenue, scope cost, execution variance and estimate changes.

Mobile prioritizes financial status, exceptions, change orders, approvals, forecast updates and evidence capture. Desktop has full web workflows, native notifications and managed distribution. No persistent offline financial cache by default; encrypted drafts only if a documented need exists. Lock screens and notifications must not expose financial amounts or customer details.

## 4. Omnie Connect: Danish integrations

Every source system below is an Omnie Connect adapter. Omnie Project reaches none of them directly (§1.3). Entra ID is the exception: it is Omnie Project's identity provider, not a data source, so it belongs to Project (§6.3).

### 4.1 Integration roadmap

These are candidates, not verified contractual/API entitlements. Integration owner must verify official documentation, permissions, sandbox, rate limits, licensing, scopes, data residency, export fallback and support arrangements before committing to delivery.

| System | Purpose | Priority |
|---|---|---|
| e-conomic | Accounting actuals, projects, invoices, accounts and dimensions | P0 |
| Excel/XLSX/CSV | Existing sales calculations, budgets and commitments | P0 |
| Dinero | **Deferred 2026-11-26** by the product owner: the target companies mostly use e-conomic. Background for when it returns: accounting actuals, invoices and accounts for smaller firms, but its API has no project or dimension field (D-6) | Deferred |
| Entra ID | Enterprise SSO and user lifecycle (Omnie Project identity, not a Connect source) | P0 |
| Dynamics 365 / Microsoft 365 | Sales handover, project metadata, documents | P1 |
| Dropbox / SharePoint | Source-document references | P1 |
| EG Sigma / other quotation systems | Structured estimate import | P1 |
| Intempus / SmartTID / time registration | Project labour cost and hours | P1 |
| CVR / DAR / BBR | Company/address/building reference data as permitted | P1 |
| Dalux / Ajour / EG Construction | Milestones and project metadata | P2 |
| Minuba / Ordrestyring | Work orders, procurement | P2 |
| Danløn / Dataløn / Salary | Minimized project labour allocation | P2 |
| Uniconta / Business Central | Alternative accounting adapters | P2 |
| Molio | Licensed estimate reference data | P2 |

Use CVR and DAR identifiers where appropriate; avoid unnecessary personal data. AB 18/ABT 18/ABR 18 may inform configurable workflows, not hardcoded legal advice. OIOUBL, Peppol BIS, NemHandel and SAF-T are interoperability considerations; leave statutory invoice transmission and accounting export obligations with the authoritative ERP unless separately scoped and reviewed.

### 4.2 e-conomic discovery and connector

Official starting point: https://www.e-conomic.com/developer/documentation . Verify current application registration/verification process, agreement-specific grants, project module, booked-entry project references, available budgets, invoices, credit notes, allocation and payment endpoints. Do not invent endpoint paths or assume all APIs share the same authentication or entitlement.

What already exists in Omnie Connect (`sovware.io/amiriteorg/omnieconnect`): the app is registered and the survey is pending e-conomic's review; the installation flow, `GET /self` verification, AES-GCM encrypted grant storage in EU D1, a GET-only proxy, 429 back-off and a `needs_reconnect` flag for revoked grants are implemented and tested. Its README and `docs/e-conomic-survey.md` commit to storing no accounting data and building no parallel database.

**Live reads, no parallel database (ADR-0002, resolves D-1).** e-conomic's developer terms (§6.2(b)(5), version of 12/11/2026) forbid a parallel database or register, allow temporary caching only for performance, forbid storing cached data permanently, and rule out scheduled bulk updates in favour of refreshing on actual user activity. Revision 1.0's durable sync, stored entries and nightly reconciliation are therefore replaced:

- Register application and obtain authorized test agreement. Store app secret and agreement grant tokens (where applicable) server-side only, separately per customer connection. Rotate/revoke and audit connection management.
- Read on demand, when a user opens a page, runs a report or starts a close. No scheduled syncs, nightly jobs or cache pre-warming. Connect keeps results in an expiring cache in its EU storage: each row deleted at most 24 hours after it was fetched, refreshed when viewed after 15 minutes, wiped on disconnect (ADR-0002).
- Use the OpenAPI first (e-conomic's guidance; REST is feature-frozen). Project-to-date cost and invoicing come from the Projects API's project card totals (`costPrice`, `invoicedTotal`). Project-tagged booked entries are ledger legs that don't reconcile with them, so they serve drill-down only (`docs/discovery/economic-project-data.md`, 2026-11-26). The breakdown by cost type and period is decided with the pilot's agreement (INT-001). Projects, cost types and time entries come from `projectsapi`; account totals per year and period from the REST totals endpoints. Verify each against the documentation and a sandbox agreement before relying on it.
- Carry source identifiers, retrieval time and provenance on every record Connect returns; persist none of it beyond the expiring cache. Normalize sign, dates, currency and VAT in Connect; map cost types and accounts to Project cost categories in Project. Unmapped source lines show as an exception in the view, never silently dropped.
- Respect the token-bucket rate limit (`X-RateLimiting`, `X-CallCost`, `Retry-After`): one request at a time per agreement, backoff with jitter, cursor paging (1,000 per call), and a per-organization budget for portfolio pages. Webhooks, where available, only invalidate the cache.
- Reconcile on demand: compare Project's budget lines and mappings with live source totals by project, cost type and period, with exact differences. A monthly close records a source fingerprint (identifiers and a hash, not amounts) and flags later source changes for restatement. It keeps its approved summary figures (per project, cost category and month) only once e-conomic consents (D-5).
- Show retrieval time, last successful read, errors and completeness for every connection; mark a connection healthy only when reads succeed and reconcile, not merely on HTTP success.
- Declaration of purpose: e-conomic limits access to the approved purpose (§4.2) and requires customers to know what is accessed and why (§8.2). Connect's current declaration describes BLXMP's reporting workflow; adding Omnie Project as a consumer needs e-conomic's approval and an updated consent page first (D-5).
- Initial integration is read-only. Any later writeback requires separate threat model, authorization, idempotency, approvals and legal review.

### 4.3 Adapter contract and the Connect API

Inside Omnie Connect, each provider adapter implements capability discovery, credential validation, project discovery, transaction retrieval, normalization and reconciliation. Optional capabilities include invoice/payment/commitment/document/milestone reads. Every request carries tenant context and connector identity. Keep provider-specific data at the boundary, persist no source data beyond the expiring cache (ADR-0002), never leak provider DTOs into the domain. Contract tests use sanitized fixtures and authorized test environments. Connector failure must not break the rest of the portfolio.

Towards Omnie Project, Connect exposes one versioned, provider-neutral API (CONTRACT-002), built with the same Zod/OpenAPI tooling as the Project API (§5.5). Project uses a client generated from it; both repositories check for drift and breaking changes in CI.

- **Canonical records:** connection, source project, source account, dimension, accounting entry, invoice, settlement and, where the source supports it, commitment; plus imported file rows. Each record carries connection ID, provider, source ID, source revision or timestamp, checksum and retrieval time. Money is a decimal string with explicit currency and VAT basis (§2.2).
- **Capabilities** per connection, so Project can say what a source cannot provide (for example, no project dimension) instead of showing zero.
- **Freshness and completeness** per connection and period: last successful read, last reconciled period, known gaps and errors.
- **Source totals** by project, account and period, so Project can reconcile what it has against the source (FIN-003, FIN-011).
- **Delivery:** Project reads on demand, when a user action needs the data (ADR-0002); nothing polls a source on a schedule. Connect may send hint events carrying opaque IDs only, which invalidate caches.
- **Authorization:** Project calls with a service identity plus the Project organization ID; Connect rejects any connection not bound to that organization. Source credentials never leave Connect.
- **Read-only:** no operation writes to a source system.

Proposed Connect routes (contracts to design, not existing services):

```text
GET  /v1/connections
GET  /v1/connections/{id}/capabilities
GET  /v1/connections/{id}/health
GET  /v1/connections/{id}/projects
GET  /v1/connections/{id}/accounts
GET  /v1/connections/{id}/entries?from=...&to=...&cursor=...
GET  /v1/connections/{id}/totals?groupBy=project,account,period
POST /v1/imports
GET  /v1/imports/{id}
```

The existing Connect workflow API (`/api/v1/agreements/{n}/rest/...`, a raw e-conomic proxy for the reporting workflow) stays for that workflow. Project must not use it, because it returns e-conomic DTOs.

### 4.4 Import pipeline

The pipeline is split between the products. **Omnie Connect:** upload (received by the Project API under the user's session and handed to Connect, so browser session and CSRF controls stay same-origin) → quarantine → format/size validation → malware scan as applicable → parse in resource-limited worker → canonical rows with sheet/row provenance. **Omnie Project:** mapping preview → validation → totals reconciliation → approved commit. Reject macros and external-link execution; defend against ZIP bombs, malformed spreadsheets and formula injection on export. Never execute uploaded spreadsheet formulas. Connect records file hash, importer version and source sheet/row; Project records actor, mapping version and approval. Support dry runs and duplicate detection. Provide a documented template for customers without a structured estimate system.

## 5. Architecture and stack

### 5.1 Decisions

Omnie Project is a modular monolith with independently running API and background worker processes, one financial engine and typed boundaries. Omnie Connect is a separate service with its own store (connections, encrypted credentials and the expiring source cache; no lasting source data) and its own release cycle; the two share contract tooling, never a database. That is the only service boundary at MVP. No Kubernetes, further microservices, Kafka, vector DB or bespoke authentication at MVP. Keep backend portable between Bun and supported Node.js LTS until production compatibility is demonstrated.

The table below is Omnie Project's stack. Omnie Connect runs today as a Cloudflare Worker with D1 (EU jurisdiction). Whether it stays there or moves onto the EU hosts with this stack is open decision D-2.

| Layer | Selected default |
|---|---|
| Runtime/tooling | Bun-first, Node.js LTS compatibility; TypeScript strict |
| Package management | Bun workspaces, committed bun.lock, frozen installs |
| Build orchestration | Bun workspace scripts; Turborepo once build or test times justify caching (ADR-0004) |
| API | Hono, Zod, OpenAPI, generated clients |
| Web | React, Vite, TanStack Router/Query/Table/Virtual |
| Design | Tailwind, shadcn/Radix, shared tokens, React Hook Form |
| Charts | ECharts (validate accessibility and bundle size) |
| Desktop | Tauri 2 with restricted native capabilities |
| Phone | Expo / React Native, Node LTS where required by tooling |
| Database | PostgreSQL 18, one database per organization, postgres.js and SQL migrations (no ORM yet), NUMERIC(30,12), Decimal.js (ADR-0005) |
| Queue | PostgreSQL durable queue, pg-boss candidate; validate Bun support |
| Files | EU-hosted S3-compatible object storage or self-hosted equivalent |
| Identity | Entra ID / OIDC, established libraries |
| Formatting/lint | Biome; explicit tsc typechecking |
| Tests | Vitest on Node, with `bun test` running the same files on Bun (ADR-0004); fast-check property tests, Testcontainers, Playwright, Maestro, k6 |
| Infra | Supported Ubuntu LTS, Docker Compose, OpenTofu, Ansible, Cloudflare |
| Secrets | OpenBao or equivalent; separate production access |
| Telemetry | OpenTelemetry, Prometheus, Grafana, Loki |
| Recovery | pgBackRest, WAL archiving, Restic, immutable independent backups |

Prefer one default unit test runner; use a second only for necessary compatibility. Pin tested exact versions and image digests. Keep lockfile and dependency changes reviewed. Run a Bun vs Node LTS spike covering database, queue, OIDC, SDKs, signals, graceful shutdown, observability, memory and load; fallback to Node for incompatible workers or API without changing the domain. Bun startup/install performance is not proof of production reliability. Do not adopt Bun-specific interfaces in pure domain packages.

### 5.2 Topology

```mermaid
flowchart TD
 W[Web / PWA] --> CF[Cloudflare perimeter]
 D[Tauri desktop] --> CF
 M[Expo mobile] --> CF
 CF --> API[Omnie Project API on EU production host]
 ID[Entra ID / OIDC] <--> API
 API --> PG[(Project tenant databases)]
 API --> Q[(Durable jobs)]
 Q --> WK[Project worker]
 WK --> PG
 WK -->|reports and closes, on demand| CAPI[Omnie Connect API]
 API -->|live reads, file uploads| CAPI
 CAPI --> CDB[("Connect store: connections, encrypted credentials")]
 CAPI --> CWK[Connect live reads and file parsing]
 CWK <-->|read-only| EXT[e-conomic and approved systems]
 CWK --> CDB
 API --> OBJ[Restricted object storage]
 PG --> B[Independent encrypted EU backups]
 OBJ --> B
 CDB --> B
 DEV[Isolated agent/CI hosts] --> REG[Signed OCI release artifacts]
 REG --> API
 REG --> CAPI
```

Serve static web assets separately or at the same origin; same-origin `/api` simplifies browser session and CSRF controls. Cloudflare must bypass cache for authenticated requests and sensitive responses. No business data in edge caches or build artifacts. API and worker share domain libraries but run separately with least-privilege service accounts. The Project worker reaches Connect over an authenticated private channel with its own service identity; Connect is the only component with outbound access to vendor APIs.

### 5.3 Repository structure

Two repositories, organization `amiriteorg`: `omnieproject` on GitHub (public), `omnieconnect` on sovware.io (private):

```text
omnieproject/                     github.com/amiriteorg/omnieproject
  AGENTS.md  README.md  SECURITY.md  CONTRIBUTING.md  CODEOWNERS
  apps/{api,worker,web,desktop,mobile}/
  packages/{domain,finance,contracts,api-client,connect-client,database,authorization,audit,ui-web,design-tokens,localization,observability,test-fixtures}/
  infrastructure/{opentofu,ansible,compose,cloudflare,monitoring,backup}/
  docs/{product,architecture,financial-model,integrations,decisions,compliance,security,runbooks}/
  tests/{contract,integration,security,reconciliation,e2e,performance}/
  scripts/
  .forgejo/{workflows,issue_template}/
  bun.lock  bunfig.toml  biome.json  turbo.json  package.json

omnieconnect/                     sovware.io/amiriteorg/omnieconnect
  src/                            service: connection flows, Connect API, workers
  adapters/{economic,excel,dynamics,dropbox,sigma}/
  contracts/                      Connect API schema; source of Project's connect-client
  migrations/  docs/  test/
```

`packages/connect-client` is generated from `omnieconnect/contracts` and is the only way Project code reaches source data. Project has no `integrations/` tree; the adapters live in Connect.

Avoid package proliferation. Use vertical modules with explicit boundaries. Domain code must not import framework, database or client packages. Contract package is the source for OpenAPI generation; CI checks generated client drift and breaking schema changes.

### 5.4 Data model and isolation

Control-plane database (Omnie Project): organizations, identity bindings, membership routing, provisioning state, and references to the organization's Connect connections. Source credentials live only in Omnie Connect, encrypted per connection. Default customer isolation proposal: separate database and credentials per organization, with separate document access boundaries and tenant-specific encryption context. Choose database-per-tenant versus dedicated instance after provisioning/migration/restore spike; never rely solely on user-supplied tenant IDs. Tenant selection derives from verified membership. Connection pools are bounded, keyed by authorized tenant and never accept arbitrary database names. Validate tenant isolation at API, queue, cache, files, exports, backups and admin tools. Shared physical hosts do not imply dedicated customer infrastructure.

Tenant schema:

| Entity | Key responsibilities |
|---|---|
| project / project_stage_event | External IDs, owners, stage history |
| cost_category / account_mapping | Versioned cost classification |
| budget_version / budget_line | Sales and operating baselines, revision lineage |
| forecast_version / forecast_line | Remaining estimates, approvals, assumptions |
| source_reference | Source identifiers Omnie's own records point to (an entry matched to a commitment, a source project linked to an Omnie project); no amounts (ADR-0002) |
| allocation | Split source costs by project/category |
| change_order / approval | Scope, status, revenue, estimated costs, evidence |
| commitment / commitment_allocation | Purchase commitments, fulfillment and matching |
| incurred_unbooked | Incurred costs awaiting accounting, matching history |
| payment_milestone / invoice_reference / settlement | Billing and payment status |
| monthly_snapshot | Omnie's approved figures and decisions for the period, source fingerprint (identifiers and hash), calculation version; approved source summary figures only once e-conomic consents (ADR-0002) |
| import_batch / exception | Approved Excel imports (the customer's own data); reconciliation exceptions as Omnie records with source references |
| document_reference | Source links or scanned object metadata |
| audit_event / outbox | Attributable changes and durable event publication |

Use foreign keys, unique source keys, explicit state transitions, optimistic concurrency, transaction boundaries and exact numeric constraints. Store UTC timestamptz and business date separately. Approval and audit event persist atomically. Restrict database roles; application roles cannot rewrite approved historical records. Audit records are append-only for normal application accounts; export to independently protected storage. Do not claim absolute tamper-proofing against infrastructure superusers.

### 5.5 API design

Versioned REST endpoints, OpenAPI-generated clients, structured errors, pagination, filter allowlists, request correlation IDs, idempotency keys for retried mutations and ETags/version preconditions for concurrent updates. Representative routes:

```text
GET /v1/projects
GET /v1/projects/{id}/financial-summary?baseline=...&asOf=...
GET /v1/projects/{id}/entries
POST /v1/projects/{id}/budget-versions
POST /v1/budget-versions/{id}/approve
POST /v1/projects/{id}/forecasts
POST /v1/forecasts/{id}/approve
POST /v1/projects/{id}/change-orders
POST /v1/projects/{id}/commitments
POST /v1/imports
POST /v1/integrations/{id}/refresh
GET /v1/integrations/{id}/reconciliation
POST /v1/projects/{id}/monthly-closes
GET /v1/reports/{id}
```

Routes are proposed contracts, not existing services. The `/v1/integrations/...` routes are Project's view of the organization's Connect connections: they call the Connect API (§4.3) and never a vendor directly. Every operation enforces object-level authorization and tenant binding. Use bounded queries, safe SQL parameters, rate limits, asynchronous large reports and short-lived authorized download URLs. Never expose tokens or full payloads through API errors.

## 6. Security, privacy and regulatory strategy

### 6.1 Governance and scope

GDPR and the Danish Data Protection Act apply where personal data is processed. Evaluate Danish Bookkeeping Act classification with qualified advisers: Omnie initially remains a specialized controlling system, not the authoritative bookkeeping system. Keep mandatory accounting documents and statutory postings in the ERP; reassess if writeback or statutory retention responsibility expands. Evaluate NIS2 and other obligations per operator/customer and activity. Target ISO 27001/27002-aligned controls, OWASP ASVS Level 2 plus risk-selected higher controls, MASVS for mobile and CIS hardening. Alignment is not certification or a guarantee of legal compliance.

Document controller/processor roles, processing purposes, lawful basis, data categories, recipients, retention, subprocessors and transfer safeguards. For customer data, the customer will commonly be controller and Omnie operator processor, but verify actual roles; operator may be controller for its own account and operational data. Execute DPAs with customers and appropriate upstream processors. Screen for DPIA requirement and complete one when required. Establish procedures for data subject requests, tenant export, correction, deletion, legal holds and backup expiry. Danish statutory bookkeeping retention is generally five years for in-scope records; do not apply that period indiscriminately to application data. Obtain finance/legal approval of retention schedules.

Required evidence under `docs/compliance/`: data inventory and flows; processing records; DPA and subprocessors; technical/organizational measures; risk register; DPIA screening; international transfer assessment; retention/deletion schedule; incident response; access reviews; business continuity; independent assessment findings; control-to-test mapping. Review on material changes and at least annually.

### 6.2 Threat model and controls

| Threat | Required mitigation / verification |
|---|---|
| Cross-tenant exposure / IDOR | Trusted tenant context, object checks, isolated DB credentials, negative tests for every access path |
| Account takeover | Entra MFA, conditional access where licensed, revocation, session limits, phishing-resistant authentication recommended |
| CSRF / XSS / injection | Same-origin secure HttpOnly cookies for web, CSRF protection, CSP, input validation, parameterized SQL, safe rendering |
| Token theft | Native OS vaults, short-lived tokens, PKCE, no tokens in URL/logs/browser localStorage |
| Malicious imports | Quarantine, bounded parser, scanning, no executable macros, sandbox and import preview |
| Integration compromise | Scoped read-only credentials, encrypted secret storage, egress allowlist, rotation, revoke workflows |
| SSRF / webhook spoofing | Allowlisted outbound destinations, block private IP and redirect bypass, verified webhook authenticity |
| Fraudulent revisions | Immutable baseline, separation of duties, approval gates, audit trail, concurrency controls |
| Ransomware / insider misuse | Least privilege, isolated backups, independent credentials, audit and recovery drills |
| Supply chain / coding agents | Ephemeral sandboxes, reviewed dependencies, signatures, CI gates, no production access |
| Leakage through exports or logs | Reauthorize downloads, expiry, no sensitive telemetry, audit exports, bounded retention |
| Denial of service | WAF, throttles, body limits, per-tenant quotas, bounded DB pools and worker queues |

Threat-model data flows and trust boundaries using STRIDE or comparable methodology. Track risks and owners; verify mitigations through automated and independent tests.

### 6.3 Identity and authorization

Use Entra ID OIDC with explicit issuer/audience/tenant validation and verified organization onboarding. Do not use email domain alone for tenant membership. Browser uses backend-managed secure session; native apps use system browser authorization code + PKCE and appropriate registered callbacks, never embedded credential forms. Validate logout, account revocation, token rotation, key rotation and clock skew. Conditional access and managed device support depend on licensing and client compatibility. Provide separately controlled emergency access with documented monitoring and recovery procedures, not an MFA bypass.

| Role | Access |
|---|---|
| Management | Portfolio and assigned company reports, approved decisions |
| Finance | Reconcile, configure mappings, approve budget/forecast/close within policy |
| Project manager | Assigned projects, draft budgets/forecasts, commitments and change orders |
| Sales | Draft quotation, handover request, scoped history |
| Auditor | Read-only scoped evidence and reports |
| Integration administrator | Manage the organization's Omnie Connect connections; no implicit finance approval |
| Platform operator | Infrastructure only; exceptional support access explicitly authorized, time-limited and audited |

Implement permission matrix with scope by organization and project, deny by default, and maker/checker approval for sensitive changes. No UI-only security. Log access to sensitive records and exports where proportionate. Periodic access reviews and automatic deprovisioning where supported.

### 6.4 Data and secret protection

TLS 1.2+ (prefer 1.3), private authenticated internal communication, including Project to Connect; encrypted disks and backups; application-level authenticated encryption for connector secrets, which exist only inside Omnie Connect; separate key custody and documented rotation/recovery. Secrets live in OpenBao or equivalent, never in Git, build logs, agent prompts or client bundles. Restrict DB and storage service identities. Minimize payroll data: project cost and hours, not CPR, payslips or bank details. Mask sensitive logs, truncate payloads, prevent accidental external telemetry. Security logs retain only necessary metadata. No production data sent to external coding agents; synthetic datasets by default. Restrict outbound traffic and data export tools. Use vulnerability management and defined patch SLAs (critical exploitable issues immediate triage and expedited mitigation).

### 6.5 Incident response

Detect → triage → contain → preserve evidence → assess impact → notify controller → recover → verify → postmortem. Processor informs controller without undue delay; controller assesses GDPR reporting including 72-hour deadline for qualifying breaches and notification to affected individuals where required. Maintain escalation contacts, severity levels, on-call ownership, incident templates and tested credential revocation. Do not automatically report every outage as a personal data breach.

## 7. Dedicated infrastructure and Cloudflare

### 7.1 Environment separation

| Environment | Suggested starting capacity (not benchmarked) | Policy |
|---|---|---|
| BUILD-01 | Ryzen 9 9950X, 128–192 GB RAM, NVMe RAID1 | Isolated agents, disposable CI, synthetic data |
| STAGE-01 | 4–8 cores, 16–32 GB | Acceptance tests, separate identities and credentials |
| PROD-01 | 8–16 cores, 32–64 GB | API, web and workers; no agent execution |
| DATA-01 | 8–16 cores, 64 GB ECC preferred, mirrored enterprise NVMe | Private database/storage; may share pilot production host if risk accepted |
| BACKUP | Independent EU provider, capacity from retention | Immutable encrypted copies; independent admin credentials |

Production and development MUST be segregated; do not run arbitrary agent code on financial data hosts. Single production host is an acceptable pilot tradeoff only with tested recovery and explicitly accepted downtime risk. Add redundant application hosts and tested database failover for contractual high availability. RAID is not backup.

Use supported Ubuntu LTS, least-privilege service accounts, hardened SSH through private management network, host firewall, automatic security patch process, encrypted volumes, rootless containers where practical, resource quotas, read-only filesystems and minimal capabilities. Use OpenTofu for provisioning and Ansible for host configuration. Version infrastructure state securely; never store secrets in plaintext state or repositories. Use Docker Compose initially; deploy immutable image digests, not arbitrary code checkout on production.

### 7.2 Cloudflare

Suggested hosts: `app.<domain>` (web and API), `admin.<domain>` (restricted platform administration), `staging.<domain>` (private acceptance), `updates.<domain>` (signed artifacts), `status.<domain>` (public non-sensitive availability). DNSSEC, WAF, DDoS mitigation, rate limiting, origin protection and Tunnel where approved. Tunnel originates outbound, with no public database or admin ports. Restrict origin access; deny spoofed forwarded identity headers. Use application identity and authorization regardless of edge controls. Cloudflare Access for management/staging, not a replacement for tenant permissions.

Cache only public static assets; `Cache-Control: no-store` for financial/authenticated responses and explicit edge bypass. Apply TLS policy, CSP, HSTS after validation, strict CORS, body limits and log redaction. Test native clients through WAF and token flows. Keep sensitive payloads out of Cloudflare analytics, Workers and logs unless specifically approved.

**Data residency decision:** EU server hosting does not establish EU-only processing. Cloudflare may terminate TLS or process metadata globally. Evaluate current DPA, subprocessors, transfer mechanisms, applicable transfer assessment and customer requirements. If strict EU-only processing is required, verify product-specific Data Localization Suite availability and regional TLS/metadata controls (may require Enterprise); alternatively use an approved EU ingress with Cloudflare DNS only for sensitive application endpoints. Do not promise localization based on geography of origin alone. Validate identity, email, mobile push, crash reporting, backup and model providers similarly.

### 7.3 Backup and recovery

Pilot targets: RPO 15 minutes, RTO 4 hours, availability SLO 99.9% as a design target, not an SLA. Measure feasibility; a single host can miss availability target. Use continuous PostgreSQL WAL archive and pgBackRest base backups; versioned object backups, encrypted configuration and separate key recovery. Maintain independent immutable/offline copies with bounded deletion permissions (3-2-1-1-0 principle). Verify backup integrity daily, restore monthly into isolated environment, simulate loss of entire site quarterly. Prove tenant-specific restore and restore consistency of DB, files, audit and metadata. Document how deletion requests interact with backup expiration. Do not expose restored customer data to staging/agents.

### 7.4 Observability and operations

OpenTelemetry traces, Prometheus metrics, Grafana dashboards and restricted Loki logs. Monitor availability, request errors/latency, DB pool saturation, disk, queue age, connector throttling, failed imports, reconciliation delta, stale forecasts, backup age and restore results. Use correlation IDs without personal or financial payloads. Alert on failure of monitoring itself. Maintain runbooks for connector outages, DB failure, token revocation, tenant provisioning, restores and incident containment. Define named human on-call owner. Sizing and performance objectives are validated against actual workload; initial API p95 target <500 ms for common reads under agreed pilot load, excluding asynchronous jobs and upstream calls.

## 8. Cross-platform implementation and distribution

1. Deliver React/Vite responsive web and installable PWA first. Do not cache authenticated financial API responses in service workers. Test browser support and accessibility.
2. Reuse compiled web UI in Tauri 2 desktop. Restrict native capability scopes, filesystem and URL access; never load arbitrary remote code into privileged webviews. Use system-browser SSO and secure token vault. Sign Windows installers, sign/notarize macOS artifacts, provide Linux package and signed updates. Managed deployment via Intune or appropriate MDM.
3. Expo mobile app with shared contracts, API client, localization, design tokens and pure presentation utilities. Keep financial calculations server-side. SecureStore/Keychain/Keystore as appropriate; restrict offline drafts; wipe local session/cache on logout. Push notifications carry opaque event IDs and generic text; retrieve financial details only after authentication. Test iOS/Android deep links, app lifecycle, device revocation and network interruption.
4. Private distribution via Apple Business Manager/custom apps and managed Google Play where eligible; confirm account setup and review requirements. Linux cannot build/sign iOS and macOS natively: establish a controlled macOS runner and protect signing keys. External build services require vendor and data assessment. Public distribution is separate commercial decision.

## 9. Agent engineering operating system

### 9.1 Team and ownership

| Role | Owns |
|---|---|
| A01 Orchestrator/architect | ADRs, task DAG, boundaries, integration sequence |
| A02 Financial domain | Financial model, calculation kernel, reference fixtures |
| A03 Forecast/commitment | Forecasts, matching, variance and close |
| A04 Database | Schemas, migrations, tenant provisioning |
| A05 API | Hono endpoints, validation, transactions |
| A06 Connect / e-conomic | Connect API contract, e-conomic capability discovery, live reads, reconciliation (repository `omnieconnect`) |
| A07 Connect imports and adapters | Excel parsing, optional connectors (repository `omnieconnect`) |
| A08 Design | Design tokens, UX flows, accessibility |
| A09 Web | Portfolio and project UI |
| A10 Mobile | Expo and mobile security |
| A11 Desktop | Tauri, packaging, signing |
| A12 Identity/security | OIDC, permission model, threat controls |
| A13 Infrastructure | IaC, Cloudflare, recovery, deployment |
| A14 QA | Integration, contract and end-to-end tests |
| A15 Security verification | Independent adversarial tests and reviews |
| A16 Compliance | Evidence, processing inventory, risk documentation |
| A17 Financial verification | Independent expected outputs and reconciliation |
| A18 Release/docs | Release notes, runbooks, documentation |

Roles are logical; initially 6–8 concurrent agents, expanding to 10–20 only when contracts stabilize. Human product owner, finance owner and security/operations owner approve their respective release gates. Agent review does not replace independent qualified financial or security validation.

### 9.2 Coordination protocol

Organization `amiriteorg`: `omnieproject` as the monorepo on GitHub (public since 2026-12-12) and `omnieconnect` as its own private repository on sovware.io (Forgejo). Plane work items (workspace `wckd`) as durable tasks, protected main, one task lease and worktree per agent. A change to the Connect API is proposed in `omnieconnect`, and the matching `connect-client` update lands in `omnieproject` after it. Orchestrator maintains dependency DAG and path ownership; schedule ready tasks only. Use shared read-only dependency caches, isolated writable build caches and disposable DBs. A dedicated migration owner serializes schema changes. Contract changes require ADR or explicit interface proposal and affected owner review. Each agent reads AGENTS.md, task, relevant ADRs, acceptance criteria and current contracts before writing. No agent changes another package outside scope without approval. Merge queue validates against latest main; release artifacts built from reviewed commits only.

Use ephemeral containers for trusted builds and VM/microVM isolation for untrusted code; no production secrets, Docker socket or unrestricted SSH. Restrict network and resource usage, temporary scoped credentials, destroy sandbox after execution. Model gateway (e.g. LiteLLM) may route strong reasoning models to architecture/security and cheaper coding models to bounded tasks; no real client data in prompts by default. Track cost, token consumption, queue latency, pass rates and review rework; optimize actual throughput, not agent count.

### 9.3 Task schema

```yaml
id: FIN-024
priority: P0
owner: forecasting
objective: Calculate final project cost without double counting
requires: [FIN-001, DB-001, CONTRACT-001]
allowed_paths: [packages/finance/forecast, tests/financial-fixtures]
acceptance:
  - Golden fixture yields EAC 4300000 and DB 1200000
  - Partial invoice reduces matching outstanding commitment
  - Unbooked incurred cost is not counted again on booking
  - Zero revenue returns undefined DG
  - Independent property and regression tests pass
reviewers: [financial-verification, architecture]
production_access: false
```

Each task includes explicit dependencies, permitted paths, contract references, deterministic acceptance criteria, security/data impact, reviewer and rollback/migration impact. Agent returns implementation summary, tests run/results, risks, assumptions and unresolved blockers. Failed or expired task lease returns to queue after worktree state is recorded.

### 9.4 Master AGENTS.md (copy into root)

```markdown
# Engineering constitution
- Financial correctness, security and customer isolation outrank speed.
- Read the master plan and relevant ADRs before coding; do not silently change requirements.
- Use assigned issue, isolated worktree, approved interfaces and permitted paths only.
- Never use floating point for authoritative money; never overwrite approved financial history.
- All source data is validated, reconciled and traceable. Never silently assume missing is zero.
- Omnie Project reads source data only through the Omnie Connect API; it never calls vendor APIs or parses source files, and provider DTOs never enter Project code.
- Never trust client authorization or user-supplied tenant context.
- No production data, credentials, infrastructure access or direct deployment for agents.
- Do not invent vendor endpoints; verify official capabilities and record evidence.
- Use frozen dependencies; review new libraries and lifecycle scripts.
- Add tests, documentation and migration/rollback notes with each change.
- Do not disable CI or bypass reviews to make a task pass.
- Independent review and human release approval are mandatory.
- Report blockers and uncertainty explicitly; no fabricated test results.
- Every user-facing string exists in Danish and English, through translation catalogues; never hard-code user-facing text.
```

## 10. CI/CD and software supply chain

CI runs on GitHub Actions for `omnieproject` (`.github/workflows/ci.yml`) and on Forgejo Actions at sovware.io for `omnieconnect`. Verify runner capacity, isolation and each action used. Where a step below names a GitHub-only feature (CodeQL, merge queue), use the closest equivalent and record the gap rather than skip the control.

Pipeline: task branch → PR scope check → formatting/lint/tsc → unit/property/contract tests → disposable PostgreSQL integration tests → security scans → web/mobile smoke tests → merge queue → reproducible image build → SBOM and signing → staging → acceptance and reconciliation → human production approval → deploy verified digest → health/reconciliation checks → rollback if required.

Use Semgrep/CodeQL where licensed, Gitleaks, Trivy/OSV-Scanner, Renovate, Syft SBOM, Cosign, IaC scanning and OWASP ZAP. Pin workflow actions and images; restrict CI tokens and network; separate trusted release runner from arbitrary PR jobs. Frozen `bun install --frozen-lockfile`, reviewed trustedDependencies and explicit `tsc --noEmit`; validate lifecycle scripts and package provenance. Sign release artifacts; protect signing keys and tags. Cache keys include lockfile, toolchain and configuration; untrusted tasks cannot poison trusted release cache. Security gate modifications require elevated review.

Database migrations use expand/contract, tested backup and forward/rollback strategy; avoid destructive changes in same release as client transition. Deployment uses controlled secrets, health checks, rolling or blue/green where feasible; rollback application digest only when schema is compatible. Data corrections use controlled compensating changes, not arbitrary rollback of accounting history. Client versions remain compatible through an agreed API support window.

## 11. Implementation roadmap and backlog

Indicative 24-week planning horizon, not a delivery promise; depends on real API access, finance availability and validation. Parallelize only independent tasks. Start native client work after stable auth and API contracts.

| Phase | Indicative weeks | Deliverable / exit gate |
|---|---|---|
| 0 Discovery | 0–2 | 5–10 reference projects, signed glossary, API entitlements, financial reference dataset, initial risk assessment |
| 1 Foundation | 1–5 | Repository, agent scheduler, isolated CI, IaC staging, OIDC spike, Bun compatibility ADR |
| 2 Financial core | 2–7 | Immutable budgets, exact arithmetic, approval/audit, golden tests |
| 3 Omnie Connect | 2–8 | D-1 resolved, Connect API contract, authorized e-conomic live reads behind it, Excel ingestion, mappings in Project, reconciliation, freshness and failure recovery |
| 4 Web MVP | 4–10 | Portfolio, project details, imports, reports and access controls |
| 5 Forecasting | 9–15 | Commitments, change orders, incurred costs, EAC, payment schedule, monthly close and variance bridge |
| 6 Clients | 11–18 | Signed desktop/mobile builds, secure SSO, mobile workflows |
| 7 Pilot | 8–20 | Staged real-data onboarding, parallel run for at least two reporting cycles, finance sign-off |
| 8 Release | 20–24 | Independent penetration test, restore drill, compliance evidence, human approval |
| 9 Expansion | After pilot | Additional Connect adapters (Dinero if demand returns) and commercial onboarding driven by demand |

### 11.1 Initial epic graph

| ID | Priority | Dependencies | Acceptance |
|---|---|---|---|
| DISC-001 | P0 | — | Real quotation, project budget, ERP report and completed project independently reconciled |
| ARCH-001 | P0 | — | ADRs, modular boundaries, repository and ownership approved |
| SPIKE-001 | P0 | ARCH-001 | Bun/Node compatibility and load report, exact runtime decision. Runtime and tooling decided in ADR-0004 (Bun default, Node 26 LTS tested fallback); database, queue, OIDC, load and memory checks remain |
| INT-001 | P0 | — | Vendor API capabilities, scopes and test agreement documented; D-1 answered for e-conomic (ADR-0002); e-conomic's answer to the D-5 request recorded |
| SEC-001 | P0 | ARCH-001 | Threat model, privacy inventory, permission matrix |
| OPS-001 | P0 | ARCH-001 | Isolated agent runners, CI and branch protections |
| OPS-002 | P0 | SEC-001 | Reproducible staging infrastructure and Cloudflare controls |
| OPS-003 | P0 | OPS-002 | Restore exercise and documented RPO/RTO |
| ID-001 | P0 | SEC-001 | OIDC web/native spike and session revocation |
| DB-001 | P0 | ARCH-001, SEC-001 | Tenant schema and isolation tests. Schema, database-per-organization isolation, immutability triggers and tests done in ADR-0005; database roles, per-tenant restore and connection limits remain (OPS-002/003) |
| CONTRACT-001 | P0 | ARCH-001 | Zod/OpenAPI contracts, generated clients |
| CONTRACT-002 | P0 | ARCH-001 | Versioned Connect API (§4.3): canonical records, capabilities, freshness, source totals; generated `connect-client`; drift checks in both repositories. v1 defined in `omnieconnect/contracts/v1.ts` (OpenAPI generated and checked there) and vendored with its SHA-256 in `packages/connect-client` (checked here); Connect's endpoints follow in INT-002/003 |
| FIN-001 | P0 | DISC-001 | Finance-approved formulas and golden fixture |
| FIN-002 | P0 | FIN-001, DB-001 | Immutable sales/budget versions and revisions |
| INT-002 | P0 | INT-001, CONTRACT-002 | Connect adapter SDK and capability contract tests. Started 2026-12-04 for e-conomic: Connect serves `connections` and `projects` with `project-to-date` (contract 1.2.0), organization bindings and a hashed service token; the demo shows them beside the workbooks with manual pairing (`--live`). Figures by period stay with INT-003 |
| INT-003 | P0 | INT-002, DB-001 | e-conomic live read path in Connect (project actuals by cost type and period, account totals, invoices), rate-limit budget and expiring cache; Project reads through `connect-client` (ADR-0002) |
| INT-004 | Deferred | INT-002, INT-003, D-6 | Dinero adapter, deferred 2026-11-26 (the target companies mostly use e-conomic): project attribution, efficient reads per Dinero's guidance, reconciliation |
| FIN-003 | P0 | INT-003, FIN-001 | Reconciliation and mapping exceptions |
| IMP-001 | P0 | CONTRACT-002 | Connect: safe upload, quarantine, bounded parse, sheet/row provenance |
| IMP-002 | P0 | IMP-001, FIN-002 | Project: mapping preview, validation, totals reconciliation, approved baseline and audit. First template (the pilot's Budgetark) read with cell-level exceptions in `packages/budgetark` (ADR-0006). In the demo: upload, preview (what was read, total checks, column and month mapping, changes against the current project) and commit, the sheet found in any workbook, header and month variants (ADR-0007); moves behind Connect with IMP-001 |
| UX-001 | P0 | ARCH-001 | Design system, Danish financial UX and accessibility |
| WEB-001 | P0 | UX-001, FIN-002/003, ID-001 | Portfolio and project workspace. Started (ADR-0006): web app, workspace API and a demo organization on invented data or the pilot's budget workbooks; the portfolio filters by phase and risk flags in the URL, with saved views (per browser) and totals over the filtered list; sign-in, company/PM/salesperson filters (no source for them yet) and the PostgreSQL workspace store remain |
| FIN-004 | P0 | FIN-002/003 | Changes, commitments, unbooked costs and EAC |
| FIN-005 | P0 | FIN-004 | Snapshot, approval, restatement and reporting |
| PAY-001 | P0 | FIN-002, INT-003 | Payment schedule: contract milestones tied to lifecycle phases (§3.2), change orders included, planned against actual invoicing read from the source, paid and overdue status |
| REP-001 | P0 | FIN-005 | Reproducible reports and export authorization |
| DESK-001 | P0 | WEB-001, ID-001 | Signed desktop artifacts and updates. Brought forward 2026-12-06 (ADR-0008): Omnie Project becomes a Tauri 2 app with a Rust core; the Rust workspace, exact money, the Connect contract (checked against zod) and the Connect client are the first step. Customer installs need organization-scoped Connect tokens and ID-001 first; Omnie's records stay in PostgreSQL on the operator's servers (ADR-0002, ADR-0005) |
| IMP-003 | P0 | DESK-001 | Local file sources (ADR-0008): xlsx, xlsm, xlsb, xls, ods, csv, tsv and json read on the user's machine by bounded readers into Connect's provider-neutral records; the Budgetark parser ported with parity tests on synthetic sheets |
| AI-001 | P1 | DESK-001 | Model providers and agents (ADR-0008): Anthropic and OpenAI-compatible providers, local ones first-class, off by default, per-provider consent before client figures leave the machine, and figures read from e-conomic go to no model, local or on the internet, until e-conomic's answer to D-5 covers AI; a read-only MCP server on stdio for other agents under the same rules; AI never approves (FIN-014) |
| MOB-001 | P1 | FIN-004, ID-001 | Secure mobile workflows, device lifecycle |
| CASH-001 | P1 | FIN-004, PAY-001, CREW-001 | Cash-flow forecast from payment plans and crew assignments (VAT-inclusive), reconciled definitions |
| CREW-001 | P1 | WEB-001 | Crew capacity (Disponering): crews, weekly capacity, weekly assignment per project, over-allocation warnings |
| COMP-001 | P0 | SEC-001 | DPA/retention/transfer and security evidence reviewed |
| QA-001 | P0 | FIN-001 | Independent reference and property tests |
| QA-002 | P0 | WEB-001, FIN-005, OPS-003 | Independent security and resilience review |
| PILOT-001 | P0 | WEB-001, FIN-005, PAY-001, COMP-001 | Two close cycles, finance sign-off |
| REL-001 | P0 | PILOT-001, QA-002 | Production release approved by humans |

Slash-separated dependency shorthand above represents separate epic prerequisites; orchestrator normalizes before importing issues. Break epics into small vertical tasks. Start discovery, security, infrastructure, connector capability research and synthetic finance fixture work in parallel. Do not build live financial dashboards before reconciliation contracts are defined.

## 12. Testing and release gates

### 12.1 Test strategy

Financial tests: zero/negative revenue, exact decimal precision, VAT and currency rounding, partial invoice fulfillment, credits, accrual matching, duplicate imports, reversals, project transfers, unmapped records, late entries, closed periods, concurrent approvals, weighted portfolio DG, reconciliation by category and period. Golden outputs calculated independently by finance. Property tests prove allocation conservation and idempotency. Integration tests run PostgreSQL migrations, tenant provisioning, job restart, API failure/rate limits and transaction rollback. E2E tests cover import-to-close workflow and exports. Security tests include cross-tenant IDs, cache/queue/download isolation, token revocation, role escalation, malicious files and request limits. Performance tests cover realistic project counts, entry volumes, exports and concurrent users; capture hardware/runtime results and tune before commitments. Accessibility and native platform smoke tests required for each released client.

### 12.2 Production checklist

- [ ] Finance-approved glossary and independent golden fixtures pass.
- [ ] Source reports reconcile; no unexplained discrepancies in agreed scope.
- [ ] All incomplete/stale financial states display accurately.
- [ ] Tenant isolation, authorization and session tests pass.
- [ ] No unresolved critical vulnerabilities or unaccepted high-risk findings.
- [ ] Independent penetration test reviewed and fixes retested.
- [ ] GDPR documents, contracts and transfer decisions approved.
- [ ] Full restore tested from independent backup; targets measured.
- [ ] Monitoring, escalation and incident runbooks tested.
- [ ] Signed artifacts and migrations verified; rollback procedure tested.
- [ ] Two pilot reporting cycles approved by finance.
- [ ] Product, finance, security and operations owners explicitly approve release.
- [ ] Native distribution/signing validated for each platform included in release.
- [ ] Danish and English complete on every user-facing surface of both products, with reviewed legal texts in both languages.

## 13. Operations, cost and product expansion

Daily reconciliation and backup monitoring; weekly dependency and incident triage; monthly financial close, restore and access review; quarterly risk/DR exercises; annual independent security and vendor review. Every release preserves financial regression tests and signed artifacts. Establish support contact, maintenance windows, customer communication and incident escalation.

Illustrative monthly costs excluding VAT (not supplier quotes): agent host DKK 1,800; production DKK 1,000; staging DKK 250; backup DKK 250; Cloudflare allowance DKK 250; additional services DKK 300; agent API allowance DKK 2,500; pilot total DKK 6,350/month. Existing hardware may reduce incremental expense. Commercial scaling, redundant database, Enterprise Cloudflare, API licences, labour, legal/audit, macOS runner, signing and distribution fees are excluded. Validate actual provider terms and budget before purchase.

Product tiers may differentiate integrations, workflow complexity, support and dedicated deployments, never baseline security. Expand from Danish specialist contractors to other project-based firms with configurable lifecycle and cost categories. Track reconciliation completeness, original baseline coverage, forecast freshness, monthly close effort, duplicate entry reduction, forecast error over time, restore success, tenant isolation and support workload. Set targets after measuring existing process; candidate goals 100% matched or explained transactions, 100% baseline coverage for active in-scope projects, 95% current forecasts and 50% less preparation effort.

Later AI controller: read-only tenant-authorized tools returning minimized deterministic aggregates and source references. Prompt injection defenses for documents, no unrestricted SQL, no writeback or financial approvals, transparent uncertainty. Prefer self-hosted inference where useful; external providers require explicit approved processing conditions and transfer review. Product remains fully functional without AI.

## 14. Open decisions and verification register

| Decision / blocker | Owner | Required evidence |
|---|---|---|
| Final brand (Omnie, Kontra or alternative) | Product | Trademark, domain and customer naming review |
| Pilot company and existing systems. Sample workbooks from a candidate pilot (a contractor on e-conomic) were received 2026-11-26 and analysed in `docs/discovery/pilot-sample-workbooks.md`; the files themselves stay out of the repository. **Decided 2026-11-26 by the product owner:** the payment schedule moves to P0 (PAY-001) and crew capacity becomes a P1 requirement (CREW-001). | Product/finance | Authorized sample files, data flow and process inventory; the sales calculation, a completed project and multi-period e-conomic data still missing |
| Cost definitions, labour, overhead, WIP | Finance | Signed calculation glossary and sample reconciliation |
| e-conomic entitlement and API behaviour | Integration | Official current docs, verified test agreement and rate limits |
| D-1: May Omnie store accounting data? **Decided 2026-11-26 (ADR-0002, accepted):** no. The product owner asked for API-only reads, and e-conomic's terms (§6.2(b)(5), 12/11/2026) forbid a parallel register, permanent storage of cached data and scheduled bulk updates. Omnie Project keeps only its own data; source data is read live, kept in Connect's expiring cache (24 hours at most), and fingerprinted at close. Approved close figures are kept only with e-conomic's consent (§6.2(a)). | Integration/legal | Remaining: e-conomic's written answer before any source amounts are kept at close; Connect's survey answer stays "Temporarily (cache)" |
| D-2: Omnie Connect runtime. **Decided 2026-11-26:** the product owner approved either the dedicated EU servers or Cloudflare Workers. Connect stays on Cloudflare Workers with D1 in the EU jurisdiction: it is a stateless read-through service that stores only encrypted grants, which fits Workers, and its e-conomic registration already points at `e-conomic.omnie.dk`. Omnie Project runs on the dedicated EU servers (§5, §7), because it needs PostgreSQL NUMERIC, long-running workers and backups under our control. This is the specific approval §7.2 asks for before payloads pass through Workers. **Confirmed 2026-11-26:** the product owner considered letting customers host Omnie Project and its database, and chose to run everything on the operator's servers and Workers (ADR-0003, rejected). | Architecture/security | Remaining evidence: Cloudflare's DPA, subprocessor list and transfer assessment filed under `docs/compliance/` (Cloudflare is already a declared subprocessor in Connect's survey and privacy policy) |
| D-3: One tenant and identity authority. **Decided 2026-11-26** (proposed by engineering, approved by the product owner): Omnie Project owns organizations, users, invitations and sign-in (§5.4, §6.3); Connect authenticates Project as a service and binds each connection to a Project organization ID. The uncommitted Connect hub work (`migrations/0003_hub.sql` in the old GitHub checkout: organizations, users, invites, Google/Microsoft sign-in, sessions, Excel/Sheets add-in tokens) was therefore not carried into `sovware.io/amiriteorg/omnieconnect`; its ideas (invite-only users, Google and Microsoft sign-in, the spreadsheet add-in with device-code linking) move to Project's identity work (ID-001). Hostnames: `app.omnie.dk` for Omnie Project; Connect keeps `e-conomic.omnie.dk` and gets one host per source or a shared `connect.omnie.dk` (decide with CONTRACT-002). | Architecture/product | Remaining: ID-001 decides whether Google sign-in is offered next to Entra ID |
| D-4: Move `omnieconnect` to `sovware.io/amiriteorg`. **Done 2026-11-26:** history pushed to `sovware.io/amiriteorg/omnieconnect` (private), local `origin` points there and the GitHub remote is fetch-only. CI runs unchanged on Forgejo Actions; Renovate replaces Dependabot (omnieconnect PR #1). | Product/operations | The `renovate` collaborator (Write) was added 2026-11-26. Remaining: archive `github.com/wckdboy/omnieconnect` when the owner agrees |
| D-5: e-conomic declaration of purpose for Omnie Project. Access is limited to the approved purpose (§4.2 of the e-conomic terms) and customers must know what is read and why (§8.2). Connect's declaration and consent page describe BLXMP's reporting workflow, not Omnie Project. e-conomic's help says a submitted survey can't be edited. **Owner decided 2026-11-26:** the product owner sends the request for BLXMP, the registered partner; the draft in `docs/compliance/e-conomic-purpose-request.md` also asks e-conomic to confirm the cache and for consent under §6.2(a) to keep approved close figures. | Integration/product | e-conomic's written answer recorded in that file; then Connect's consent page, privacy policy and DPA updated in both languages before Project reads live customer data |
| D-6: Dinero project attribution. **Deferred 2026-11-26** together with Dinero: the target companies mostly use e-conomic. Dinero's API has no project or dimension field, so it cannot say which project a cost belongs to, and it expects integrators to use its change feed rather than re-reading entries. | Product/integration | Only if Dinero returns. Its API spec (read 2026-11-26) gives every entry a free-text `Description` and has no project, department or dimension field, so the likely method is a project number in the voucher text plus allocation in Omnie. Agree it with a Dinero customer and confirm the read pattern with Dinero (api@dinero.dk) |
| Native connector dependencies on Bun | Architecture | Dual-runtime test and benchmark report |
| Tenant database topology | Architecture/security | Provisioning, isolation, migrations and per-tenant restore tests |
| EU localization vs GDPR transfer safeguards | Security/legal | Cloudflare and all subprocessor assessment |
| Hosting provider and backups | Operations | Contracts, jurisdiction, hardware and restore evidence |
| Internal vs commercial distribution | Product | MDM/store accounts and distribution requirements |
| Retention and regulatory classification | Legal/finance | Approved policy and Bookkeeping Act scope assessment |
| Availability and support commitments | Operations | Load tests, recovery tests, agreed SLO/SLA |
| Budget, staffing and calendar | Product | Verified costs and accountable human availability |

## 15. Official reference starting points

These are reference starting points, not evidence that all current requirements or API capabilities have been independently verified for this revision. Agents must record document version/date and findings in the relevant ADR or compliance evidence.

- e-conomic developer portal: https://www.e-conomic.com/developer/documentation
- Danish Data Protection Agency: https://www.datatilsynet.dk/
- Danish Business Authority: https://erhvervsstyrelsen.dk/
- Danish legislation: https://www.retsinformation.dk/
- GDPR official text: https://eur-lex.europa.eu/eli/reg/2016/679/oj
- NemHandel: https://nemhandel.dk/
- OWASP ASVS: https://owasp.org/www-project-application-security-verification-standard/
- OWASP MASVS: https://mas.owasp.org/
- Cloudflare documentation: https://developers.cloudflare.com/
- Bun: https://bun.com/docs
- Hono: https://hono.dev/docs/
- PostgreSQL: https://www.postgresql.org/docs/
- Tauri: https://v2.tauri.app/
- Expo: https://docs.expo.dev/

## 16. First execution order

1. Create private repository, commit this plan and engineering constitution; appoint human owners. (Done for `sovware.io/amiriteorg/omnieproject`; human owners not yet named.)
2. Create epics and dependency graph; establish protected main, worktrees, isolated agents and review gates.
3. Obtain approved synthetic/reference finance fixtures and authorized e-conomic sandbox access; resolve financial definitions; send the D-5 request to e-conomic (D-1 is decided).
4. Run Bun/Hono/PostgreSQL/queue/OIDC compatibility spike and isolation threat model; draft the Connect API contract (CONTRACT-002).
5. Build the narrow vertical slice: quotation file parsed by Connect → mapped and approved as an immutable baseline in Project → e-conomic actuals through Connect → reconciliation → forecast → portfolio and project drill-down.
6. Validate that slice against independently calculated reference projects before expanding integrations or polishing native apps.
7. Deploy authorized pilot, run two close cycles, prove security and recovery; release only through human approval.

**Definition of success:** Omnie explains what a project was sold for, where it stands, where it is likely to end and why — with every figure defensible, every revision accountable and every customer boundary protected.
