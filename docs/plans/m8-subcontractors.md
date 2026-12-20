# Module 8: subcontractors, their invoices judged by their progress

The plan for module 8, written before the code. The client's request: subcontractors' invoices are checked against how
far their work has got, then approved or held. The compliance plan (`docs/compliance/eu-denmark-plan.md` §2) says an
approval of a subcontractor's invoice is kept as bookkeeping material: never deleted, each version kept.

## What it does

- **Who runs a project** records each subcontract on it: the firm, what it does (any trade, said in words), the
  contract sum excl. VAT, what has been agreed in addition since (their change orders, each with a value, a deduction
  below 0), and the share held back until handover (retention, 0–20 %).
- **An invoice comes in.** The office types it in: number, date, due date and amount excl. VAT, and the progress the
  subcontractor claims, if they say. Omnie judges it against the progress of the work:
  - where the subcontract is measured by a part of the project's stade (module 6), that part's completion at the end
    of the invoice's month, or the month before, as the office judged it on site;
  - else the progress the office types, never only the subcontractor's word.
- **What the work so far justifies:** the contract with its additions times the progress, less the retention, less
  what was approved on the subcontract before. An invoice within it is approved as it is. One beyond it is approved
  for what the work justifies, with the difference said, or held, with why.
- **Approved, an invoice is frozen,** with who approved it, in which role, when and why (FIN-002). It is the basis
  for paying it in e-conomic, where it is booked: Omnie pays nothing and books nothing (ADR-0002, compliance §2).
- **Held, it waits,** with why, until it is approved or the subcontractor sends a credit note.

## The records (ADR-0010)

### `subcontract`: a firm's contract on a project

- Several per project. `{ format, currency, name, trade, value, extras: [{ id, name, value }], retention, part, note }`.
  `part` is the ID of the project's stade part the work is measured by, or null. A firm, not a person: no contact
  details are kept (least data, compliance §1).
- Read by the office (everyone but integration and fitters); written by management, finance and project managers.
  Never approved: it changes as the work goes on, each save a version.

### `subcontract-invoice`: one invoice

- One per invoice. `{ format, subcontract, number, date, due, amount, claimed, assessed, approved, hold, note }`:
  `subcontract` is the subcontract record's ID; `claimed` the progress the firm claims (percent, or null);
  `assessed` the progress the office judges where no stade part measures it; `approved` what the office approves of
  this invoice (at most its amount); `hold` why it is held, or empty.
- Approved by management, finance or project managers, which freezes it. Written by the same.
- Rules, checked by the portal against the organization's other records:
  - its subcontract is one of the same project;
  - an invoice number once per subcontract;
  - approving it needs an approved amount, at most the invoice's, and no hold.

## The figures (`@omnie/finance`, `subcontract.ts`)

- The contract: its sum plus every addition.
- Each invoice, in date order: the progress it is judged by; what the work justifies so far (contract × progress ×
  (1 − retention)); what was approved before it; what it may be approved for (justified − approved before, at least
  0, at most its amount); and how far beyond the work it goes.
- The subcontract's: invoiced, approved, held and waiting; earned at the newest progress; retention held back; what
  is left of the contract.

## What Omnie finds, each with its fix

- **Beyond the work:** the invoice asks more than the work justifies. _Godkend {amount}_ approves what it justifies,
  or _Hold_ with why.
- **Beyond the contract:** everything invoiced passes the contract with its additions. Held until an addition is
  agreed.
- **Claimed ahead:** the firm claims a progress 5 points or more ahead of the office's judgement: said, to talk about.
- **No progress to judge by:** no stade part measures it and the office hasn't judged one. _Vurdér stade_ or _Mål med
  en del af stade_.
- **Stade not up to date:** the stade part's newest month is before the month before the invoice's (the month just
  ended is the newest a stade can say). The way to Stade.
- **Due soon, or overdue:** an invoice waiting with 5 days or fewer to its due date, or past it, first in the list.

## The pages

- **A place, _Underentreprenører_:** the invoices waiting for a decision first, by due date, each with what Omnie
  finds and the fix in one press; then each subcontract with its contract, progress, invoiced against what the work
  justifies as a bar, approved, held back and left. Register a subcontract or an invoice with today's date, a due date
  30 days on and the progress from stade filled in. Export as a workbook and CSV.
- **On the project's page:** its subcontracts with invoiced against earned, and the invoices waiting.

## The parts

- **8a, the records:** the kinds and their rules in `@omnie/finance`, the portal, the demo's store and the web build's;
  tests for every rule and refusal.
- **8b, the place:** _Underentreprenører_, its decisions, forms, approval and hold, export, and its e2e.
- **8c, the project's page:** the panel, and what Omnie finds there.

## Decided while building 8b

- **What was approved before** an invoice still to decide is every approval on the subcontract, whatever its date: its
  approval comes after them all. An approved invoice keeps what was approved before it by date. (8a counted only
  earlier dates for both, so approving a newer invoice first freed an older one to be approved for the same work.)
- **Two invoices waiting** are each judged against what is approved, not against each other: approving one lowers
  what the other may be approved for, and the place reads the figures again after every decision.
- **Approving** saves the amount and clears a hold, then approves; the portal checks the amount is there and the
  invoice not held (8a). The amount may be anything from 0 to the invoice's: Omnie says what the work justifies, the
  office decides.
- **The chart** draws each firm's work done and invoiced as shares of its contract, so firms of any size sit side by
  side; the amounts are said beside each and in words for a screen reader.
- **In a narrow window** the firms' table keeps the firm, its progress and what is approved; the export has every
  column.

## Decided while building 8c

- **The project's page reads every subcontract** and shows its own: one read for the place and the page, cached by
  version, as Stade's panel does. A portal query by project is for when an organization's lists grow long.
- **The place shown for a project** is kept while the app is open (as Stade keeps the stade opened), so going back
  from a project's page finds it as left; _Alle projekter_ is one choice away.

## Known limits after 8b

- The way to Stade is offered only where Omnie finds a stade behind; a firm measured by no part is changed on its
  subcontract (_Ret underentreprise_ → _Måles med_).
- An invoice can't be deleted from the place: one registered by mistake is held with why, as on the portal.
