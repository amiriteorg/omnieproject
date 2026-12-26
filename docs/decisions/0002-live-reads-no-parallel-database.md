# ADR-0002: Live reads from source systems, no parallel database

- **Status:** Accepted, 2026-11-26 (approved by the product owner). Amended the same day at the product
  owner's request: Connect may keep its cache on disk in its EU storage, and a close keeps its approved
  figures once e-conomic consents.
- **Resolves:** D-1 in [MASTER_PLAN.md](../MASTER_PLAN.md) §14.
- **Depends on:** [ADR-0001](0001-project-uses-connect.md).

## Context

Master plan revision 1.0 imports accounting entries into Omnie's database (`accounting_entry`,
`source_revision`), syncs them every 15 minutes and freezes them in monthly snapshots. Omnie Connect
has told e-conomic the opposite: its README and survey answers say no accounting data is stored and no
parallel database is built (§6.2(b)(5) of the e-conomic developer terms, as recorded in
`omnieconnect/docs/e-conomic-survey.md`), with "Temporarily (cache)" as the storage answer.

The product owner asked for the design to work from the APIs alone, without a parallel database, and
then whether Omnie could still keep a database of its own that doesn't become one.
[ADR-0003](0003-customer-hosted-project-rejected.md) records why hosting that database at the customer
was considered and rejected.

What the terms say. Source: "Developer Terms for e-conomic API",
https://www.e-conomic.com/developer/api-terms-of-service, "Updated the 12/11/2026", read 2026-11-26.
§6.2 is word for word the same in the previous version (12/06/2026).

- **§6.2(b)(5):** "Partners are strictly prohibited from systematically extracting or storing e-conomic
  data to construct a parallel database or register that functions independently of e-conomic."
  "Temporary caching of data is allowed exclusively to optimize application performance and minimize
  unnecessary API load." "Cached data must not be stored permanently. Instead of performing scheduled,
  automated bulk updates that put artificial strain on the API, partners must implement dynamic data
  invalidation that purges or refreshes data based on actual user activity."
- **§6.2(a):** use beyond the applicable restrictions needs e-conomic's "prior and express consent".
- **Derived figures:** the terms do not define "API data" or "e-conomic data" and say nothing about
  derived or aggregated figures, or about data after a customer disconnects.
- **§4.2:** access "is strictly limited to the purpose described in the Declaration of Purpose and
  approved by e-conomic".
- **§4.3 and §4.4:** no product that replicates e-conomic's core functions (general ledger, automation)
  or serves as a "headless" backend replicating e-conomic's workflow.
- **§8.2:** the customer must always know which data is accessed and why.

So revision 1.0's design breaks the terms twice over: the stored entries are a parallel register, and
the 15-minute sync and nightly reconciliation are scheduled bulk updates.

What the APIs offer (e-conomic recommends its OpenAPI over the feature-frozen REST API):

- **No endpoint returns totals by project or by dimension.**
- **Booked entries** (`bookedEntriesapi/v7.0.0/booked-entries`) can be filtered by `projectNumber`, `accountNumber` and
  `date`, and return `costTypeNumber`, which is not filterable. **Corrected 2026-11-26:** these entries
  are ledger legs and don't add up to a project's cost; see
  [the discovery note](../discovery/economic-project-data.md).
- **The Projects API** (`projectsapi/v1.1.1`) lists projects with `costPrice`, `salesPrice`, `invoicedTotal`
  and `fixedPrice`, plus cost types and time entries.
- **Account totals** per year and period exist only in the REST API.
- **Rate limits:** a token bucket per app and agreement (example figures: 2,000 tokens, refilled at 30 per
  second), with requests sent one at a time.

## Decision

1. **Two kinds of data, treated differently.**
   - *Omnie's own data* is what users create in Omnie Project: project settings, cost-category schemes
     and account mappings, budgets and revisions, forecasts and their assumptions, change orders,
     commitments entered in Omnie, approvals, comments, monthly-close decisions and the audit trail.
     Omnie Project stores it in PostgreSQL (§5.4) as planned.
   - *Source data* is what lives in e-conomic, Dinero or another accounting system: entries, account
     and project totals, invoices, payments. Omnie Project does not persist it. It reads it live through
     Connect when a page, report or check needs it.
2. **Excel is the customer's own data.** Quotations and budgets imported from the customer's
   spreadsheets become Omnie's own data once approved (§4.4); no vendor terms apply to them.
3. **Read the smallest thing that answers the question.** Connect exposes totals by project, account,
   cost type and period (§4.3).
   - **e-conomic, corrected 2026-11-26:** project-to-date cost and invoicing come from the Projects
     API's project card totals (`costPrice`, `invoicedTotal`).
     [Demo data](../discovery/economic-project-data.md) shows that project-tagged booked entries
     don't reconcile with those totals.
   - The breakdown by cost type and period is decided with the pilot's agreement (INT-001).
   - Booked entries serve drill-down only.
   - Account-level views use the REST totals endpoints.
4. **A short-lived cache, not a copy, refreshed by use.** To stay within rate limits and keep pages
   fast, Connect keeps source results in a cache in its EU storage on Workers (D1 or a Durable Object
   per connection, chosen in INT-003):
   - per connection, apart from the grants;
   - each row deleted at most 24 hours after it was fetched, whether or not anyone used it;
   - a figure older than 15 minutes is refreshed when someone views it, and is shown with its
     retrieval time until the refresh arrives;
   - never exported, and wiped together with the grant when the connection is disconnected;
   - never complete enough to serve as a replica: it holds what users looked at, not the ledger.

   Cloudflare's point-in-time recovery keeps deleted rows recoverable for up to 30 days. That stays
   inside the 30-day maximum retention Connect has declared. Omnie Project holds source data only in
   memory while it serves a request.

   Nothing reads a source on a schedule. There are no background syncs, nightly reconciliations or
   pre-warming jobs. A read happens because a user opened a page, ran a report or started a close, as
   §6.2(b)(5) requires. Deleting expired rows may run on a timer; reading may not. This matches the
   "Temporarily (cache)" answer Connect has already given. Connect's survey notes, privacy policy and
   DPA say today that it caches nothing; update them, and tell e-conomic (D-5), before the cache ships.
5. **Freshness on every figure.** Each source-derived number on screen or in an export carries its
   retrieval time. If a source cannot be reached, the figure shows as unavailable, never as zero or as a
   stale value presented as current (FIN-011).
6. **Monthly close without freezing source data.** A close records Omnie's own decisions (approved
   forecast, EAC assumptions, write-ups and write-downs, sign-offs) and a **source fingerprint**: the
   period, a hash over the source rows the close was based on, their count and the highest source entry
   number, never their amounts. Opening a closed period re-reads the source and compares fingerprints. If the source changed
   afterwards (a reopened period, a late posting), Omnie flags "source changed since close" and requires
   a restatement (FIN-008). Amounts from the source (actual cost, invoiced to date) are not kept at
   close until e-conomic agrees: the terms forbid storing cached data permanently and say nothing about
   derived figures, but allow more with e-conomic's "prior and express consent" (§6.2(a)). The D-5
   request (`docs/compliance/e-conomic-purpose-request.md`) asks for that consent. With it, a close also
   keeps its approved summary figures: actual cost and invoiced amount per project, cost category and
   month, never entries, accounts or counterparties. That gives history and trends without a copy of
   the ledger. Without it, the close keeps the fingerprint only, and the history is in the reports the
   customer exported. Record e-conomic's answer here.
7. **Reports go to the customer.** A report a user exports (PDF or Excel) is a document delivered to the
   customer, as Connect's privacy policy already describes. Omnie keeps only the record that it was
   produced (who, when, fingerprint), not a server-side archive of its figures, unless the customer asks
   for archiving and the terms allow it.

## Consequences

What gets easier:

- No replica of accounting data to secure, back up, restore or delete. GDPR scope shrinks: the personal
  data in entries (customers, suppliers, employees) is never at rest in Omnie.
- The survey answers and Connect's privacy policy stay true.
- Figures are always as current as the source; there is no sync lag or sync job to fail.

What gets harder ("a little annoying"):

- **Speed and rate limits.** The cache absorbs repeat views, but the first view of a portfolio over
  many projects still needs batching within the rate limit. Measure page cost against the documented rate limits before promising response times (§7.4).
- **Availability coupling.** When e-conomic is down, actuals are unavailable and say so; budgets,
  forecasts and approvals still work.
- **History lives in the source** until e-conomic consents to closed figures (decision 6). Until then,
  trends and estimate-accuracy analysis (P2) re-read past periods instead of querying a warehouse, so
  they are slower.
- **Immutability by detection, not by copy.** A signed-off close cannot be silently changed, but if the
  source changes, Omnie can only detect it and ask for a restatement; without e-conomic's consent it
  cannot show the old amounts unless they are in the exported report the customer kept.
- **The matching engine works on live data.** Commitment-to-invoice matching (FIN-005) stores only
  Omnie's matching decisions and source identifiers, and re-reads amounts.

## Dinero is different

Dinero is deferred (product owner, 2026-11-26: the target companies mostly use e-conomic). This
section stays as background for when it returns.

Dinero's partner terms ("Retningslinjer og vilkår for API-partnere", modified 2026-07-22) say nothing about storing or
caching data. Its API expects a sync: the full entries list "is only used initially. After that you must use the
'List changes' endpoint", and Dinero may reject integrations for "Inefficient use of our API". It also has **no
project or dimension field anywhere**, so it cannot attribute costs to projects. Before Dinero is useful to Omnie
Project, INT-004 must settle how costs get to projects (for example a voucher-text convention or allocation inside
Omnie) and how Dinero reads are kept efficient. Plan §14, D-6.

Dinero's API spec (`https://api.dinero.dk/openapi/v1/swagger.json`, read 2026-11-26) adds detail:

- Entries carry `AccountNumber`, `Date`, `VoucherNumber`, `VoucherGuid`, `VoucherType`, `Description`,
  `Amount`, `EntryGuid` and `ContactGuid`.
- The changes endpoint covers at most 31 days per call, and webhooks cover entries and invoices.
- Partners get 100 requests per minute per organization.

A project number in the voucher text, plus allocation in Omnie for the rest, is the likely attribution
method.

## Plan changes

Applied in plan revision 1.2:
- §2.1: Realiseret is read live.
- §4.2: on-demand reads, no scheduled syncs, OpenAPI-first read paths.
- §4.3: delivery on demand.
- §5.4: no `accounting_entry` or `source_revision` tables. `source_reference` holds identifiers only,
  `monthly_snapshot` holds the fingerprint, and `import_batch` holds Excel imports only.
- §14: D-1 decided and accepted; D-5 (declaration of purpose) and D-6 (Dinero project attribution) added.
- INT-003: live read path instead of sync.
- INT-004: depends on D-6.

Amendment of 2026-11-26:
- §1.3, §4.2, §5.1 and INT-003: Connect's expiring cache.
- `monthly_snapshot`: approved source summary figures only once e-conomic consents.

Amendment of 2026-12-14: how the desktop's monthly close (#50, #55) meets decision 6. The plan is
`docs/plans/monthly-close.md`; the security audit is #62, item 6.
- **The fingerprint is keyed and covers aggregates, not entries.** The desktop reads e-conomic's project totals, not
  its entries, so the close can't hash source rows and their highest entry number.
  - It signs, with HMAC-SHA256 under a random key per installation, the totals the close relied on for the closed
    month and the months before it: each cost type's amount, the total, net invoiced and the invoice count.
  - It keeps only the scheme, the key's id, the MAC and how many values went in. It never keeps the key or the
    values.
  - A plain hash of a few amounts could be worked back by trying amounts, which is why it is keyed.
  - The key is in the macOS or Windows keychain, otherwise a private file beside the closes.
- **What a close can still tell about e-conomic, never an amount:**
  - Omnie's own expected cost is kept only where e-conomic's booked cost didn't set it. So a kept figure implies
    "booked at or below Omnie's forecast", and the reason `economic-figure` implies "above".
  - The fingerprint's count says how many cost types had an amount.
  - These are within decision 6, which allows the count. They are recorded here so that e-conomic's answer to D-5
    can be read against them.
- **On the portal, since 2026-12-26** (ADR-0010 amendment 7), the closes and the key are the organization's, in its own store
  in the EU. What is kept of e-conomic's is the same fingerprint. The key is a record beside the closes there.

Amendment of 2026-12-26, the owner's decision that day: **where a Budgetark and e-conomic don't agree on what is spent,
e-conomic's figure shows**, on the project's lines too and in what is expected of it.
- When the list is read, the booked cost by cost type is read with it for each project the two don't agree on, three at a
  time, and held in the page's memory only. It is still a read the person asks for, never one on a schedule.
- A cost type goes on the line the office has put it on, else the line of its number. What is on no line is shown beside
  them and added to the expected cost. Where that is more than a tenth, the sheet's own lines stay and are marked Excel.
- A monthly close is still made from the Budgetark's own lines, and held against them: it keeps nothing of e-conomic's.
- Betalingsplaner reads the invoices of each paired project the same way as the page is opened (Kunderne skylder): three at a time,
  once for each time the list is read, in the page's memory only.

Omnie Project's backups (§7.3) contain no accounting data unless e-conomic consents to closed figures.

## Rollback

If the terms evidence or a pilot shows live reads cannot meet the need, the fallback is the revision
1.0 design (stored entries), which requires changing Connect's survey answers to "Yes, persistently",
updating the privacy policy and DPA, and e-conomic's acceptance before any data is stored.
