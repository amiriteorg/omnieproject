# Module 10: Omnie's records for other agents, read-only

The plan for module 10, written before the code. It adds a way into the organization's records that is not a person
in a browser, and it sends what people keep in Omnie to another company's AI model, so the owner decided it first.

## Decided (the owner, 2026-12-21)

"Module 10 approved": the plan as recommended below.

1. **Where:** option A, on the portal: MCP over Streamable HTTP at `app.omnie.dk/mcp`, agents authorized with OAuth 2.1
   and the person's passkey. [ADR-0011](../decisions/0011-mcp-on-the-portal.md) records it before the code.
2. **Consent:** the administrator consents to `mcp` once for the organization, and each person allows each agent;
   either can be withdrawn, and the next call is refused.
3. **People:** as recommended. Hours as totals per project and week, never per person; who approved a record by role,
   not by name; no customer's personal details; never a fitter's name, a score or a ranking.
4. **e-conomic:** unchanged. Nothing read from e-conomic goes to an agent until e-conomic's answer to D-5 covers it.

## Where things are today

- **The MCP server is the desktop app's own binary** started with `--mcp` (`crates/omnie-ai/src/mcp.rs`, ADR-0008
  decision 8). It runs on stdio, never on a network port, and has two tools: `list_projects` and `get_project`. It
  reads the Budgetarks and Connect on that machine. It serves nothing until the organization has consented to `mcp`,
  and it withholds what was read from e-conomic (D-5).
- **The records of modules 1 to 9 are in the portal's store**, one SQLite Durable Object per organization in the EU
  (ADR-0010). Only the portal's Worker reaches it, for a person signed in with a passkey, with the roles set per kind.
- **The desktop app has no portal sign-in.** So the desktop's MCP can't read the records, and a person who uses only
  app.omnie.dk has no MCP at all.

## What an agent should be able to ask

All read-only. Nothing an agent does changes, approves or sends anything (FIN-014).

| Tool | What it answers |
|---|---|
| `list_projects` | Every project with a record: number, name, sold (revenue, DB, DG), expected DG, invoiced, under- and over-invoiced at the newest stade |
| `get_project` | One project: its calculation's summary, budget versions and which is approved, change orders and their sum, the payment plan with each instalment's state, the stade months, the subcontracts and their invoices' state |
| `key_figures` | Nøgletal's figures, with what each leaves out, and _At se på_ |
| `in_and_out` | Ind og ud by month: invoiced, planned and overdue to invoice; subcontractors' invoices approved and waiting |
| `hours` | Hours per project and week, as totals. See decision 3 |

Every figure keeps the rules the desktop's MCP has: an exact decimal string with its source, or missing with a reason,
never a zero for an unknown.

**What the records hold, found building 10b (2026-12-21).** The portal has only the records. The Budgetarks stay in the
person's browser (ADR-0009), and e-conomic goes to no agent (decision 4). So:

- **From the records:** the sold figures (the newest approved budget), change orders, the payment plan, the stade,
  and the subcontracts. `invoiced` is the payment plan's: the instalments that name an invoice.
- **Not from the records:** the cost so far, the expected DG, and what the books say is invoiced. Each is sent as
  missing, `not-in-records`. Under- and over-invoicing need one of these, so `list_projects` gives the stade's earned
  value and the plan's invoiced side by side, and leaves the comparison to whoever reads them.
- **No names:** projects are given by number. A record's title is free text and may name the customer.

**What the security review of 10b changed (2026-12-21).** A review of the first two tools found four defects. Each is
fixed with a test:

- **Free text left with the figures.** Instalment names, a subcontract's firm and trade, and a project, change order
  or invoice number typed as words went to the agent. Now instalments and subcontracts are given by place (`n`). A
  number goes out only where it reads as one (`NUMBERISH`: a few capitals at most, then digits and separators). A
  project numbered by words is counted (`notShown`), not named, and `get_project` doesn't find it.
- **A part read as the whole.** The store's read stopped at 500 records without saying so. A project could then show
  a known zero for change orders it had, or be missing from the list. Now a read says when it was cut, at 500
  records or 3 MiB of bodies, and a cut kind is `too-many-records`, never used. `list_projects` reads a page's
  projects (50) only; `get_project` reads one project's; `hours` reads month by month.
- **Currencies.** Amounts went out with no currency, and change orders in two currencies were added. Now each amount
  carries its currency, two are never added (`mixed-currencies`, with `byCurrency`), and `in_and_out` gives each
  currency on its own. A payment plan's sum with VAT is `totalInclVat`.
- **A store that fails.** A throw ended in the Worker's plain 500, logged without the agent or the tool. Now it is
  the tool's error, logged with both.

What is left, knowingly:

- A number that reads as one is sent as typed. It might be a customer's initials ("JH-12") or eight digits that are
  someone's phone number.
- `in_and_out` reads the whole organization's payment plans and subcontract invoices. Past 500 of a kind, or 3 MiB,
  it says `too-many-records` instead of the figures.
- Nøgletal's Ind og ud in the desktop adds plans and bills in every currency and shows the sum as kroner. That is
  older than 10b and is to be fixed on its own.

## The decisions, as they were put to the owner

### 1. Where the MCP runs

| Option | What it means | For | Against |
|---|---|---|---|
| **A. On the portal** (recommended) | The Worker serves MCP over Streamable HTTP at `app.omnie.dk/mcp`. An agent is authorized with OAuth 2.1, as the MCP specification describes: the person signs in with their passkey, picks the organization, and allows that agent; the agent gets a short-lived token | Works for everyone, where the records are. The person's own role applies: a fitter's agent sees what the fitter sees | A new way in, with its own tokens, and a new ADR, written once this option is chosen |
| B. On the desktop | The desktop app signs in to the portal, keeps the session in the keychain, and its stdio MCP reads the records through the portal's API | No network port; reuses the desktop's consent | Only for people with the desktop app. A long-lived session on a machine |
| C. No MCP for records | Agents read the Excel exports a person makes | Nothing new to secure | Not live, and a person must make each file |

### 2. Consent

The desktop's rule carries over: the organization's administrator consents to `mcp` once, recorded with who and when,
and each person allows each agent (option A). Either can be withdrawn at any time, and the next call is refused.

### 3. What about people

The records name people: who saved and approved each version, a fitter on each timesheet, the crew. An agent sends
what it reads to its own model provider, usually outside the EU.

- **Recommended:** hours as totals per project and week, never per person; who approved a record by role, not by name;
  no customer's personal details (module 1 keeps them in a part that can be blanked). Never a fitter's name, never a
  score or ranking of anyone.
- The alternative, names included, needs the compliance plan's record of processing to name the agent's provider as a
  recipient, per organization.

### 4. e-conomic

Unchanged: nothing read from e-conomic goes to an agent until e-conomic's answer to D-5 covers it. The records hold
nothing from e-conomic (ADR-0002), so the tools above need none of it.

## The parts, once decided (option A)

- **10a, the way in:** OAuth 2.1 on the portal (authorization code with PKCE, dynamic client registration as the MCP
  specification asks, tokens of 1 hour, refresh bound to the person and the organization, revoked when they leave or
  are suspended). An administrator's consent page, and a list of allowed agents in Indstillinger with _Fjern_.
  Every call logged with the agent, the person and the tool, never the answer.
- **10b, the tools:** `list_projects`, `get_project`, `in_and_out` and `hours` over the records (built:
  `src/mcp-tools.ts`). They reuse `@omnie/finance`'s readers and figures, as the portal's records API does; Ind og ud
  and Til fakturering moved there from the desktop's `lib/` for `in_and_out`. `key_figures` waits: what Nøgletal shows
  beyond these comes from the Budgetarks and e-conomic, which no agent reads.
- **10c, the desktop:** the desktop's MCP points agents to the portal's for the records, and keeps its own for the
  Budgetarks on the machine.

## Checks

- Unit tests for each tool's answer from fixtures, with a fitter, an office role and an administrator.
- The Worker tests (`test/records.ptest.ts`'s pattern): another organization's token reaches nothing; a withdrawn
  consent or a removed agent is refused on the next call; a suspended person's token stops working; no tool writes.
- An MCP client in e2e that lists the tools and reads a demo project.
