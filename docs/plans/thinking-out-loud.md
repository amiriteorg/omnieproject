# Omnie thinks out loud: the same intelligence in every place

The owner, 2026-12-21, after a reference of a particle chart one drags across: "More stunning and intuitive modern
UI/UX … Inspired by the octopus and its many fitting analogies … Without making it a complete slow mess", then "that
level of smarts and intelligence, efficiently added to the whole of Omnie and making it a highly adaptable codebase …
Always top tier performance, intelligence, intuitive and a brand/tool identity that follows through and makes sense."
And: "Build a custom tool, doesn't have to be dots, just has to make sense for the app and the Omnie name / octopus
icon/identity."

The design rules are in DESIGN.md ("How Omnie thinks out loud"): Answer First, Take Hold, Same Marks, Exact Words,
Speed. Each place gets the instrument its own question needs; the dots are the Ordrebogen's, not the rule. This plan
says what each place gets, in what order, and what proves it. One place per pull request, each with its own checks;
nothing ships as a half-built layer across the app.

## The analogy, kept honest

An octopus thinks with its arms and shows what it means in its skin. Omnie's places are the arms, each reaching the
same money from its side (sold, budgeted, spent, invoiced, worked); its skin is the halftone, the dots that turn where a
person touches. Nothing more literal: no tentacles drawn, no mascot, the hook stays the shell's one motif. The analogy
earns its place only where it makes the figures quicker to read.

## The pieces every place uses

- **`lib/swarm.ts`:** geometry only. Money to dots (`unitFor`, `dotsOf`), columns and rows on whole device pixels
  (`fit`, `stackColumns`, `stackRows`), the weighted median and "1 kr. af 5" (`weightedMedian`, `shareOf`). Unit-tested.
- **`components/dot-field.ts`:** the canvas, for a place whose answer is a share of many small amounts. Dots glide from where they are to where they are sent, on the draw-in's
  curve, with looks read from the theme's tokens; no frame while nothing moves; nothing travels under reduced motion.
- **The sentence:** a place's answer in solid ink at 20px, `aria-live="polite"`, worked out from the exact figures.
- **Native controls for the keyboard:** sliders and buttons, so a gesture is never the only way.
- **Checks:** a place's e2e suite asserts the sentence, the slice's figures summed exactly, the keyboard's way, axe in
  both themes and every state, reduced motion, and the frame's cost (under 8 ms at the 95th percentile).

## Place by place

| # | Place | Answer first | Take hold | Same marks |
|---|---|---|---|---|
| 1 | Nøgletal › Ordrebogen (built, #143) | "Halvdelen af ordrebogen tjener 17,4 % eller mere" | drag across the DG pile | the slice lines up by project |
| 2 | A project › Hvor ender vi? (built, #149) | where it ends, how far from sold, and the cost type that moved it most | press a cost type | its lines, from the same bar |
| 3 | Projekter (built, #150) | how many need action, and the money over budget | the status filter | rows move to their places (FLIP on the Web Animations API) |
| 4 | Økonomi and Nøgletal's months (built, #151) | the period's in and out: Ind og ud's in and out, Måned for måned's costs and invoicing | drag across months, or Shift and the arrows | the readout sums the span; the months outside dim |
| 5 | Stade (built, #152) | what is left to invoice and what is invoiced ahead; the key figures under it give done and invoiced | choose a project (a native select) | its bars glide out of the portfolio's, which stay faint behind on the same scale; its row marked |
| 6 | Underentreprenører (built, #153) | the invoices waiting for a decision, their sum and how many are overdue | choose a firm, or press it in the chart | its invoices to decide glide into place, the other firms' bars dim; pressed in the chart, the firm stays under the pointer |
| 7 | Timer (built, #154) | the period: approved, waiting, the deadline; days taken, their hours and from how many people | drag across days, or Shift and the arrows | the days outside go quiet; I alt sums the days taken |
| 8 | Bemanding (built) | who is free in the weeks asked, by name; if nobody, who is free first | drag across weeks, or Shift and the arrows | the crew re-sorted: free the whole way, then part of it, then busy; the weeks taken tinted |

Each row is one pull request, in this order (the money first). A place's answer is worked out where its figures are
(`lib/`), tested on its own, before the screen shows it.

## Speed, held by gates

- First screen at most 200 kB of JavaScript gzipped (`e2e/first-screen.mjs`, ADR-0009); every place but the first
  screen's list loads on demand (`src/views/lazy.ts`), Nøgletal and its Ordrebogen with it. The Ordrebogen adds no
  dependency.
- A frame of moving marks under 8 ms (`e2e/order-book-checks.mjs`); the next places add the same check.
- A press answered within 100 ms (the web's INP threshold), with no frame of it over 50 ms on a production build:
  measured in Projekter (`e2e/projects-says-checks.mjs`). The rows' glide is FLIP, not a View Transition, so the press
  lands in the same frame and the page stays live while the rows move.
- Måned for måned measures a Shift press the same way (`e2e/months-says-checks.mjs`); Stade a project chosen
  (`e2e/stade-checks.mjs`); Underentreprenører a firm chosen (`e2e/subcontracts-checks.mjs`);
  Timer a Shift press across the days (`e2e/team-hours-checks.mjs`); Bemanding across the weeks (`e2e/crew-checks.mjs`).
- Next: the same press check in every place. Until a place measures it, it is a goal there, not a claim.

## Not now

- Native and phone apps (the owner, 2026-12-21: the web build first).
- A face other than the platform's: kept, as DESIGN.md says, until the owner decides otherwise.
