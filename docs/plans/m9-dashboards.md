# Module 9: Nøgletal, the business month by month

The plan for module 9, written before the code. The client's request: graphs and key figures, a monthly stade, and
under- and over-invoicing per project and over time ("hvor er pengene"), for people who read a picture faster than a
table. Today the figures are in several places: Projekter's cards, Tidslinje's months, Stade's _Hvor er pengene_,
Bemanding's cash by week, and each project's page. Nøgletal puts the business on one page, every figure with the way to
where it comes from.

## What it does

- **Now, in six figures:** what is sold (the contract and its signed changes) and its DG; where the jobs are expected
  to end (_Hvor ender vi?_ summed) and its DG, with the change in points; what is invoiced, as a share of sold; the
  work done and not invoiced, and invoiced ahead of the work (the stade's newest month); what is due to come in within
  30 days by the payment plans; and what waits for a decision (subcontractors' invoices, months of hours).
- **DG per project:** each project's DG as sold and as expected now, as a dot and an arrow between them, sorted by how
  far it moved; a drop of more than 2 points in the bad colour, with the project's name and both figures beside it.
  One press opens the project.
- **Month by month,** on one month axis (the last 12 months, and what is planned ahead):
  - **Hvor er pengene:** under- and over-invoicing summed over the projects with a stade (Stade's chart, reused);
  - **Omsætning og omkostning:** the Budgetark months added up (Tidslinje's, reused);
  - **Indbetalinger (9b):** the payment plans' instalments, invoiced and to come, with what is overdue;
  - **Underentreprenører (9b):** approved per month, and waiting.
- **At se på (9b):** what each module finds, summed by project and kind, with the way to the fix: over budget,
  invoiced behind the work, a subcontractor's invoice beyond the work, a month of hours not approved, an instalment
  overdue.
- **Export** as a workbook, a sheet per section, and CSV.

## Rules

- **Nothing guessed.** A figure that can't be known for a project leaves the project out of that figure, and the figure
  says how many are left out (FIN-011). A sum is never quietly short of one.
- **One axis per chart.** Two measures of different size are two charts on the same month axis, never two scales.
- **Colours keep their meaning across Omnie:** work done in the earned orange, invoicing in the invoiced violet, cost in
  the cost slate; good, warning and bad only for state, always with words and an icon beside them.
- **Every chart is said in words** for a screen reader, has its table (the export, and the place it comes from), and
  shows its figures on hover and focus.
- **Read-only.** Nøgletal changes nothing; each figure's fix is in its own place.
- **Any trade:** no balcony words; the projects' own names and parts.

## The parts

- **9a, the place:** _Nøgletal_ with the six figures, DG per project, Hvor er pengene and the months, the export, and
  its e2e.
- **9b, money in and out:** the payment plans' instalments and the subcontractors' costs month by month, and _At se på_
  across the modules.

## Decided while building 9a

- **Where it sits:** after Tidslinje, with the overview places, but without a ⌘ number. The numbers stay as people
  learned them.
- **Under- and over-invoiced now:** each project at its newest stade month, summed, the same rule as Stade's own figures,
  so the two places never disagree. The newest month of Hvor er pengene counts only the projects with a stade that
  month, so it is not used for the figure.
- **DG per project's axis:** from below the lowest DG to above the highest, in steps of 2, 5, 10, 20… points, the
  shortest giving at most 8 lines. It goes to 0 only where a DG is under 5 % or below 0, so a point or two between
  projects shows (changed after the audit of 2026-12-20; it first always started at 0). It is the same for every project
  shown, so showing all doesn't move it.
- **A rise is not coloured good:** only a fall is a state to look at. A rise is said in words, in the quiet ink.
- **Due within 30 days** waits for 9b with the payment plans' months. The six figures in 9a are therefore: sold, expected
  DG, invoiced, under-invoiced, over-invoiced, and waiting for a decision.
- **The desktop app** shows Nøgletal without the figures from records (stade, subcontractors), as it shows no Stade or
  Underentreprenører.

## Decided while building 9b

- **Due within 30 days is invoicing, not payment.** What the customers will pay and when needs e-conomic's invoices,
  which are read only when a person asks (ADR-0002). So the figure is the payment plans' instalments to invoice in the
  next 30 days, and beside it what is overdue to invoice.
- **In and out is one chart, not two.** Both are kroner, so one axis: the customers' invoicing above the line, the
  subcontractors' invoices below. Own hours and materials aren't in the records yet, so the chart says it shows only
  these two, and the Budgetarks' months below show the whole cost.
- **At se på shows a project's own page once, at its head.** Each other way is shown on the first line that needs it.
  Every way says where it goes, and is described by the line it fixes.
- **The demo's data is unchanged.** It has no payment plans (Betalingsplaner's checks start from none), so the checks
  make one, with dates, the same way a person would, and look at Nøgletal after.
- **The plans are read lightly:** only the plans, not the sold calculations and change orders Betalingsplaner reads
  with them.

