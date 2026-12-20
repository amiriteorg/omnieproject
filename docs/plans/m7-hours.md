# Module 7: hours, registered by the fitters

The plan for module 7, written before the code. The owner's decision of 2026-12-19: fitters are invited to their
projects and sign in with a passkey; they see only their projects and their own hours. The compliance plan
(`docs/compliance/eu-denmark-plan.md` §3) says what working-time registration asks of it.

## What it does

- **A fitter, on their phone,** opens Omnie on today, sees the projects they are on, and says how many hours they
  worked on each, day by day. The day before's lines are offered in one press. Nothing else of the project is shown:
  no figures, no budget, no e-conomic.
- **Who runs a project** says who is on it, from when to when; sees the hours registered on it, by person and by week
  and month; and their cost at each person's rate, beside what the budget has for labour.
- **Management and project managers** correct a person's hours where they are wrong (each correction a version that
  says who changed what, and why) and approve a person's month when it is right, which freezes it.
- **Every person's hours export** as a spreadsheet, a person's month or year, or a project's.

## Who reaches what

- **A new role, `fitter`** (montør). An organization admin invites a fitter as anyone else is invited: by email, to
  sign in with a passkey (or Microsoft, where the organization uses it). D1 migration 0008 rebuilds `memberships` and
  `invitations` with the role in their CHECK, as SQLite can't change a CHECK in place. `recovery_consents` references
  `invitations` with ON DELETE CASCADE, and dropping a table deletes its rows first, cascades included: its rows are
  kept aside and it is made again after `invitations`, so none is lost (`test/migration-fitter.ptest.ts` proves it on
  rows put in under 0001–0007).
- **A fitter's session reaches only:**
  - `GET /api/my-work?month=YYYY-MM`: the projects whose crew names them in that month, each with its number, name
    and the days they are on it. Nothing else of a project.
  - Their own timesheets, through the records API, where the record's subject is them (below).
  - What every signed-in person has: their session, their passkeys, signing out.
- **Refused to a fitter** (403): every other record kind, the audit trail, the people and invitations, and the
  Connect pass-through (`/connect/v1/…`), so no e-conomic figure reaches a fitter. Today any signed-in role may read
  Connect's non-admin routes; the role check is added there.
- **The page** shows a fitter one place, _Mine timer_, laid out for a phone. The app's other places aren't offered,
  and the portal refuses them anyway.

## The records (ADR-0010)

### A record's subject: store migration 2

- `record.subject`: the person a record is about, a portal user ID, or null. Set when the record is made, never
  changed (a trigger, as OMN01 keeps a record's kind and who made it). Indexed with its kind.
- The records API gives each head its `subject`, and lists by it (`?subject=`). For a role that reaches only its own
  records of a kind, the portal sets the subject filter itself: a fitter's list is theirs, whatever was asked, and
  a record whose subject isn't them is a 404.

### `crew`: who is on a project

- One per project. `{ format, people: [{ user, name, from, to }] }`: a portal user ID, the name as it was when they
  were added, and the first and last day (`to` may be open).
- Read by the office (everyone but integration and fitters), written by management and project managers. Never
  approved.
- Rules: one per project; a person once; `from` ≤ `to`; the user is a fitter (or any member) of the organization.

### `timesheet`: a person's month

- One per person per month, its subject the person. `{ format, person, month, days: [{ date, lines: [{ project, hours,
  note }] }] }`. Hours are a decimal to the quarter hour, above 0; a day's lines add to at most 24.
- A fitter reads and writes their own; management and project managers read and write anyone's; finance and
  auditors read. Approved by management or project managers, never by the fitter: approved, it is frozen.
- Rules: one per person per month; each day in the month and not in the future; each line's project one whose crew
  names the person on that day.

### `rates`: what an hour costs

- One per organization. `{ format, currency, people: [{ user, name, rate, from }] }`: the cost of an hour, from a
  date. Read and written by management and finance only. A fitter never sees it, nor does a project manager see
  the rates themselves, only the cost they come to on their projects.

## The office's pages

- **On the project's page,** _Montører_: who is on it and when, added from the organization's fitters; the hours
  this month and to date, by person; their cost at rate beside the budget's labour, and the hours beside the
  budget's hours where the Budgetark says them (its Timeregistrering).
- **A place, _Timer_:** a month as a grid of people by day, the total per person and per project; what Omnie finds
  (a day over 12 hours, a weekday with none after a week of hours, hours on a project after its crew end, a month
  not yet approved after the 5th of the next); approve a month; export.
- **What Omnie never does here** (compliance plan §3): ask for or keep a location, or score, rank or compare people.

## The parts

- **7a, the portal:** the role and D1 migration 0008; store migration 2 (subject); the kinds `crew`, `timesheet`
  and `rates` with their rules in @omnie/finance; `/api/my-work`; the fitter refused everywhere else, Connect
  included. The demo's store and the web build's rules the same. Tests for every refusal.
- **7b, the fitter's page:** _Mine timer_ on a phone. Decided as it was built:
  - The page holds what isn't saved in memory only, never in the browser's storage (`lib/remember.ts` keeps choices of
    how to look and nothing else, and a phone may be shared): leaving asks first, and a save that fails keeps the
    hours on the page.
  - A save that meets someone else's (a version conflict, or a month made meanwhile) reads the month again and puts the
    days the fitter changed on top, for them to look over and save again.
  - The worker asks e-conomic nothing for a fitter's session (`/api/session` says the role), so the page doesn't knock
    on Connect's door only to be refused.
  - The demo is seen as its fitter from the Omnie menu; the demo's banner stays one line.
- **7c, the office's month:** the _Timer_ place. Decided as it was built:
  - It opens on last month until the 5th, when months are due to be approved, then on this one; a month before it still
    not approved past its day is said above the page with the way to it.
  - What Omnie finds is a question about the hours, never a judgement of the person: hours off a crew, a day over 12
    hours, a weekday without hours between two with (forgotten, or a day off: the office knows), a month not approved by
    the 5th of the next, a month without a timesheet. An approved month was looked over and is frozen: nothing in it is
    asked about again.
  - A month is approved once it is over, one person's from their row or every one with nothing found in one step, with
    a note said for the office and changed where something else is meant.
  - The office opens a person's month as Mine timer, the person's projects from the crews; each correction is saved with
    the reason it asks for, kept on the version with who saved it.
  - The demo's office is management (it was finance, which neither approves hours nor keeps crews).
- **7d, the project's crew and cost:** _Montører_ on the project's page, the rates, and what the hours cost
  (`GET /api/hours-cost`, worked out on the portal so a project manager sees the cost and never the rates). Decided as
  it was built:
  - The cost is every timesheet's lines on the project at each person's rate on each day, approved or not, so it moves
    as the hours are registered. Hours with no rate are said apart and left out of the cost, never costed at nothing.
    The answer has the hours by person and month and the cost by month, never a person's cost (it would say their rate).
  - `GET /api/fitters` lists the organization's fitters (not suspended) for a crew: who reads crews may ask.
  - The panel sets the cost beside the Budgetark's labour budget (its one labour block) and its budgeted hours, each with
    the share used. A sheet with no labour block, or more than one, gives no share rather than a guess.
  - Who runs the project puts a fitter on from a day (today, unless said; the day is kept for the next, as a team often
    starts together), ends one today, or takes off one with no hours (put on by mistake). Each is saved at once with
    Fortryd. One with hours is ended, never taken off, and hours that can't be read are never taken for none.
  - _Timesatser_ sits on Timer for management and finance, who alone keep and read the rates. A new rate is an entry from
    its day, so the hours before it keep the rate they had; one set ahead waits for its day and can be taken off. A
    fitter with no rate is said above the list with the way to set it.
  - Known limits, for the owner to weigh: where one person alone has hours on a project, or in a month of it, the cost
    divided by the hours is their rate. The portal doesn't hide that, as the cost is the point; what a project manager
    never gets is the rates themselves. And `/api/hours-cost` reads every timesheet in the organization for each
    project asked about: fine for a firm's few dozen fitters, worth an index by project if it grows past that.

## Deploying

- D1 migration 0008 and the store's migration 2 apply at the next portal deploy, which needs the owner's go-ahead as
  every deploy does.
- **Verify** (compliance plan §3) whether the client can use this as its working-time registration system, or only
  as a source for it, before it is offered as one.
