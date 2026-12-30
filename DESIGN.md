---
name: Omnie Project
description: A project's money as pictures first, exact figures one tap away. White tiles on a quiet ground, each project in its own colour, ink for the one thing to do; built on shadcn/ui.
colors:
  ground: "#0b0c0e"
  sidebar: "#141518"
  surface: "#17181b"
  surface-2: "#1f2024"
  field: "#101114"
  line: "#26272b"
  line-strong: "#383a3f"
  rim: "#4d4f55"
  hover: "rgba(255, 255, 255, 0.05)"
  ink: "#eff0f1"
  ink-2: "#b8bcc4"
  ink-3: "#989ca7"
  blue: "#82a6ff"
  blue-soft: "rgba(82, 128, 246, 0.28)"
  action: "#e5e5e6"
  action-ink: "#08090a"
  status-good: "#4ad295"
  status-warn: "#f0b64f"
  status-bad: "#ff8087"
  status-good-soft: "rgba(52, 199, 138, 0.1)"
  status-warn-soft: "rgba(242, 181, 68, 0.12)"
  status-bad-soft: "rgba(238, 78, 85, 0.13)"
  track: "#2b2d33"
  dots: "rgba(255, 255, 255, 0.24)"
  fill: "#dfe0e3"
  series-cost: "#6b7182"
  series-invoiced: "#5f8dfa"
  series-earned: "#eff0f1"
  swarm-rest: "#d3d4d8"
  swarm-aside: "#43454b"
  swarm-quiet: "rgba(255, 255, 255, 0.16)"
  swarm-coming: "#1c3462"
  pane: "#1b1c20"
  gain: "#4ad295"
  ground-light: "#f0f1f4"
  sidebar-light: "#ffffff"
  surface-light: "#ffffff"
  surface-2-light: "#f4f5f7"
  field-light: "#ffffff"
  line-light: "#e6e7eb"
  line-strong-light: "#d6d5d9"
  rim-light: "#86848d"
  hover-light: "rgba(20, 22, 30, 0.04)"
  ink-light: "#17181c"
  ink-2-light: "#4a4d55"
  ink-3-light: "#62616a"
  blue-light: "#2563eb"
  blue-soft-light: "rgba(37, 99, 235, 0.16)"
  action-light: "#17181c"
  action-ink-light: "#ffffff"
  status-good-light: "#0a7a4b"
  status-warn-light: "#8f5400"
  status-bad-light: "#c4222f"
  status-good-soft-light: "rgba(14, 168, 106, 0.08)"
  status-warn-soft-light: "rgba(247, 171, 31, 0.13)"
  status-bad-soft-light: "rgba(214, 44, 59, 0.07)"
  track-light: "#e4e6eb"
  dots-light: "rgba(20, 22, 30, 0.2)"
  fill-light: "#17181c"
  series-cost-light: "#8a92a3"
  series-invoiced-light: "#2563eb"
  series-earned-light: "#1f2126"
  swarm-rest-light: "#383a41"
  swarm-aside-light: "#d3d4d8"
  swarm-quiet-light: "rgba(20, 22, 30, 0.12)"
  swarm-coming-light: "#cfe0ff"
  pane-light: "#ffffff"
  gain-light: "#0a7a4b"
typography:
  answer:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 590
    lineHeight: 1.15
    letterSpacing: "-0.028em"
    fontFeature: "tnum"
  figure:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 590
    lineHeight: 1.3
    letterSpacing: "-0.018em"
  lead:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 510
    lineHeight: 1.25
    letterSpacing: "-0.015em"
    fontFeature: "tnum"
  title:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 590
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "-0.01em"
  label:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 510
  status:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 510
  note:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    fontFeature: "tnum"
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 400
rounded:
  bar: "2px"
  sm: "4px"
  md: "8px"
  lg: "12px"
  tile: "20px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  gutter: "28px"
components:
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.action-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: "28px"
  button-quiet:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    height: "28px"
  button-quiet-hover:
    backgroundColor: "{colors.hover}"
  button-pressed:
    backgroundColor: "{colors.blue-soft}"
    textColor: "{colors.ink}"
  nav-item:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.md}"
    height: "28px"
  nav-item-current:
    backgroundColor: "{colors.action}"
    textColor: "{colors.action-ink}"
  goto-field:
    backgroundColor: "{colors.field}"
    textColor: "{colors.ink-3}"
    rounded: "{rounded.md}"
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.tile}"
    padding: "18px"
  tile:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.tile-large}"
    padding: "16px"
  kpi:
    backgroundColor: "transparent"
    typography: "{typography.lead}"
    padding: "0"
  read-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "12px"
  status-over-budget:
    textColor: "{colors.ink}"
    typography: "{typography.status}"
  status-needs-attention:
    textColor: "{colors.ink}"
    typography: "{typography.status}"
  status-on-track:
    textColor: "{colors.status-good}"
    typography: "{typography.status}"
  budget-bar:
    backgroundColor: "{colors.track}"
    rounded: "{rounded.bar}"
    height: "6px"
  budget-bar-large:
    backgroundColor: "{colors.track}"
    rounded: "{rounded.bar-large}"
    height: "8px"
  pane-over-page:
    backgroundColor: "{colors.pane}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "4px"
  tooltip:
    backgroundColor: "{colors.pane}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  banner-critical:
    backgroundColor: "{colors.status-bad-soft}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "11px 14px"
---

# Design System: Omnie Project

## Overview

**Creative North Star: "The picture first, the sheet one tap away"**

**Tiles** (the owner, 2026-12-23, of the app as it was: "it still feels very text heavy. And not optimal viewing experience on
mobile. And still having too much of the original omnie look and build"; three directions were drawn, and tiles with a line to
drag were chosen). The old layout was replaced, not polished. Where this section and an older one below disagree, this one holds.
1. **A picture before a word.** Projekter is a ring for each project; a project is tiles: its DG on a gauge, its instalment, what
   is invoiced as a ring, the line furthest over budget as two bars, who is on it, and its months. A phone's first screen has at
   most 55 words on Projekter and 45 on a project; `e2e/tiles-checks.mjs` counts them.
2. **Tap for the figures.** A tile is a button to its part of the project (`lib/project-parts.ts`: Kalkyle, Resultat,
   Betaling, Stade, Hold, Filer), each with its own address and every exact figure. _Alt_ is all of it on one page, and the list with
   every column is one press from the rings; either stays chosen on that computer (`lib/look.ts`). Nothing was taken away.
3. **White tiles on a quiet ground.** Round corners (24px, a section's 20px), no line round them, 10px between them on a phone and
   16px on a computer. One inside another is a shade of it.
4. **The project's colour is the ink of its pictures** (`--tint`, its soft form behind it); red is only what is past the budget.
   What is every project's together is grey. The one thing to do now is a tile in ink.
5. **A line to drag** (`Months`, components/tile-months.tsx): through the months, anywhere on the chart, and the amounts follow. By
   keyboard a slider: the arrows a month at a time, Home and End.
6. **Under the thumb.** Below 900px the places most used float in a bar at the foot (I dag, Projekter, Tidslinje, Økonomi, and the
   menu, a sheet that comes up from there). The page's name is large, always whole, and in a strip at the top once it has scrolled
   away. A page's strong button is its sign alone on a phone. On a computer the menu is a rail of icons until it is unfolded.
   **Scrolling only scrolls** (the owner's recording of 2026-12-24): a chart pressed or dragged sideways hears a finger only once it has gone
   to the side or was lifted where it was put (`lib/sideways.ts`), and says `touch-pan-y`, never `touch-none`; while the menu is open the page
   behind it can't be scrolled, and its list goes on under the bar, with search as a round button beside the company.

**The places of records open the same way** (the owner's "Go" of 2026-12-23), on the pieces in `components/record-tiles.tsx`: `CountTile`
for one large figure, the one thing to do now in ink; `RingTile` for a share of a whole; `CardTile` for a record that is a share of
nothing; `AddChips` for what has none yet, low and dashed. A `CountTile` is pressed to show what it counts, or leads to its section of
the list, with Back to the tiles (`useSectionFromTile`). The leading tiles fill their row, two across on a phone and four on a wide
window. `lib/look.ts` keeps the choice of tiles or list for each place. Budgetter, Bemanding and Tidslinje are a picture already: their
list is it. People stand by name, never by their hours.
A place whose tiles are only amounts shows a picture too (the audit of 2026-12-24): under Tilbud's tiles the year's hit rate, months and
reasons; on a calculation's card a bar for its price beside the dearest of them all (`CardTile`'s `size`), in the tone of its stage. What
is won is `gain` in every picture of the sale, what is lost an outline. Four rings are one row or two of two (`ringsOf`).
Datakilder, Fejl i Budgetark and an empty Regneark are drawn too: two fields that overlap for what e-conomic and the Budgetarks know
(`components/pairing-picture.tsx`), a sheet as a page with its corner folded, green or amber, a cell shown under its column and beside its
row, and a small sheet for each way to begin (`components/sheet-pictures.tsx`). A drawn cell never says a value: it is where, not what.

**A picture is exact, and says what it is of** (the second review of 2026-12-25, by someone who hadn't drawn them):
1. **A ring** is drawn as far as its figure, its round ends inside it (`arc`, lib/pictures.ts), and says in one word under the figure what it is
   a share of (`of`), where its tile's name doesn't: brugt on Projekter, udført on Stade, faktureret on Betalingsplaner.
2. **A gauge** ends at 30 % everywhere (`gaugeTop`), so one DG is one length, with a mark across it at what was
   budgeted, and says it: "Budget 20,4 %". "Solgt" is the Salgskalkyle's, another figure.
3. **Money over months** wears the series' colours, never a project's: spent `series-cost`, invoiced `series-invoiced`. It says "i alt" where it adds
   up, has the year on every month named, and one round amount to measure by (`roundUnder`).
4. **A bar on a track is a share.** A size beside others stands on nothing. What is so far, beside plans for the whole, is drawn lighter.
5. **A bar never moves sideways:** at another width it is drawn anew; only its height glides.
6. **One flow at a time:** every project's together, in green and grey, or the one pressed, in its colour. Each beside the others is one press away
   where there is width for it, never how it opens.
7. **A project by its name**, not its number alone, where there is room for one. Red is on the amount that is wrong, not on the whole it is part of.
8. **A large amount shows whose it is:** one bar under it, a part for each project in its colour, largest first (`CountTile`'s `parts`, `perProject`). Done
   to nothing, the bar's room stays. A count has one dot for each project, never one for each thing.
9. **A caption is of all of what stands over it.** A column of cost and DB says the sale, not the cost. What is so far says "hidtil", in grey.
10. **One colour, one meaning, for money:** DB `--gain`, cost `series-cost` (the project's own colour in its Kalkyle), invoiced `series-invoiced`, overdue
    and over budget red, lost an outline, people without work grey.
11. **Why a figure moved is a waterfall:** what it was, a few things each hanging from where the one before it ended, what it is now, on one scale from
    zero and in whole thousands that add up (`moves`, `Why`). At most four things, the rest as "Andet"; none where it hasn't moved by a fiftieth. Up
    the page on a wide tile, along it on a phone, so no name is cut. Two pictures stand side by side; the small tiles fill the rows under them.
12. **A stage's records stand under the stage's sum** (`components/stages.tsx`: Kalkulationer, Tillæg): a column each with one scale for all their
    bars, eight at most until the rest are asked for or the stage is chosen. A row never repeats what its column says, only what is out of step with it.
13. **Jobs beside each other are columns, as in a Kalkyle:** as tall as they are sold for, DB on top, the dearest first (Budgetter). Along the page
    on a phone.
14. **Where two shares of one whole matter by what is between them, that is what is drawn:** on Stade each project is a bar on its contract
    (`lib/stade-gap.ts`), in its colour as far as it is both done and invoiced, and after it the work not invoiced in ink, or what is invoiced ahead in blue:
    the colours of the money under it. What is owed comes first, the largest over the rest. Two rings, one in the other, left the eye to compare arcs of two sizes.
15. **A figure says where it is from where it could be from two places** (`components/from-excel.tsx`): with costs in e-conomic and in the Budgetark
    both, the sheet's carry its mark, the icon alone on a phone. Kalkyle names each column's source.
16. **What is past its budget is drawn past it:** a line at the budget and the rest in red beyond it, on one scale for the page, never a full bar that
    looks the same at 101 % and 180 %.
17. **What a share is held against is a mark across its ring** (`views/projects-tiles.tsx`): on Projekter the work done, in ink with the ground's own edge
    so it is seen on every project's colour. It comes after the ring and moves nothing. On Tidslinje the same mark is on the bar of the budget spent, with
    a key.
18. **Amounts that are held against each other share a scale** (`components/one-scale.tsx`): on Resultat sold, spent and invoiced are three bars, the budget's
    end one line through them, and beside each only what is over or left. The boxes with the øre and the workings are on Alt. Where Hvor ender vi? has
    drawn the same bars (nothing moves the DB), they aren't drawn twice.
19. **What is few is seen one by one:** a hit rate of 8 of 13 is a ring of 13 pieces (`components/piece-ring.tsx`, up to 24), and a stage of offers a bar with a part for each.
20. **On a phone, Kalkyle is its blocks:** each its sum and its bar, and under it only the lines over their budget (and one edited or open). A press on the block
    has the rest.
21. **A project's tab says one thing and draws it;** its other figures are on Alt, and a form waits behind its button (Skift fase, Sæt på). Hold draws the hours used
    past the hours produced on one scale (`lib/hours-scale.ts`), with the budget's end through both. A part of what is known is never held against the whole budget:
    hours written in Omnie are no share of the sheet's wage budget, which e-conomic's bookings fill too.
22. **A ring says what it is a share of, or it isn't a ring:** Underentreprenører draws each firm's work done and invoicing as bars on its contract, with a key.
23. **Two sources that disagree say so once, by the record's name:** a project's tabs all say how far its Budgetark is behind e-conomic or ahead of it, and nothing where
    they agree to the krone. A press leads to Kalkyle, which shows either. **A coloured mark that stands alone has its project's name beside it,** on a phone too.
    What is set once a year (the hourly rates) is folded, and only what is missing from it is said.
24. **A page doesn't say what another page owns:** Fakturér and Godkend are I dag's, so Nøgletal opens on two pictures over four figures. What is wrong with a
    plan stands right under it, before the money. **On a phone a name stands over what it names,** so the drawing has the whole width (Tidslinje, Stade).
On the tiles, Stade says "Ikke faktureret" and "Faktureret forud"; its list and records keep the glossary's Underfaktureret and Overfaktureret.

What a picture draws is worked out by the same rules as the part it leads to (`lib/pictures.ts`), and a drawing is never alone: a
screen reader is told the same in words.

**Before it: "The sheet, lit up"**, which still says how a part, a list and a record look:

The owner, 2026-12-22: "It should be as fast and understandable as using the Excel but with a prettier finish", "remove
nonsense, back to monochrome like the reference", and "I still want a beautiful light mode". So Omnie is black and white.
The figures are the brightest thing on the page; everything that isn't a figure or a name steps back in grey. One blue
says what is chosen, held or invoiced. Red and amber appear only where something is wrong or waits. Nothing glows,
blurs, shines or floats for its own sake, and a word is there only if the figure can't say it.

**What the eye meets first** (the owner, 2026-12-22, of the pages as they were: "all those numbers, text, it's a mess, my
eyes don't know where to go, or what I'm even looking at", and of what to learn from: "look at Linear"). Linear's own app was
measured in the browser that day, not remembered: nearly everything in it is 13px, one title is 24px, the weights are 400,
510 and 590, and colour is in the small mark and never in the words. Notion, Raycast and Arc were read beside it. Four
rules came of it, and they come before any other in this file:
1. **The answer first.** A page opens with one sentence or one figure, larger than anything under it (`figure`, or `answer`
   on a page opened for a single amount). Its key figures follow at `lead`, 510. A page has one of these, not eight.
2. **One bar, one strong button.** Every page has the same bar: where you are at the left, what you can do at the right,
   and the one filled button last. What is done seldom is behind ⋯ (`components/more-menu.tsx`), each with its shortcut.
3. **Structure is felt, not drawn.** No line round a tile or a figure. A section is a white tile; in it, space, one hairline and
   the text's own edge say what belongs together. a row's actions come forward as it is pointed at, and on touch
   are in the row when it is opened.
4. **Familiar.** A list, a board and a chart of the same things, one press apart (Tilbud); nothing that has to be learnt
   first. Arc's makers wrote that its novelty cost it its users.

**Light** is where the app starts, because a sheet is white and people who live in Excel should know where they are (the
owner, 2026-12-22: "clean trustworthy minimal functional fast and recognizable for people used to working in
spreadsheets"; `<html data-theme="light">` in `apps/desktop/index.html`, `storedTheme()` in `app.tsx`). White
tiles on a pale cool ground, a near-black ink, an ink primary button. **Dark** is
one press away and drawn for itself, never turned round from light: a near-black ground, one grey step per layer, white
figures, bars and dots, a white primary button. A change to one theme is looked at in the other before it is kept.

**One file, three forms** (the owner, the same day: spreadsheets aren't great on phones, so the design is "highly
adaptable"). On a computer a grid; on a tablet a grid with finger-sized rows and the explanation under it; on a phone no
grid: a sheet is a list, one line per row, and a tap opens the line's columns to read or change.

The mark is the owner's: six lines that run in to one centre and out again (2026-12-22, in the octopus's place). It is the one
picture in the shell and stands alone, never with the word Omnie set beside it. The honest rules don't move: status always has
a drawn icon and a word; every figure is exact and names its source; a missing figure is a dash with its reason.

The components are shadcn/ui's (new-york) as source in `apps/desktop/src/components/ui`, drawn with the app's own
icons, on Tailwind CSS v4, themed entirely by the tokens in `apps/desktop/src/index.css`.

**How Omnie thinks out loud** (the owner, 2026-12-21: "that level of smarts and intelligence, efficiently added to the
whole of Omnie … never feel slow"). As the lines of the mark meet in one centre, Omnie works
its figures out before anyone asks and shows them where they can be taken hold of. Seven rules, first met in Nøgletal's
Ordrebogen, for every place that holds a picture of the money. Each place gets the instrument its own question needs
(the owner, 2026-12-21: "doesn't have to be dots, just has to make sense for the app"): the dots are the Ordrebogen's,
not a house style, and an instrument earns its place by answering faster than the table beside it.

- **The Answer First Rule.** A picture leads with one sentence that answers its question, worked out from the figures
  ("Halvdelen af ordrebogen tjener 17,4 % eller mere"), in solid ink at 20px. The sentence changes as the picture does
  and is said to a screen reader (`aria-live="polite"`).
- **A record's figures.** Kalkulation, budget, aftaleseddel and betalingsplan have one row (`FIGURES`): the figure the record is
  opened for at the left (`Answer`, `answer`/600: Salgspris, Omsætning, Pris for kunden, Mangler at blive faktureret), and what explains it small at
  the right (`Beside`, `title`). On a phone the answer has a line of its own. A list of records says its answer as a sentence
  (`figure`), then shows its picture, or its list where it has none; its exact sums stand in the key figures after that, never
  between the answer and the picture.
- **The Take Hold Rule.** What can be seen can be taken: drag across a chart to take a slice, and the sentence and the
  figures under it say the slice. The keyboard does the same with native controls (sliders, buttons), never a
  gesture alone.
- **The Same Marks Rule.** A new question moves the same marks to new places (the slice's dots leave the pile and line
  up by project); it never swaps one chart for another. Læg tilbage, or Escape, puts them back.
- **The Done Here Rule.** A thing to do is done where it is seen. It asks only for what is missing (an invoice's
  number, not a form), its button says what will happen, and once pressed the line says what was done, on a green tint,
  with Fortryd beside it for seven seconds and a line under it that runs out as they do (`TakeBack`,
  views/approving.tsx). Nothing moves under the next press, at any width: what is done keeps its buttons' place, and
  after a tap the page doesn't scroll. What is done keeps its line until the page is left, so the list never closes up
  under a press. The keyboard goes on to the next thing, so a pile is Enter, Enter, Enter; but a key held down presses
  once (`onceAPress`), and from a field the focus never goes onto a button that approves (the review of 2026-12-22, where
  a tester approved 278.490 kr. unawares).
- **The Try It Rule.** What drives a figure can be held, and while it is held Omnie shows what it would mean: its old
  place stays marked (dashed), what it moves between says before and after, figures roll to their new value, and what
  Omnie would object to is said at once. Nothing is kept until it is let go; then it is, with Fortryd. Escape, or leaving
  it, puts it back. What is held wears the accent; nothing else changes colour, and nothing moves under the pointer. The
  keyboard does the same: the arrows try, Enter keeps. In Betalingsplaner's Rater an instalment is carried to another
  month; in Bemanding a bar to other weeks or another person, or made longer by its right edge, and the whole page is the
  plan as it would be (the owner's references of 2026-12-21; `hold`, lib/hold.ts).
- **The Exact Words Rule.** The picture may round (to whole dots, to a compact "1,9 mio. kr."); the words beside it
  are summed exactly, and every exact figure is one look away (the figures under it, the table a screen reader reads).
  A chart's headline sentence is short (the owner, 2026-12-21: to the øre it ran to five lines on a phone): its amounts
  in the unit of its largest, as an axis is ("7,5 mio. ind, heraf 0,6 mio. forfalden, og 0,8 mio. ud", "870 t kr.",
  "9.000 kr." under 10.000), never zero for an amount that isn't ("<0,1 mio."), summed exactly before it is rounded
  (`headlineAmount`; `headlineMoney` with its currency, in a page's answer). The exact amounts are the readout's and the key figures'; a chart's table is in whole kroner, and
  says so.
  Nøgletal's At se på is a list of what to fix, not words beside a picture: its amounts are whole kroner ("Over budget
  med 50.827 kr.", the owner, 2026-12-21), the exact one where its way leads and in the export.
- **The Speed Rule.** A frame of moving marks draws in under 8 ms (`e2e/order-book-checks.mjs` measures it); nothing
  draws while nothing moves; under reduced motion the marks are simply there. No dependency for what the platform
  does: Canvas 2D on typed arrays, Pointer Events, ResizeObserver, the Web Animations API (rows that glide to their
  places, FLIP, the press landing in the same frame), native sliders. A press is answered within 100 ms
  (`e2e/projects-says-checks.mjs` measures it).

**Key Characteristics:**
- Monochrome in both themes; light by default, dark one press away; every token defined once per theme in `index.css`.
- Light figures on near-black, soft ink figures on white. The primary action is ink, not a colour.
- One blue: selection, focus, what is held, and what is invoiced.
- On track is grey, since nothing needs doing. Amber waits, red is wrong; nothing else is coloured.
- Bars and dots are solid ink on a quiet track. No gradient, blur, glow or lit rim anywhere.
- What opens over the page is a solid pane with a thin edge.
- Inter, tabular figures, solid ink titles; six sizes and no others.

**A computer opens the records as a sheet** (the owner, 2026-12-23: "with a more advanced interface and with a near native excel / and
linear/notion inspired approach on the desktop/laptop web version", and on a phone colour, bold, size and icons). `components/grid.tsx`
draws it, `lib/grid.ts` holds what it does, and each place says only its columns (`views/*-grid.tsx`). Its rules:
1. **Where:** a window of 1000px or more with a mouse or trackpad, until the person chooses otherwise. Never under 900px. There the sheet
   takes the list's place in the picker; who had the list chosen keeps it.
2. **What Excel people know works:** arrows, ⌘ with an arrow, Shift, F2, typing, Enter, Ctrl+D, copy, paste, ⌘Z. Enter on a cell that
   can't be changed opens the record, and ⌘Enter always does.
3. **The foot is Excel's status bar:** the chosen cell to the øre and where it is from; for several, average, least, most, count, sum.
4. **What stands out:** the name and the one figure a place is about are semibold, and the rest is regular. A state is a chip with an icon
   and a word. A figure is red only where being under 0 is worse, on a tint of its cell. A share is a bar in the project's colour.
5. **A total says what it leaves out:** "7/8" before it where a row has no figure. A missing figure is an empty cell, never 0.
6. **Underentreprenører and Timer too:** the firms are a sheet under the invoices to decide on, and Timer opens on its table of days.
7. **Never kept on the computer:** a name. Sorting, columns and filters on states and amounts are; a filter on names goes with the page.

**A phone is read by colour, weight, size and icons** (the owner, 2026-12-23: "Using color, bold, highliighting, size and icons to visually
make understanding easier on mobile"). `components/tone.tsx` has five tones, each meaning the same on every page:
| Tone | Says | Disc |
|---|---|---|
| `bad` | past its day or its budget | red |
| `warn` | asks for a look | amber, its icon dark in both themes |
| `good` | done, won, signed | green |
| `out` | on its way, or with someone | blue |
| `plain` | the rest | grey |
1. **A disc on each figure's tile:** the tone, with an icon of what it is. The icon and the word say it without the colour, always.
2. **Highlighted, the whole tile:** only `bad` and `warn`, so what asks for something is found first. All is well has no highlight.
3. **Weight:** a name, a figure and a word that asks for something are semibold; what explains them is regular.
4. **Words stay in ink.** On a chip or a tile the colour is on the highlight and the icon, never on the words.
5. **A small loss is no alarm:** a DG two points or more under what it was sold for is `bad`; less is said, on a plain disc (`dgTone`).
6. **Never cut:** a name beside its disc takes the lines it needs, down to a phone 320px wide (`e2e/tiles-checks.mjs`).

## Colors

Black, white and greys, one blue, two status hues, and one green. Each token is defined for light (`:root`, `:root[data-theme="light"]`)
and dark (`:root[data-theme="dark"]`) in `apps/desktop/src/index.css`; the frontmatter carries the dark value under the
plain key and the light value under `-light`. Contrasts are computed when a value changes, never judged by eye.

### Primary
- **Ink action** (`action`, with `action-ink` on it): shadcn/ui's `primary`, the one filled button a card or page is for.
  White on dark, black on light.
- **The blue** (`blue`, CSS `--accent`): the selection, the caret, the keyboard's 2px focus ring (`--color-ring`), a held
  mark, a link's press. Its soft form (`blue-soft`, `--accent-soft`) is the text selection and the highlighted option in a
  list (`--color-highlight`). Words in blue on that soft form are a step deeper (`--accent-ink`): the blue itself was 4.3:1 there.

### Neutral
- **Ground** (`ground`): the page, a step from its tiles in both themes. **Sidebar** (`sidebar`): the menu, as the tiles are.
  The greys lean a little cool.
- **Surface** (`surface`): tiles and panels, the e-conomic card. **Surface 2** (`surface-2`): one step up.
- **Hairline** (`line`): every border by default. **Strong line** (`line-strong`): an input's border, scroll bar thumbs.
- **Hover** (`hover`): the tint under a pointer; shadcn/ui's `accent` is mapped here.
- **Ink** (`ink`, `ink-2`, `ink-3`): what is read first, then what explains it, then what is quiet. The quietest is 4.5:1
  or more on every surface it sits on.

### Status
- **Warn** and **Bad** (`status-warn`, `status-bad`), each with a soft wash (`status-*-soft`) for a banner. **Good**
  (`status-good`) and **Gain** (`gain`) are the same green: money earned, and what is done, won, signed or approved; never a page's
  "all is well". The two were chosen anew on 2026-12-28 ("better looking reds/greens, colors in general really"), a cleaner green and
  a cooler red, further apart to every eye: ΔE 33 where it was 26, and 8 to the red-green blind, so the icon and the word still carry it.
  **Amber** (`--amber`) is the disc of `warn`; `--bad-wash`, `--warn-wash` and `--gain-soft` are the highlights; `--lead-*` the discs on ink.

### Bars and charts
- **Track** (`track`): a bar's quiet ground. **Fill** (`fill`): the used share, solid ink. **Dots** (`dots`): what is left,
  on the 8px bar of a project's page.
- **Heat** (`heat-1` to `heat-4`): Timer's day shades, the share of Fill each of four steps mixes into the surface:
  15, 31, 47 and 62 % in light, 12, 24, 36 and 50 % in dark. Neighbours are 0.06 or more apart in OKLab lightness
  (the review of 2026-12-21 found 0.047 on white), and the hours' ink stays 4.5:1 or more on the darkest.
- **Series** (`series-cost`, `series-invoiced`, `series-earned`): three, told apart by lightness before hue, so they
  hold for every colour vision and in print: costs a cool mid grey, work done in ink (white on dark, black on light), invoiced in
  blue. Each is 3:1 or more on the surface. A bar of what is spent is in `series-cost` wherever it is; `fill` is for a
  share that measures no series.
- **Projects** (Bemanding, Tidslinje, Mine timer; `project-*`): eight hues, the one thing in the app that isn't black and
  white (the owner, 2026-12-22: the greys looked alike): blue, orange, teal, violet, pink, sky, plum, steel. A project has the
  same one on Bemanding and Tidslinje, by its number among the projects read (`lib/project-colours.ts`); on Bemanding no two are alike while there are colours left,
  so of two that share one, past the eighth project, the later takes a free one there. The bar always has
  its project's number and name on or beside it; the colour only helps the eye follow it.
- **Work meter** (Underentreprenører' Til beslutning): two bars, at most 13rem, as shares of the contract, each
  labelled with its amount: what the work justifies in `series-earned`, and what is invoiced in `series-cost` (approved
  before at 40 % (60 % dark), this invoice solid, the part past the work in the warning colour, as the sentence that
  says it with its attention icon). Drawn only, aria-hidden: the sentence it stands for is said to a screen reader.
  Forced colours: CanvasText, Highlight and Mark, the two blue parts apart by a Canvas gap. None for a credit note or where the work justified isn't known.

### What opens over the page
- **Pane** (`pane`, CSS `--glass`, class `.liquid`): menus, lists, tips, Confirm, Ask AI and Gå til. Opaque, one step up
  from the surface in dark and white in light, with a thin edge that stands 1.3:1 or more off it and a soft fall below.
  Nothing of the page shows through (`liquid-checks.mjs`). The class and token names are older than the look.

### Materials
`--shadow` is nothing in dark and a soft fall in light. `--sheen`, `--ground-wash`, `--pill-sheen`, `--lens-specular` and
`--glass-filter` are kept as names so components need no change, and draw nothing. `.impeccable/design.json` still
describes the glass world and waits to be made again.

### Named Rules
**The Status Rule.** Red is over budget or overdue, amber needs attention, green is done or earned, and on track is grey: always a drawn icon and a
word. The icon wears the hue and the word is in ink (`index.css`, `.text-warn:has(> svg)`); a word with no icon beside it
keeps its hue. An action is never coloured by status; a removal's button is not red.

**The High Contrast Rule.** Under Windows' high contrast (forced colours) a drawing uses the system's: what is spent or used in CanvasText, what
is invoiced or past in Highlight, what is left as a thin line or an outline. A theme's two can be near alike (black and navy), so the
months' invoiced line is dashed too. An icon is the colour of its words, and a tile has an edge.

**The One Blue Rule.** Blue is what is chosen, focused, held or invoiced, and the tone of what is on its way or with someone (a disc or a
chip, with its icon). It is never decoration, and never the primary action, which is ink.

**The Two Themes Rule.** Dark and light are two drawings of one design. Neither is an inversion of the other, and neither
ships unseen.

**The Contrast Rule.** Every text colour is at least 4.5:1 on every surface it can sit on, in both themes; axe's
WCAG 2.2 A/AA audit (`apps/desktop/e2e/axe-audit.mjs`) runs on every place and open state in both themes.

## Typography

**Body Font:** Inter, self-hosted (OFL, `public/fonts/inter-latin.woff2`), variable, with its optical sizes; asked for with the page, and
until it is there the system's face drawn to Inter's measures, so no line moves as it comes
**Label/Mono Font:** JetBrains Mono, self-hosted (OFL), for machine text only: paths, file names, a setup's JSON or TOML

**Character:** One quiet face, slightly tightened (−0.01em). Rank comes from weight and grey before size: 510 (`font-medium`)
and 590 (`font-semibold`), between the usual steps, are enough to rank a word and never enough to shout it.

### Hierarchy
Six sizes, tokens in `index.css` (`--type-*`), and no others:
- **Answer** (590, 28px, 1.15, tabular): the one amount a page is opened for (a calculation's price, a fitter's week).
- **Figure** (590, 20px, 1.3): the sentence a page opens with, a record's name.
- **Lead** (510, 16px, 1.25, tabular): a key figure; a chart's sentence (590). Øre and currency quiet at 0.62em in Ink 3 (in a
  negative amount they keep its red), ",00" not shown; a true minus sign (U+2212).
- **Title** (590, 14px): a section's heading. A page's own name is larger: 700, 22px (28px on a phone; a record's 18 and 20px).
  A tile's one figure is drawn to its tile, 19 to 48px, 700.
- **Body** (400, 13px, 1.5; 14px on a phone): everything else. A row's name is 510, what goes with it Ink 3.
- **Note** (400, 12px, tabular): a bar's figures, a freshness, a panel's foot, a column's head, a group in the menu.

### Named Rules
**The Solid Ink Rule.** Titles and figures are solid ink. No gradient or clipped text anywhere.

**The Tabular Rule.** Every number that can line up with another uses tabular figures.

## Layout

- **The shell:** the menu (72px, a rail of icons with their names as tips; 220px unfolded, remembered) and beside it the page. In the menu: the mark and the organization, Gå til ⌘K, I dag and Regneark, then Salg, Udførelse,
  Økonomi and Opsætning. Under 900px the menu is a sheet from the foot, opened from the bar of places there.
- **A page:** its bar (sticky, 64px; on a phone it scrolls away and a 44px strip says its name: the way back, its name, a quiet summary; its actions, the filled one last), its sentence,
  its key figures in one unboxed row (two by two under a 900px work area), its filters, then its work.
- **The same on every page** (the owner, 2026-12-22: "Update UI/UX consistency all pages"), from shared pieces, and measured on every
  page at three widths by `e2e/consistent-checks.mjs`:
  - The sentence is `Answer` (components/page.tsx): `figure`/600 on a 1.3 line, at the page's edge, first under the bar, 21px of
    room under it. Its amounts are short and say their currency ("592 t kr.", "DKK 592k": `headlineMoney`); the exact ones stand under it.
  - The bar's buttons, fields and choices are 28px (44px to a finger). A filter over a list is 28px too. A bar with nothing but
    its title is not drawn where the top bar already says it.
  - A section's heading is `title`/600 (`PanelHead`), a part's in it `body`/600 (`H3`). What a section is stands behind its ⓘ. On a touch screen the heading's line is as tall as its 44px buttons; where they don't fit beside it they take a line of their own, never a negative margin.
  - A list's heads and cells are `TH` and `TD`; every table's first words stand where the heading's do, 18px in on their tile, its last figures as far from its other edge (`.table-edge` where it scrolls in a box of its own).
  - What takes a line away is the bin; the cross closes. A way back names its list ("Alle stader").
- **A record** (a calculation): its work at the left, and what it is and where it stands in a quiet column at the right (260px),
  its fields without edges until pointed at.
- **Responsive by container:** the work area is a size container (`work`); what gives way (a money column, the KPI
  grid) is decided by its width with `@max-[…]/work:` variants, not by the window's.
- **Folded:** a project's page has only its forecast, the bridge under it and the lines over budget open (the owner,
  2026-12-22, in place of everything in sight). This is _Alt_; a project opens on its tiles. Every other section is a low tile (`components/fold.tsx`): a
  chevron in the margin, its name, and at the right the one figure it is about, after "Se nærmere" in amber where a banner in it needs a
  look. The whole row opens it. What is opened is remembered on the computer; what a link or the sections bar leads to is opened
  but not remembered. One button under Økonomi opens or folds all.
- **Two by two:** on a project's page, short sections that are both open sit in pairs from a 1,100px work area (Budget beside Til
  underskrift, Timer beside Disponeret, Fase beside Bemanding, Montører beside Datakilder; the owner, 2026-12-21),
  equally wide and as tall as the taller; narrower, one under the other in the same order. Each half is the `work`
  container its section lays itself out by. One alone takes the width.
- **Rhythm:** 4px steps, on whole pixels (a step was 3.5px until 2026-12-28, so edges blurred and a finger's button was 38.5px, not 44); 12px between key figures, 16px under the strip, 20px inside a panel's sides.

## Elevation & Depth

Depth is one step from the ground to a tile in both themes; nothing on the page has a shadow but the bar of places, which floats. What opens over the page is the one layer above it: a solid pane with a thin edge and a wide, soft
fall (`--glass-fall`; a tip's is tighter). A dialog's page is dimmed by a tint only, never blurred.

### Named Rules
**The Crisp Money Rule.** Nothing is blurred, anywhere, and nothing shows through anything.

**The Pane Floor Rule.** Every text colour on a pane is 4.5:1 or more, measured on the rendered pixels with the strongest
things of the page behind it (`apps/desktop/e2e/liquid-checks.mjs`), in both themes. Under forced colours it is Canvas
inside a CanvasText edge.

## Shapes

Five radii, and no others: 2px (a bar, a cell), 4px (a chip, a kbd), 8px (a field, a row in a menu, a banner), 12px (a dialog, a tile in a tile), 20px (a tile, a section), and
round for what is pressed (buttons, segments). Bars are 6px tall in lists and 8px on a project's page. Hairlines are 1px.

## Components

### The Mark and the ring
- **Mark** (`components/shell/mark.tsx`, `public/omnie.svg`): the owner's drawing in one flat colour, the text's own: near black
  on light, near white on dark, on no tile, with no contour, shadow or gradient. 24px in the shell, beside the company's name,
  which leaves out A/S or ApS (a tooltip and a screen reader have it whole). **No wordmark** (the owner, 2026-12-22: "let's not
  really use the omnie wordmark"): "Omnie" is a word in a sentence, never set beside the mark. The app's icon and the home
  screen's are white on a near-black tile; installed from the web, the bar over it is `--ground`. In a browser's tab, `public/omnie-tab.svg`: the same six lines, each a whole pixel.
- **Ring:** an open ring on the icons' 24 units, the mark's centre. It turns while something is read or awaited; still, it
  says that something isn't there yet.

### Buttons
Plain buttons (`.pill`, `.pill-primary`): each keeps its own fill and edge; pointed at, the fill moves one step; pressed, it
gives a little (scale .97, back on a spring), but not under reduced motion.
- **Primary:** ink (white on dark, black on light), one per card or
  page at most: the thing it is for.
- **Quiet** (`QuietButton`): outlined on the surface, ink, a strong-hairline border; hover takes the
  hover tint and the brighter light.
- **Pressed toggle** (`PRESSED`, the status filter tabs): in ink, 500, under the row's lens (below). Under forced
  colours, outlined inside its border.
- **Ghost:** nav items, segments, the section bar. The section being read is on the hover tint in ink (`aria-current="location"`), and
  kept in sight in the bar; one led to stays marked until the page is scrolled. A finger's 44px is kept round a 30px pill.
- **Row** (`variant="row"`): the same action on every row of a list: an edge at rest, filled as its row is pointed at.
- **Sizes:** 28px and round; a dialog's buttons 32px beside its fields; 44px to a finger.
  Only colours and ring transition; never opacity.

### Filter tabs (Projekter)
A row of pressed toggles in the list panel's top: Alle projekter, Over budget, Kræver handling, På sporet, Mangler
data, Mangler underskrift, each with a count. A status tab's icon wears its status colour; the two that aren't a status
are in ink. The chosen tab sits under the lens, which slides from tab to tab. The last choice is remembered on
this computer.

### Cards / Containers
- **Tile** (`Tile`, components/tile.tsx): its name small, beside an icon on a disc in its tone, then one picture or one figure. All of it is pressed; one with
  something to take hold of has a 44px arrow in its corner instead. `Ring`, `Gauge`, `TwoBars` and `Months` are what is drawn.
- **Panel:** a section of the page, a white 20px tile; head: section title, actions at the right. Beside the title, an ⓘ (24px, Ink 3; "Forklaring" and the title to a screen reader) opens what
  the panel is, 13px Ink 3 under it, and where the panel keeps records, a padlock chip ("Kun på denne computer", "Gemmes
  ikke · aldrig til AI", 11.5px Ink 3, hairline, round). In sight under the title only a line of live fact (the next
  instalment, a date, a count). A foot under a hairline for live notes, and the source as a sheet icon and "file ›
  sheet", 12.5px.
- **Key figure:** no tile of its own: its label in Ink 3 (with a red icon when over), its figure at `lead`, a note. What a total leaves out
  is said; that it leaves nothing out is said only to a screen reader.
- **The e-conomic card:** at the sidebar's foot: "e-conomic", when it was read (or the ring turning),
  and Læs igen.

### Inputs / Fields
- **Style:** field background, a strong-hairline border, 9px. Native selects are drawn as the same field with the
  drawn chevron.
- **Focus:** the 2px blue ring, 2px out; shadcn/ui's components draw their own ring in the same token.
- **Gå til:** a field-like button (field, strong hairline, 9px, Ink 3) with ⌘K in a Kbd; ⌘K opens the palette at once,
  without the spring. It finds a project by number or name and a place by its name or a word it is also known by
  ("tilbud", "dg", "sprog"), a word's start above a match inside a word. A project's row ends in its status as the list
  draws it: the 14px icon in the status's colour , then the word.

### Navigation
- **Nav item:** 34px ghost, Ink 2, its 15px icon fainter (18px in the rail); current: on ink, 500, with the places' lens under it, which is there at once, `aria-current="page"`, a count at its end in
  a 6px chip. Each says its shortcut (`aria-keyshortcuts` and a title).
- **Segments:** DA/EN and the theme (moon and sun, with a tooltip word), 24px inside a 9px group; pressed is ink under
  the lens. Each theme tooltip sits above its own segment, centred on it, compact (12px on a 16px line, no
  vertical padding), 3px out, so it fits between the segments and the e-conomic card's Læs igen without covering it.
  Indstillinger's Sprog and Udseende are the same segments, with the whole names ("Dansk | English"; the moon and
  "Mørk", the sun and "Lys"), so a choice made in either place looks and works the same: one press, both choices in sight (the
  audit of 2026-12-21, shell 10). A select is for more than three choices, or where an option carries more than its
  name (the phase filter's counts).

### The lens
`.lens` (`lib/lens.ts` measures the chosen button): what marks the chosen option of a row, sliding to the next choice in
160ms. Under DA/EN, the theme switch and the status filter it is a 1px ink ring. Under the sidebar's places
(`.lens-place`) it is ink, under the place's own ink fill, and doesn't slide: a place is gone to too often to wait for. Until it is measured,
and wherever it can't be, the chosen button still says so in its ink and weight. No slide under reduced motion; hidden
under forced colours, where the chosen button is outlined.

### Budget bar (signature)
A quiet track, the used share solid, an overrun in red from where the budget ends. Under it, spent in ink 500, "af" the whole in Ink 3, and what is
left at the right, or how far over in red with its icon. On a project's page the bar is 8px and the track carries
dots for what is left (`.track.dotted`). The fill and overrun draw in from the left once, when the figures arrive
(`animate-draw-in`, 520ms, `cubic-bezier(0.16, 1, 0.3, 1)`), only under `prefers-reduced-motion: no-preference`. Under
forced colours: a CanvasText outline, the share in CanvasText, the overrun in Highlight.

### The Ordrebogen (signature)
`views/order-book.tsx` on `components/dot-field.ts` and `lib/swarm.ts`: what is sold, as dots
into money. Each square dot is a fixed amount (the smallest of 1, 2½ or 5 times a power of ten that keeps the dots at
2.400 or fewer; "▪ 10.000 kr. solgt" beside the title), piled in half-point columns by the DG each project is expected
to end at, a project one band in its column, at most 5px apart on whole device pixels, as few across as still fit so
a short pile stands as spires. At rest the dots are `swarm-rest` (near white on dark, near black on light), and the DG the sentence names stands among them as a dashed Ink 2 line to the axis, its figure at the top on
the panel's colour ("17,4 %"), gone while a slice is taken (the review of 2026-12-21). An axis label at either end
starts or ends at its line, inside the plot. Dragging across the pile takes a slice: its dots turn blue (the One Blue Rule: selection), the turn
spreading from the pointer in at most 260ms, the rest step back to `swarm-aside`; a dashed blue frame stands
round it. Let go, and after 240ms the slice's dots leave the pile on a light arc (all the same way round, like a school
turning) and line up by project, 760ms on the draw-in's curve, each a little after the one before: invoiced solid,
still to invoice paler (`swarm-coming`, the blue at 45%: 3.2:1 from an invoiced dot, 3.3:1 at night) and, where a
dot is more than four lines wide, hollow too (a one-device-pixel line inside its edge), the lowest DG first, at most nine
rows and the rest as one. What stays in the pile goes quiet (`swarm-quiet`) with holes where the slice was. Each row is
a button (name, DG) to its project; its labels fade in as its dots land (`animate-rows-in`). Læg tilbage puts the dots
back in 640ms. The sentence above answers the question in view; under it, four figures for the slice: Solgt (exact),
Andel ("1 kr. af 5", or a percentage past a third), DG (and as sold), Laveste DG (and whose). The keyboard and a
screen reader take the slice with two native sliders, DG fra and DG til (visually hidden, the pile ringed while one
has the keyboard's focus); Enter lines up the projects, Escape puts them back and then lets go. The canvas is drawing
only; a table of every project is read instead, and "Vis som tabel" in the head shows it in the plot's place (Projekt,
DG, Solgt, Faktureret, exact), putting a slice back first, as Ind og ud's does (the design review of 2026-12-21).
Forced colours: CanvasText, GrayText and Highlight through a probe.
Under reduced motion nothing travels. Checked by `e2e/order-book-checks.mjs` (demo build).

### Status badge and banners
- **Status badge:** a 16px drawn icon in red or amber and the word in ink, 13px/510; Ink 2 for the statuses that say
  what is missing (not read, no Budgetark, not in e-conomic, closed).
- **Banner** (`.banner` ok, warning, critical): the status hue's soft wash, its own 16px icon drawn as a mask in that hue,
  the words in ink, 8px, and a live role. Under forced colours the icon is CanvasText.

### Menus, dialogs and Confirm
- **Panes:** every menu (Omnie's, the export menu), select list, tooltip, Confirm, the native dialogs
  (`DIALOG`: Bemanding's, Gå til), and Ask AI's drawer are solid panes (see Elevation & Depth), 12px for a
  menu or list, 14px for a dialog. The highlighted option wears blue-soft.
- **Motion:** in place at once; with motion allowed, a menu, a list or a dialog springs open from .96 to its size out
  of where it was opened from (a native dialog from its top), fading in, 240ms on `cubic-bezier(0.34, 1.56, 0.64, 1)`.
  A tooltip keeps the 120ms fade and 2px settle (`cubic-bezier(0.16, 1, 0.3, 1)`). Nothing moves under reduced motion.
- **Tooltips:** a small pane with ink text, 6px from its trigger, no arrow, the tip's tighter fall.
- **Confirm** (`components/confirm.tsx`, on AlertDialog): every removal is asked first: a question for a title, what
  goes, Annullér and the removal's own words. Escape and Annullér leave everything as it was, and the focus returns to
  the button that asked.

## Places

How each place behaves, kept current. Where a line names a colour or a
surface, the monochrome world above governs it: Surface 2 is the panels' second step, a figure is in solid ink.

### The list and a project's page

Redrawn on the new system (DESK-059): written in Tailwind on the shell's tokens with shadcn/ui's components, their
old rules gone from `styles.css`. The pieces they share are in `src/components/panel.tsx` and `src/components/page.tsx`.

#### Panels and actions
- **Panel:** shadcn/ui's Card look (Surface, 14px, Hairline, the top-edge light) on a `<section>` named by its heading,
  15px/600 section title, 20px sides. Never nested: a key figure inside Hvor ender vi? is a cell, not a panel.
- **Actions:** every page and panel action is the quiet button (outline on Surface 2, ink, Strong Hairline: Spørg AI,
  Eksportér, Hent fra e-conomic, Fjern parring, Sæt på projektet), one primary where a panel is for it (Par). The
  search is shadcn/ui's Input on Field with the 15px search icon inside. Their sizes are under Components, Sizes.
- **Loading:** what reads says so, quietly, and holds its place so nothing jumps when it arrives: the ring turning
  beside its words in Ink 3 ("Læser projekterne…", "Læser…"; still under reduced motion), and shadcn/ui's Skeleton kept
  still (Surface 2 blocks in the shape of what comes, no pulse or shimmer), the whole `aria-busy`. The list while its
  first read runs: the four key figures' and six rows' places. Fra e-conomic while it reads: its table's place.
  Bemanding on a project's page: a placeholder panel only if its plan takes more than 150ms, so a quick read doesn't
  flash.

#### Key figures
- **Style:** a definition list of four panels on the Card look, 12px apart (two by two where the work area is under 900px, and on a phone smaller, 17px figures in 11px 12px, so all are in sight at once; they were a row to swipe, #78, which hid an overdue sum seven cards along and gave the keyboard no way to it: the review of 2026-12-22), each 16px 18px 17px: a 13px Ink 2 label, the amount at Figure size in solid ink with quiet øre, then one to three 12.5px Ink 3 notes (a third only for what Solgt leaves out). The list's and a project's page's alike (`KpiStrip`).
- **Notes:** on the portfolio, the first note says what the total covers ("5 af 7 projekter", with "· 78 % af budget" on cost to date), and where some need action the attention icon and their count in amber beside it ("⚠ 1", Kræver handling's); the second where the figures come from, counted by source, most first ("4 fra e-conomic · 1 fra Budgetark"); budget left names its formula instead, and its overruns as the over icon, the count and the sum in the bad colour ("▲ 2 over budget · 101.211,06 kr."). The portfolio's Solgt adds, between the two, what its total leaves out, summed exactly over the projects it counts and drawn as the pen, the count and the sum ("✎ 2 31.300,00 kr. ikke medregnet"; one project's sum unknown leaves it unknown: "✎ 2 ikke medregnet"). A drawn note (`ShortNote`) is aria-hidden; the sentence it stands for ("Ikke medregnet: 2 ikke underskrevne ændringer på i alt 31.300,00 kr.") is said to a screen reader and is its tooltip. On a project's page each figure's note is its source; Solgt from the Budgetark first says what it leaves out, where the sheet marks changes unsigned with a figure in Budget PROJEKT (FIN-007): "Ikke medregnet: 1 ikke underskrevet ændring på 34.000,00 kr.", for several "… på i alt …" so the sum can't be read as each one's ("…, beløb ukendt" where one isn't an amount, never 0; the count, "ikke" and its word kept on one line). Without it, Solgt would differ from the sheet's own Indtægter i alt with nothing to say why. Worked out in the reading process (`Plan.unsigned`), shown only to the person, never sent to AI.
- **Missing:** a dash in Tertiary Ink, its reason as the note. A key figure from a Budgetark (Solgt, Omkostningsbudget, and cost and invoiced to date where no e-conomic project stands in) says why it is missing (FIN-011): "Arket skal rettes. Se Ret i Budgetarket" where a cell can't be read or Solgt's lines don't add up to the sheet's total (the panel above says which), "For stort til at regne præcist" past 18 digits, and "Ikke registreret i kilden" only where the sheet has nothing. A cost budget total with an error in a cell is unknown: in Revideret projekt, never Budget PROJEKT standing in for it; in Budget PROJEKT or Budget reg., never the other part alone; as Økonomi reads a line's.
- **Past zero:** the portfolio's budget left, when negative, reads like a project's: the label becomes "Over budget med" with the over icon, label and amount in red, and the amount without a sign.

#### Filter tabs
- **Style:** a toolbar row inside the list panel, under which a hairline runs. Each tab is a ghost button (32px, 8px radius, 13px Ink 3, so all six fit a 1280px window in Danish with two-digit counts): a 15px status icon in its status colour, the word, and a count in the sidebar's 6px chip. The pressed tab is ink, 500, under the glass-blue lens, as the sidebar's language and theme are. Its focus ring is the 2px focus-ink outline 3px inside it, as the scrolling would cut one outside; only its colours ease. Every tab but one is a status; the last, "Til underskrift", is the projects whose Solgt leaves unsigned changes out (the same the key figure's note counts), whatever their status, with a 15px pen over a signature's line in Secondary Ink, as status colours mean only what they say, and as its title "Projekter med ændringer, der ikke er underskrevet". A read short of the Budgetark folder (unreadable, or its reader not started) isn't whole, so it lets go of no filter; a file that took too long, or too many files, can last, so they don't hold a filter back. Tabs with no projects are hidden, and a filter that empties falls back to all and, after a whole read (not one short of e-conomic or Connect), is let go of, also as remembered, so it can't come back by itself. One row at every width, never wrapping (the QA run of 2026-12-08 found it in two rows at 900px). Where the work area is under 760px the tabs draw closer (6px padding, 12.5px, 2px apart), so five fit a 900px window in either language (the QA run of 2026-12-09 found "Mangler data" cut mid-word); where they still don't fit it scrolls, with a 28px fade at the right drawn only while there is more to its right (a fade over a row that fits, or one scrolled to its end, would half-hide its last count), and a tab the keyboard reaches scrolls into view clear of the fade. Under forced colours the pressed tab is outlined 1px in CanvasText inside it.

#### An empty page
- **Style (2026-12-23):** a Panel with, centred, the place's icon at 26px on a 56px disc in the highlight's blue, what is missing in 15px/600 Ink ("Ingen tilbud endnu"), and one line in 13px Tertiary Ink under it (`EmptyPlace`). Where the page's head has the button that starts one, none is repeated; a page made from the Budgetarks has "Tilføj Budgetark". For a role that only looks on, the line says who makes them, and an administrator has "Inviter en kollega" (`EmptyForRole`). A place a role can't open is left out of the menu and Gå til, and by its address says so the same calm way, never in red, and asks the portal nothing.
- **Kom i gang and the first run:** a tile for each step (`StepTiles`), all of it pressed: the next one on ink, a done one with a green tick, one that is someone else's saying whose. Kom i gang has a ring with how many are done.

#### An empty list
- **Style:** read and empty (a first run), the page says what Omnie needs rather than one grey sentence (the QA run of 2026-12-09): "Ingen projekter endnu" (15px/600), under it "Omnie finder jeres projekter to steder. Sæt et af dem op, eller begge." in 13px Tertiary Ink, then a tile each: the Budgetark folder (the folder icon; what it is, or "/sti har ingen Budgetark endnu." once one is chosen) and Omnie Connect (its icon; what it reads, or that it is set up with no projects yet), each saying what it opens ("Vælg mappen" or "Skift mappe", "Sæt Omnie Connect op" or "Åbn Omnie Connect"), that section of Indstillinger. No key figures, no export and no Spørg AI. A list that couldn't be read is not called empty: its banner says why, and under it one calm line with the ring and "Se Kilder".

#### List row
- **Order:** each column head (Nr., Projekt, Solgt, Budget brugt, Faktureret, Status) but Fase, which is filtered by instead, is a button that sorts the list by it, with a 13px chevron: a faint up-and-down mark on the others, a solid arrow in ink on the one in use, and `aria-sort` on its head. A column starts the way it reads best (budget used and amounts largest first, status worst first, number and name A to Z) and turns round when chosen again. Amounts and budget used compare exactly, never as floating point; a missing figure sorts last either way, and ties keep the order of their numbers. The order is kept on this computer, and an export follows it.
- **Header:** the head row sticks to the top of the window while the projects scroll under it, its dividers drawn as shadows so they stick too; a row reached from the keyboard stops below it. Only the sorted column carries `aria-sort`.
- **Width:** a fixed table layout, always exactly the panel's width: Nr. 64px, Solgt and Faktureret 136px each, Budget brugt 27%, Status 160px, and the name the rest, cut with an ellipsis (on one line; on two where the work area is under 820px). Faktureret gives way where the work area is under 970px, Solgt under 770px, so the name keeps 200px or more: a 1280px window shows every column (the QA run of 2026-12-08 found Solgt and Faktureret hidden below 1500px), a 1024px window all but Faktureret, a 900px window neither. Fase (DESK-076) is 120px, between Projekt and Solgt, from where the work area is 1120px or wider (a 1440px window): beside the others there the name still keeps 200px. Narrower, the column gives way and the phase stands under the status badge in the same cell (12px, "Fase: " said to a screen reader only), the Status head's 11px line saying "Fase", so the phase is never gone. A long phase ("Myndighedsbehandling") breaks with a hyphen, or anywhere, rather than leave its cell. When space is short, "spent af budget" and "left" wrap between amounts, a source tag (its own box) goes above its amount, and status words wrap; a tag or an amount never breaks inside itself. Swept at every window width from 900px (the app's minimum) to 1600px, 10px apart, with Ask AI open and closed, in Danish and English, with long names and tagged and untagged amounts of 6, 9 and 12 digits: no cell's content leaves its content box.
- **A hidden sort:** sorted by Solgt or Faktureret where the work area hides that column (the same widths, each column its own), the toolbar says so on a line of its own ("Sorteret efter Faktureret, største først.") with "Sortér efter nummer" beside it.
- **Style:** inside the list's panel, under the filter tabs; a 13.5px table whose head cells are 12.5px/500 Ink 3, parted by vertical hairlines, each money column naming its source on an 11px line under the head ("e-conomic · Budgetark"). Rows are 12px cells (16px at the panel's left edge) parted by hairlines, take Hover on hover, and open the project when clicked anywhere; the name is ink, 500.
- **Cells:** the project number in Tertiary Ink; the name as a row-wide link, cut with an ellipsis and its full name as its title; the phase, 13px Ink 2 ("Ingen fase" in Ink 3 where none is set; nothing until the phases are read, so no phase is ever guessed; a dash, "Faserne kan ikke læses" to a screen reader, where they can't be); optional Sold and Invoiced right-aligned; one budget bar; the status badge (widths under Order and Width below).
- **Phase filter (DESK-076):** in the toolbar, on a line of its own under the tabs (beside them, it pushed the tabs into scrolling at 1280px and 900px), "Fase" in 12.5px Ink 3 and shadcn/ui's Select (32px, on Field): "Alle faser", "Ingen fase", then the ten phases in the lifecycle's order, each with how many projects it holds. It applies with the tab (both narrow the list), is remembered on this computer as the tab is, and is kept even when no project is in the phase chosen: the list then says so ("Intet projekt er i fasen »Garanti«.", "Alle projekter har en fase.") with "Vis alle faser". Where projects are in the phase but the search leaves none, the search's own line says so; where the tab does, "Intet projekt under »På sporet« er i den valgte fase." with "Vis alle faser". Not shown while the phases are being read or can't be. An export of the list as shown names it among what narrowed it ("fasen »Udførelse«", "uden fase").
- **Out-of-place source:** a figure from another source than its column's says so with an inline 10.5px tag ("Budgetark") before the amount.

#### Hvor ender vi?
- **Style:** a panel (`Panel`) directly under the project's key figures, before the project panels: a Title heading "Hvor ender vi?" with a "Prognose" tag beside it (the inline tag, 10.5px/600), then two key figures on the key-figure grid, "Forventet omkostning" ("Hver linjes reviderede budget, plus overskridelsen hidtil", or "Mindst det, e-conomic har bogført til dato" where that sets it) and "Forventet dækningsbidrag" with its dækningsgrad; below zero it reads "Forventet tab" in red with the over icon, as a remainder past zero does.
- **The page's loudest figures:** the two expected figures are 38px/600, the page's largest, as "Hvor ender vi?" answers first; the panels under it (Tilbage af budget, Mangler at fakturere, the original DB) are secondary, their figures 24px like the key figures. How a figure is worked out (the pace line's estimate, the forecast's rule) waits behind one quiet disclosure each, "Sådan regnes det" / "Sådan laves prognosen", 12.5px, the summary in Secondary Ink as every summary is, the text in Tertiary Ink, at most 68ch. Behind them too, since 2026-12-22: what the forecast is measured from, the sheet's cost to date beside e-conomic's (the cost table says it in sight), and the estimate by cost where a stade has said how invoicing stands.
- **Closed in e-conomic:** the tag says "Lukket", the two figures "Endelig omkostning" and "Dækningsbidrag", and the bridge ends at "DB, den endte på", with what was never spent of the lines within their budget as one hollow step up ("Budget, der ikke blev brugt"). Nothing on the panel says expected or forecast.
- **The bridge:** right under the answer, before any figure or verdict: the original DB and the expected one in Fill, 20px bars with the amounts at the right, and between them each step from where the one before ended. A step that lowers the DB is red where the DG fell more than Nøgletal's 2 points, else `series-cost`; one that raises it is hollow. The expected DB's row outlines in dashes what is gone. Whole kroner, rounded along the running total (`wholeKroner`), so what is shown adds up; the figures under it have the øre.
- **It begins at the sale** where the sheet has a Budget SALG that differs from Budget PROJEKT: the DB as sold in Fill, the change orders, what the budget
  changed, then the budget's DB, so the whole way from sale to expected is one picture that adds up (`soldLead`, lib/kalkyle.ts). A step up has a plus.
- **Where nothing moves the DB:** no bridge, so how far the job is, on the bridge's grid (`HowFar`, lib/standing.ts): *Solgt* as one bar in three parts, spent in `series-cost`, still to spend in a tint of it with its edge, DB in Fill; under it *Faktureret* in `series-invoiced` on the same scale, what is still to invoice outlined in dashes. Whole kroner that add up, in the key. Never a page without a picture where the figures for one are known; and what the answer has said isn't said again under it.
- **Key figures that disagree:** once Fra e-conomic is read, a key figure from e-conomic's project card says where the read came to something else, as a note under it: "Bogføringen siger 413.750,50 kr.: se Fra e-conomic" under Omkostning til dato, "Fakturaerne siger …" under Faktureret; to the øre as shown, for the pairing it was read for, and nothing where they agree. In the panel, the invoices beside the card's invoiced total, as the booked cost is.
- **The verdict:** under the bridge, in whole kroner, the expected dækningsbidrag against Budget PROJEKT's, as a status line, 14px/500, tabular figures: the over icon and red for "DB ender 137.478 kr. under det oprindelige budget", the on-track icon and green for "… over det oprindelige budget", ink for "DB ender som i det oprindelige budget"; the words carry it, the colour only repeats them. What it is measured from waits behind "Sådan laves prognosen", or stands under it in 12.5px Tertiary Ink where no bridge is drawn: "Oprindeligt budget (Budget PROJEKT): DB 320.000 kr., DG 17,4 %." ("tab" for a loss, as the key figure says "Forventet tab"; no DG where nothing is sold). No verdict where Budget PROJEKT's DB isn't known; only the original where the expected isn't.
- **Invoicing against progress:** under the verdict, one 13.5px line in ink that names its basis first: "Efter omkostning: ca. 587.794 kr. ikke faktureret (brugt 97 %, faktureret 65 %)." ("… faktureret forud …" when ahead; "Efter omkostning: faktureringen følger arbejdet (…)" within 1 % of the contract), whole percent and whole kroner: what the work is worth, never what may be invoiced. Stade on the same page goes by the percent done set in it and gives its own amount; the basis named on each keeps the two apart (audit C12). Under it, 12.5px Tertiary Ink, how, that Stade can give another figure, and that ("Et skøn: … Det siger ikke, hvad der må faktureres: det afgør aftalen (en betalingsplan, materialer købt tidligt)."). Nothing where the contract, what is invoiced, the cost to date or the expected cost isn't known, or what is invoiced is below nothing or past the contract (changes not yet signed may be billed) (lib/pace.ts).
- **Hvorfor:** under a hairline, a 13px/500 Secondary Ink heading; first, in ink, how far the cost budget is regulated from the original ("Omkostningsbudgettet er reguleret op med 100.000,00 kr. i forhold til det oprindelige"), where it is; then the three lines furthest past their budget, judged as the cost table judges them (its Tilbage below zero): the over icon in red, then "14 Glas: 33.418,95 kr. over, 116,6 % af budgettet" in ink, 13.5px, tabular figures. Each is a button: it scrolls the line's row to the middle of the view and gives it the focus (the 2px focus-blue outline inside the row). More over says "og 4 linjer mere over budget"; lines that can't be read say so in amber with the attention icon ("1 linje kan ikke læses"); "Ingen omkostningslinjer er over budget." only where every line was read and none is over. The row takes the focus only while it has it, so a row clicked with the mouse shows no ring.
- **The rule:** last, a 12.5px Tertiary Ink paragraph, at most 88ch: each cost line ends at its revised budget, or where it stands if already over, and never below what e-conomic has booked to date; revenue the approved one, the contract and signed changes; not counted, costs not yet booked and purchases ordered. Above it, where the sheet's cost to date differs from e-conomic's, both, as the cost table says them. A line or total row that can't be read, or lines short of the sheet's total, make both figures a dash with why, never 0. No Budgetark, no panel.
- **Sections bar:** under the title, a bar of ghost buttons, 28px, 13px Ink 2 (ink on Hover, 7px radius) over a hairline, on the ground colour, sticky at the top of the window while the page scrolls, named as their headings are: Hvor ender vi?, Økonomi, Måned for måned, Tal, Budget, Til underskrift, e-conomic, Betalingsplan, Stade, UE, Tilbud, Timer, Disponeret, Fase, Bemanding, Montører, Datakilder, only those the page has (two at least), in the order the page has them: the money first, then what is set by hand, then who is on the job, then where it comes from (audit Sales 10). Each scrolls its section's heading to just below the bar (or into view, near the page's end) and gives it the focus. On a phone it stays one row and scrolls sideways.

#### Project panels
- **Style:** two panels side by side (budget left; left to invoice), stacked where the work area is under 820px, and the dækningsbidrag across the row beneath them; 20px 22px 22px padding, each with a section title, the amount at 24px/600 in solid ink (red past zero), its formula as a 13px Tertiary Ink note ("Omkostningsbudget − omkostning til dato"), and a large bar with figures to the øre.
- **Dækningsbidrag:** "Dækningsbidrag (DB), oprindeligt budget" (the glossary's terms): Budget PROJEKT's revenue less its cost, both from that one column and added up line by line as the web app adds them: the contract and its signed changes (an unsigned one is undecided, though the sheet's own total counts it) less the cost categories. Never revenue against a revised cost, whose regulations are forecast rather than approved. Worked out exactly in the webview (lib/contribution.ts) and sent nowhere. Under its formula ("Indtægter − omkostninger i Budget PROJEKT") the dækningsgrad, DB as a share of that revenue to one decimal ("Dækningsgrad (DG) 17,4 %", a negative one with U+2212), or why there is none ("ingen, da intet er solgt"). Its bar is the cost out of the revenue. A missing figure makes it a dash with its reason, never 0.
- **Past zero:** the heading changes to the words "Over budget med" (or "Faktureret ud over salget med", or "Underskud, oprindeligt budget") with the over icon, heading and amount in red, and the amount shown without a sign. A negative remainder is never shown under "Tilbage".

#### Fase (DESK-076)
- **What:** where the project is in its lifecycle (the master plan's §3.2: Tilbud, Solgt, Overdragelse, Myndighedsbehandling, Byggetilladelse, Opstart, Udførelse, Aflevering, Afsluttet, Garanti, as `PHASES` in packages/domain names them and the web app's catalogue words them), from the date each took effect. Physical progress, never financial: a phase changes no figure. Kept as `phases.json` beside the settings, readable by the user alone and saved whole or not at all (`phases.rs`), as the budget edits are; never sent to e-conomic, Omnie Connect, an AI or an agent (a test holds that no module but `phases.rs` and the wiring names them). A file that can't be read is said so, on every place and in the panel, and left as it is; no phase is shown, filtered by or set until it can be.
- **Style:** a Panel on a project's page, after the money and what is committed, before Bemanding (audit Sales 10: a form before the money buried the figures): the title "Fase", that it is kept on this computer and sent nowhere, then the phase in ink, 15px/600, with "siden 14. september 2026" in 13px Ink 3 ("Ingen fase" in Ink 2 where none is set). Under it a row: "Ny fase" (shadcn/ui's Select on Field, 240px, "Vælg en fase" until one is chosen), "Fra" (a native date field drawn as `FIELD`, today by default, its `max` today; today is worked out again when the field is used and when a phase is set, so a page left open past midnight moves a date still on its default to the new today) with "I dag eller tidligere" under it in 12px Ink 3, and "Sæt fase" (primary). A refusal is a critical banner under the row, in words ("Vælg en fase.", "Projektet er allerede i fasen »Udførelse«.", "Datoen kan ikke ligge efter i dag.", "Datoen kan ikke ligge før 1990.", "Skriv den dato, fasen trådte i kraft."), the field marked invalid, described by it and focused; nothing is sent. Rust checks it again (one of the ten; a real date from 1990; not after the latest date that is today anywhere on Earth).
- **Chip:** beside the status badge under the page's title, the phase as a quiet chip (the timeline icon, the phase, "Byggetilladelse siden 14. september 2026" as its title; "Byggetilladelse: skift fase" to a screen reader). Pressing it scrolls to the panel and gives Ny fase the focus. None while the phases are read, can't be, or where none is set; there the bar's Fase reaches the panel.
- **After a change:** a live line on Surface 2, as a budget edit's: "Fasen er sat til »Aflevering« fra 1. december 2026." with "Fortryd" (a text link), which takes that change back while the app is open ("Fortrudt: fasen er som før.") and puts the focus on Ny fase. A phase's name is set in quotes wherever a sentence carries it, so any name reads (English: "already in the phase “In execution”"). While a change or its undoing is saved, Sæt fase and Fortryd are both disabled; Fortryd takes away a change by its number, and a number is never given twice (phases.rs keeps the next one), so it can only take the change it was for. A phase dated before the one the project is in goes into the history and the line says so ("»…« er gemt i historikken. Fasen er stadig »Udførelse«, som trådte i kraft senere."). The form is then empty again, today's date in it.
- **History:** behind a disclosure, "Historik (3)", newest first by the date each took effect (of two on one date, the one set last first): "Aflevering fra 1. december 2026" (the current one in ink, 500; the rest Ink 2) and "sat 15. december 2026 kl. 12.00" in 12px Ink 3. None, no disclosure.

#### "Ret i Budgetarket" problem panel
- **Style:** a panel above the key figures on a project page with problems, and one per sheet on Til rettelse (`FixPanel`): a section title, then each problem on its own line with a 16px amber attention icon and the sentence (amounts in kroner, months by name, the cell named: "(celle F42)", once: not where the sentence names it already, "Celler uden et tal …: F42"), then the file name in mono, with "Læs igen" (quiet, the refresh icon; "Læser…" with the ring turning) at its right: the sheets read again once this one is fixed, the one thing to do next. Budget PROJEKT's lines that don't add up to Indtægter i alt or Omkostninger i alt, beyond the import's rounding (half an øre a line, and one more), are one of them ("En total stemmer ikke (indtægter, Budget PROJEKT): 1.000 kr. mod 1.050 kr. (celle B6)"; a total's sentence names the column it was checked in, by its standard name), said first: a row without a label counts in the sheet's total but in none of the lines, so Solgt or the dækningsbidrag is a dash rather than a figure short or over. Figures in a month column still headed "mdr", which the import only warns about but no month counts, are one more line ("Tal i en månedskolonne uden måned …").

#### Fra e-conomic
- **Style:** on a paired project's page, under Økonomi, a panel: the heading "Fra e-conomic" with "Hent fra e-conomic" (the quiet button, the refresh icon; "Henter…" with the ring turning in its place while it reads, "Hent igen" after) at its right, the padlock chip "Gemmes ikke · aldrig til AI" beside the title, and behind its ⓘ what it is ("… læst fra e-conomic, når du beder om det, til i dag."). While the first read runs, the table's place is held by a still skeleton (a caption, three lines, a total) and the panel is `aria-busy`. Read, a plain table: the cost type's number in Tertiary Ink, its name ("Uden omkostningstype" where e-conomic gives none), the amount right-aligned and tabular; the total bold over a Strong Hairline. Under it "Faktureret netto: 650.000,00 kr. på 3 fakturaer." (singular for one; "Intet faktureret endnu."), then "Hentet for 2 min. siden, til 15. december 2026." in Tertiary Ink. A read that fails says why in a critical banner in the panel. Where the connection gives only one half (the invoicing, or the costs by type), the panel is still offered: its intro says which ("… Omnie Connect giver endnu ikke omkostningerne efter omkostningstype."), and only that half shows, with no empty table. Once read, the intro follows what came back, so it never promises a half that isn't there; the screen reader's line says a half that isn't given.
- **When:** only when the person asks (ADR-0002), and only where the project is paired and its connection grants at least one of the reads (project-cost-totals, project-invoiced); with neither there is no panel, rather than a button that can only fail.

- **What the costs are:** the table's caption says so, above it in 13px/500 Secondary Ink: "Bogført på projektet efter omkostningstype", and its total row "Bogført i alt". They are the cost booked on the project, not the project card's figure: e-conomic's card doesn't always count everything booked. So under the table, where the project's cost to date is e-conomic's card, one line sets them side by side, with when the card was read (with the project list, often before the booked cost): "Det samme som e-conomics projektkort (hentet for 4 min. siden)." to the øre as each is shown, or "e-conomics projektkort (hentet for 4 min. siden) siger 1.610.450,50 kr., 1.098.700,00 kr. mere end det bogførte." (or "mindre"), and under that, muted, why they can differ ("Projektkortet tæller ikke altid alt det bogførte på projektet med, og det kan være hentet, før det seneste blev bogført. Tallene ovenfor er bogføringen."). Nothing is compared with a cost to date from the Budgetark, or one whose read time isn't known.

#### Betalingsplan
- **Style:** on a project's page, after Fra e-conomic, a Panel only where the project's workbook has a Faktureringsskema: its PanelHead the title "Betalingsplan" with the inline tag "Faktureringsskema" (its source, as every figure in it), and "Raterne og tillæggene, som arbejdsbogens Faktureringsskema har dem, ekskl. moms." Then four figures, 13px Ink 2 labels over 20px/600 tabular amounts (not the ink gradient: these are the panel's, not the page's key figures): Kontraktsum, "Aftalt i alt (kontrakt + tillæg)" (the rows' total), Faktureret, and Mangler at fakturere with "Aftalt i alt − faktureret" under it in 12.5px Ink 3, so it is never read against the contract alone; two columns under a 760px work area.
- **Næste rate:** one 13.5px line, "Næste rate: Betaling efter montage af altaner og døre · 644.000,00 kr.": the first instalment not invoiced whose amount is more than 0 (never a 0, a blank or a deduction) (one that can't be read counts, its amount a "?"); change orders aren't instalments. "Alle rater med et beløb er faktureret." where none is left.
- **On the Betaling tab** (`quiet`; Alt has the whole of it): one plan is shown. `RateTrack` (`views/rate-track.tsx`): what is left to invoice at 30px/600 with the share invoiced at the right, then a 32px bar of the plan's instalments, each as wide as its amount, 3px apart: invoiced filled, to come open, overdue red, as Rater has them. The bar is hidden from a screen reader; the list under it says each. Where Omnie has the plan, the Budgetark's is a 52px line, "Faktureringsskema i Excel" with a chip, Stemmer or Afviger, that opens; Afviger is open from the first. The Resultat tab likewise keeps the answer, the bridge and the three bars, and puts the figures behind "Tallene bag", except where e-conomic isn't read, which is said where it is seen.
- **Rows:** under 13px/500 Ink 2 headings, "Rater" then "Tillæg og ekstraarbejde", one grid with each row a subgrid of it (label, amount, state), so amounts and states line up down the list, kept to 980px; hairlines between rows; under a 620px work area the state goes under the label. The state is a status: "Faktureret 02.03.2026 · nr. 1043" in green with the circle-check (with the amount invoiced too where it isn't the row's own), "Ikke faktureret" in Ink 2 with a clock, "Intet at fakturere" in Ink 3 for a 0 row. Then "I alt", bold, over a strong hairline.
- **Faktureret: arket mod e-conomic (DESK-075):** after Næste rate, under a 13px/500 Ink 2 heading, three figures in a row (one column under a 620px work area): 12.5px Ink 2 labels over 15px/600 tabular amounts, each with a 12.5px Ink 3 note. "Faktureret ifølge arket" (the panel's Faktureret, "Faktureringsskema, ekskl. moms"); "Faktureret i e-conomic", from the last read of Fra e-conomic ("Netto ekskl. moms, fakturaer − kreditnotaer"), else the project card ("Ekskl. moms, e-conomics projektkort"), with "Hentet 4 min. siden" on a line of its own; and "Forskel", without a sign as a remainder past zero is shown, its note "Arket siger mere" or "e-conomic siger mere" ("Arket − e-conomic" where the same or not compared; the export's difference is signed, the sheet less e-conomic). Under them, a live line: the same to the øre, "Stemmer med e-conomic" in green with the circle-check; otherwise, in amber with the attention icon, which says more and by how much ("Arket siger 125.000,00 kr. mere faktureret end e-conomic." or "e-conomic siger 154.000,00 kr. mere faktureret end arket."), and under it in Ink 2 what to look at on both sides, never which is right. Where the figure is the card's and differs, and the connection gives the invoices, one line more suggests Hent fra e-conomic for the net invoiced. A read of the invoices older than the list's read is never compared as if current: the card's figure is used, labelled as the card's, and a line in Ink 2 says the card was read after the invoices and to read again. Not compared (e-conomic not connected, e-conomic set up but not readable now ("Kilder siger hvorfor"), the project not paired, e-conomic not read, nothing invoiced recorded in e-conomic, another currency, the sheet's invoiced total not a figure, or invoiced rows without an amount): each figure not known a dash ("ikke kendt" to a screen reader) with its reason as its note, the difference a dash, and "Ikke sammenlignet med e-conomic." in Ink 2; never a 0. Both figures are excl. VAT and in kroner (lib/payment-plan.ts says how the code makes sure). The project's export carries it under the Betalingsplan's totals: "Faktureret i e-conomic", to the øre as compared, with where and when it was read, and "Forskel (arket − e-conomic)" with what the page says, or empty cells and why.
- **Under a hairline (PANEL_FOOT):** where the sheet's own "Faktureret:" or total says something else than its rows add up to, one line says both; a stated total on a row above the first change order is the instalments' subtotal and isn't compared, one under them that leaves them out is the sheet's error and is. Where the workbook has another sheet with the name, it is named as not read. Text where "Faktureret:" or "Ej Faktureret:" has its figure ("ca. 110.000") is unknown, never passed over, and named: "Kan ikke læses som tal: celle C21." The sheet's notes wait behind a quiet disclosure, "Arkets noter (3)". Last, "Fra arket Faktureringsskema i 036 - Strandvejen 12.xlsx."
- **A sheet that can't be read:** the panel's head and an amber banner saying why ("… kan ikke læses: kolonnen Nr. mangler.", or for amounts no row names, "der er beløb …, men ingen række har en tekst til venstre for dem."), no rows, never a plan of nothing.
- **Privacy:** the sheet's header block (the customer's name, e-mail, phone, CVR) is never read (omnie_files::template). A text that still looks like contact details is held back, and with it every text of its row, in any column (left of the labels, the invoice's date and number columns included): its label, notes, invoice number and other text; its amounts stay. Privacy first: a text is held unless it can't be a phone, CPR, bank account, address or e-mail. Held: an e-mail address however written ("＠", "(at)", "{at}", "(a)", "(snabel-a)", "jens at firma dk", "at … dot/punktum dk", "jens at firma", "jens#firma.dk", a domain or a mail host's name anywhere, "Mail jens.hansen"); eight digits in groups of two or more however separated — any spaces, tabs or line breaks, dashes of any kind, dots, slashes, brackets, and colons, semicolons, bars and commas between groups of two or more, up to three of them in a row ("22 - 33 - 44 - 55", "Ring (22) 33 44 55") — with "+45", "0045" or "00" and a country code too; ten digits in one block, six and four however separated, a date followed by four digits ("01.02.2003 1234", "1/2/2003 1234"), a bank's four and an account's seven to ten, "konto"; a street and house number ("Kongevejen 12/3", "Kongevejen12"; a street's ending as a word of its own, a capitalised place's ending such as "Bakken", "Engen", "Kløvermarken", "Ved/Over/Bag" and a capitalised name), "Postboks", "postnr", a postcode with any capitalised word after it but a measure's or direction's, a postcode after "i" or "bor" or cut off after a comma, "Kbh", "Kgs"; a contact word as a whole word or glued to a name, "Att", "Ejer", "Mobil:", "c/o", "Hr."/"Fru" before a name, "Kære"/"Mvh"/"v/" before a capitalised name. Shown: up to seven digits, or nine; eight starting 0 or 1 after a reference word ("Ordre 12345678": no Danish number starts so); 2-3-3 thousands starting with 1 with an amount's cue ("Kontraktsum 12.500.000": no Danish number, CPR or account); a year from 1990 to 2035, a dash and four starting 0 ("Sag 2026-0042"); week numbers after "uge", the year last; dates and times of day with a colon ("07:30-15:30", where every colon joins an hour and its minutes); a one- or two-digit label number before a true thousands amount ("Rate 2 1.250.000"); words ("Betaling v/ aflevering"). Kept held, though they may be work: eight-digit amounts in a phone's shape starting with 2 to 9, "Tilbud 2026-1234", "Ordre 1234567890", "Vej 12", "Tillæg 2 - 1.250.000", times with dots ("07.30-15.30"), "KundeService" and capitals glued to a contact word ("BYGHERREMØDE"). The reviews' probe corpus is locked in a test, each text held or shown. What it can't see: a bare name with nothing else beside it is shown on the page and in the export (never sent to an AI, whose context carries none of these sheets' texts). The invoice's date is kept only where it is a date. The foot says how many: "1 tekst er holdt tilbage, fordi den lignede kontaktoplysninger."; a row whose label is held back reads "(holdt tilbage)", and so does a sheet's name that looks so, in "Fra arket …" and the export. Shown to the person and exported only; the AI context is built field by field and never carries it.
- **The list:** no Næste rate column or filter. The list's columns are figures with their sources, checked to fit from 900 to 1600px (list-sweep2); a milestone's name is text that would crowd them, and what is left to invoice is already there as Mangler at fakturere. A project's page and its export carry the plan.

#### Timer
- **Style:** after Betalingsplan, a Panel only where the workbook has a Timeregistrering: the title "Timer" with the tag "Timeregistrering", a line saying what it is, then four figures as Betalingsplan's (two columns under a 700px work area): Budgetterede timer, Produceret, Forbrugt, Afvigelse, in hours to the tenth ("76,7 t", half away from zero, worked exactly from the sheet's six-place decimals).
- **Not filled in yet:** a figure nobody has filled in says "Ikke udfyldt endnu" in Ink 3 at 14px, never 0; the deviation says it too until produced or used is filled in. The rule (omnie_files::template::hours): a block of hand-filled figures (produced, used, deviation and completion realised; Øko's site manager, waiting and weather; the weekly table; and the budget, the completion budget and the fitters each on their own) that is all 0 or blank is not filled in; once one figure of a block is, a 0 beside it is a real 0.
- **Lines under them,** 13.5px, each only where it has something to say: in amber with the attention icon, "Afsnittene giver 76,7 t i alt, men arket siger 80,0 t. Kontrollér arket." where the sections' I alt and Samlet timetal budget differ to the tenth; "Færdiggørelse: Budget 50 % · realiseret 52 %"; "Byggeleder 6,0 t · Ventetid 0,0 t · Vejrlig 0,0 t"; "Denne uge: 12,5 t produceret, 10,0 t forbrugt. Montører i denne uge: 2."; and in amber with the attention icon, "Timetallet afviger −2,3 t fra tilbudskalkulationen. Kontrollér arket." where the sheet's own check isn't 0.
- **By section:** behind a quiet disclosure, "Timebudget fordelt på afsnit", a compact table kept to 720px: each section's heading row (500, its hours), its tasks with hours indented 18px in Ink 2, a task's own warning from the sheet under its name in amber with the attention icon, and "I alt" bold over a strong hairline. Only tasks with hours other than 0; a section with none isn't listed. A label or warning that looks like contact details is held back, the row reading "(holdt tilbage)", and the foot counts them. Text where a total's figure belongs ("ca. 40") is a "?", and the foot names its cell: "Kan ikke læses som tal: celle D18."; never "Ikke udfyldt endnu". Totals are found by their whole label, and only from where the totals block starts, so a task named "Ventetid på kran" stays a task.

#### Breadcrumb
- **Style:** a quiet path before the title, 13px (on a phone the back arrow alone): the parent ("Projekter") as an Ink 3 button, 500, that turns ink on hover, the 14px forward chevron in Ink 3, and the current page ("039 Amagerbrogade 140") in Ink 2, cut with an ellipsis.


#### A project's documents

First on Filer. A line each: its kind as a drawn mark on the project's colour, its name, which opens it, and under it the kind, the weight (not on a
phone) and who added it when. "Holdet ser den" is the one mark, a filled chip, "Hold" on a phone. The rest is behind the three dots. Files given wait in a
grey field over the list, each with its name, kind and a switch for the crew, and one press keeps them. Over six documents of more than one kind, the kinds
are a row of filters. On a fitter's page they come under the hours, by project, with neither who added them nor anything to change.

### I dag

The first place in the menu, where the organization's records can be had: what needs the person now, from every module,
only what their role may do. Three tiles say what acting is worth: what can be invoiced, in ink, how many wait to be approved, with
a dot in each one's project's colour, and how many to follow up; each leads to its panel. They count down as things are done,
and a screen reader is told in a sentence ("592 t kr. kan faktureres, og 5 fakturaer venter på dig"). Then up to three panels, each left out when empty: **Fakturér** (instalments
whose day has come, the largest first, then the coming week's; the line asks for the invoice's number), **Godkend**
(subcontractors' invoices, one press each, the arrow to Underentreprenører for the rest), **Følg op** (a stade not
written, hours not approved, a job sold without a payment plan; each with the way there). A line: what and whose, 14px/500,
its details in 13px Ink 3 with lateness in its status colour and icon; the amount, 16px/600; its action, in a column of its
own, under them where the work area is under 760px. Omnie opens here the first time each day, and where it was left later the same day; a new organization on Projekter, where
Kom i gang is (lib/start-place.ts). With nothing to do: the good mark and "Alt er sendt, besluttet og
skrevet."

Under 900px one list shows at a time, in the same place under the tiles: the tile pressed is in ink, the first that has
something from the start, and since the tile says the list's name its heading is there for a screen reader alone. What is
done keeps its line, so a list never empties, and is never swapped, under the thumb. A line there says its project by number
and colour. At every width a line's words keep to one line each, cut with an ellipsis and whole in its tip; what a flaw means is read
where it is decided.

### Every other view

Redrawn on the new system (DESK-060): Tidslinje, Bemanding (its dialogs too), Til rettelse's page, and on a project's
page Til underskrift, Økonomi and the Bemanding panel, the Spørg AI drawer, Gå til and the pieces every view shares (the
status badge, an amount, the budget bar, the export button). Written in Tailwind on the tokens, with the panels, page
head (`PageHead`: the title, its summary line, its actions), quiet buttons, fields and dialog look of
`components/panel.tsx` and `components/page.tsx`; behaviour, words, figures and keys as they were. Ink, Ink 2 and Ink 3
are Primary, Secondary and Tertiary Ink below; Surface 2 is Raised Surface.

#### Status badge
- **Style:** a 16px drawn icon and the status word, 13px/500, 7px gap, no fill or border, never wrapping (until the 600px work area). Over budget (warning triangle, red), Kræver handling (circle-exclamation, amber), På sporet (circle-check, green); e-conomic ikke læst, Intet Budgetark, Ikke i e-conomic, Lukket in Secondary Ink with their own icons. A needs-attention badge in the list carries the first Budgetark problem as its hover title.

#### Budget bar
- **Style:** a 6px greyscale track (8px on a project's page), the spent share in Bar Fill. Past the budget, the bar becomes the spent total: the budget fills its share and the overrun the rest in red.
- **Figures:** under the bar, "1.610.451 af 1.520.000" at the left (spent in ink, weight 500) and "90.451 over" in red or "830.000 tilbage" at the right. The bar is drawing only; the exact figures are always written.
- **Motion:** the fill and overrun scale in from the left over 520ms on `cubic-bezier(0.16, 1, 0.3, 1)`, once, when figures arrive, only under `prefers-reduced-motion: no-preference`.

#### Til underskrift
- **Style:** a Panel under the project panels, above Økonomi, only where the Budgetark marks changes unsigned, its head a PanelHead: the section title and a 13px Tertiary Ink line saying what they are ("Ændringer, arket markerer som ikke underskrevet. Solgt medregner dem ikke, før de er underskrevet."), then each change on a line of its own: a 16px pen in Secondary Ink (not a status colour), its label as the sheet writes it (wrapping, cut at 80 characters), its figure in Budget PROJEKT to the øre at the right, and its cell ("celle B5") in Tertiary Ink. One grid with a subgrid per line, so amounts and cells line up down the list whatever their width.
- **When:** wherever the sheet names unsigned changes, even where Solgt itself is unknown (the note under it and the list's tab need a known Solgt; a signature is still to be got). The list keeps to 860px, so a label and its figure stay one line to the eye on a wide window.
- **Figures:** a figure that isn't an amount is a "?" with "Cellen i arket er ikke et tal" as its title and screen-reader text, never 0. The first 20 are named; more says "… og 3 flere i arket."
- **Privacy:** read by the reading process (`Plan.unsigned.changes`), shown to the person only; the AI context is built field by field and never carries them, and the disclosure test holds a named change to show it.

#### Kalkyle
- **What:** the project as the Budgetark sets it out, column by column, in the sheet's order (the owner, 2026-12-25): Salgskalkyle, Projektkalkyle, Korrektion, Revideret projektkalkyle, Realiseret, then Rest and Forbrug. Income over costs, the sheet's own groups, then Omkostninger i alt, DB and DG. `lib/kalkyle.ts` works it out, exactly; the first three columns always add up, and the totals are the page's own key figures. Under each heading stands where the column is from: Excel, e-conomic, Omnie, the calculation or the offer.
- **The picture is the heading:** over each column a bar of its costs and DB with its DG on top, over Korrektion an arrow with its amount. The same bars, alone, are the overview's Kalkyle tile.
- **Colour:** Realiseret stands on a tint of its own. Red is only past the revised budget, or a DB under 0; a correction is never red or green.
- **Editing:** Korrektion and Revideret are cells: pressed, a field in place; Enter saves and goes a line down, with Shift up, Escape leaves it, and emptied it is the sheet's own again. A refusal is said beside the cell. Kept as the budget edits below are, never written to the sheet. On Alt a change is said in the table it was made in, once.
- **Realiseret:** e-conomic's cost types, read as the part is opened (ADR-0002: pressed for, never on a schedule, and not kept), each on the line with its number; wages on the sheet's one line for its own labour. A type on no line is listed over the total and put on one with a choice, remembered on this computer by the types' numbers alone. A switch shows the sheet's own Til dato.
- **A narrow page:** under 880px Forbrug gives way; on a phone each line is its name, Realiseret and the revised budget with a bar, and pressed it opens all five.
- **None:** no sheet and no budget in Omnie: "Tilføj Excel" and "Lav budget".

#### Hent nyeste
- **Where:** last in the head of every page with figures, a white pill as high as the bar's other buttons (`FreshButton`, components/fresh.tsx); its sign alone on a phone, and beside a project's name in a window under 1100px.
- **What it says:** while it reads, that it does; then for six seconds how many projects changed (their names as its title) or "Intet ændret". Its title says how long ago the figures were read.

#### Økonomi: costs by type
- **Style:** a Panel under the project panels, titled as every panel (15px/600), with, at its right, how many lines are over budget (red, with the over icon), how many can't be read (amber, with the attention icon), or "Ingen linjer er over budget" in Tertiary Ink. A compact table (9px row padding): the sheet's line number in a narrow column of its own (Tertiary Ink, right-aligned), so every name starts at one edge; the cost type, whole (the QA run of 2026-12-09 found a long one cut while the figures had room), wrapping where the column is narrow (a name of slashes too), its full name as its title; Budget, Brugt and Tilbage right-aligned in whole kroner; and Forbrug as a thin bar with the whole percent beside it.
- **Blocks:** lines the sheet adds up under its own subtotal sit under a bold heading row carrying the block's name and sum, indented 30px; a block of one line is just the line. A Strong Hairline separates blocks and the bold "I alt" row.
- **Past the budget:** the line's name carries the 14px over icon after its last word, held to it so it never floats off a wrapped name (with "Over budget" for screen readers), and Tilbage says "30.720 over" in red. Lines with no amounts are hidden behind "Vis N linjer uden beløb".
- **A figure there isn't:** a mark in Tertiary Ink with its reason as title and screen-reader text, never 0: a dash (–) for "Tom i arket", a blank cell, and a "?", as the chart marks it, for a figure that can't be read: "Cellen i arket er ikke et tal" for a cell holding #REF! or text, and "For stort til at regne præcist" past 18 digits. A sum resting on an unknown is unknown too, and says "Bygger på en celle i arket, der ikke er et tal"; an error in a row merged into a line, or in a row among the lines that is none of them, counts.
- **Narrow (820px work area):** names wrap as they need; the Forbrug bar gives way and its percent stays; the table scrolls inside its panel rather than widen the page.
- **Under it:** where the figures come from ("Fra Budgetarket …"), and, when the list's cost to date is e-conomic's and the sheet's own differs, both amounts in one sentence that ends on a word, not on "kr.".

#### Økonomi: budget edits ("Justeret i Omnie")
- **What:** a cost line's revised budget set in Omnie, so a forecast can be brought up to date without opening Excel. It is the amount, an optional note (at most 200 characters) and when it was set; never written to the Budgetark, which Omnie only reads. Signed in, it is the whole office's (ADR-0010 amendment 8, `lib/shared-kept.ts`): one record per project, changed by those who write the orders; others have no Justér. Not signed in, and in the desktop app, it is kept as `budget-edits.json` beside the settings, readable by the user alone and saved whole or not at all (`budget_edits.rs`). It never goes to e-conomic, Omnie Connect, an AI or an agent: the AI and MCP read the Budgetarks' own figures in Rust, a test holds that no module but `budget_edits.rs` and the wiring names the edits, and Spørg AI says so where the figures asked about carry one ("Budgetjusteringer i Omnie sendes ikke med: AI ser Budgetarkenes egne tal.").
- **Editing:** the cost table has a last column whose header is named for a screen reader only ("Justér"); each line whose own budget is a figure or a blank cell, and whose number and name are the sheet's only, has a ghost "Justér" button there (28px, 13px Ink 2; its name "Justér budgettet for 14 Glas"; 4px sides where the work area is under 820px, so the table still fits a 900px window). It opens the editor as a row under the line, on Surface 2: "Justér budgettet for 14 Glas", that it counts for the whole office (or, on one computer, is kept there only) and the Budgetark's own figure isn't changed, then "Revideret budget (kr.)" (a field drawn as `FIELD`, right-aligned, tabular, focused and selected on opening) with "Fx 1.234,50" under it, and "Note (valgfri)". Gem (primary), Annullér (quiet), and, on an edited line, "Fjern justering" (quiet, asked first in the Confirm dialog). Escape cancels; the focus goes back to the line's Justér button whichever way it closes. The editor is as wide as the panel shows (at most 760px) and held at its left edge, so it stays whole when the table scrolls sideways.
- **Amounts:** typed the language's way: "1.234,50" in Danish ("1 234,50" and a trailing "kr." too), "1,234.50" in English; thousands separators must group by threes, or it isn't an amount (a Danish "1.5" is neither 1½ nor 15). Zero or more, at most two decimals and 12 whole digits, parsed exactly (BigInt) and sent to Rust as an exact decimal, which checks it again. A refusal is a critical banner under the fields, in words ("Det er ikke et beløb. Skriv det som 1.234,50.", "Et budget kan ikke være under 0 kr.", "Højst to decimaler (øre)."), the field marked invalid and described by it; nothing is sent. A budget below zero is refused: the model's amounts are signed and a Budgetark may hold a credit line, but a credit belongs in the sheet.
- **Showing it:** an edited figure carries the "Justeret i Omnie" tag (`TAG`, Ink 3: a source, never a status colour) before it and the Budgetark's own figure under it in 12px Ink 3 ("Budgetark 201.628"); where the work area is under 820px the tag stands over the figure, and the tag and "Budgetark 201.628" wrap to about 6em, so an edited table still fits its panel at 900px. The same on its block's sum and on I alt, which move with it. Under the line's name: "Justeret 15. december 2026 kl. 11.00 · its note". The key figure Omkostningsbudget names "Justeret i Omnie" as its source and "Budgetark 1.520.000,00 kr." under it; Tilbage af budget, the status, Hvor ender vi?, the lines over budget and Penge pr. uge all follow the edit (lib/adjust.ts applies the edits once, to the portfolio every place shows). Hvorfor says how far the edits move the budget ("Justeret i Omnie: budgettet er 48.372,00 kr. højere end Budgetarkets"), apart from the sheet's own regulation. In the list, under the budget bar: the tag, then "1.694.812 · Budgetark 1.520.000"; the list's Tilbage af budget adds the edits in and says on how many projects. Penge pr. uge says "Med budgetjusteringerne i Omnie." where a project it places has one.
- **Undo:** under the panel's head, a live region says what the last change did ("Budgettet for 14 Glas er justeret.") with "Fortryd", which puts the line back as it was (its edit before, or none) for as long as the app is open; then "Fortrudt: 14 Glas er som før.", and the focus goes to the line's button. Until something is changed here, the office's has a quiet line there instead: "Sidst justeret 15. december 2026 af Line Brandt" (12px Ink 3). Where a colleague has changed the line since it was opened or changed here, Gem, Fjern justering and Fortryd say so and write nothing over it.
- **The sheet changed since:** each edit keeps the Budgetark's own figure it was made against. Where that figure has changed, the line says "Budgetarket er ændret siden justeringen" in Warning with its icon, the editor says what the sheet said then and now, and offers "Behold justering" (kept against the sheet as it is now, keeping the time it was made) beside Fjern justering; the edit is used until the person decides. An edit whose line is gone from the sheet, is there twice, or no longer holds a figure is kept but not used, and listed in a warning banner over the table ("Budgetarket er ændret siden disse justeringer") with why, and Fjern justering, asked first. A line the Plan doesn't carry (past the 100 it holds, or every line of a sheet with too much text to list them) is never called gone: "kan ikke vises, arket er for stort til at vise linjerne", not used, and the totals stay the Budgetark's own; on a sheet whose lines are left out, the banner stands in the panel that says so.
- **Which project:** each edit keeps the project's name and Budgetark file with its number (cleaned as plans.rs cleans a name, so a file named with a mark that reorders text is kept, not refused). Where the project with the number has another name now (another project took the number, or it was renamed), the edit is not used at all until the person keeps it: the line, its sums, the key figures, the status, Hvor ender vi?, the list and the export stay the Budgetark's own. The banner over the table says whom it was made for and who has the number now, with "Behold justering" (kept for the project as named now, against the line's figure now, keeping the time it was made) and Fjern justering; where its line is gone, there twice, not a figure or not shown, it says that instead ("…, og linjen findes ikke i dets Budgetark. Den bruges ikke.") and offers only Fjern justering; the list, under the budget bar in Warning with its icon, and the key figure Omkostningsbudget say "Justeringer lavet for 036 Gammel Kongevej 1 bruges ikke: nummeret hører nu til et andet projekt". Edits for a number no Budgetark in the list has now are listed in Indstillinger → Budgetark, "Justeringer for projekter, der ikke findes nu", by project with their lines. Only where every file's number is known (as plans.rs's `loaded`: no file that couldn't be read, timed out or wasn't reached, and a folder set) is a project said to be gone ("Ikke i mappen nu, eller lagt til side, fordi en anden fil har samme nummer.") and offered "Fjern justeringerne", asked first; otherwise it says the project's own file, or not every Budgetark, can't be read now, and nothing is offered.
- **Can't be read:** a file of edits that can't be read is said in a warning banner on every place; the sheets' own figures are shown, nothing can be edited, and the file is left as it is. Opening a project's cost table reads it again.
- **Export:** where a line is edited, a project's Excel and CSV export have "Budget i Budgetark" (the sheet's own, for every line and I alt) and "Justeret i Omnie" ("Justeret i Omnie 2026-12-15 11:00: note") after the columns there always are, and notes under the table for a sheet changed since and edits not used. The list's export names an edited cost budget's source "Justeret i Omnie" and, where any project has one, ends with "Omkostningsbudget i Budgetark".

#### Økonomi: month by month
- **Style:** a Panel titled as every panel, with its key (`ChartKey`: two 10px swatches in the series colours), a one-line readout, and the chart: per month two bars up to 12px wide with a 2px gap (a 24px bar's room, as Ind og ud's and Hvor er pengene's), rounded 3px at the data end, from a solid Strong Hairline zero line, with solid Hairline lines at round amounts labelled compactly ("250 t") in Tertiary Ink. Under each month its short name, and the year under the first month and each January (where the chart is narrow, a year runs on into the empty label beside it rather than be cut); this month in ink and bold. "Før opstart" is the first column ("Før" on the axis) when the sheet has it. The readout draws its amounts as the other charts do, without "kr." and with øre only where there are any ("Omkostninger 592.923,74 · Faktureret 875.000"); a screen reader hears them in kroner and øre.
- **One month axis everywhere:** Tidslinje's axis, this chart and the SVG charts (Ind og ud, Hvor er pengene, Udført og faktureret) write a month the same way ("dec", the year on a line under it where it starts and changes) and thin their labels by one rule (lib/timeline.ts `spaced`: this month first, then where a year starts, then from the left). On Nøgletal the three month charts are laid on one span, from the earliest month any of them has to the latest (at most 24, the newest kept), with the same plot edges (64px in, 8px from the right), so a month sits in the same place in each and is labelled alike (the audit of 2026-12-20, Charts 8). Hvor er pengene opens on its newest month that every project has reached, not on an empty month after it. A month some projects haven't reached yet (a project done at 100 % isn't waited for) is drawn faded (40 %, 45 % in dark; GrayText in forced colours), with a faded swatch in the key, "Ikke alle projekter nået endnu", and its readout and table row say how many it counts: "1 af 3 projekter" (the audit of 2026-12-20, Money 8).
- **Reading it:** hovering or focusing a month washes its column and fills the readout: the month, its costs and invoicing, and both running totals. With nothing pointed at, the readout shows the last month with figures. The readout (`Readout`, shared by every month chart) is as tall as its tallest month: each month's figures are laid unseen in the same place, so the chart under it doesn't move as the month changes, also where the lines wrap on a phone, and a resting mouse doesn't take the month back from the keys (the audit of 2026-12-20, Charts 7). The chart is one tab stop; the arrow keys, Home and End move between months, each with a spoken label (the readout itself is not announced twice); a focused month's 2px focus-ink ring is drawn inside it (an outline under forced colours). "Vis som tabel" swaps the chart for the same figures as a table.
- **To date:** on a project's page, "Måned | I alt" (the sidebar's segmented control, `Segmented`; "Visning" to a screen reader) beside "Vis som tabel" turns the bars into the running totals: costs and invoicing as two 2px lines, round-joined, each month's point at its column's middle, up to the last month reached and broken where a total can't be read; the budget and the sold price as dashed lines (1.5px, 6 on 4 off, Ink 2, under the data) across the plot, with "Budget 1.520.000" and "Solgt 1.884.000" at their left end, where running totals are still low (a name within a line's height of the other's, or of the top, goes under its line). The axis reaches both. The shown month has a 4.5px point on each line, ringed in Surface; its readout gives "Omkostninger i alt til da" and "Faktureret i alt til da" with how far each has come ("102 % af budget", "90 % af solgt"); a month not reached says "Intet registreret endnu". The columns, keys and spoken labels are the same as per month; the list is named "Omkostninger og fakturering i alt til da, mod budget og solgt". A table has no view to choose, and the months of all projects added up, which have no budget of their own, are per month only (the audit of 2026-12-20, Charts 19).
- **Not yet reached:** months after both the last one that records anything and this month show no running totals ("Intet registreret endnu"), in the readout and the table. A month of zeros records nothing, but once it has come, its running total shows.
- **Can't be read:** a month whose cost or invoicing cell holds an error shows, in that series' place, a dashed amber box with a "?" on the zero line, never an empty slot.
- **Under it:** when the months add up to something else than the cost lines, both totals in one sentence ("Omkostninger i alt: … ifølge månederne, … ifølge linjerne.").

#### Tidslinje
- **Style:** a place in the sidebar under Overblik, its head a PageHead. One Panel: a key (`ChartKey`) ("Arkets måneder", "Måned med tal"), a header of months (short name; the year under the first month and each January; this month in ink and bold; past 18 months only every third month, each January and this month are named; and where a month is narrower than a label needs, 34px for month names and 44px for years, thinned further so no two names come closer than that, this month kept first, then each January's year anchored on the first kept month of its year when January itself was suppressed, `spaced` in lib/timeline.ts), and a row per project, earliest start first. Its months are the shown rows', this month, and the summed months' below (a Før opstart counts in the month before a sheet's first), so the two axes cover the same months; on a phone, where the timeline scrolls, the summed months are only those up to now.
- **Row:** a full-width button, 42px high or more, with a hairline under it: the status icon in its status colour (never the bar's), the number in Tertiary Ink and the name on two lines at most, whole on a phone too, and under them, where one is set and read, the project's phase in Tertiary Ink at 12px, cut to its line (it never takes the name's room; none set, nothing there), then the project's track. The track is 14px, in the project's colour, the one it has on Bemanding. The sheet's months are a span in a 14 % tint of it, outlined 1px in it; each month with figures (an amount other than zero, or a cell that can't be read) is a solid block with a 2px gap between months, so the two differ in shape as well as shade. The key shows the two in grey: they mean the same in every colour. One 1px Secondary Ink line runs down all rows at this month. A focused row's ring is drawn inside the row and inside the pinned name cell.
- **Reading it:** the row's spoken label and title give its months, how many of the sheet's month columns have figures, the last month with figures, its status; where a phase is set and the phases are read, the phase follows the project at the label's start ("036 Strandvejen 12 Udførelse: …"), as it is seen, so the words seen begin the name (WCAG 2.5.3); Enter or a click opens the project, whose breadcrumb then leads back to Tidslinje. "Kun i gang" (the quiet toggle, its count in the sidebar's chip) keeps the projects whose months include this month and that aren't closed; with none, it says so without a header.
- **Narrow:** the names stay pinned at the left while the months scroll under them, and the months open with this month two thirds across the months in sight, right of the names (the review of 2026-12-21 found it a fifth across on a phone: two thirds of the whole scroll area, under the names).
- **Under it:** how many Budgetarks have months without a year, how many have no month columns, how many hold too much text to lay out, how many have month columns that can't be placed (out of order, a month twice, or a heading that isn't a month; "se Ret") and aren't drawn, and how many projects have no Budgetark (singular forms for one), and where the months come from. With nothing to lay out, the page says which of these it is; only with no Budgetark at all does it point to the folder.
- **All projects, month by month:** under the timeline, a section of the page (its heading an h2, naming the table too) holding the month panel of a project's page (chart, readout, table) for the projects the timeline shows, added up: costs and invoicing per month, every month from the first to the last. Each project's Før opstart is counted in the month before its own first month, as the web app dates it, and a note says so when any is. Sums are exact (BigInt over 10⁻¹² units); a month in which any project's cell can't be read is "?", resting on a bad cell, never short, and a note names the projects holding such a cell (up to five, then "2 flere"). A month with nothing reads "Intet registreret i måneden", not a blank cell. A sheet with more months than a Plan carries, or with figures in a month column still headed "mdr" (in no month), is left out and said with that reason; a sheet the timeline leaves out isn't in it either. "Kun i gang" applies to it too. Its chart runs over the timeline's months (blank before its first, its running totals carried after its last; the table and the export keep its own months) and, where the timeline's months fit without scrolling, starts its plot under them (260px in, 190px under an 820px work area), so each month's bars sit under that month's column (the QA run of 2026-12-09 found the two axes starting on different months). Its labels, as every month chart's, are thinned to the room a column has and run past a narrow column rather than be cut ("Se…").

#### Nøgletal: Fra salg til DB
- **What it is:** a flow (`MoneyFlowChart`, views/money-flow.tsx; drawn with components/charts/sankey, adapted from Bklit UI's, whose
  licence is in the folder): the projects at the left, each in its own colour and as tall as it is sold for; the DB, then the kinds of
  cost by size, at the right. The costs are as the job is expected to end, so its DB is the page's expected DB to the øre. On the
  tiles and in the list, the same chart.
- **How it opens:** as one flow, every project's together, the projects in a row over it, each one press away. "Vis hvert projekt", beside
  the sentence from 560px, lays every project beside the others as described here; "Vis samlet" puts them together. The choice is
  remembered (`omnie.flow.shown`). Forty bands crossing answered no question at first sight (owner, 2026-12-26).
- **The one thing first:** the bands to DB are 85 % of their project's colour, those to the costs 26 % (36 % in the dark), so what is
  left is seen before where the rest went. The costs' nodes are Ink 3, the DB's Gain: no hue is added.
- **Of every 100 kroner:** the sentence, and the figure at each node at the right, are kroner of every 100 sold (whole; under ten, to
  one decimal), so a large project and a small one compare. Amounts are the line under it, the band pointed at and the table.
- **Taking hold:** a project pressed has the whole picture (420ms on the draw-in's curve; there at once under reduced motion), its
  neighbours' names staying, each one press away; a kind of cost pressed brings its bands forward and says what it takes in each project.
  Læg tilbage, or Escape, puts it back. Each side is one stop for Tab; the arrows go through it and across.
- **A loss:** a project that costs more than it is sold for sends nothing to DB: its node is as tall as its costs, the part past
  the sale in Bad at its foot, its amount in Bad with the attention icon.
- **Room:** each name is a button at its node, 44px or taller, whole on the smallest phone (two or three lines). At most eight projects
  and six kinds; the smallest are taken together. Every one is in the table and the export.

#### Nøgletal: Hvor godt ramte vi?
- **What it is:** a row per kind of cost (`AccuracyChart`, views/accuracy.tsx; worked out in lib/accuracy.ts), the most kroner over first, then I alt. The
  2px line in the middle is what was calculated (Projektkalkyle). A 10px bar goes from it to what the kind ended at: Bad past it, Gain short of it. At the
  right the kroner, quiet, and the percentage, bold, in the same colour with its sign, so colour never says it alone.
- **The projects:** a 12px dot in the project's colour where its own ended: filled once it is closed in e-conomic, a ring while it is going, and then only
  where it is already off. Dots at one place go over and under the line, so each is seen.
- **What counts:** the closed projects, at what they spent. One going can't be known to end below its budget, so it counts only while no project is closed,
  and the key then says "Indtil videre". Spent on what was never calculated has no percentage: it is a line under the chart, and in I alt.
- **The scale** is the same each way, set by the kinds that are 5 % or more of what was calculated. A smaller one further off stands at the edge, its bar
  broken with a slash; its figure is said as it is.
- **Taking hold:** a row is a button, 52px or taller, that lists its projects with what was calculated and what it ended at; one open at a time. A project
  pressed opens. On a phone the bar goes under the name, the whole width.

#### Budgetter
- **Bars:** each sold calculation waiting for a budget, and each budget in force, is a 14px bar: its cost in `series-cost`, then what is left of its price (DB) in `series-earned`, 2px apart; where it costs more than it is sold for, how far past in the bad colour in DB's place. A job is as long as it is big beside those in its own list, the largest the whole width; the two lists' bars aren't as wide, so they don't share a scale. Price and DG stand at the right; on a phone the bar goes under the name. A calculation that can't be read, or is in another currency, has no bar. Drawn only, aria-hidden. Forced colours: GrayText, CanvasText and Highlight.
- **The table on a phone** (a work area under 700px): the project, revenue and DG; the budget, what is in progress and what wants a look stand under the project's name.

#### Betalingsplaner: Kunderne skylder
- **Style:** a Panel over Rater, only where a connection gives invoices one by one: the sum in 34px bold with "inkl. moms", and what is past its date with the
  attention icon; a 22px bar of it by age, 2px between the parts, pale violet where it isn't due and then redder (42 %, 70 % and all of Bad); the four ages
  under it, always all four, each with its mark and amount, one that is nothing a dash. As tall while it is read as with its figures: nothing under it moves.
- **Its invoices:** under a press, remembered. A row each, the longest past its date first: the project's dot and name over the invoice's number, how many days
  over in Bad, a bar beside the others, and the exact amount. It opens the project's Betaling. On a phone the days stand under the name and the bar is left out.

#### Betalingsplaner: Rater
- **Held:** where the person may change plans, an instalment not invoiced (in a plan without unsaved changes) is a 24px
  slider, `grab`, that can be carried to another month from this one to three past the last instalment (24 months at
  most). Held: 1.4 times the size in a 2px accent outline, a dotted line back to a dashed square where it was, the month's
  column tinted (`highlight`) down every row with its name in an action pill in the scale, and in Pr. måned both months'
  bars at their new height inside a dashed outline of the old. Over the chart, in a place always two lines tall: its name,
  project, new date and "+2 md."; then, where it breaks the order of the phases, that, in amber with its icon, and the two
  months' sums before and after. It keeps its day of the month, or the month's last; in this month never a day passed. On
  a phone, held against the edge, the months come along one every 380ms.
- **Style:** on Betalingsplaner, between the key figures and the list, a Panel only where an instalment is dated: its PanelHead "Rater" with its ⓘ and "Vis som tabel"; one line, 13px Ink 2, the answer ("15 af 21 faktureret · ⓘ 1 forfalden", the overdue part in Bad with the attention icon), which says what the pointer is over in its place (one line, cut, so the chart never moves); a key (`ChartKey`): Faktureret, Kommer, Forfalden.
- **Rows:** a row per plan, in the list's order, 40px with a hairline under it: the number in Tertiary Ink and the name cut to its line, pinned at the left (200px; 150px under an 820px work area, 104px on a phone), on the card's colour only once the months scroll under it, so at rest the panel's sheen runs under the names. The months are a grid, each at least 28px, labelled as Tidslinje's axis (`monthLabels`, `spaced`), this month in ink and bold and shaded down every row (Ink at 5 %). Each dated instalment is a mark in its month, 10px with 3px of hit room around it: invoiced filled in invoicing's violet (Highlight in forced colours), to come open in the same violet (`OPEN_PART`), overdue (dated before today, no invoice) a 9px Bad diamond, so the three differ in fill and shape, not colour alone. Two in one month sit side by side, wrapping where the month is narrow. A row opens its plan; the list is the keyboard's way to it.
- **Pr. måned:** under the plans, each month's instalments in the organization's currency added up, as a stacked bar (16px or 60 % of the month) on a Line Strong baseline: invoiced at the bottom, overdue, to come on top, 2px apart, the top end rounded 4px, the fullest month 40px tall; a deduction isn't drawn. Plans in another currency are drawn as rows but not added, and the panel's foot says how many.
- **Reading it:** each row, and each month's bar, is said to a screen reader in words (the plan, then each instalment's name, date, amount and state; the month, then what is invoiced, overdue and to come). Pointed at, a mark or a bar says the same in the answer's line. "Vis som tabel" puts every instalment in a table in the chart's place (Projekt, Rate, Dato, Beløb, Status with the mark), the undated too.
- **Not drawn, said:** instalments with no date, and those dated more than 24 months from this month (a year mistyped, most likely), are counted in the panel's foot, not drawn as years of empty months.
- **Narrow:** the months scroll under the pinned names with the edge fade of `ScrollX`, and open with this month two thirds across the months in sight, right of the names, keeping it there as the window narrows until the person scrolls it away.

#### Export
- **Style:** the quiet "Eksportér" button (28px) with a 15px download icon and the drawn 14px chevron (turned up while open), in a view's actions (the list, Tidslinje, after "Kun i gang") or at the right of a section heading (a project's Økonomi). It opens a menu of the two kinds, "Excel-projektmappe (.xlsx)" first, then "CSV-fil (.csv)": under the button, right-aligned, drawn as Omnie's menu (liquid glass, its rim, 12px radius, 4px padding, springing open from its top right); its items in ink, the selection's tint under the pointer and the focus, and an inset 1px ring of Focus ink where the keyboard put the focus. It is a menu button: it opens on its first item (on the last with ArrowUp), the arrow keys (wrapping), Home and End move, Escape and a choice close it and return to the button, and a press elsewhere closes it, leaving the focus where the press puts it. While a save is under way the button is faded and does nothing, but keeps the focus. After a save, "Gemt som projekter-2026-12-07.xlsx." in Tertiary Ink, its full text as title, the file's name always whole and only the folder before it cut, at its start ("Gemt som …el/Desktop/økonomi-036-….xlsx."; the QA run of 2026-12-09 found the name itself cut): in the list, just under the button in the gap below the header, so showing it moves nothing; beside a section heading, to the button's left. A failure says why in red, in words, beside the button where it may take several lines; a cancel says nothing. Actions wrap rather than run off a narrow window.
- **The workbook:** the same content as the CSV file, a sheet per table: the list on "Projekter" (its heads and the number and name kept in view; last, what waits on a signature, "Ikke underskrevet" and "Ikke underskrevne ændringer", for the projects the list's Til underskrift shows, an amount not known empty beside how many, so the columns before stay where they were; and last, once a project has a phase, "Fase": the project's phase, "Ingen fase" where none is set); the timeline on "Tidslinje" (a row per project shown, "Kun i gang" applying: its first and last month, its month columns and months with figures as whole numbers, its last month with figures ("ingen tal endnu" without), whether it is under way in this month, named in the heading ("I gang i december 2026"), months past the 120 a Plan carries, and last, once a project has a phase, its phase as the list has it; then, as the page says them, that nothing is under way, that only the projects under way are in it when "Kun i gang" is on, what isn't on it, and where the months come from) and, when there is one, the months added up on "Alle projekter, måned for måned" with what its panel says under it, worded for a file ("på tidslinjen"; a month that can't be added up is an empty cell with "Bygger på en celle …" beside it; "Ingen måned har tal endnu." when none has); a project's finances on "Omkostninger efter type" and "Måned for måned", and, where its Budgetark names unsigned changes, "Til underskrift" (each change by the sheet's own words, its figure in Budget PROJEKT, empty with "Cellen i arket er ikke et tal …" beside it where the cell isn't an amount, and its cell; "… og 3 flere i arket." past the 20 a Plan names; from a sheet holding too much text for its lines and months, Til underskrift alone, under a line saying so, the export shown for it), and where the workbook has a Faktureringsskema, "Betalingsplan" (each instalment and change order: its kind, amounts ex. and incl. VAT, invoice date as YYYY-MM-DD, number and amount invoiced, its state; then I alt, Faktureret, Mangler at fakturere and the contract sum in bold; a figure that isn't one empty with why; the sheet's notes and which sheet of which file under it; one that can't be read, why, and no rows), each under the project's name (bold, 13pt) and its file (grey), the table's title in bold, its heads bold over a thin line and kept in view, the total bold, notes grey. Amounts are numbers in a "#,##0.00" format and counts whole numbers in "#,##0", which a spreadsheet shows in its reader's own separators (1.234,50 in Danish); a spreadsheet holds them as doubles, 15 significant digits. Text is an inline string, never a formula, shown as written (Excel's `_xHHHH_` escapes are escaped). Columns are as wide as their widest cell, 8 to 60 characters. The same report gives the same bytes. Written in Rust from the cells the page sends (`omnie_files::xlsx_write`), read back in tests by Omnie's own reader.
- **Only some:** the list is exported as shown, its filter and search applied, and when that is fewer than every project it says so under its rows ("Kun de viste projekter: 2 af 7 (Over budget, søgning “Allé”)."), so a part is never read as the whole.
- **The file:** CSV a spreadsheet opens in the person's language (Danish: ";" and decimal comma; English: "," and decimal point), UTF-8 with its byte-order mark, every amount exact and without thousands separators, a missing figure an empty cell with its reason beside it, every figure's source in its own column, and when e-conomic was read on each row that uses it ("Tidspunkt ukendt" were it ever unknown). Lines or months left out of a long sheet are said, as the page says them. Text is safe by construction, whichever separator a spreadsheet opens the file with: every text cell is in quotes; a straight quote inside it becomes ”, so the only quotes in the file are those around cells; every control character and line break is a space; text never ends in ";", "," or a space; and a formula sign (=, +, -, @ and their full-width and other look-alike forms, past any spaces or zero-width characters) gets an apostrophe wherever a cell could begin, at the start and after any ";" or ",". Text is normalised (NFKC) first, so look-alikes are plain characters before any rule applies, and a straight apostrophe is ’, so the only apostrophes left are the guards. Checked with Python's csv on hostile names, read with ";", "," and tab, with and without the byte-order mark, sniffed, and after NFC, NFKC or ASCII transliteration. Not covered: readers set to quote with the apostrophe or to split on a space, "|" or ":", and a file transliterated to ASCII and then sniffed for its quote character.

#### Kept on this computer
- **What:** the language, the theme, whether to check for updates (and when the last check was answered), the list's order, filter tab and phase filter, Tidslinje's "Kun i gang", and the place in the sidebar the app was left on, so it opens where the person was. While the app is open (never stored), the list's search too, and where it was scrolled to, which it opens at again back from a project's page. Never a project: a project's page reopens as the place it was opened from. Only choices of how to look are kept, never a figure, a name or a project's number; a value it may not be (an older version's, or one edited by hand) is the default. (Budget edits, the crew plan and the projects' phases are kept in files of their own beside the settings, not here: see Økonomi: budget edits, Bemanding and Fase.)

#### Spørg AI
- **Drawer:** it opens over the page at the window's right edge, the window's full height, 380px wide (at most the window less 48px), a solid pane, blurred, its lit rim on its left, 24px 22px padding, its own scroll; no scrim. Nothing on the page moves or reflows when it opens (the UI/UX critique of 2026-12-08 found the key figures and tabs rearranging). Escape closes it from anywhere on the page, not only from inside it (it covers part of the page, so whatever has the focus there, it can be put away without moving the focus first; WCAG 2.2, 2.4.11), except while a modal dialog is open over it. It covers the right of the page while open, the opening button among it: the person closes it with ✕ or Escape. With no provider set up, the focus goes to its heading, which says so. Scrolling within it doesn't scroll the page.
- **Look:** its title 15px/600, the close a 28px ghost icon button (Ink 3, ink on hover); the provider a native select and the question a textarea, drawn as shadcn/ui's field with 12.5px Secondary Ink labels above; "Vis hvad der sendes" and "Send" the primary button, "Annullér" quiet; what will be sent and the answer each under a hairline, 14px/600 headings, machine text in mono on Field (`PAYLOAD`), a long address wrapping inside the drawer rather than running past it.
- **Where:** a quiet "Spørg AI" button with the 15px ask icon in the list's actions ("Spørg til projekterne"; only while there are projects to ask about) and in a project page's header ("Spørg til 036 Strandvejen 12"). From a project's page only that project's figures are sent, and the panel says so under its title ("Kun dette projekts tal sendes, og først når du har set dem."). Either way the person sees exactly what will be sent before anything is. A project of which nothing may go (one only in e-conomic, while e-conomic's figures go to no model) says so in words instead of sending an empty question. Opened, the focus goes to the question (its placeholder asks about the project on a project's page); Escape or ✕ closes it and the focus returns to "Spørg AI". Going to another project starts its page afresh, the panel included. A new request clears the last preview first, so a failed one leaves nothing older to send. Each step leaves the focus where the person goes on: on what will be sent, on the answer after Send, back on the button after cancelling a preview, and on the question after an error (which is announced); only if the person is still in the panel, as an answer can take a while and the focus is never pulled back from elsewhere. In the AI settings a saved key keeps the focus in its field and is announced; a removed provider leaves it on the list's heading; "Fjern" and "Kopiér" say which ("Fjern Anthropic · claude-…").

#### Til rettelse
- **Style:** a place in the sidebar under Overblik, after Tidslinje, with the attention icon and a count chip of the Budgetarks with something to fix (none at nothing). The page: its PageHead, the title, "3 ting at rette i 2 Budgetark" (what a Plan leaves out counted too; singular forms), the export menu in its actions, then the problem panel above for each such sheet, in the list's order, its heading the project (the number in Tertiary Ink, then the name; weight 600, underlined on hover as a link), a button that opens the project, whose breadcrumb then leads back to Til rettelse. A sheet whose problems were too long for its Plan to carry says how many there are ("5 ting at rette i arket, som ikke kan vises her."); one with some listed says how many more ("… og 1 til i arket."). Under them: how many files couldn't be used, as Kilder words it ("Se Kilder"), and where this comes from. With nothing to fix it says so ("Intet at rette i Budgetarkene."), with no export; with no Budgetark at all it points to the folder.
- **The file:** a row per thing to fix: number, project, file, the sentence without its cell, and the cell in a column of its own; what a Plan leaves out ("… og 3 flere i arket.") on its own row; then the notes.

#### Nøgletal on paper
- **Where:** Eksportér → Rapport (.pdf), after the spreadsheet and before Excel. Not offered while the modules are still read.
- **The order is the page's:** the company, the title with the date, the one sentence, the figures four across (13.5pt bold under an
  8.5pt label), At se på, DG pr. projekt, Ind og ud, Hvor er pengene, and last the months as figures.
- **The marks are the page's:** a ring for as sold and a dot for now, the line between them, red past two points; invoicing blue and
  pale where only planned; the subcontractors grey. The baseline is darker than the lines the bars are read by. Every mark is said in
  words or figures beside it or on the last page, so it holds in black and white and read aloud.
- **A chart is never parted from its heading,** and a chart of rows repeats its axis on each page.

#### Regneark: every Excel file
- **One page (the owner, 2026-12-25: "better management of the excel files"):** Budgetark first, then Andre regneark. A line is the file's name, whole, on its project's colour; its project; how it stands, as a chip with icon and word (Klar, 1 at rette, Ikke parret); when it was last changed; and ⋯. On a phone the name stands over the rest.
- **Adding:** one filled button, or a drop anywhere on the page, for any number of files. What a file is, Omnie finds out itself (`lib/budget-files.ts`): a Budgetark whose project number is there already takes that one's place, any other workbook goes on the shelf. One line says what came of it, with Fortryd; each file refused is named with why.
- **In its own line:** what a sheet lacks is done where it is listed. Pairing opens under the name; the ⋯ has Åbn, Gå til projektet, Se hvad der skal rettes, Skift parring, Arbejd i en kopi, Gem en kopi, Tilføj en nyere and Fjern fra Omnie, which is taken back with Fortryd rather than asked about.
- **Only what is needed:** the filter (Alle, Budgetark, Andre, Se på) where there is something to choose between, the search from nine files. The files come together once all are read, so nothing moves under a finger.

#### Regneark: rows, columns and sheets

- **Rows and columns:** one icon button beside Σ opens a menu; the same items, after Klip, Kopiér and Sæt ind, are in the menu
  under the pointer. With whole rows chosen the menu speaks of rows only, with columns of columns only, and counts them
  ("3 rækker over"). Keys as in Excel, shown in the menu, and only while whole rows or columns are chosen.
- **Sorting:** the icon after Rækker og kolonner, two items in the column's own words (Mindste først, Ældste først, A til Å), and the
  same two in the menu under the pointer. On a phone the icon ends the row of columns. No arrow stays on the head: a sheet is in
  the order it is in, it isn't a view of it.
- **Filtering:** the choice opens under the column's head: its name, a search field with the focus (not on touch), Alle, each thing it
  says with its count in Ink 3, and one filled button that says what comes of it, "Vis 5 rækker". The heads of a filtered list have
  Excel's button at their right, a chevron in Ink 3, a funnel in the chosen-cell blue where the column hides rows. At the foot, right:
  the funnel, "5 af 10 rækker", Σ of the column one stands in, and a cross that shows them all. A phone has the line over its list,
  and the column to choose by as a select in the same panel.
- **Charts:** the same card on every size (`ChartCard`, views/workbook-chart.tsx): Surface, a hairline, 8px corners, its title (590,
  13px), one 18px line that is the key and, with something pointed at, its answer, and the drawing. Where each number can stand at
  its own bar it does, and then there is neither axis nor that line. Series colours are six, in a fixed order, never round again
  (`COLORS`, lib/workbooks/chart.ts): #3b68d4, #f47230, #00b894, #f2a600, #ee7fac, #008a17 by day, #6489e6, #e76624, #00a888, #d28e05,
  #e24d8b, #0aac23 by night. They were checked as neighbours with the data-visualisation validator on both surfaces: colour
  blindness ΔE 11.8 and 10.1 at worst; four by day are under 3:1, which the key, the names and the cells themselves make up for.
  Only here: what a person draws of their own numbers needs hues Omnie's own charts never do. A file's own colours are kept.
- **A chart's rules:** zero is always on the axis (but across a scatter). Two axes are two plots under each other, not one. A circle
  has six parts at most, the smallest as "3 andre", each named with its share beside it. Chosen, it has the selection's 2px blue and its
  kinds as pressed or unpressed buttons in its head; dragged it moves, by its corner it grows, and with the keys: arrows read it, Alt and
  an arrow moves it, with Shift it grows, F2 names it, Delete takes it off, Escape goes back to the cells. A chart another program made
  is moved and deleted here but not remade, as that would lose what was done to it.
- **Fremhæv (marks):** one icon button; each kind is drawn small in the menu beside its name: Bjælker, Farveskala, lights (high is good,
  low is good), below zero, the three largest, the three smallest, the same twice. One cell chosen means its whole column of the
  list, without heads and totals. They are Excel's own conditional formatting, so they are there in Excel too. Never on by itself.
- **Læs:** the sheet drawn to be read: no tools, letters, numbers or empty cells; heads, totals and columns get the look "Gør pæn" would
  give them where nobody has styled them. It is drawn, never written in the file. A figure can still be typed: for the one who only
  has a few numbers to put in, this is the whole tool.
- **Size:** − 100 % + at the foot, right; the figure itself fits the sheet to the width. Ctrl or ⌘ and the wheel, or two fingers,
  do the same. The paper grows, not the page. The browser remembers it.
- **The row one stands in** is lit in the selection's blue at 6% (14% by night), so a figure's name is found across a wide sheet. Not
  the column: two bands over each other were noise.
- **Notes** have a small corner in their cell; pointed at or stood in, the note is read on a card beside it.
- **Phone:** a line keeps the sheet's bars, lights and colours, and its notes under it.
- **Sheets:** tabs at the foot, the open one bold on the paper with an ink line under it, then +, then ⋯. A name is written
  over in place (press twice, or F2); its tab is as wide as the field meanwhile. Slet stands apart, last.
- **What changed elsewhere** is one line above the sheet naming the first three cells, not a dialog. A refusal is one line too.
- **Phone:** in an open line, Linje under to the left and the bin to the right, both 44px; Ny linje opens the same fields empty.

#### Regneark: shared with the office
- **One list**, the newest first: the two-people icon is a shared one, the sheet icon one's own. "Ikke gemt" in amber words where this
  browser holds something not saved. An administrator without an office role sees the names, not as links, with the bin.
- **On the page:** Del is outlined beside the filled Gem som Excel. Once shared, the one filled button is Gem (faded until there is
  something to save), and the Excel file, Versioner and Kassér ændringer are behind ⋯. How it stands is part of the quiet line under
  the name.
- **What happens is one line above the sheet:** Gemt., whose changes came in, a newer version with Vis den, an earlier one with Til den
  nyeste. A dialog only where the person must choose: sharing, discarding, deleting (with a reason), and a cell both changed, where
  each cell has its two answers side by side, one's own chosen.

#### A record as a spreadsheet, and back
- **Where:** a record's ⋯ (Mere) has the same four in the same order: Åbn som regneark, Eksportér til Excel, CSV-fil (where it has
  one), Indlæs fra Excel. No button of its own on the bar.
- **The sheet:** what may be changed is yellow, everything else is a formula or plain; the heads are the page's own words. Column A
  holds the keys and is hidden: the sheet opens on its title, and neither the arrows nor Home go to a hidden column. Longer text
  (a note, a reason) stands in the widest column.
- **Coming back** is said in one line at the page's top: "Ændret efter regnearket. Gem for at beholde det." with Fortryd; or red, the
  cell and what is wrong ("D14: ikke et tal"), "Intet er ændret." and Ret i regnearket. At most twenty cells, never a dialog.

#### Bemanding
- **Style:** a place in the sidebar under Overblik, after Til rettelse, with the two-people icon; ⌘4. The title, "2 på holdet · Gemmes kun på denne computer: sendes aldrig til e-conomic, Omnie Connect eller en AI.", and in its actions "Tilføj person" (quiet) and "Sæt på projekt" (primary, faded until someone is on the crew), 32px. With no one yet it says what to do instead of a panel.
- **The plan:** one panel. Above it "Tidligere" and "Senere" (quiet, 28px, with the back and forward chevrons) move four weeks, "Denne uge" (faded when shown) comes back, and "Uge 51 til 9" says the weeks shown, to a screen reader too as it changes. A header of the weeks shown (twelve where they fit) by ISO number, the month's short name under the first week and each new month, this week in ink and bold; then a row per person by name, as Danish sorts it, with a hairline under it. The name (and the trade in 12px Tertiary Ink) is a button pinned at the left that opens the person; only the whole weeks that fit are shown, never one scrolled out of sight (the QA run of 2026-12-09 found weeks 7 to 9 hidden at 900px under "Uge 51 til 9", so someone booked then looked free): twelve in the usual window (200px names, 56px a week at least; under an 820px work area 168px and 52px, so eight at a 900px window), and the weeks' line, who is free, the money per week and the export follow what is shown. The bar of weeks' buttons keeps to one row at any width, Fag's field giving way first.
- **Bars:** what someone is on is a 28px bar across its weeks, Ink text on a 16% tint of its project's colour (24% in dark) with the colour itself as a 3px leading edge, a 6px radius, its project's number in 600 and its name cut to one line; hover takes a 28% tint (34% in dark). The colours are eight, by project number: blue, orange, teal, violet, pink, sky, plum, steel (`--project-1` to `8`, every pair measured apart for every colour vision, light and dark); a ninth project shares the first's, and the number on the bar tells them apart. Never yellow, green or red: those are status (the Status Rule), and a double booking's week is amber. A plan going on before or after the weeks shown ends square at that edge, and its spoken label says so. Overlapping plans go on lines of their own (4px apart), so nothing hides another. Its label: "036 Strandvejen 12: uge 51 til uge 53, 3 uger. Ret". This week is a 4% ink column; a week's empty space opens the plan for that person and week with the pointer (its title says so); the keyboard has "Sæt på projekt", which asks the same.
- **By trade:** with two trades or more on the crew, "Fag" and a select at the right of the weeks' buttons (Alle fag, then each trade once, whatever its case, as Danish sorts them; at most 16em, cut with an ellipsis). The rows, Ledige and the double bookings follow it, and the weeks' line says it ("Uge 51 til 9 · Tømrer: 2 af 3"). It lets go when fewer than two trades are left or its own is gone, and isn't taken up again when that comes back; someone saved with another trade brings all trades back; "Sæt på projekt" starts on the first person shown and offers the whole crew. The export keeps the whole crew.
- **Who is free:** under the crew, on the weeks' grid, "Ledige" and each week's count of people on no project, 12.5px Secondary Ink (a 0 in Tertiary Ink), said in full to a screen reader ("2 ledige i uge 1"). The export's week-by-week sheet ends with the same row, bold.
- **Two projects at once:** the week is Warning Soft behind the person's row, the warning icon (Warning) follows their name, which then says "På to projekter i en af disse uger" to a screen reader, and under the panel "På to projekter på én gang" lists each: "Ida Holm, uge 52: 036, 038".
- **Dialogs:** native modal dialogs on the shared dialog look (`DIALOG`: a solid pane, 14px, over the tinted, unblurred page), 14vh from the top, up to 460px wide, 20px padding, a 15px/600 heading, fields drawn as shadcn/ui's (32px, Field) with their 12.5px Secondary Ink labels above, 12px apart. A person: name (at most 80 characters, focused on opening) and trade (optional, 60). A plan: person, project (the list's projects by number; one no longer in the list stays as "(ikke længere på listen)"), the week it starts (its number and Monday, "Uge 51 · 14. december 2026", from twelve weeks before) and how many weeks (1 to 104). When changing a plan whose project is in the list, "Åbn projekt" (quiet, the forward chevron) sits at the right of its heading and opens the project's page without saving, its breadcrumb leading back to Bemanding; once anything in the dialog is changed it reads "Åbn projekt uden at gemme"; initial focus stays on the Person field. When the chosen weeks put the person on a second project (in any week, not only the twelve shown), an amber warning banner names each overlapping project and week run above the buttons without blocking save. Gem (primary, faded until it can save; "Gemmer…" while it does), Annuller, and when changing, Fjern at the right. Removing someone on a plan asks first, in the dialog: "Fjern Ida Holm fra holdet? Det, personen er sat på, fjernes også."; so does removing a plan, with "Fjern fra planen" ("Fjern Ida Holm fra 039 Amagerbrogade 140 i uge 51 til uge 5? Alle ugerne fjernes.", the plan as saved), as a plan can hold many weeks and there is no undo. The question stays in the native dialog rather than a Confirm over it, which the modal dialog would make inert. Escape closes without saving.
- **On a project's page:** under Til underskrift, a panel "Bemanding" ("Hvem der er sat på projektet i Bemanding (⌘4). Gemmes kun på denne computer."), with "Sæt på projektet" (quiet: the plan dialog with this project chosen, saved straight into the plan, the focus back on the button after) and "Åbn Bemanding" (quiet, the forward chevron, which goes there) at the right of its heading: a line per plan on the project, in the order they start, on one grid as Til underskrift's: the name (and the trade in Tertiary Ink), "Uge 51 til uge 53" with "nu" in a count chip while it holds this week, and its dates in Tertiary Ink ("14.12.2026–03.01.2027"). With no one on the project: "Ingen er sat på projektet endnu." With no one on the crew at all, or a plan that can't be read, there is no panel.
- **Penge pr. uge:** under Ledige, set off by a line, two rows on the same week columns, "Ind (t kr.)" and "Ud (t kr.)" ("In (DKK k)", "Out (DKK k)"): what is still to invoice, and still expected to spend by the project's own forecast (Hvor ender vi?: its expected cost less its cost to date), placed in each week, in thousands of kroner to one decimal, always, with tabular digits ("232,5", "1.250,0"; "< 0,1" for less), the unit said once in the label so every figure fits its column at 900px and is never read as hours, a dash for nothing, and in full to a screen reader ("232.500,00 kr. ind i uge 51"). Under each figure a 4px bar of it, 78 % of its column at most, on one scale for both rows and every week shown, in Ind og ud's colours (in: invoicing's violet, out: costs' steel blue; Highlight and CanvasText under forced colours), with the colour's 8px swatch before each row's name: a week that spends more than it brings in is seen, not worked out (the design review of 2026-12-21). It follows the whole plan, not the trade chosen. Beneath the plan, a footer "Penge pr. uge" says how it is worked out (Secondary Ink), then what falls after the weeks shown, and the projects left out: money to come but no crew, figures missing, the same number twice, not in the list; and of those placed, those invoiced beyond what was sold and those expected to spend nothing more (so a planned crew's zero going out is explained). With a trade chosen it adds "Penge pr. uge tæller alle fag med."
- **Export:** "Eksportér" in the actions once someone is on the crew, the same menu as the others, named "bemanding-2026-12-08.xlsx": a sheet "Bemanding" with every plan by person and then week (person, trade, project, its name, first and last week with their years, "Uge 51, 2026", and how many weeks) and a sheet "Uge for uge" with the weeks shown, twelve where they fit ("Uge 51, 2026 til uge 9, 2027, som vist"), a row per person and the projects they are on each week, and under it who is on two projects at once. The plan leaves the computer only this way, as the person saves it.
- **Kept here only:** the plan is a file of its own beside the settings, readable by the user alone, saved whole or not at all; a file that can't be read is said in a banner, left as it is, and nothing offers to change it. It never goes to e-conomic, Omnie Connect, an AI or an agent (crew.rs, tested).

#### Updates (DESK-066)
- **The notice:** while a newer version is on offer (and while it downloads, installs, or failed to install), a card at
  the sidebar's foot above the e-conomic card, drawn as that card (Surface, 12px radius, Hairline, the top-edge light,
  12px padding): "Ny version" 13px/600 with the mark beside it, "Omnie Project 0.13.0" in Ink 3, and "Se hvad der er
  nyt" as the card's 28px quiet button with the forward chevron, which opens Indstillinger at Om Omnie, the keyboard on
  its heading. Nothing else: no badge on a place, no dot, no toast, no dialog, and nothing when there is no update or an
  automatic check failed.
- **Om Omnie:** a row "Opdateringer" under Version. Its first line says the state in a sentence and is the live region
  ("Du har den nyeste version.", "Søger efter en nyere version…" with the ring turning, "Omnie Project 0.13.0 er klar
  til at blive installeret."); what went wrong is that line as a warning banner, in words (offline, no answer in time, no
  release to read, not downloaded, the signature, not for this computer, not installed), with "Detaljer: …", the updater's own message in
  12px mono Ink 3, under it for a report. A version on offer has its notes behind a disclosure, "Nyt i denne version ·
  Udgivet 20. december 2026", as plain text (the CHANGELOG's, in English, `lang="en"`), on Surface 2 at half in a
  hairline box; and "Installér og genstart", the one primary button, 28px ("Prøv igen" after a failed install). Else
  "Søg efter opdatering" (after a check, "Søg igen"), quiet, 28px, with the refresh icon. Last, in 12.5px Ink 3, what a
  check sends: a plain request to GitHub, which sees the computer's IP address and that Omnie's updater asks, and
  nothing about the person's projects or figures; and an install only on their click and with Omnie's signature.
- **Progress:** while it downloads, a native `<progress>` (6px, round, Track with an Ink fill; the system's own under
  forced colours; indeterminate until the size is known) with "2,5 af 10,0 MB" under it in 12.5px Ink 3, tabular. The
  live line says each step once ("Henter …", "Installerer… Omnie genstarter, når det er gjort.", "Genstarter…"), not
  each chunk, and no button is offered meanwhile.
- **The setting:** Generelt's third row, "Søg automatisk efter opdateringer", a Switch, on by default, remembered as
  the language and the theme are. On, the app checks once at launch, at most once a day; off, only when asked.

#### Few words (2026-12-28)
The owner: "still wayyyy too much text everywhere if it doesnt make sense with less text then it might just be shit design". So:
- No sentence beside a page's name, and none on a page that explains it: what a thing is stands behind its ⓘ, in two at most.
- The answer is a figure and up to four words. A number is said once: not in the title, the answer, a tile and a tab.
- A tile's note is three words or none. A row doesn't repeat its column's head. No intro in Indstillinger.
- `e2e/words-checks.mjs` counts the words in sight on every page, on a computer's first screen and a phone's, and holds each to a cap. A cap
  is only ever lowered.

#### Find, choose, do (2026-12-28)
- **Find** stands first in a list's row of filters, beside the page's answer (`ANSWER_ROW`), and filters as it is typed.
- **Choose:** X, or a tick in the tile's margin, there as the row is pointed at, or a press on _Vælg_ with a finger. ⇧ takes the rows between, ⌘A all, Escape none.
- **Do:** what can be done to several stands on a bar in ink at the foot of the screen, outside the list's tile, which would cut it off; how many, their sum,
  then the actions. A long list to decide starts with twenty; while several are chosen all of it is in sight.
- **Said:** what was done, with its Fortryd, on the same bar for twelve seconds (`SaidBar`): nothing on the page moves.

#### Asking first (2026-12-28)
What can't be taken back is asked in Omnie's own dialog (`lib/ask-first.ts`), never the browser's: the question as its title, what follows in a
line, Annullér, and the action by its name.

#### Drawn once (2026-12-28)
- What was read before is drawn at once and then brought up to date; what is new waits up to 0.7 s to be drawn whole, so no figure is shown and then
  another. A tile not read yet keeps its height.
- A colleague's change comes by itself within a quarter of a minute, also to the number beside I dag. Someone no longer signed in is taken to the sign-in page,
  unless they have work not saved.
- An opened record has its own address, and its name is written in the page's bar.
- What a new project lacks is a tile drawn in outline with what to press ("Planlæg uger"), not an empty section.

#### Who is here (2026-12-28)
- **Signed in:** under the company's name, 12.5px Ink 3, first name and role ("Dorthe · Ledelse"), the whole name in the phone's sheet and as the menu opens, whose last line is Log ud.
- **A place that isn't the role's:** never offered in the menu or Gå til. Come to by a link, it is the place's icon on its disc, "Din rolle har ikke adgang til Budgetter." and whose it is ("Kun for kontoret og revisorer."). Nothing is asked of the portal, and nothing is red: nothing went wrong.
- **Historik:** a Panel by day, newest first. A line is one press to its record: the kind's icon on a 32px disc, what it is called in 500, then kind · what was done · who, and the time at the right. An approval alone has colour: a green tick and a green word. Alt | Godkendt, one person, and a search stand over it.
- **Brugere:** one field takes one address or a pasted column of them, a role, and under it, in one line, what that role may. A member is a row: name over address, the role as a select, and ⋯ for a new passkey, suspending and removing. "Suspenderet" is amber, before the address.
- **The demo** is seen as one of eight people, one for each role: a pill in the line over every page, the system's own list. The keyboard stays on it, so the arrows go on to the next.

#### Disclosures
- **Style:** (index.css's base) a summary in Secondary Ink, weight 500, with the drawn 16px chevron before it, turned -90° when closed and pointing down when open. No browser marker. A toggle drawn as a button (Indstillinger's "Opsætning til agenter") takes the same look: 14px, 500, Ink 2, a 16px chevron 6px before it.

#### Banners
- **Style:** 11px 14px, 12px radius, text in the status hue on its soft wash with a 22% border of the same hue: critical (red), warning (amber), ok (green). Each leads with the status set's own 16px icon in the banner's hue (the warning triangle, the circle-exclamation, the circle-check), drawn by CSS as a mask (`.banner`, a named class in index.css's components layer, as each kind has its own icon). Used for read failures and connection states, with a link to act when there is one; a sentence that ends on what its link says ("… Prøv igen.") drops it there, so it is said once. Under a list that couldn't be read, a calm line with the ring says the projects show there once read, with "Se Kilder". Each is announced as it appears: a critical one as an alert, a warning or an ok as a status; a notice that is always there (that e-conomic's figures go to no AI model) isn't, so it isn't said again on every visit. A read failure, and what keeps e-conomic or Connect from being read, show at the top of every place, whichever the app opened on; Kilder says the latter where it is set right instead.

## Do's and Don'ts

### Do:
- **Do** define every colour as a token in `index.css` for both themes, and reach it through shadcn/ui's names or the
  app's (`bg-surface`, `text-ink-3`, `bg-bar-fill`); shadcn/ui components are themed by tokens, never restyled ad hoc.
- **Do** write utilities only in files named in `index.css`'s `@source` list; a new view or component is added there.
- **Do** write every string in Danish and English, Danish by default.
- **Do** name every figure's source; show a missing figure as a dash with its reason, never as zero.
- **Do** keep the text in sight short (the owner, 2026-12-20: "like reading a book"): figures, icons, colour and real
  shorthands (DB, DG, t, kr., ekskl. moms, a formula such as "Solgt − faktureret") in sight; what a panel is behind its
  ⓘ; promises as the padlock chip. What is left out, or can't be read, stays in sight, never behind the ⓘ. No line
  in sight under a title runs past 15 words (web-checks 8a½); the ⓘ is a 24px target at any root size (m3-checks).
- **Do** put red and amber only on status, always with a drawn icon and a word, or a drawn icon and a count
  whose sentence is its tooltip and is said to a screen reader (a key figure's note).
- **Do** ask with Confirm before anything is removed.
- **Do** keep axe's WCAG 2.2 A/AA audit clean on every place and open state in both themes.
- **Do** give every fill, ring and bar a forced-colours fallback (CanvasText, Highlight, an outline).
- **Do** look at every change in both themes before keeping it.
- **Do** show the mark in the text's own colour, flat, on no tile; only the app's icon and the home screen's have one.

### Don't:
- **Don't** blur, glow or shine anything; no gradients, halos or lit rims.
- **Don't** clip a gradient to text; titles and figures are solid ink.
- **Don't** use a status hue for a chart series, or add a hue: a fourth series is small multiples or a table.
- **Don't** decorate. The ring is only what turns while something is read.
- **Don't** recolour or redraw the mark, or put it back on a tile or background in the app.
- **Don't** animate anything beyond the bars' draw-in, the chrome's spring open, the tips' fade, the buttons' press,
  the lens's slide, the turning ring, and the Ordrebogen's dots (their settling, a slice's turn, the move between the
  pile and the projects, and the row labels' fade), and none of them under reduced motion.
- **Don't** use uppercase tracked labels outside the sidebar's two group labels.
