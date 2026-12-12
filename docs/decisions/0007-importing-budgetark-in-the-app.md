# ADR-0007: Importing a Budgetark in the app, with a preview first

- **Status:** accepted
- **Date:** 2026-11-26
- **Plan items:** IMP-002 (mapping preview, validation, totals reconciliation), WEB-001

## Context

The demo read workbooks only at start-up, from a folder, and only the first sheet of each. The product owner
asked for a clearer product and a smarter Excel import. Real workbooks differ from the template: the
Budgetark isn't always the first sheet, headers vary a little between versions of the template, month
headers come as names, abbreviations or date cells, and some sheets have months out of order. One of the
pilot's current cases had months out of order with an amount in one of them; the old reader dated that
amount to July 2026 without saying so.

## Decision

1. **Import is a preview, then a commit** (plan §4.4). `POST /v1/imports` takes one workbook as the body
   (`Content-Type` the .xlsx media type, which a cross-site form can't send) and answers with what was read:
   - the sheet's totals per column (Budget SALG, Budget PROJEKT, Revideret, til dato), as the sheet has
     them, to check against Excel;
   - every total check, passed or not, with its cell;
   - where each column and month was found;
   - the exceptions;
   - for a project that's already there, what would change.

   Nothing changes until `POST /v1/imports/{id}/commit` names the status the person saw (`new` or
   `replace`). If another import has changed it since, the commit is refused (409). A preview expires after
   30 minutes, at most 50 are kept, and the file itself isn't: only what was read from it.
2. **Replacing a project** starts it over from the new sheet: its decisions in the demo are gone, and its
   history says it was replaced. A project in an approved close, or with an approved forecast, can't be
   replaced (FIN-008). A sheet with the same figures as the project's current one is "unchanged" and
   isn't imported again. In production a new sheet becomes a new budget version for approval; that comes
   with the PostgreSQL workspace store.
3. **The reader finds the Budgetark** instead of assuming the first sheet:
   - every worksheet is tried, visible ones first, and read only when needed (`openWorkbook`);
   - the import says which sheet it used, and warns when more than one looked like a Budgetark or the one
     used is hidden;
   - a file without a Budgetark says why the closest sheet isn't one (no header, missing columns, no
     project number, missing rows).
4. **Headers compare by their letters and digits**, so case, spacing and punctuation don't matter. A few
   other names for a column are accepted ("Projektbudget", "Budget regulering", "Revideret budget",
   "Til dato") and reported, so a person can check the column. Only Budget PROJEKT and til dato are
   required. Without Budget SALG there's no sales calculation; without Budget reg. and Revideret there's
   no regulation; both are reported.
5. **Month headers** may be Danish or English names, abbreviations, with or without a year ("jan. 26",
   "Sept 2025"), numbers ("2026-03", "3/2026") or date cells (1900 or 1904 date system). Months must run
   forward, each once: a month out of place is an error with both cells, and the sheet is held back until
   it's fixed. A header without a year is read as next year's only from December to January. Anywhere else
   ("Maj, April", "April, April") a guess across the year would misdate its figures, so it is an error too.
   A gap up to a header that states its year ("November", "Februar 2026") is fine. The error is right for
   the pilot case above, which now waits for its header to be corrected.
6. **Reading stays bounded.**
   - A workbook is refused once it has inflated 64 MB, before the next sheet is inflated.
   - A sheet that can't be decoded is marked unreadable, and the other sheets are still tried.
   - Previews are read one at a time.
   - Commits take a per-project lock, so two at once can't both pass the status check.
7. **An example workbook** (an invented project, 811) can be downloaded from the import page to try the
   flow. It's written by a minimal .xlsx writer with no formulas (`packages/budgetark/src/write.ts`).
8. The import page also lists every file read, at start-up or uploaded, filterable by result, with its
   exceptions. It replaces the list on Integrations.

## Consequences

- The importer is still the demo's (`packages/demo/src/imports.ts`) and keeps everything in memory. With
  Connect's import pipeline (IMP-001) the upload is handed to Connect, which parses in a resource-limited
  worker. Project keeps the preview, the commit and the approval, against the same contract
  (`ImportPreviewJson`).
- A demo reset forgets imports, along with decisions.
