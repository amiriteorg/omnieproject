# The organization's settings: how hours are approved, and where "Betalt" comes from

The owner's decisions of 2026-12-21, answering the QC report's two open questions:

- **Hours are approved by a period the organization sets:** weekly, every two weeks or monthly, "but every[thing] should be
  modular/take custom values". Not a month fixed in the code.
- **"Betalt": both, but e-conomic by default.** An instalment's payment can come from e-conomic's invoices (module 5d) or
  be marked by hand, with e-conomic's word first.

Both are settings of the organization, so a firm works the way it already does (one that pays wages every 14 days
approves every 14 days), and neither is fixed for anyone.

## The settings record

A new kind in the organization's store (ADR-0010), `settings`: one per organization, on no project and about no one.
Kept by the administrator and management; every office role reads it (a fitter doesn't need it). Never approved: each
save is a version with who saved it and why, as every record's is, so a changed period says who changed it and when.
With no record, the defaults below hold, as for an organization that never opened the page.

```json
{
  "format": 1,
  "hours": { "period": { "unit": "month", "every": 1, "from": "2026-01-01" }, "dueDays": 5 },
  "paid": { "from": "economic" }
}
```

- **`hours.period`:** the approval period as a unit (`day`, `week` or `month`), how many of it (`every`), and the day
  the first one starts (`from`); each next one starts where the last ended. It covers every firm's routine:
  - weekly: `week`, 1, a Monday;
  - every two weeks: `week`, 2, the Monday a pay period starts;
  - monthly: `month`, 1, the 1st (the default, as hours were approved before);
  - a month from the 16th to the 15th: `month`, 1, a 16th;
  - every 10 days, or every 4 weeks: `day`, 10, or `week`, 4.
  A week's period starts on a Monday, and a month's `from` is from the 1st to the 28th, so every month has its start
  day. `every` runs from 1 to 12 for months, 1 to 8 for weeks and 1 to 62 for days.
- **`hours.dueDays`:** how many days after a period ends it should be approved; past that, Timer says it is late. It is
  5 by default, matching the old rule ("the 5th of the next month").
- **`paid.from`:** `economic` (the default) or `manual`: whose word counts where e-conomic and a mark made by hand
  disagree.

Indstillinger has a section, **Arbejdsgang** (Workflow), for both, kept by the administrator and management. It offers
the common choices in one press (Ugentlig, Hver 2. uge, Månedlig) and *Tilpas* for any other unit, count and start day.
The next periods are shown as they will fall, so the choice is seen before it is saved.

## Hours approved by a period

A timesheet stays a person's month: the store keeps hours by month, and every page and export reads them that way. Only
approving follows the period.

- **Monthly from the 1st (the default):** as before. Approving a person's month approves their timesheet record, which
  freezes it (OMN01).
- **Any other period:** approving a person's period makes a new record, `hours-approval`, about the person. It holds the
  period (`from`, `to`) and a copy of every line of theirs in it. The record is approved as it is made, so it is frozen
  for good: what was approved, and by whom, can't change.
  - The portal refuses a save of a timesheet that would change a day inside an approved period ("the period is
    approved").
  - A new approval may not overlap an approved one. Where a changed period would cut across days already approved,
    the period approved is the part after them.
  - Its copy must be what the timesheets hold for those days, so an approval says exactly what was looked over.
  - Who may approve is unchanged: management and project managers, never the fitter.
  - The fitter reads their own approvals, so Mine timer shows those days as approved and frozen.
- **Timer** shows a period in place of the month: its days, people and projects, what Omnie finds, and *Godkend*. The
  arrows step from one period to the next.
  - A period that isn't over can't be approved; it is open, as a month was.
  - A period past `dueDays` and not approved is said, as a month past the 5th was.
  - The export covers the period shown.
- **Changing the period** applies to the periods from the next one on. What is approved stays approved, by whatever
  period it was approved under.

## "Betalt" from both

The payment plan (module 5) keeps which invoice bills each instalment. Each instalment can now also be **marked paid by
hand**, with the day it was paid (`paid`, optional, so every plan saved before reads as it did). That serves a payment
e-conomic doesn't know of, or a firm whose e-conomic Omnie doesn't read.

ADR-0002 is unchanged: e-conomic's figures are read live and never kept. A mark made by hand is the firm's own record,
kept with who made it, as an invoice number is.

What an instalment shows:

| e-conomic says | Marked by hand | `paid.from: economic` (default) | `paid.from: manual` |
|---|---|---|---|
| Paid | either | Paid (e-conomic) | Paid (e-conomic) |
| Not paid, open or overdue | yes | e-conomic's state, flagged "marked paid by hand, but e-conomic says not paid", with *Fjern markeringen* | Paid (by hand), with e-conomic's state shown beside it |
| Not paid, open or overdue | no | e-conomic's state | e-conomic's state |
| Nothing (no invoice number, or not read) | yes | Paid (by hand) | Paid (by hand) |
| Nothing | no | as before | as before |

The editor marks an instalment paid in one press (today's date, which can be changed) and takes it back with Fortryd.
Every "Betalt" says where it came from, with the e-conomic mark or the hand.

## Checks

- **Unit tests:** reading and refusing the settings, every period kind's periods (weeks across a new year, a 16th to a
  15th across February, every 10 days), the approval rules, and the "Betalt" table above, row by row.
- **Worker tests** (records.ptest.ts):
  - one `settings` record per organization;
  - a timesheet save that changes an approved day is refused;
  - an approval that overlaps, or whose copy differs, is refused;
  - a fitter can't approve, but reads their own approvals.
- **Browser checks in the demo:** choosing weekly in Arbejdsgang, approving a week in Timer, and Mine timer showing it
  frozen; marking an instalment paid, Fortryd, and the flag when e-conomic disagrees.
