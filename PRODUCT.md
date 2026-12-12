# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

The design language is the web's. Omnie Project ships first as a desktop app: Tauri with a React webview, macOS first. A website or phone app may follow later.

## Users

All three open Omnie most days (confirmed 2026-12-07):

- **Owner / management:** the whole portfolio at a glance. Which projects make money, which lose it, and where to step in.
- **Finance / bookkeeper:** checks Omnie's figures against e-conomic, and does month-end.
- **Project managers (projektledere):** follow their own projects. Budget left, cost to date, invoiced, and what to do next.

They are Danish contractors (balcony, facade, elevator and installation firms; later general contractors), not software people. There is a pilot customer; its name, its trade and its data stay out of this repository.

## Product Purpose

The owner's goal, in their words (2026-12-06): Omnie is easy to use, so people get something useful out of the e-conomic data and the budgets they make, and they can manage projects entirely from Omnie: budgets, scheduling, timelines and finances.

Every view answers the plan's core questions: _Hvad solgte vi det til? Hvad budgetterede vi? Hvor står vi i dag? Hvor ender vi? Hvorfor?_ (What did we sell it for? What did we budget? Where are we today? Where will we end up? Why?)

Success means a project manager or owner can see where every project stands, and what to do about it, without exporting anything or opening a spreadsheet.

## Positioning

Omnie puts the contractor's own Budgetark spreadsheets and the live figures from their e-conomic bookkeeping side by side, project by project, paired by project number. It does this without copying the books: e-conomic stays the bookkeeping system, and Omnie reads from it only when someone looks. The budget sold, the budget now, and where the project stands in e-conomic are shown together, with every figure's source named.

## Operating Context

- **Where it's used:** both at a desk (planning, longer sessions, a proper screen) and on a laptop on site (quick checks between other work, possibly in bright light).
- **Budgets:** Budgetark workbooks (.xlsx) in a folder the person chooses.
  - Budget PROJEKT is the approved budget.
  - Budget reg. / Revideret projekt is the project manager's revision.
  - Budget SALG is the sale.
- **Finance:** e-conomic, read through Omnie Connect (e-conomic.omnie.dk). A company connects its e-conomic from the app, with "Forbind e-conomic".
- **Pairing:** a Budgetark is paired with its e-conomic project by number (001 is 1) or by hand.

## Capabilities and Constraints

- **Built:**
  - a portfolio list of every Budgetark and every e-conomic project;
  - a project view with sold, budget, cost to date, invoiced, budget left and left to invoice, each figure naming its source;
  - pairing by number or by hand;
  - a Sources view covering the Budgetark folder, connecting e-conomic, and AI providers;
  - Ask AI.
- **Planned:**
  - finances by cost type and month (budget against actual, with a forecast);
  - timelines (phases, milestones, payment schedule);
  - scheduling (crew capacity).
    The master plan once excluded scheduling. The owner's 2026-12-06 goal brings it in.
- **Read-only towards e-conomic.**
  - Figures are read only when a person opens a view, never on a timer, and nothing read is stored (ADR-0002, e-conomic's terms §6.2(b)(5)).
  - "Retrieved at" times matter.
- **AI:** no AI model gets e-conomic data until e-conomic's answer to request D-5 covers it.
- **Language:** everything is in Danish and English, Danish by default. Danish words run long ("Budgetafvigelse", "Faktureret til dato").
- **Money:** DKK, shown exactly in Danish format (1.234,56 kr.). A missing figure is shown as missing, with the reason, never as zero.

## Brand Commitments

- **Name:** Omnie. The products are Omnie Project, the app, and Omnie Connect, the e-conomic connection.
- **Look:** chosen fresh. The BLXMP black-and-orange style that Connect's web pages use doesn't bind the app.
- **Design priorities (the owner's words, 2026-12-07):** "very clear and easy to use, glass/minimal, and not some cringe nonsense", dark by default; "the design/UI/UX is super important, sleek, modern, and not disruptive to the work"; and "make sure it doesnt end up looking like AI slop". Nothing in the app may interrupt or distract from the task: no gimmicks, no attention-seeking motion, no modals the task doesn't need. Nothing generic either: no neon or glow backgrounds, no coloured pill rows, no gradient buttons, no invented charts.
- **Reference (the owner's choice, 2026-12-07):** the Walbox dashboard from inspora.design, "Make Omnie feel like this". That means a neutral near-black surface, a darker sidebar at the window's edge with its places in labelled groups, a title with one summary line under it, a strip of key figures, and one list with filter tabs. The look is borrowed; Omnie's rules stay: colour only for status, with an icon and a word, and every figure names its source.
- **Legal operator:** BLXMP. Connect's pages say "Omnie Connect er et produkt fra BLXMP".
- **Name status:** the master plan calls Omnie a working name, with trademark and domain not checked. The owner confirmed the name on 2026-12-07.

## Evidence on Hand

- **Data:** the pilot's real workbooks and e-conomic data are private.
  - Never use them in designs, screenshots, mocks or commits.
  - Use invented data only, e.g. "Eksempel Altaner A/S".
- **Missing:** there are no testimonials, case studies, customer logos, pricing or press. Don't invent any.

## Product Principles

1. **Answer the five questions first.** Sold, budgeted, today, where it ends, and why come before anything else.
2. **Name every figure's source and never fake one.** A missing figure says why; Budgetark and e-conomic numbers are never mixed silently.
3. **Easy for people who aren't software people.** Plain Danish, no setup files, one obvious next step.
4. **The books stay in e-conomic.** Omnie reads only when asked and stores nothing it reads.
5. **One place to run the project.** Budgets, finances, and later timelines and scheduling live together, not in separate tools.

## Accessibility & Inclusion

- Status is never shown by colour alone: it always has an icon and words. That is already the app's rule.
- It must be readable on a laptop on site, in bright light.
- No further standard has been set yet.
