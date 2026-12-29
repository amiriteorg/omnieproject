# ADR-0012: The customer's own workbook is the job

- **Status:** accepted by the product owner, 2026-12-22 ("yes to all", to the three questions at the end). Before the first real
  workbook is kept on the server, step 4 below still has to be done, the portal's deploy included.
- **Asked for by:** the product owner, 2026-12-22:
  - "you should be able to create everything from omnie that you could/would make in excel … as fast and understandable as
    using the excel but with a prettier finish/and more understandable graphs/dashboards and collaboration across an entire
    company. With montør having limited access to assigned cases."
  - "Being able to read and understand any excel worksheet and more complex flows. Like the attached excel file with
    multiple sheets".
  - "Spreadsheets arent great for phones/tablets so we should have a design thats highly adaptable flexible".
  - The direction was tried as a prototype on a real workbook and approved: "Sounds good".
- **Amends:** [ADR-0010](0010-organization-store-on-durable-objects.md) (a workbook's contents can be erased; FIN-013 for
  workbooks), and [ADR-0009](0009-local-first-web-portal.md) (a workbook a person shares is kept on the server).
- **Keeps:** [ADR-0002](0002-live-reads-no-parallel-database.md): nothing read from e-conomic is stored.
  [ADR-0003](0003-customer-hosted-project-rejected.md): the customer hosts nothing. FIN-011: a figure that isn't known is
  never shown as 0. FIN-014: no agent approves.

## Context

- A contractor's whole job lives in one linked workbook. The one the owner sent has 16 tabs and 2,621 formulas: type sheets
  feed Gearing, which feeds the offer, the project budget and the invoicing plan. Omnie today reads one known layout out of
  it (the Budgetark) and leaves the rest behind.
- The prototype opens such a file whole, in the browser. Measured on 2026-12-22:
  - all 2,621 formulas give the answer Excel saved in the file, and a deliberate fault in the engine is seen (110 and 867
    cells off);
  - on 367 deliberately awkward public files, 348 open and 29,303 of 30,786 formulas (95 %) match;
  - a change recalculates in under a millisecond, and a saved file differs from the original only in the cells changed and
    the answers that rest on them.
- What is missing is the company: the file is in one browser. Sharing it means keeping customers' whole workbooks on
  Omnie's server, which nothing does today. That is why this is a decision and not a feature.

## Decision

### 1. The file is kept whole, once, and changes are kept beside it

- A workbook is a record of a new kind, `workbook`, in the organization's own store (ADR-0010: one SQLite database per
  organization, in the EU). It belongs to a project number or to none.
- **The file itself is stored as it came,** byte for byte, found by its SHA-256, in the same database, in pieces of at most
  1 MB. At most 20 MB a file. No second storage service: one organization is still one database, to back up or erase whole.
- **A save is a version** as every record's is: who, when, and the cells changed. Any version can be opened, and saved out as
  Excel, by laying its changes on the file it lies on.
  - _Amended 2026-12-22, as step 2 found:_ a save is a new copy of the file only where rows, columns or sheets were put in,
    taken out or moved, or where the changes come to more than 1.5 MB. The versions before keep the file they lie on, and a
    file that several versions lie on is there once.
  - An organization's workbooks may take 5 GB in all.
- Macros are kept in the file and never run. Links to other files are never followed.

### 2. Excel's answer is the measure

- On opening, every formula is worked out and held against the answer Excel saved. The page says how many agree.
- Where they differ, or Omnie can't work a formula out, **Excel's answer stands** and the cell is marked. If something it
  rests on is then changed, the cell says that its answer is out of date, rather than show a wrong one.
- The engine is Omnie's own, from the prototype, as a package with no page in it (`packages/workbook`), behind an interface
  another engine can take. IronCalc (MIT or Apache-2.0, 0.7.1) was measured on the same files: it opens faster, but gets 54
  of the 2,621 wrong, as it lacks `SUMPRODUCT` and sums across tabs, and gives no list of what a cell rests on, which the
  overview, the "comes from" list and the out-of-date mark all need. Both are run on the public files in CI, so changing
  later is a measured choice.

### 3. Who sees it: the whole workbook, or none of it

- **A tab can't be hidden from someone who has the file.** Formulas cross tabs, so the page needs all of it to work one out,
  and what is sent to a browser can be read there. So access is to a workbook, never to part of one.
- Management, finance, project manager and sales read and change; an auditor reads; a fitter **is never sent a workbook,
  its name or its figures**. What a fitter needs (their projects, their hours) is worked out on the server and sent alone,
  as today.
- A workbook can be kept to named people within those roles (a payroll sheet, say).
- Showing a role some tabs and not others comes later, if it is needed, by working the figures out on the server.

### 4. Two people at once

- FIN-013 refuses a save made from an old version. For a workbook that would lose a whole afternoon to one cell, so: where
  the cells the two changed are different, the later save is laid on the newer version, and says whose changes came in.
  Where both changed the same cell, the person is shown both and chooses. Nothing is ever overwritten silently.
- Seeing each other type as it happens can come later on the same versions.

### 5. A workbook can be erased

- Workbooks hold customers' names, addresses and phone numbers. ADR-0010's records are never deleted, which is right for an
  approval and wrong here.
- An administrator can erase a workbook: the file and every version's cells go, for good, from the store. What stays is
  that it was there, who erased it, when and why. The database holds this as a rule (OMN11): only whole, only with a reason.
  An administrator who has none of the four office roles sees which workbooks there are, by name, and can't open one.
- Cloudflare's own point-in-time copies keep it for up to 30 days more. The page says so.
- An organization that leaves gets its workbooks as Excel files, and its store is erased, by the operator.

### 6. e-conomic stays beside the sheet, never in it

- Omnie can show what e-conomic says next to a workbook's own figure, read live. It is not written into a cell, so it is
  never stored (ADR-0002). A figure a person typed is theirs.

### 7. One file, three forms

- A computer has the grid; a tablet the grid with finger-sized rows; a phone no grid: a sheet is a list, one line per row,
  and a tap opens the line. Same file, same versions, same rules.

## The order it is built in

1. `packages/workbook`: reading, working out, checking and saving, with the public files as its tests. No storage.
2. A place in Omnie that opens any workbook, kept in the person's own browser as a Budgetark is today (ADR-0009). Needs no
   approval: nothing leaves the browser.
   Built 2026-12-22 as _Regneark_ (`apps/desktop/src/views/workbook*.tsx`, `lib/workbooks/`). How a cell looks can be
   changed. Rows, columns and sheets can be put in, taken out, copied, renamed and moved (`packages/workbook/src/shape.ts`):
   the file's own XML is rewritten and opened again, so the browser keeps the new file beside the cells changed since. What
   can't follow safely (a line through a table's head, an array or a pivot table, a sheet taken out of a file with macros)
   is refused and said. For step 3 this means a save that changes the shape stores a new file, not cells alone; decision 1's
   "never a new copy of the file" is to be amended there, before the store is built.
   Omnie's own records are worked in here too: a calculation, a budget, a payment plan, a stade and a person's month of hours
   open as a workbook and are given back (`lib/*-file.ts`, `lib/sheet-back.ts`). The record stays the truth: only what a
   person may change is read, against the record as it is, and a sheet that can't be read whole changes nothing.
   Lists are sorted and filtered. Charts are drawn from the cells as they are now, and new ones are written into the file as
   Excel's own (`packages/workbook/src/chart.ts`), without a copy of the figures: a program that shows a file without reading its
   cells shows such a chart empty. Putting one in, moving it or taking it off gives the file another shape, so in a shared workbook
   it can't be put together with what someone else changed meanwhile, as with rows and sheets.
   Marks ("Fremhæv": bars, a colour scale, lights, below zero, the largest, the smallest, the same twice) are written as Excel's own
   conditional formatting (`packages/workbook/src/marks.ts`), and a file's own icon sets are drawn. They too give the file another
   shape, with the same limit in a shared workbook. The reading view ("Læs") and the size are how one person looks, never written.
   Not in it yet: row heights; pictures and radar, bubble and stock charts, which stay in the file but aren't drawn.
3. The store: file, versions, erasing, roles, conflicts. Tested with invented workbooks only.
   Built 2026-12-22: `apps/portal/src/store/workbooks.ts` and `workbooks.ts` (store migration 5, `/api/workbooks`), and in
   the app `lib/workbooks/shared.ts`, `merge.ts` and `views/workbook-shared.tsx`. A workbook is shared by the person who has it
   open, never by itself; what isn't saved yet stays in their browser, laid on the version it was made from. Where one of two
   people moved rows, columns or sheets, the two can't be put together: the later may save theirs as a copy.
   Not in it yet: keeping a workbook to named people (decision 3), and the project it belongs to, which is stored but not
   shown or chosen. Not deployed: step 4 comes first.
4. **Before the first real workbook is kept on the server,** and with the owner's go-ahead: the data processing agreement
   covers workbooks; restoring a store has been tried; erasing one has been tried on Cloudflare; the portal is deployed.
5. The overview across every job, from the workbooks and the records together.

## Consequences

- The customer keeps working as they do, and can leave with their files as they came.
- Omnie becomes the keeper of its customers' complete calculations: prices, margins, wages. A break-in would cost them more
  than today, so nothing here is reachable without a session, and the store's tests of one organization against another
  cover files as well as records.
- An engine of our own is ours to keep right. The measure in decision 2 is what makes that safe: a formula Omnie gets wrong
  shows Excel's answer.

## What the owner was asked, and answered yes to

1. May customers' whole workbooks be kept on Omnie's server in the EU, as above?
2. May the four office roles each see a whole workbook, prices and margins included, unless it is kept to named people?
3. May an administrator erase a workbook for good?
