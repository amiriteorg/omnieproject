# Discovery: pilot sample workbooks

- **Received:** 2026-11-26, from the product owner. The files come from a Danish contractor
  that uses e-conomic, the kind of firm this plan targets (§1.1).
- **Plan items:** evidence towards DISC-001; input to IMP-001/002, FIN-001, FIN-003, QA-001 and the
  payment schedule and cash-flow modules.
- **The files are not in this repository and must not be added.** They contain personal data
  (private clients' names, email addresses, phone numbers and home addresses), CVR numbers and the
  contractor's real financials. This note records structure and findings only. Fixtures are built
  from synthetic data (see "Using the samples").

## What was received

| File | What it is | Plan module |
|---|---|---|
| Projektkort for perioden (PDF and XLSX) | e-conomic report *Rapporter » Projekter » Projektkort* for one project and one month | Realiseret (§2.1), accounting sync, reconciliation |
| Budgetark (one sheet per project) | Project budget with revisions, change orders and monthly actuals | Budgeting, change orders, forecasting |
| Faktureringsskema (one sheet per project, 11 projects) | Payment plan, invoices raised, change orders, contract notes | Payment schedule (§3.1) |
| Projektregnskab (four sheets) | Work in progress (IGVA), order backlog, weekly plan, weekly cash forecast | Monthly close, portfolio, cash-flow forecast |

All three workbooks describe the same projects (numbered 001–011), and project 001's contract sum
is the "fast pris" on the e-conomic project card. No workbook contains macros, external links or
embedded objects.

## Budgetark

Columns: *Budget SALG* (sold), *Budget PROJEKT* (operational budget), *Budget reg.* (adjustment),
*Revideret projekt* (= project + adjustment), *Difference ift realiseret*, *% Færdig* (= actual ÷
revised), *Indt./udg. til dato* (sum of the months), *Før opstart*, then one column per month.

Rows:

- **Revenue:** Entreprisesum (underskrevet), Tillægsaftale nr. 1–2, Aftaleseddel nr. 01–04 (labelled
  "SKAL VÆRE UNDERSKREVET"), Indtægter i alt.
- **Costs** in numbered categories, with subtotals for 1–4 (balcony), 5–7 (external trades) and
  8–12:
  1 Beton/fiberbeton · 2 Stålaltan inkl. hårdttræ og underbeklædning · 3 Døre og vinduer · 4 Glas ·
  5 VVS · 6 Elektriker · 7 Diverse underleverandører · 8 Diverse byggemarked (materialer) ·
  9 Affald · 10 Stillads og platform · 11 Container/byggeplads/skurvogn/transport/kran ·
  12 Øvrige (statik, landmåler, gebyr, parkering) · 13 Bonus.
- **In-house labour:** hours × hourly rate = *Montage altaner (timeløn)*, which has no category number.
- **Totals:** Omkostninger i alt, *Rest beløb til udførelse* (= revised cost − actual), DB, DG.
- A free-text area for remarks and the reason for each adjustment.

## e-conomic project card

For one project and period it lists, per numbered cost line, cost price, share of total and sales
price, then *Omkostninger i alt*, invoiced amount, *Uden fordeling* (invoicing not distributed to
lines), DB, DG and *Over-/underdækning*. The project carries a fixed price.

The cost lines use the same numbers and names as the Budgetark categories, so the number is the
natural key between budget lines and e-conomic actuals. Two exceptions already show up: line 13 is
*Altanmontør (underentreprenør)* in e-conomic but *Bonus* in the budget, and the budget's in-house
labour line has no number. In e-conomic's OpenAPI, booked entries carry `projectNumber` and
`costTypeNumber`, and the Projects API lists cost types, so the numbered lines are most likely e-conomic
cost types. Verify that against the pilot's agreement before building the mapping (INT-001, ADR-0002).
In e-conomic's demo agreement, booked entries rarely carry a cost type, and project-tagged entries don't
add up to the project card ([economic-project-data.md](economic-project-data.md)). The pilot's agreement
decides where cost by type comes from.

## Faktureringsskema

Per project:

- **Header:** customer, CVR, contact details, salesperson, advisor, administrator, building owner,
  payment terms (for example 8, 15 or 30 days net), and an EAN number for public customers.
- **Contract sum,** with the date of the construction contract.
- **Milestone rows:** on signing, on building permit, on delivery or site start, after installation
  (with part payments at 25, 50, 75 and 100 % of installation), and after approved handover (the
  remainder). Each row has an amount incl. and excl. VAT (×0.8 / ×1.25), invoice date, invoice number
  and amount invoiced.
- **Change orders** (tillægsaftaler), including negative ones (scope removed).
- **Notes:** the ABT 18 §9 guarantee before site start, no indexation, and what the offer includes
  (building fees, road use, parking, work guarantee).
- **Totals:** faktureret and ej faktureret.

## Projektregnskab

- **Igangværende arbejder (WIP):** per project: signing and building-permit dates, owner, contract
  incl. changes, and the current estimate of total cost. Completion % = (costs to date + a manual %
  for authority and procurement work) ÷ estimated cost. Recognized revenue = contract × completion %.
  It splits primo, project-to-date, year-to-date, period and backlog, and shows invoiced to date,
  under/over-invoiced, cash flow, and DB before and after the budget meeting (write-up/down) through
  to "Oms efter IGVA".
- **Ordrebeholdning (backlog):** salesperson, building permit yes/no, project manager, offer,
  number of balconies, contract, order intake per month, invoiced, recognized revenue, over/under,
  recognized and expected DG, completion, remaining. It has a contract-weighted DG and control
  totals, and splits the backlog with and without a building permit.
- **Budget DB and Likviditet:** a weekly plan in tkr. Each project's remaining revenue is spread over
  the weeks it has crews (*sjak*) assigned; cost = revenue × (1 − DG). Capacity benchmarks are 125 and
  175 tkr. per crew per week. Below the projects: salaries, A-tax, holiday pay, insurance, fixed and
  variable overheads, quarterly VAT, debtors and creditors, opening bank balance and credit limit.
  Likviditet is VAT-inclusive (cash); Budget DB is VAT-exclusive.

## Findings

1. **The plan's financial states are what they work with today** (§2.1): project budget,
   adjustments, revised budget, monthly actuals, change orders with a signature gate, payment plan,
   WIP. The *Budget SALG* column is empty in every sample, so the sold baseline is not captured
   separately today. Omnie should capture it (FIN-001, FIN-002).
2. **The same facts are typed in three or four times, and the copies disagree.** Actual costs and
   invoicing are keyed into the Budgetark months, the WIP sheet and the invoicing schedule by hand.
   In the samples, an October invoice and October costs on the e-conomic project card are in the
   invoicing schedule but missing from both the Budgetark and the WIP sheet. Reading actuals and
   invoices once, through Connect, and reconciling them (FIN-003) is the core value.
3. **WIP ignores the project budget.** The WIP sheet estimates every project's total cost as contract
   × 0.75 (a flat 25 % DG), while the Budgetark project budgets imply different margins. In Omnie,
   the approved forecast (EAC, §2.2) feeds WIP; IGVA policy needs finance's sign-off (§2.4).
4. **Spreadsheet failure modes to design against:**
   - Undefined margins shown as 0 through `IF(x=0;0;…)` (FIN-010, FIN-011).
   - `#DIV/0!` and `#REF!` cells.
   - Floating-point artefacts in VAT conversions (decimal arithmetic, §2.2).
   - Amounts typed as formulas such as `=8000+8000+10000`, which hide the underlying postings.

   Imports must flag error cells and keep sheet/cell provenance (§4.4).
5. **"% Færdig" is cost progress, not physical completion,** exactly the labelling §2.2 warns about.
6. **Cost categories are a numbered, customer-specific scheme shared with e-conomic.** Map by number,
   with versioned exceptions (line 13, in-house labour). Make the category scheme configurable per
   organization, not hard-coded.
7. **The payment plan is milestone-based and drives both invoicing and the cash forecast.**
   Milestones line up with the §3.2 lifecycle (signing, building permit, delivery or site start,
   installation, handover). **Decided 2026-11-26:** the payment schedule is in pilot scope (P0, PAY-001).
8. **The cash forecast is used weekly and depends on crew capacity.** Crew allocation per project per
   week sets revenue timing. **Decided 2026-11-26:** it is a P1 requirement (CREW-001, *Disponering*)
   that feeds the cash-flow forecast (CASH-001).
9. **VAT handling matches §2.2:** profitability excl. VAT, cash incl. VAT. Omnie stores both with an
   explicit VAT basis instead of converting with ×0.8 / ×1.25 in place.
10. **Portfolio figures:** contract-weighted DG (FIN-010), and the backlog split by building permit is
    a useful portfolio filter. Public customers' EAN numbers belong in project metadata; e-invoicing
    itself stays in the ERP (§4.1).

## Using the samples

- **Importers (IMP-001/002):** both workbooks use one fixed layout per sheet, so template-based
  importers are realistic. Build and test them against synthetic copies.
- **Fixtures (QA-001):** create a synthetic dataset that mirrors these structures with invented
  names, addresses and amounts. Never produce fixtures by lightly editing the real files.
- **Reconciliation (FIN-003):** the trio of project card, Budgetark and Faktureringsskema is a ready
  test shape: the same project's costs and invoicing from three sources that should agree.

Still missing for DISC-001:

- The sales calculation (tilbudskalkulation) behind a contract.
- A completed project.
- e-conomic project data across several periods.
- Finance's definitions: IGVA policy, labour rate, overheads.
