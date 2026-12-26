# ADR-0013: A project's documents

- **Status:** accepted by the product owner, 2026-12-26: Omnie may keep customers' documents on its server in the EU, without a
  malware scan, knowing that a portal deployed with it can't be rolled back. Built, and off: a portal keeps no document until
  `DOCUMENTS` is "on" there, which waits for the rest of the list at the end.
- **Asked for by:** [the master plan](../MASTER_PLAN.md)'s module Documents (P1): "Source links, controlled uploads, access
  checks, scanning". The last of the four isn't built.
- **Amends:** [ADR-0010](0010-organization-store-on-durable-objects.md) (rule OMN13), and
  [ADR-0009](0009-local-first-web-portal.md) (a document a person adds is kept on the server).
- **Keeps:** [ADR-0002](0002-live-reads-no-parallel-database.md): nothing from e-conomic is stored.

## Context

- A project's contract, its drawings and its photos are in mails, on a shared drive and on phones. The people on site ask the
  office for the newest drawing.
- Omnie has nowhere to put them. Workbooks are kept whole (ADR-0012); this asks for the same of other files.

## Decision

### 1. A file as it came, or a link

- A document is a file, byte for byte, or an https link to where one already is. Omnie never follows a link.
- It belongs to one project and has a name and a kind: contract, drawing, photo or other. The kind is guessed by the file's
  name and shown before anything is kept.
- It never changes, but in whether the crew sees it. A newer drawing is another document.
- It is kept in the organization's own store, in the EU, as records and workbooks are: one database to back up or erase.

### 2. What is taken

- PDF, PNG, JPEG, WebP, HEIC, DWG, Word and Excel. What a file is, is read from its first bytes, never from its name. Office
  files with macros, web pages, SVG and everything else are refused.
- At most 20 MB a file, 500 a project and 3 GB an organization.
- **No one looks for malware in a file.** A PDF or a Word file can carry some. Omnie lowers the risk without ending it: a file is
  answered as bytes, never as a page; only PNG, JPEG and WebP are shown, as pictures; anything else is saved with the ending
  its bytes have. The person's own computer has to do the rest. A scanner would be another company that reads customers'
  files, so it is a decision of its own.

### 3. Who sees what

| Role | Sees | Does |
| --- | --- | --- |
| Management, finance, project manager, sales | every project's | adds, shows to the crew or hides, erases what they added themselves |
| Auditor | every project's | nothing |
| Administrator with none of the four | which there are, never a file | erases any |
| Fitter | what is shown to the crew, on projects they are on now or are to be | nothing |

- Nothing is shown to a crew unless a person says so, for each document.
- A fitter isn't told who added one, and one that isn't theirs answers as one that isn't there.

### 4. Erasing

- Whole, for everyone and for good, with a reason (OMN13). The file, its name and its link go. That there was one, on which
  project, who erased it, when and why stays.
- Cloudflare's own point-in-time copies keep it for up to 30 days more. The page says so.

## Deploying it can't be taken back

The store brings itself up to date the first time each organization is used after a deploy, and an older portal refuses a store
newer than itself. So once a portal with this change has been deployed, **it can't be rolled back to a version before it**,
whether or not documents are switched on. The owner was told so when they said yes.

## Before it is switched on

1. ~~The owner says yes to keeping customers' documents on Omnie's server.~~ Yes, 2026-12-26.
2. The data processing agreement covers them: contracts name people, and photos can show them.
3. Restoring a store has been tried, and erasing one on Cloudflare (as ADR-0012 step 4).
4. ~~The owner has decided whether to go without a malware scan.~~ Without, 2026-12-26.

## What isn't in it

- A malware scan, versions of a document, folders, search in a document, a picture taken in the app, and links fetched through
  Connect.
- PDFs are saved, not shown in the page: showing them needs either a viewer of our own or a looser policy for the page.
