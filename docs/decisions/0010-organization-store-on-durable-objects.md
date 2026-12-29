# ADR-0010: Omnie's own records in one SQLite database per organization, a Durable Object in the EU

- **Status:** accepted
- **Date:** 2026-12-19
- **Decided by:** the product owner, 2026-12-19:
  - They want Omnie to become the platform for the sales calculation and offer, budgets and their revisions, change
    orders, the payment plan, the monthly state of completion, hours and subcontractors, and to be "secure and
    team/multiuser ready".
  - Asked where these records live, the owner chose **"Server, per organization"**.
  - They then approved this ADR as written: "approve ADR-0010".
- **Deploying it** is a production change of its own. The compliance plan's steps
  ([eu-denmark-plan.md](../compliance/eu-denmark-plan.md)) come before any client's personal data goes in.
- **Amends:**
  - [ADR-0005](0005-database-and-tenant-isolation.md) decisions 1–4, for the Cloudflare deployment. Omnie's records
    live in SQLite, one database per organization, instead of in PostgreSQL behind `Cluster.tenant()`. ADR-0005's code
    in `packages/database` stays for the Bun API, which has no users of these records.
  - [ADR-0008](0008-rust-tauri-desktop-app.md) decision 6 and step 6. The server that holds Omnie's own records is the
    portal's Worker and this store, not a Rust Project server on PostgreSQL. Step 6 was never built.
  - [ADR-0009](0009-local-first-web-portal.md): its web build becomes the store's first client. A Budgetark and
    everything else the person keeps in the browser stay there; only records made in Omnie go to the store.
- **Amendment 1, proposed 2026-12-20 with module 7** ([m7-hours.md](../plans/m7-hours.md)), for the owner's review:
  - A record may be about one person, its _subject_ (a portal user ID): a person's timesheet is theirs. It is set when
    the record is made and never changed (OMN08, store migration 2), and the records API lists by it.
  - A kind may name roles that reach only their own records of it. A fitter is given only the timesheets whose subject
    they are: their list is theirs whatever they ask, another's record is not found, and they can't make one about
    anyone else. This is how the owner's decision of 2026-12-19, that fitters see only their projects and their own
    hours, is kept by the server rather than by the page.
- **Amendment 2, decided by the product owner 2026-12-22:** who an offer is to is kept with its calculation, for the whole
  office, and an administrator can erase it for good.
  - A record is never deleted, so a customer's name and address can't be in one. They are beside it, in a table of their
    own (`customer`, store migration 3), under `/api/customers/<calculation>`.
  - Written over, the text before is gone. Blanked, all of it is. A trail of its own says who kept or blanked it and
    when, never what it was (OMN09). A stale write is refused with the newest (FIN-013).
  - Who writes calculations writes it, on an approved one too, as it is no part of what was approved. An administrator
    may blank it. A fitter never reads it.
  - Cloudflare's own point-in-time copies keep it for up to 30 days more.
- **Amendment 3, 2026-12-22, for the owner's review** (the owner asked for a "way nicer sales experience"): where a quote
  stands is a record of its own kind, `quote`, one beside each calculation.
  - It holds when the quote was sent and which version the customer got, the day to follow it up, whether it was won or
    lost and why, and where the job came from. A calculation can't hold it: approval freezes it, and a quote is followed
    after that.
  - It keeps every version, so nothing in it may say who the customer is. It has no free text: why a quote was lost and
    where it came from are chosen from a list. Who it is to stays in amendment 2's table, which can be blanked.
  - Who writes calculations writes it, on an approved one too. It is never approved: approving the calculation is what
    sells the job. A customer's yes can be noted by sales before that, and the page says it waits for approval.
  - `GET /api/quotes` gives every calculation with its price, its quote and the first line of who it is to, in one read,
    for who may already read each of those. No calculation's lines are in it, and the MCP server doesn't offer it.
  - No store migration: it is one more kind. Code from before it answers the kind as not found, and loses nothing.
- **Amendment 4, decided by the product owner 2026-12-22:** the organization has one crew plan and one list of people,
  and a person may be away in it, with no reason.
  - It is not a record. It is kept only as it stands (`crew_plan`, one row, store migration 4), under `/api/crew-plan`, so
    where someone was, and when they were away, is gone once it is taken out. A trail of its own says who saved it and
    when, never what (OMN10). Cloudflare's own point-in-time copies keep it for up to 30 days more.
  - Away is `holiday` or `absent`, and the days. There is no field for why, so illness is never asked for or kept. Days
    away that ended more than a year ago are left out at the next save.
  - Management, finance and project managers write it. Sales reads it. An auditor, an administrator and a fitter don't. A
    fitter is told only their own projects and their own days away, by `/api/my-work`. The MCP server doesn't offer it.
  - A fitter may register hours on a project they are planned on, as on one whose crew they are in (amendment 1).
  - It is saved whole, from the revision it was read at. A stale save is refused with the newest (FIN-013), and the page
    puts the change into that and tries again. Where both changed the same thing, nothing is kept and the person is told.
  - Every fitter with a user is on it under their user's name. A plan kept in one browser from before is offered to be put
    into the shared one, and is never sent without that press.
- **Amendment 5, decided by the product owner 2026-12-22:** an offer has a number in the organization's own series,
  2026-014, in place of a code made from its record's ID.
  - It is given to a calculation when its first offer is made, and is its for good: every later offer of it has the same.
    The page asks for it and never names one (`/api/offer-number/<calculation>`), so it can't choose or repeat it. The series
    begins again each year, by the date in Denmark.
  - It is a row of its own (`offer_number`, store migration 6) with who had it given and when. The database gives only the
    next of the year, once per calculation, and never changes or takes back one (OMN12).
  - Who writes calculations gives it, and who reads them reads it. It says nothing of who the customer is.
  - An offer made before it keeps the code it was sent with on the customer's copy; made again, it takes a number.
- **Amendment 6, 2026-12-26, the owner's yes the same day:** who runs each project, who sold it and who has each
  quote are kept for the whole organization.
  - One record of its own kind, `responsible`, one for the organization, so Projekter and Tilbud read it once for every row.
    A change made on an older copy is refused (FIN-013), and the page puts it into the newest, so two people choosing at once
    both keep theirs.
  - It names people by their portal user IDs alone. A version is kept for good, so a name isn't let into one: a body with a
    space in an ID is refused. The names come from the portal's users when it is read (`/api/office`): the organization's
    people with an office role, by ID and name, with no address and no role. One suspended still has their name there.
  - Who writes calculations writes it: management, finance, project managers and sales. Every office role reads it. A fitter
    reads neither it nor the office's names. The MCP server doesn't offer it. No one approves it.
  - It says who is responsible, for finding and filtering. It opens or closes nothing: a project manager still sees every
    project. It is never used to rank people.
  - No store migration: it is one more kind. Code from before it answers the kind as not found, and loses nothing.
- **Amendment 7, 2026-12-26, the owner's yes the same day:** what is ordered (Disponeret), the projects' phases and the
  monthly closes are the whole organization's, with who changed them. Until now each computer kept its own, so two people
  saw two forecasts and two lists of closed months.
  - Six kinds. `orders` and `phases` are one record per project, so two people at work on two projects never meet.
    `month-close` is one record per close and `close-key` one for the organization; neither is ever changed (403).
    `cost-types`, one for the organization, says which of the budget's lines an e-conomic cost type is counted on, and
    `budget-source` which projects are done with their Budgetark, for a budget approved in Omnie to count instead.
  - **One at a time.** A kind with one record for a project or the organization refuses a second, and a close of a month that
    is already closed must name the newest one it restates. Both are checked in the store's transaction, and the one that
    came second is answered with what is there (FIN-013).
  - **Who.** Orders and cost types: management, finance and project managers. Phases: sales too. A close, its key and
    `budget-source`: management and finance. Every office role and an auditor read them all. A fitter reads none, and the MCP
    server offers none.
  - **From e-conomic there is still only the fingerprint** (ADR-0002 decision 6). The key it is made with is a record in the
    same store, so that a colleague's computer can compare a close it didn't make: who can read the whole store has both.
    On one computer in a browser that was so already.
  - **What a computer had kept of its own** is never sent by itself. Projekter offers it once, and only what the office
    doesn't have; the computer's own stays where it was.
  - Read part by part with their bodies (`GET /api/records/<kind>?after=`), at most a bounded part each time. Someone not
    signed in, and the desktop app, keep their own on the computer as before.
  - No store migration.
- **Amendment 8, 2026-12-27, the owner's yes the same day:** the budgets revised in Omnie (Justér on a cost line) are the
  whole organization's too. They move the forecast every page and every close counts with, and were the last of it that each
  computer kept for itself.
  - One kind, `budget-edits`, one record per project, kept as amendment 7's are: refused where it is a second, offered once
    from a computer that had its own, read in parts. It names the line by the sheet's own number and name, to the letter.
  - Management, finance and project managers write it, as they do the orders. Every office role and an auditor read it. A
    fitter doesn't, and neither the MCP server nor an AI is given it: they have the Budgetarks' own figures.
  - Two who revise two lines at once both keep theirs. Where it was the same line, nothing is written over it and the person
    is told; Fortryd too leaves alone a line a colleague has changed since.
  - The Budgetark is still only read.
  - No store migration.
- **Keeps:**
  - ADR-0005 decision 6's rules, enforced by the database: OMN01, OMN03, OMN04, OMN05, OMN06 and OMN07. OMN02 arrives
    with change orders (module 4).
  - ADR-0002: nothing read from e-conomic is stored. The store holds what people make in Omnie.
  - ADR-0003: the customer hosts nothing.
  - FIN-002 (an approval records who, when, the version, the role and why), FIN-013 (a stale save or approval is refused,
    never merged) and FIN-014 (no integration or agent ever approves).
- **Amendment 9, 2026-12-28, how the page reads (the owner's request that day: speed and feel):** no change to what is kept,
  who sees it or the store's schema.
  - **Why:** with an invented firm of 60 projects, I dag asked the portal 1,054 times, one record at a time, and stood ready
    after 46 s on a phone (60 ms away, 9 Mbit/s, a quarter of a laptop's speed).
  - **Many at once:** `GET /api/records/<kind>?ids=` gives up to 100 records whole in one answer, by the same rules as each
    on its own. One that isn't there, or isn't the person's to see, is left out.
  - **A mark:** every answer to a read has `omnie-mark`, which is another after each write in the organization (records,
    customers, the crew plan, offer numbers). `GET /api/records-mark` gives it alone. It says that something was written, to
    anyone signed in to the organization, and nothing of what, by whom or where.
  - **The page's memory:** what a page read is kept in its memory, never in the browser's storage, and used again only while
    the mark is what it was. The mark is asked for again when it is more than 15 seconds old, so nothing older is shown; a
    save is still made from a version. All of it is let go of when the person is signed out, changes organization or loses a
    role's access.
  - **A colleague's change** is heard the same way while the page is looked at, and the open page reads again by itself.
  - **Lists give 10,000 heads, not 500:** the oldest were left out without a word, which a firm's subcontractors' invoices
    would have passed within a couple of years.
  - **Historik:** the trail (`GET /api/records-audit`) is shown to the roles that already read it. It now says what each record
    is called and its project, but only where the person's role reads that kind of record: a timesheet's line is without its
    name to an administrator. `?before=<seq>` gives the ones before, up to 500 at a time.
- **Amendment 10, 2026-12-28, who an offer is from:** the organization's `settings` record may hold `company`: its CVR number
  (eight digits), address, postcode and town, phone and e-mail, written in Indstillinger by who may change the settings and
  put under the organization's name on its offers and change orders.
  - **The form is still 1:** the field is left out where nothing is given, so every record kept before reads as it did. A page
    opened before this was deployed says it can't read a record that has it until it is loaded again.
  - They are the organization's own details, not a customer's; every version keeps them, as it keeps the rest.

## Context

- The portal (app.omnie.dk) already runs on Cloudflare: a Worker, with D1 in the EU jurisdiction for organizations, people,
  passkeys and sessions.
- The platform modules need Omnie's own records on a server, shared by an organization's people, versioned, approved
  and audited. Examples: a calculation, an offer, a budget revision, a change order.
- ADR-0005 put those records in PostgreSQL, one database per organization, and ADR-0008's step 6 was to serve them
  from a Rust server. Neither exists in production. Running a PostgreSQL cluster means a server to patch, back up,
  watch and secure, outside the platform the portal already runs on.
- A Durable Object with SQLite storage gives each organization its own database:
  - addressed by name;
  - placed in a jurisdiction;
  - run one request at a time, so a check and a write can't be split by another request;
  - with transactions and triggers, which is what ADR-0005's rules need.

## Decision

### 1. One store per organization, named by the session only

- The class `OrgStore` (`apps/portal/src/store/object.ts`) is a SQLite-backed Durable Object. It is bound as `ORG_STORE`,
  and created by the migration tag `org-store-1` in `wrangler.jsonc`.
- An organization's store is `ORG_STORE.jurisdiction("eu").idFromName(<organization ID>)`: its own SQLite database,
  kept in the EU.
- `storeOf()` in `apps/portal/src/records.ts` is the only way to reach a store, as `Cluster.tenant()` is in ADR-0005.
  The organization ID comes from the signed-in session, never from a path, query or body.
- The store holds no organization ID. The object it runs in is the organization's own.
- Only this Worker can call the object, through its typed methods. There is no SQL from outside and no other caller.
- D1 keeps what it keeps today: organizations, people, roles, passkeys and sessions. The store keeps a person's ID and
  name in each version. The name shown beside a record is read from D1; the stored name stays as the audit says it.

### 2. A record is a versioned JSON body

- A record has a kind (`calculation` first) and an ID, belongs to a project number or to none, and has a title.
  Its body is a JSON object of at most 256 KiB, nested at most 24 deep.
- **A save adds a version**:
  - it names the version it was made from, and is refused with 409 `version_conflict` if that is no longer the head,
    with the head and who saved it (FIN-013);
  - a version is never changed;
  - each version keeps the SHA-256 of its body.
- **Approving freezes a record** at the version the approver names (FIN-013). It records:
  - the approver;
  - when;
  - the role that authorized it;
  - a rationale, which is required (FIN-002).
  After that, a save answers 409 `record_approved`.
- **A record is never deleted.**
- **Roles are set per kind in code** (`KINDS` in `records.ts`). For calculations:
  - every role but `integration-admin` reads;
  - management, finance, project manager and sales write;
  - management and finance approve.
  An integration or an agent, the Omnie MCP included, is never given approval (FIN-014).
- The routes are under `/api/records/<kind>`. They need a session and, for writes, the portal's Origin (ADR-0006
  decision 3). Without the binding they answer 503 `store_unavailable`, and the rest of the portal works.
- Amounts in a body are decimal strings, read by the finance engine's parser, as ADR-0005 decision 5 has them as
  NUMERIC. Each kind's own checks, such as module 1's for a calculation, hold the engine's limit of 18 integer and 12
  fraction digits. The store doesn't read the body.

### 3. The database keeps the rules, and writes the audit

These rules are SQL constraints and triggers (`apps/portal/src/store/schema.ts`), so code that forgets one is still
refused:

| Code | Rule |
|---|---|
| OMN01 | An approved record is never changed. Approving changes nothing but its state and who approved it. |
| OMN03 | Every save raises the version by exactly one, and the version saved is the record's head. |
| OMN04 | Saved versions and the audit trail are append-only. |
| OMN05 | A record is never deleted. |
| OMN06 | Every write names its actor. An approval also names its role and its rationale. |
| OMN07 | A new record starts as a draft at version 1, with no approval. |
| OMN08 | A record keeps its subject, the person it is about (amendment 1, below). |
| OMN09 | A customer's details are never in a version or the audit trail: they are blanked for good (amendment 2). |
| OMN10 | The crew plan is the organization's one, kept only as it stands; its trail says who and when, never what (amendment 4). |
| OMN11 | A shared workbook is erased whole or not at all, with a reason, and nothing is put in it again; its trail never says what it held (ADR-0012). |
| OMN12 | An offer's number is the organization's next of its year, given to a calculation once: never changed, never given again (amendment 5). |
| OMN13 | A document's file, name and link are never changed. It is erased whole, with a reason, and nothing is put in it again (ADR-0013). |

- **The audit trail is written by triggers**, in the same transaction, from what the change itself records: who, when,
  which version, and for an approval the role and the rationale. No write path can leave it out.
- **Where this differs from ADR-0005:**
  - The actor and the time come from the Worker: the session's person and the runtime's clock. ADR-0005 has them from
    the database session (`set_config`) and the database's clock.
  - ADR-0005's claim "even by raw SQL" is kept by having no SQL path in: nothing outside this Worker can reach the
    object, and the object offers no SQL. It is not kept by the database alone.
  - Anyone who can deploy the Worker can change all of this. That is the same trust as a PostgreSQL superuser in
    ADR-0005.

### 4. Migrations

- The migrations are a TypeScript list of SQL statements (`MIGRATIONS`). A migration is applied whole or not at all,
  and recorded with the SHA-256 of its text.
- Before the object answers anything, the constructor migrates inside `blockConcurrencyWhile`.
- It refuses if an applied migration has changed, or if the store has one the code doesn't know. A refused migration
  throws, the object resets, and every request to that store fails until the code is right. It fails closed.
- Applied migrations must be the first n of the list, so the "missing below" case of ADR-0005 can't arise.

### 5. Tests

- **`test/store.ptest.ts`** runs the store and its schema on Node's SQLite. It tries every rule with SQL that goes around
  the code.
- **`test/records.ptest.ts`** runs the routes through the Worker with a fake namespace, which refuses any jurisdiction
  but `eu`. It covers:
  - roles;
  - isolation: another organization's session reaches only its own store, whatever the request names;
  - conflicts;
  - the bounds, the Origin check and the missing binding.
- **`test/store-workerd.ptest.ts`** runs the real `OrgStore` in workerd (wrangler's `unstable_startWorker`), over RPC.
  The probe Worker is under `test/workerd/` and is never deployed. It shows the Durable Object's adapter
  (`sql.exec`, `transactionSync`, the migration) and the triggers in Cloudflare's SQLite.
- **workerd doesn't implement jurisdictions.** So:
  - the EU choice is tested in `storeOf`, through the fake;
  - it is confirmed on Cloudflare at the first deploy;
  - `wrangler dev` can't reach records.

## Consequences

- **Each organization's records are a separate database**, as in ADR-0005, without a cluster to run.
- **A record can always be read back** as it was at every version, with its history, through the routes. The
  owner wants every module viewable and exportable as a spreadsheet. Each kind's spreadsheet export arrives with its
  module: the calculation's with module 1.
- **Backups.** Cloudflare's documentation describes point-in-time recovery for SQLite-backed Durable Objects, over the
  last 30 days. This is inferred from the docs, not tried here. A restore procedure is written and tested before the
  first client's records are kept.
- **Removing an organization's records** at the end of a contract (GDPR) is an operator action that doesn't exist yet.
  It comes with the compliance plan. Until then nothing is deleted.
- **Leaving Cloudflare.** The store's SQL is plain SQLite behind a two-method interface (`Sql`). Moving to PostgreSQL
  or elsewhere means exporting each organization's records as JSON, with versions and audit, and importing them. The
  records' format doesn't change.

## Rollback

- **Before any client's record is written:** remove the binding and add a `deleted_classes` migration for `OrgStore`.
  The routes then answer 503 and nothing else changes.
- **After:** export each organization's records first. A Durable Object class that holds data is deleted only with the
  owner's approval.
