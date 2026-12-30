# Compliance plan: the EU and Denmark

- **Status:** plan, 2026-12-19. Asked for by the owner ("start having a plan for compliance", then "EU/Denmark").
- **What this is:** the rules that apply to Omnie Project as it grows into a platform: the calculation and offer,
  budgets, change orders, the payment plan, hours and subcontractors. It covers what each rule asks, what Omnie already
  does, and what is to be built, in the order of the modules.
- **What this is not:** legal advice. Items marked **verify** need a Danish lawyer, or the client's auditor (revisor),
  before anything relies on them. Sources are listed at the end; laws change, so the dates are checked again yearly.

## Who is who

- **Each client** is the controller (dataansvarlig) for the personal data its people put in Omnie:
  - its staff and fitters;
  - its customers (names and addresses on an offer);
  - its subcontractors.
- **The operator of Omnie** is the client's processor (databehandler). For its own customer relationship, such as
  contacts, contracts and billing, the operator is a controller. **Verify** where that line runs.
- **Sub-processors:**
  - **Cloudflare:** hosting, D1, Durable Objects, Email. Its data processing addendum covers US transfers with the
    EU-US Data Privacy Framework and falls back on the EU standard contractual clauses.
  - **AI model providers:** only if a client turns one on (ADR-0008 decision 8: off by default, consent per
    provider). A local model is not a sub-processor.
- **Agents on the portal** (module 10, ADR-0011): an agent a person allows reads the organization's records as that
  person, and less, and sends what it reads to its own AI provider, often outside the EU. The client's administrator
  turns agents on, recorded with who and when; Indstillinger › Agenter and the page that asks the person both say where
  the answers go. The provider is chosen by the client's people, not by Omnie. **Verify** that it is then the client's
  processor and not Omnie's sub-processor, and what the DPA says about a transfer made on the client's instruction.
- **Not ours:**
  - **e-conomic** is the client's bookkeeping system. Omnie Connect reads it with the client's grant and stores
    nothing it reads (ADR-0002).
  - **Microsoft sign-in** uses the client's own Entra tenant. **Verify** that Microsoft is the client's processor
    there, not ours.

## What personal data Omnie holds, and where

| Data | Whose | Where | Kept |
|---|---|---|---|
| Name, email, role, passkey public key, sessions | Portal users | D1, EU jurisdiction | While the account exists; sessions expire |
| A truncated address, IDs and events in log lines | Portal users | Cloudflare logs (W7) | 90 days |
| Agents allowed (ADR-0011): person, organization, the name the agent gave itself, when allowed and last used, when ended and why; tokens as hashes only | Portal users | D1, EU jurisdiction | Grants while the account exists, ended ones included; tokens until they expire or the grant ends |
| Calculations, offers, budget versions, change orders (ADR-0010) | The client's customers, named on an offer; staff, as authors and approvers | One SQLite store per organization, EU jurisdiction | Never deleted while the contract runs |
| Who runs a project, sold it or has a quote (ADR-0010 amendment 6), as portal user IDs, never a name | Portal users in the office | The organization's store | Never deleted while the contract runs: once the account is gone, an ID that says no one |
| Hours (module 7) | Fitters | The organization's store | See *Time registration* below |
| Hours not sent yet (ADR-0009 §3): project numbers, hours, notes, the fitter's portal ID and name | Fitters | The fitter's own device, in the browser's storage, not encrypted | Until they are saved, the fitter signs out, or 60 days |
| Subcontractors' contacts and invoices (module 8) | Subcontractors | The organization's store | As bookkeeping material |
| Budgetarks and files the person opens | Anyone named in them | The person's own browser or disk (ADR-0009), until they share a workbook (below) | The person decides |
| Workbooks a person shares with the office (ADR-0012), whole: customers' names, addresses and phone numbers, prices, wages, whatever is in them | Anyone named in them | The organization's store. Management, finance, project manager and sales read and change, an auditor reads, a fitter is never told of one | Until an administrator erases it, with a reason (OMN11); Cloudflare's point-in-time copies up to 30 days more. **Not before ADR-0012 step 4:** a DPA that covers workbooks, a restore tried, and an erasure tried on Cloudflare |
| A project's documents (ADR-0013, off): contracts, drawings, photos, links | Anyone named or pictured in them | The organization's store. Management, finance, project manager and sales read and add, an auditor reads, a fitter reads those shown to their crews | Until who added it, or an administrator, erases it, with a reason (OMN13); Cloudflare's point-in-time copies up to 30 days more. The owner said yes on 2026-12-26, without a malware scan. **Not before the rest of ADR-0013's list:** a DPA that covers them, and a restore and an erasure tried |
| Figures read from e-conomic | — | Memory only (ADR-0002) | Never stored |

Cloudflare's jurisdiction setting decides where a Durable Object runs and keeps its data, not who can reach it.
Only the portal's Worker reaches the stores (ADR-0010).

## The rules, and what Omnie does about each

### 1. GDPR and the Danish Data Protection Act (databeskyttelsesloven)

| Asks | Omnie today | To do |
|---|---|---|
| A data processing agreement with each client before its personal data is processed (Art. 28) | Omnie Connect has a DPA, a privacy policy and a consent page (omnieconnect #13) | Extend the DPA to the portal and the organization store. Base it on the Commission's Art. 28 standard clauses or Datatilsynet's template (**verify** which) |
| Sub-processors named, and changes announced | Not published for the portal | A sub-processor list with Cloudflare's DPA version, and a notice period for changes |
| A record of processing as a processor (Art. 30(2)) | None | Write it from the table above |
| Security of processing (Art. 32) | See *Security baseline* below | Close the gaps listed there |
| Breach notice: the processor tells the controller without undue delay; the controller tells Datatilsynet within 72 hours (Art. 33) | No runbook | An incident runbook. The operator tells the client within 24 hours of knowing. The audit trail and logs say what was reached |
| Access, rectification, portability (Art. 15, 16, 20) | A record and every version are readable through the portal | A whole-organization export, and a person's own data as a file |
| Erasure (Art. 17) | Records are never deleted (OMN05, ADR-0010) | The figures stay: they are the client's bookkeeping or working-time records, a legal obligation (Art. 17(3)(b)). Personal details on a record, such as a homeowner's phone number, are kept in their own part of the body so they can be blanked in a new version without touching the figures. The blanking is audited. This needs an amendment to ADR-0010 before module 1 stores contacts |
| Transfers outside the EU (Chapter V) | Data at rest in the EU (D1 and the stores, EU jurisdiction) | Name Cloudflare's DPF certification and SCC fallback in the DPA. Ask Cloudflare where point-in-time recovery copies of an EU-restricted Durable Object are kept (**verify**) |
| Data protection by design and by default (Art. 25) | Least data: Omnie stores no e-conomic data, no location and no device data | Keep it so in every module. A field that names a person is optional and is said in the UI |
| Help with the client's DPIA (Art. 28(3)(f)) | — | A ready description of the hours module, which concerns employees, for the client's DPIA |

**At the end of a contract:**

1. The client exports everything.
2. After the period the DPA sets, the operator deletes the organization's store and its D1 rows.
3. The DPA says that backups age out within 30 days.

### 2. The Bookkeeping Act (bogføringsloven)

- **Omnie is not a bookkeeping system, and stays that way.** Invoices are made and booked in e-conomic. Omnie
  prepares their basis: the payment plan, the monthly state of completion, change orders and subcontractor approvals.
  It hands the basis to the client, and later sends drafts to e-conomic, but never issues an invoice itself.
  - If that ever changes, Omnie becomes subject to the requirements for digital bookkeeping systems and registration
    with Erhvervsstyrelsen. That takes its own ADR and the owner's decision.
- **The records may still be the client's bookkeeping material.** A signed change order, the sold calculation, and
  the invoicing basis behind an invoice can all count. The rule:
  - such material is kept for 5 years from the end of the financial year it relates to, securely;
  - and digitally, for companies above the Act's thresholds.

  What Omnie does:
  - never deletes a record (ADR-0010) and keeps each version's checksum;
  - exports every record in open formats (xlsx, PDF, JSON), so the client can keep its material in its own system
    too, and always at the end of a contract.

  **Verify** with an auditor which of Omnie's records count as bookkeeping material, and whether the client must also
  keep them elsewhere.

### 3. Working-time registration (arbejdstidsloven, since 1 July 2024)

- **What the law asks:**
  - every employer registers each employee's daily working time in an objective, reliable and accessible system;
  - the records are kept for 5 years after the end of the period the average weekly working time is calculated over;
  - employees, former employees included, can see their own records.
- **If module 7 (hours) is to be that system:**
  - hours per person per day;
  - a fitter sees their own hours;
  - a correction is a new version that says who changed what;
  - export per person;
  - a fitter who leaves is deactivated, never deleted, and their records stay for the 5 years.

  The fitter's access by invitation and passkey, already chosen, fits this.
- **What module 7 never does:** collect location, or score or rank fitters' performance.
- **The crew plan** (ADR-0010 amendment 4) says where people work in which weeks and when they are away, as holiday or
  absent. It has no field for why, so no health data is asked for. It is kept as it stands, not as versions, and days away
  are dropped a year after they ended. It belongs in the client's record of processing and privacy notice for employees.
- **What is ordered, the phases, the budgets revised and the monthly closes** (ADR-0010 amendments 7 and 8) say which colleague changed them last and
  when, by portal user ID, with the name read when it is shown. An order's description and a revised
  budget's note are free text and may name a supplier's contact. They are records as the budgets are: kept with their versions, exported and erased with the organization.
- **Verify** whether a project hours tool can serve as the client's registration system, or only as a source for it.

### 4. The EU Data Act (switching, since 12 September 2025)

- **What the Act asks:** a data processing service, SaaS included, must let a customer leave:
  - at most two months' notice;
  - the customer's exportable data handed over, with at least 30 days to retrieve it;
  - from 12 January 2027, no switching charges at all. Until then, only costs actually incurred.

  The contract must say so. It applies to contracts made before September 2025 too.
- **Omnie:**
  - a self-service export of the whole organization: every record with its versions and audit, as JSON and as
    spreadsheets;
  - no exit fee;
  - the terms written into the client contract.

  This is also the owner's own rule: nothing locks a client in.
- **Verify** whether a small provider is treated differently under Chapter VI. The sources found didn't say.

### 5. NIS2 (NIS2-loven, since 1 July 2025)

- **What the law asks:** it covers entities in the listed sectors above the medium-size threshold, about 50 employees
  or EUR 10 million in turnover, with some covered regardless of size. Covered entities had to register by
  1 October 2025.
- **Omnie:**
  - the operator is likely below the threshold, and its clients in construction are likely outside the listed sectors.
    **Verify** both, and Omnie's own sector (cloud computing or managed services);
  - NIS2's measures are followed anyway, as the baseline below: risk assessment, incident handling, backup and
    recovery, supplier security, strong sign-in and logging.
- **Reviewed:** yearly, and when the operator grows past the threshold or a client covered by NIS2 asks for supplier
  guarantees.

### 6. The EU AI Act: agents, the Omnie MCP and proposal drafting

- **An AI never approves** a financial record (FIN-014). In the store, no integration or agent role is given approval
  (ADR-0010). The Omnie MCP gets read and draft rights only.
- **A suggestion is marked as one** until a person accepts it. A proposal drafted with AI is read and sent by a person.
- **No AI judges people:** no AI is used to evaluate or monitor fitters or other employees. AI for employment
  decisions is a high-risk use under Annex III. **Verify** the scope before any module touches hours with AI.
- **AI literacy (Art. 4, since 2 February 2025):** the operator's team, and the client's people who turn AI on, are
  told what the models can and can't do. The setup screen says it.
- **Figures sent to a model:**
  - the client's own figures only with consent per provider;
  - figures read from e-conomic to no model, until e-conomic's answer to D-5 allows it (ADR-0008).
- **Agents on the portal** (module 10) read and never write. They get less than their person sees: hours as totals
  per project and week, approvers by role, no customer's personal details, never a fitter's name, a score or a ranking
  (ADR-0011 §4). Their answers go to the agent's own AI provider, which the organization accepts when it turns agents
  on.

### 7. Accepting offers and change orders

- Danish contract law generally has no form requirement, so an acceptance in Omnie can bind.
  - Omnie records who accepted, when, and the exact version by its SHA-256.
  - For stronger evidence, signing with MitID through a qualified provider (eIDAS) is a later option.
  - **Verify** which is enough for change orders under the client's contracts.
- **Standard terms:** the modules follow the client's own contract terms (often AB 18 or ABT 18) on change orders and
  payment on account. Omnie doesn't build any one set of terms into its rules.

### 8. Accessibility

- The European Accessibility Act (since 28 June 2025) covers certain consumer services. Omnie is a business tool and
  likely outside it. **Verify** for an offer page sent to a homeowner.
- Omnie keeps to WCAG 2.2 AA anyway, checked by the axe audits in CI.

## Security baseline

| Measure | Status |
|---|---|
| Sign-in with passkeys or Microsoft; no passwords | In place |
| Same-origin writes, strict CSP, HSTS, security headers | In place, checked at each deploy |
| Data at rest in the EU (D1, the organization stores) | In place; the stores' EU jurisdiction is confirmed on Cloudflare at their first deploy |
| One database per organization, reached from the session only | Built (ADR-0010), awaiting approval |
| Append-only audit, written by the database; records never deleted | Built (ADR-0010) |
| Roles per kind; integrations and agents never approve | Built (ADR-0010) |
| Logs kept 90 days, without tokens or full addresses | W7 |
| Backups: point-in-time recovery, 30 days (D1 Time Travel, Durable Objects PITR) | Available from Cloudflare. **A restore drill is not done yet** |
| Operator access to clients' data | **To do:** listed, reviewed quarterly, and every operator action in a client's organization audited |
| Incident runbook | **To do** |
| Dependency and secret scanning | In CI |

## Order of work

**Before the first client's personal data goes into the organization store,** that is, before ADR-0010 is deployed
for use:

1. Extend the DPA and the privacy notice to the portal and the store. Publish the sub-processor list.
2. Write the record of processing.
3. Write the incident runbook.
4. Drill a restore of D1 and of a store from point-in-time recovery, on a test organization, and write it down.
5. Build the whole-organization export (JSON first).

**With the modules:**

- **Module 1 (calculation and offer):**
  - a customer's personal details in their own part of a record, which can be blanked: built 2026-12-22 for the offer's
    recipient (ADR-0010 amendment 2); a calculation's title is still free text, so it may hold a name;
  - xlsx export.
- **Module 2 (proposal export):** no personal data in file names or links; a shared link expires.
- **Modules 4 and 5 (change orders, payment plan):** the invoice basis goes to e-conomic; Omnie never issues an
  invoice.
- **Module 7 (hours):** the working-time rules above, and a DPIA description for clients.
- **Module 8 (subcontractors):** an approval of a subcontractor's invoice is kept as bookkeeping material.
- **Module 10 (Omnie MCP):** the AI rules above; read and draft only.

**Each year:** review this plan, the DPA and the sub-processor list, NIS2 scope, and the Data Act's dates.

## Open questions for a lawyer or auditor

1. Where the operator is a controller and where a processor.
2. Which of Omnie's records are bookkeeping material, and whether keeping them in Omnie is enough.
3. Whether module 7 can be a client's working-time registration system.
4. How the Data Act treats a small provider.
5. NIS2: the operator's sector, and whether any client is covered.
6. Whether an acceptance in Omnie is enough for change orders, or MitID signing is needed.
7. For Cloudflare: where point-in-time recovery copies of an EU-restricted Durable Object are kept.

## Sources

Read 2026-12-19. Secondary sources are firms' summaries; check the statute before relying on them.

- Bookkeeping Act: Erhvervsstyrelsen,
  [Vejledning om bogføringsloven](https://erhvervsstyrelsen.dk/vejledning-bogfoeringsloven)
- Working time: PwC, [The Danish Working Time Act](https://www.pwc.dk/en/articles-publications/2024/danish-act-working-hours.html),
  and Bird & Bird,
  [Nye krav om registrering af arbejdstid](https://twobirds.com/en/insights/2024/denmark/nye-krav-om-registrering-af-arbejdstid-i-danmark)
- Data Act: DLA Piper,
  [Switching and termination rights under the Data Act](https://www.dlapiper.com/en/insights/publications/2025/07/understanding-switching-termination-rights-under-the-data-act),
  and [Cloud exit under the EU Data Act](https://www.dlapiper.com/en/insights/publications/law-in-tech/2026/cloud-exit-under-the-eu-data-act)
- NIS2: Digitaliseringsstyrelsen,
  [Who is covered by the NIS 2 law?](https://en.digst.dk/digital-governance/nis-2/who-is-covered-by-the-nis-2-law),
  and CFCS,
  [Vejledning om anvendelsesområdet](https://www.cfcs.dk/globalassets/cfcs/dokumenter/nis2/NIS-2-vejledning-om-anvendelsesomradet-2025.pdf)
- Cloudflare: [Data Processing Addendum](https://www.cloudflare.com/dpa),
  [Durable Objects data location](https://developers.cloudflare.com/durable-objects/reference/data-location/),
  and [storage changelog (point-in-time recovery)](https://developers.cloudflare.com/changelog/product-group/storage/)
