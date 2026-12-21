---
name: Omnie Project
description: A project's money read through clear, frosted ice glass drawn from the app icon, every figure in slate naming its source, built on shadcn/ui.
colors:
  ground: "#edf1f5"
  sidebar: "#dce4ed"
  surface: "#ffffff"
  surface-2: "#eef2f6"
  field: "#ffffff"
  line: "rgba(64, 86, 114, 0.15)"
  line-strong: "#a3afbd"
  rim: "#98a4b2"
  hover: "rgba(64, 86, 114, 0.06)"
  ink: "#17202b"
  ink-2: "#435060"
  ink-3: "#5a6674"
  glass-blue: "#335f91"
  glass-blue-soft: "rgba(51, 95, 145, 0.17)"
  action: "#284c76"
  action-ink: "#ffffff"
  status-good: "#1b7a49"
  status-warn: "#8f5708"
  status-bad: "#bf3328"
  status-good-soft: "rgba(27, 122, 73, 0.07)"
  status-warn-soft: "rgba(143, 87, 8, 0.07)"
  status-bad-soft: "rgba(191, 51, 40, 0.07)"
  track: "rgba(64, 86, 114, 0.05)"
  dots: "rgba(64, 86, 114, 0.4)"
  fill: "#6b8096"
  series-cost: "#26578b"
  series-invoiced: "#7a62d6"
  swarm-rest: "#6b8096"
  swarm-aside: "#b4c0cc"
  swarm-quiet: "rgba(64, 86, 114, 0.2)"
  swarm-coming: "#a3b7ce"
  glass: "rgba(255, 255, 255, 0.62)"
  glass-solid: "#fbfcfd"
  ground-dark: "#0c1016"
  sidebar-dark: "#090c11"
  surface-dark: "#121821"
  surface-2-dark: "#18202b"
  field-dark: "#0f141b"
  line-dark: "rgba(186, 204, 226, 0.1)"
  line-strong-dark: "#33404f"
  rim-dark: "#4a5a6c"
  hover-dark: "rgba(186, 204, 226, 0.05)"
  ink-dark: "#eef2f7"
  ink-2-dark: "#b4bfcc"
  ink-3-dark: "#8d99a8"
  glass-blue-dark: "#a9c3e3"
  glass-blue-soft-dark: "rgba(169, 195, 227, 0.22)"
  action-dark: "#c7d6e8"
  action-ink-dark: "#0c1016"
  status-good-dark: "#4fc88f"
  status-warn-dark: "#e9b44c"
  status-bad-dark: "#f2766b"
  status-good-soft-dark: "rgba(79, 200, 143, 0.11)"
  status-warn-soft-dark: "rgba(233, 180, 76, 0.11)"
  status-bad-soft-dark: "rgba(242, 118, 107, 0.11)"
  track-dark: "rgba(186, 204, 226, 0.04)"
  dots-dark: "rgba(186, 204, 226, 0.34)"
  fill-dark: "#8fa4bc"
  series-cost-dark: "#346ba6"
  series-invoiced-dark: "#9a86e8"
  swarm-rest-dark: "#6e8095"
  swarm-aside-dark: "#3b4757"
  swarm-quiet-dark: "rgba(186, 204, 226, 0.2)"
  swarm-coming-dark: "#566578"
  glass-dark: "rgba(15, 20, 27, 0.7)"
  glass-solid-dark: "#141b24"
typography:
  wordmark:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "30px"
    fontWeight: 650
    lineHeight: 1.15
    letterSpacing: "-0.025em"
  figure:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.02em"
    fontFeature: "tnum"
  section-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    letterSpacing: "-0.005em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
  status:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
  note:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 400
    fontFeature: "tnum"
  group-label:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    letterSpacing: "0.07em"
  source-tag:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "10.5px"
    fontWeight: 600
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "12.5px"
    fontWeight: 400
rounded:
  bar: "3px"
  bar-large: "4px"
  sm: "6px"
  md: "9px"
  lg: "12px"
  xl: "14px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  gutter: "32px"
components:
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.action-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "32px"
  button-quiet:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "28px"
  button-quiet-hover:
    backgroundColor: "{colors.hover}"
  button-pressed:
    backgroundColor: "{colors.glass-blue-soft}"
    textColor: "{colors.ink}"
  nav-item:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.md}"
    height: "32px"
  nav-item-current:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
  goto-field:
    backgroundColor: "{colors.field}"
    textColor: "{colors.ink-3}"
    rounded: "{rounded.md}"
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    padding: "16px 20px"
  kpi:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.xl}"
    padding: "16px 18px 17px"
  read-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "12px"
  status-over-budget:
    textColor: "{colors.status-bad}"
    typography: "{typography.status}"
  status-needs-attention:
    textColor: "{colors.status-warn}"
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
  glass-chrome:
    backgroundColor: "{colors.glass}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "4px"
  glass-chrome-fallback:
    backgroundColor: "{colors.glass-solid}"
  tooltip:
    backgroundColor: "{colors.glass}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  banner-critical:
    backgroundColor: "{colors.status-bad-soft}"
    textColor: "{colors.status-bad}"
    rounded: "{rounded.lg}"
    padding: "11px 14px"
---

# Design System: Omnie Project

## Overview

**Creative North Star: "The Glass Octopus, Opened Up"**

The world is the app icon: the owner's render of an octopus in frosted ice glass on white
(`apps/desktop/src-tauri/icons/source/omnie-glass.jpg`), its body frost, its ribbons a step deeper, its edges the
glass's darker rim, a fine halftone of dots inside the glass. The app is that icon opened up. A cool white ground with
daylight falling on it from above, a frosted ice sidebar at the window's edge, clear glass panels (white, a cool 1px
edge, a white highlight along the top and a soft fall below), slate ink, and deep glass blue for the one thing to do,
for what is selected and for the keyboard's ring. Light glass is where the app starts (`<html data-theme="light">` in
`apps/desktop/index.html`; `storedTheme()` in `app.tsx` falls back to light); **night glass** is the same system on
deep blue-black with ice edges and ice ink.

It is still a working surface, not a showcase (PRODUCT.md). The glass is material, not effect: the money is never
blurred, nothing glows, no text is a gradient. Only the chrome that opens over the page (menus, lists, tips, Confirm and
the dialogs, Ask AI, Gå til) is liquid glass the page shows through, blurred, with a lit rim and a spring as it opens
(but Gå til, opened many times a day, is there at once);
the owner chose native CSS glass on 2026-12-10 after sharing liquidglass.onemorethink.dev. The honest rules don't move: colour beyond the glass is status and nothing else, always beside a drawn
icon and a word; every figure is exact and names its source; a missing figure is a dash with its reason. The arm's
squared hook, the end of one of the octopus's arms, is the shell's one motif.

The components are shadcn/ui's (new-york) as source in `apps/desktop/src/components/ui`, drawn with the app's own
icons, on Tailwind CSS v4, themed entirely by the tokens in `apps/desktop/src/index.css`.

**How Omnie thinks out loud** (the owner, 2026-12-21: "that level of smarts and intelligence, efficiently added to the
whole of Omnie … never feel slow"). The octopus thinks with its arms and shows what it means in its skin; Omnie works
its figures out before anyone asks and shows them where they can be taken hold of. Seven rules, first met in Nøgletal's
Ordrebogen, for every place that holds a picture of the money. Each place gets the instrument its own question needs
(the owner, 2026-12-21: "doesn't have to be dots, just has to make sense for the app"): the dots are the Ordrebogen's,
not a house style, and an instrument earns its place by answering faster than the table beside it.

- **The Answer First Rule.** A picture leads with one sentence that answers its question, worked out from the figures
  ("Halvdelen af ordrebogen tjener 17,4 % eller mere"), in solid ink at 20px. The sentence changes as the picture does
  and is said to a screen reader (`aria-live="polite"`).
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
  (`headlineAmount`). The exact amounts are the readout's and the key figures'; a chart's table is in whole kroner, and
  says so.
  Nøgletal's At se på is a list of what to fix, not words beside a picture: its amounts are whole kroner ("Over budget
  med 50.827 kr.", the owner, 2026-12-21), the exact one where its way leads and in the export.
- **The Speed Rule.** A frame of moving marks draws in under 8 ms (`e2e/order-book-checks.mjs` measures it); nothing
  draws while nothing moves; under reduced motion the marks are simply there. No dependency for what the platform
  does: Canvas 2D on typed arrays, Pointer Events, ResizeObserver, the Web Animations API (rows that glide to their
  places, FLIP, the press landing in the same frame), native sliders. A press is answered within 100 ms
  (`e2e/projects-says-checks.mjs` measures it).

**Key Characteristics:**
- Light glass by default, night glass as the alternative; every token defined once per theme in `index.css`.
- Clear glass panels on a cool ground: white surface, hairline edge, white top highlight, soft fall.
- Slate ink; deep glass blue for the primary action, the selection and the focus ring.
- Budget bars are glass tubes: a clear track inside the rim, the used share in solid glass, an overrun in red.
- The icon's halftone appears in three places only: the 8px bars on a project's page, the sidebar foot's frost, and
  the Ordrebogen, where each dot is money.
- Liquid glass on the chrome that opens over the page only: frosted, blurred, a lit rim; the money stays crisp.
- Glass pills for buttons, and a sliding glass lens under the chosen option of a row; it springs, but not under
  reduced motion.
- The mark is the glass octopus standing alone, cut from its white (the Dock icon keeps its tile); the arm's squared
  hook is the one motif.
- Platform sans, tabular figures, solid ink titles.

## Colors

Cool slate glass and ink, one deep glass blue, three status hues, and two chart series. Each token is defined for
light (`:root`, `:root[data-theme="light"]`) and dark (`:root[data-theme="dark"]`) in `apps/desktop/src/index.css`; the
frontmatter carries the light value under the plain key and the night-glass value under `-dark`.

### Primary
- **Deep Glass Blue** (`glass-blue`, CSS `--accent`): the selection, the caret, the keyboard's 2px focus ring
  (`--color-ring`), the hook beside the current place (`--color-selected`), a pressed toggle's ring. Its soft form
  (`glass-blue-soft`, `--accent-soft`) is the text selection and the highlighted option in a list or menu
  (`--color-highlight`). It is 5.8:1 on the light ground and 9.9:1 on night glass's surface.
- **Action Blue** (`action`, with `action-ink` on it): shadcn/ui's `primary`, the one filled button a card or page
  is for. White on it is 8.8:1 in light; ground-black on ice is 12.9:1 in dark.

### Neutral
- **Daylight Ground** (`ground`): the work area, under a radial daylight wash from above (`--ground-wash`).
- **Frosted Sidebar** (`sidebar`): the window's edge, frost a step deeper than the ground, with a light inner edge on
  its right (`--sidebar-edge`). In night glass it is the darkest step.
- **Clear Glass** (`surface`): panels, key figures, the e-conomic card, the current place in light glass. Each pane
  carries the `--sheen` gradient, light at its top edge.
- **Raised Frost** (`surface-2`): a quiet button; the places' lens in night glass.
- **Field** (`field`): Gå til and every input.
- **Hairline** (`line`): every border by default (the base rule sets `border-color: var(--line)`).
- **Rim** (`line-strong`, the icon's darker glass edge, and `rim`, its exact hue): strong lines (an input's border,
  shadcn/ui's `input`, the current place's ring, a pressed segment's ring, scroll bar thumbs) take `line-strong`; the
  bar's tube edge takes `rim`.
- **Hover** (`hover`): the tint under a pointer; shadcn/ui's `accent` is mapped here, since the app's `--accent` is
  its focus blue.
- **Slate Ink** (`ink`, `ink-2`, `ink-3`): text from what is read first to what is quiet. Ink 3 is 4.56:1 on the light
  sidebar and 5.7:1 on night glass's raised frost, its hardest backgrounds.

### Status
- **Good**, **Warn**, **Bad** (`status-good`, `status-warn`, `status-bad`), each with a soft wash
  (`status-*-soft`) for a banner. Each is 5.3:1 or more on clear glass in light and 5.9:1 or more on raised frost in
  night glass.

### Bars and charts
- **Track** (`track`): a bar's clear tube. **Dots** (`dots`): the icon's halftone inside the 8px bar and the sidebar's
  frost. **Fill** (`fill`): the used share, solid glass; it is 4.1:1 (light) and 7.0:1 (dark) against clear glass.
- **Heat** (`heat-1` to `heat-4`): Timer's day shades, the share of Fill each of four steps mixes into the surface:
  15, 31, 47 and 62 % in light, 12, 24, 36 and 50 % in dark. Neighbours are 0.06 or more apart in OKLab lightness
  (the review of 2026-12-21 found 0.047 on white), and the hours' ink stays 4.5:1 or more on the darkest.
- **Series** (`series-cost`, `series-invoiced`, `series-earned`): the charts' three series. Costs in steel blue, the
  glass's slate with enough colour to read as a series; invoicing in violet; work done in burnt orange. Validated with
  the dataviz palette validator, every pair, in both modes (the audit of 2026-12-20, Charts 18): light #26578b,
  #7a62d6, #c8661c on white, dark #346ba6, #9a86e8, #dc7f3a on the dark surface pass the lightness band, the chroma
  floor, colour-blind and normal-vision separation, and 3:1 contrast. In dark mode costs are the quietest of the three;
  at #b9c6d6 they had been the loudest mark on the page. A bar of what is spent is in `series-cost` wherever it is:
  Projekter's Budget brugt, a cost table's Forbrug and a project's page alike (the audit of 2026-12-21, Charts 8);
  `fill` is for a share that measures no series.
- **Work meter** (Underentreprenører' Til beslutning): two bars, at most 13rem, as shares of the contract, each
  labelled with its amount: what the work justifies in `series-earned`, and what is invoiced in `series-cost` (approved
  before at 40 % (60 % dark), this invoice solid, the part past the work in the warning colour, as the sentence that
  says it with its attention icon). Drawn only, aria-hidden: the sentence it stands for is said to a screen reader.
  Forced colours: CanvasText, Highlight and Mark, the two blue parts apart by a Canvas gap. None for a credit note or where the work justified isn't known.

### Glass
- **Liquid Glass** (`glass`, CSS `--glass`): the chrome that opens over the page, frosted white at 72% in light glass,
  blue-black at 70% in night glass, the page blurred behind it. **Solid Glass** (`glass-solid`, `--glass-solid`): the
  same pane, opaque, where a webview can't blur.

### Materials (not colours; in the sidecar)
`--shadow` (a pane's fall and white top highlight), `--sidebar-edge`, `--ground-wash` and `--sheen` are composites
defined per theme in `index.css`; so are the liquid glass's filter, rim and falls (`--glass-filter`, `--glass-rim-*`,
`--glass-fall`, `--glass-fall-tip`), the glass pills' light (`--pill-*`) and the lens (`--lens-*`, `--place-lens-*`).
Their values live in `.impeccable/design.json` under `extensions.shadows`, `extensions.materials` and
`extensions.glass`.

### Named Rules
**The Status Rule.** Red, amber and green mean over budget, needs attention and on track (and their kin), always beside
a drawn icon and a word. An action is never coloured by status; a removal's button is not red.

**The One Blue Rule.** Deep glass blue is selection, focus and the one primary action. It is never a chart series, a
status, or decoration.

**The Contrast Rule.** Every text colour is at least 4.5:1 on every surface it can sit on, in both themes; axe's
WCAG 2.2 A/AA audit (`apps/desktop/e2e/axe-audit.mjs`) runs on every place and open state in both themes.

## Typography

**Body Font:** the platform's own sans (`-apple-system`, SF Pro Text on macOS, Segoe UI on Windows, then `system-ui`)
**Label/Mono Font:** JetBrains Mono, self-hosted (OFL), for machine text only: paths, file names, a setup's JSON or TOML

**Character:** One quiet system face, set at a 14px rem, with weight and size carrying every title. Numbers line up.

### Hierarchy
- **Headline** (650, 30px, 1.15, −0.025em): a page's title in solid ink, with one summary line under it in Ink 3.
- **Figure** (600, 24px, 1.2, −0.02em, tabular): a key figure; its øre and currency quiet at 0.62em in Ink 3 (in a
  negative amount they keep its red); a true minus sign (U+2212).
- **Section title** (600, 15px, −0.005em): a panel's heading; its description under it at 13px Ink 3, at most 68ch.
- **Body** (400, 14px, 1.45); **Label** (500, 14px): a setting's name, the current place.
- **Status** (500, 13px): a status word beside its 16px icon, never wrapping.
- **Note** (400, 12.5px, tabular): a bar's figures, a freshness, a panel's foot saying where its figures come from.
- **Source tag** (600, 10.5px, Ink 3, in a strong hairline, 5px corners): "Budgetark" or "Prognose" before a figure
  from somewhere other than its column's usual source.
- **Group label** (500, 11px, 0.07em, uppercase, Ink 3): the sidebar's Overblik and Opsætning, and nowhere else.
- **Wordmark** (700, 17px, −0.02em): "Omnie" in solid ink beside the mark.

### Named Rules
**The Solid Ink Rule.** Titles and figures are solid ink. No gradient or clipped text anywhere.

**The Tabular Rule.** Every number that can line up with another uses tabular figures.

## Layout

- **The shell:** a sticky, full-height 232px sidebar (200px under 1080px) and the work area beside it, at most
  1480px, its padding 28/32px (24/22px under 1080px). The sidebar is 18px in on the left so the hook sits clear of the
  window's edge: the mark and organization (Omnie's menu), Gå til ⌘K, Overblik (Projekter, Tidslinje, Til rettelse,
  Bemanding), Opsætning (Kilder, Indstillinger), and at its foot a waiting update, the e-conomic card, then the
  language (DA/EN) and theme segments.
- **A page:** its title and summary line, its actions to the right, then its work: a strip of four key figures (two by
  two under a 900px work area), then panels.
- **Responsive by container:** the work area is a size container (`work`); what gives way (a money column, the KPI
  grid) is decided by its width with `@max-[…]/work:` variants, not by the window's.
- **Two by two:** on a project's page, short sections sit in pairs from a 1,100px work area (Budget beside Til
  underskrift, Timer beside Disponeret, Fase beside Bemanding, Montører beside Datakilder; the owner, 2026-12-21),
  equally wide and as tall as the taller; narrower, one under the other in the same order. Each half is the `work`
  container its section lays itself out by. One alone takes the width.
- **Rhythm:** 4px steps; 12px between key figures, 16px under the strip, 20px inside a panel's sides.

## Elevation & Depth

Glass panes on a ground, not floating cards. A pane on the page is depth by its white top highlight, its hairline
edge and a soft, offset fall below, never blur, glow or a halo. Light glass carries the full fall; night glass keeps
only a deep fall and a faint ice highlight. What opens over the page is the one layer above it, and it is liquid glass
(`.liquid`): the page shows through it, blurred and saturated 170%: in light glass blurred 18px and lifted by nothing
(a lift whites out the near-white page and the frost with it), its quiet ink and status hues a step deeper on it
(`--glass-ink-3` #4e5a68, `--glass-bad` #a62c22, `--glass-good` #16643c, `--glass-warn` #7e4d07, 7.0 to 7.2:1 on
white), so it can stay clear enough to show what is behind it; at night blurred 30px and dimmed (brightness 0.85). Its rim is lit and a step darker than white, so a white pane
reads on a white page: in light glass a cool-dark hairline (lighter along the top and the left, deeper at the foot and
the right) with a white line inside its top and left; at night an ice-bright top and left fading to a faint cool foot,
with a hairline outside; under it a soft fall (`--glass-fall`; a tip's is
tighter and darker, `--glass-fall-tip`, as tips sit on white cards). A dialog's page is dimmed by a tint only
(rgba(20, 28, 38, 0.18) light, rgba(0, 0, 0, 0.45) dark), never blurred, so every figure under Gå til or a dialog stays
sharp.

### Shadow Vocabulary
- **Pane** (`--shadow`): every panel, key figure, the e-conomic card and the current place.
- **Glass rim** (`--glass-rim-shadow`) **and fall** (`--glass-fall`, `--glass-fall-tip`): every pane of liquid glass.
- **Pill** (`--pill-shadow`, `--pill-primary-shadow`): a glass button's white top line and small fall.
- **Lens** (`--lens-shadow`, `--place-lens-shadow`): the lens's ring, its lit top-left edge and inner falloff.
- **Sidebar edge** (`--sidebar-edge`): a 1px inner light along the sidebar's right edge.
- **Tube** (`box-shadow: inset 0 0 0 1px var(--rim)`): a bar's track; its fill takes a 1px edge mixed 75% fill, 25% ink.

### Named Rules
**The Crisp Money Rule.** Blur is only for the chrome that opens over the page: menus, lists, tooltips, Confirm and the
dialogs, Ask AI, Gå til. Never on a money surface (a table, a key figure, a bar, a panel, which stay solid and sharp),
and never on the dimmed page behind a dialog, which is tinted only. Frost on the page itself stays drawn (tint, halftone,
highlight).

**The Glass Floor Rule.** Every text colour on liquid glass is 4.5:1 or more, measured on the composited render over
the worst backdrops (a primary button, a red overrun, dark figures; `apps/desktop/e2e/liquid-checks.mjs`), in both
themes. Where `backdrop-filter` isn't supported the pane is opaque (`glass-solid`); under forced colours it is Canvas
inside a CanvasText edge, with no blur and no shadow.

## Shapes

Radii from shadcn/ui's scale on the app's steps: 6px (a chip, a kbd, a count), 9px (a button, a field, a nav item,
a segment group), 12px (the e-conomic card, a banner, a menu), 14px (a panel, a key figure), a pill for scroll bar
thumbs. Bars are 6px tall with 3px corners in lists and 8px with 4px corners on a project's page. Hairlines are 1px.
The one recurring silhouette is the arm's squared hook: down, a rounded corner, along, a short squared turn up.

## Components

### The Mark and the Hook
- **Mark** (`components/shell/mark.tsx`, `public/omnie.webp`): the glass octopus standing alone, on no tile, no
  background and no ring (the owner, 2026-12-10: "The octopus should be standalone not on a app background"). The
  owner's render cut from its white ground with an alpha matte, 384px, transparent outside the octopus, by the pipeline
  in `src-tauri/icons/source/README.md`; nothing is generated. 40px in the sidebar's header beside the wordmark and the
  organization. In light glass a 1px cool-dark contour and a soft lift under it (`drop-shadow(0 0 1px rgba(40, 58, 80,
  0.9)) drop-shadow(0 1px 1.5px rgba(23, 32, 43, 0.3))`) hold its silhouette, arms apart, on the frosted sidebar; night
  glass has neither. The Dock and taskbar icon keeps its white rounded tile.
  Decoration beside words (`alt=""`).
- **Hook:** one 24-unit stroke, the end of an arm. It marks the current place in the sidebar's gutter (12px, weight
  2.5, in deep glass blue, never a bar down the item's side); it turns while something is read or awaited (the
  e-conomic card, `Reading`, a connection, an update being fetched) and keeps still under reduced motion; it sits still
  beside what is empty or new (the first run, a list not read, no AI provider yet, a newer version) and beside Om Omnie
  in the menu and Indstillinger. Nowhere else.

### Buttons
Glass pills (`.pill`, `.pill-primary`): each button keeps its own fill and edge under light falling from above (a
white sheen fading down), a white line along its top edge and a small soft fall; pointed at, the light brightens.
Pressed, it gives to .97 on the spring (`cubic-bezier(0.34, 1.56, 0.64, 1)`, 240ms) and comes back; no press under
reduced motion. The keyboard's ring adds to its shadow rather than replacing it. Under forced colours, no sheen.
- **Primary:** deep glass blue (action blue with action ink) with a white specular line along its top, one per card or
  page at most: the thing it is for.
- **Quiet** (`QuietButton`): a glass pill outlined on raised frost, ink, a strong-hairline border; hover takes the
  hover tint and the brighter light.
- **Pressed toggle** (`PRESSED`, the status filter tabs): in ink, 500, under the row's lens (below). Under forced
  colours, outlined inside its border.
- **Ghost:** nav items, segments, the section bar.
- **Sizes:** a page's actions 32px, a panel's actions and toolbars 28px, a dialog's buttons 32px beside its fields.
  Only colours and ring transition; never opacity.

### Filter tabs (Projekter)
A row of pressed toggles in the list panel's top: Alle projekter, Over budget, Kræver handling, På sporet, Mangler
data, Mangler underskrift, each with a count. A status tab's icon wears its status colour; the two that aren't a status
are in ink. The chosen tab sits under the glass-blue lens, which slides from tab to tab. The last choice is remembered on
this computer.

### Cards / Containers
- **Panel:** clear glass, 14px, hairline, the sheen and the pane shadow; head: section title, actions at the right (20px
  in, 16px from the top). Beside the title, an ⓘ (24px, Ink 3; "Forklaring" and the title to a screen reader) opens what
  the panel is, 13px Ink 3 under it, and where the panel keeps records, a padlock chip ("Kun på denne computer", "Gemmes
  ikke · aldrig til AI", 11.5px Ink 3, hairline, round). In sight under the title only a line of live fact (the next
  instalment, a date, a count). A foot under a hairline for live notes, and the source as a sheet icon and "file ›
  sheet", 12.5px.
- **Key figure:** its own pane, 16/18/17px padding; its label 13px Ink 2 (red with its icon when over), its figure.
- **The e-conomic card:** at the sidebar's foot over the frost: "e-conomic", when it was read (or the hook turning),
  and Læs igen.

### Inputs / Fields
- **Style:** field background, a strong-hairline border, 9px. Native selects are drawn as the same field with the
  drawn chevron.
- **Focus:** the 2px deep-glass-blue ring, 2px out; shadcn/ui's components draw their own ring in the same token.
- **Gå til:** a field-like button (field, strong hairline, 9px, Ink 3) with ⌘K in a Kbd; ⌘K opens the palette at once,
  without the spring. It finds a project by number or name and a place by its name or a word it is also known by
  ("tilbud", "dg", "sprog"), a word's start above a match inside a word. A project's row ends in its status as the list
  draws it: the 14px icon in the status's colour (the glass's deeper tones), then the word.

### Navigation
- **Nav item:** 32px ghost, Ink 2; current: ink, 500, under the places' clear-glass lens (surface in light, raised
  frost in night glass, ringed in the rim with the pane shadow), which slides from place to place, `aria-current="page"`, the hook in the gutter; a count at its end in
  a 6px chip. Each says its shortcut (`aria-keyshortcuts` and a title).
- **Segments:** DA/EN and the theme (moon and sun, with a tooltip word), 24px inside a 9px group; pressed is ink under
  the glass-blue lens. Each theme tooltip sits above its own segment, centred on it, compact (12px on a 16px line, no
  vertical padding), 3px out, so it fits between the segments and the e-conomic card's Læs igen without covering it.
  Indstillinger's Sprog and Udseende are the same segments, with the whole names ("Dansk | English"; the moon and
  "Mørk", the sun and "Lys"), so a choice made in either place looks and works the same: one press, both choices in sight (the
  audit of 2026-12-21, shell 10). A select is for more than three choices, or where an option carries more than its
  name (the phase filter's counts).

### The lens (signature)
`.lens` (`lib/lens.ts` measures the chosen button): one pane of glass under the chosen option of a row that slides to
the next choice on the spring (320ms, `cubic-bezier(0.34, 1.56, 0.64, 1)`, its place, width and height). Under DA/EN,
the theme switch and the status filter it is glass blue: surface mixed 84% with accent, ringed 1px in glass blue, a
specular light from the top left, a lit top-left inner edge and a soft inner falloff (`--lens-*`). Under the sidebar's
places it is clear glass (`.lens-place`: surface in light, raised frost at night, ringed in the strong hairline, with the
pane's fall). Its ring over its fill stands 3:1 or more from its row in both themes (`liquid-checks.mjs`). Until it is
measured, and wherever it can't be, the chosen button still says so in its ink and weight. No slide under reduced motion
(the lens is simply there); hidden under forced colours, where the chosen button is outlined.

### Budget bar (signature)
A glass tube: the clear track inside the rim, the used share solid glass (`fill`) with a white light line along its
top, an overrun in red from where the budget ends. Under it, spent in ink 500, "af" the whole in Ink 3, and what is
left at the right, or how far over in red with its icon. On a project's page the bar is 8px and the track carries the
icon's halftone (`.track.dotted`). The fill and overrun draw in from the left once, when the figures arrive
(`animate-draw-in`, 520ms, `cubic-bezier(0.16, 1, 0.3, 1)`), only under `prefers-reduced-motion: no-preference`. Under
forced colours: a CanvasText outline, the share in CanvasText, the overrun in Highlight.

### The Ordrebogen (signature)
`views/order-book.tsx` on `components/dot-field.ts` and `lib/swarm.ts`: what is sold, as the icon's halftone opened up
into money. Each square dot is a fixed amount (the smallest of 1, 2½ or 5 times a power of ten that keeps the dots at
2.400 or fewer; "▪ 10.000 kr. solgt" beside the title), piled in half-point columns by the DG each project is expected
to end at, a project one band in its column, at most 5px apart on whole device pixels, as few across as still fit so
a short pile stands as spires. At rest the dots are `swarm-rest` (the bars' solid glass, 4.1:1 on white, 4.4:1 at
night), and the DG the sentence names stands among them as a dashed Ink 2 line to the axis, its figure at the top on
the panel's colour ("17,4 %"), gone while a slice is taken (the review of 2026-12-21). An axis label at either end
starts or ends at its line, inside the plot. Dragging across the pile takes a slice: its dots turn deep glass blue (the One Blue Rule: selection), the turn
spreading from the pointer in at most 260ms, the rest step back to `swarm-aside`; a dashed glass-blue frame stands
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
- **Status badge:** a 16px drawn icon and the word, 13px/500, in red, amber or green; Ink 2 for the statuses that say
  what is missing (not read, no Budgetark, not in e-conomic, closed).
- **Banner** (`.banner` ok, warning, critical): the status hue's soft wash, a 22% border of it, its own 16px icon drawn
  as a mask in that hue, 12px, and a live role. Under forced colours the icon is CanvasText.

### Menus, dialogs and Confirm
- **Liquid glass:** every menu (Omnie's, the export menu), select list, tooltip, Confirm, the native dialogs
  (`DIALOG`: Bemanding's, Gå til), and Ask AI's drawer are panes of liquid glass (see Elevation & Depth), 12px for a
  menu or list, 14px for a dialog. The highlighted option wears glass-blue-soft.
- **Motion:** in place at once; with motion allowed, a menu, a list or a dialog springs open from .96 to its size out
  of where it was opened from (a native dialog from its top), fading in, 240ms on `cubic-bezier(0.34, 1.56, 0.64, 1)`.
  A tooltip keeps the 120ms fade and 2px settle (`cubic-bezier(0.16, 1, 0.3, 1)`). Nothing moves under reduced motion.
- **Tooltips:** a glass chip with ink text, 6px from its trigger, no arrow, the tip's tighter fall.
- **Confirm** (`components/confirm.tsx`, on AlertDialog): every removal is asked first: a question for a title, what
  goes, Annullér and the removal's own words. Escape and Annullér leave everything as it was, and the focus returns to
  the button that asked.

### The sidebar's frost
`.frost`: the icon's halftone (4px grid) settles into the sidebar's foot, 240px tall, fading out upward before the
places, behind the e-conomic card. Hidden under forced colours.

## Places

How each place behaves, carried over from before the glass world and kept current. Where a line names a colour or a
surface, the glass world above governs it: Surface 2 is the glass panels' second step, a figure is in solid ink, and
the hook is the arm's squared end.

### The list and a project's page

Redrawn on the new system (DESK-059): written in Tailwind on the shell's tokens with shadcn/ui's components, their
old rules gone from `styles.css`. The pieces they share are in `src/components/panel.tsx` and `src/components/page.tsx`.

#### Panels and actions
- **Panel:** shadcn/ui's Card look (Surface, 14px, Hairline, the top-edge light) on a `<section>` named by its heading,
  15px/600 section title, 20px sides. Never nested: a key figure inside Hvor ender vi? is a cell, not a panel.
- **Actions:** every page and panel action is the quiet button (outline on Surface 2, ink, Strong Hairline: Spørg AI,
  Eksportér, Hent fra e-conomic, Fjern parring, Sæt på projektet), one primary where a panel is for it (Par). The
  search is shadcn/ui's Input on Field with the 15px search icon inside. Their sizes are under Components, Sizes.
- **Loading:** what reads says so, quietly, and holds its place so nothing jumps when it arrives: the hook turning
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

#### An empty list
- **Style:** read and empty (a first run), the list is a Panel (at most 760px, left under the title) that says what Omnie needs rather than one grey sentence (the QA run of 2026-12-09): the hook and "Ingen projekter endnu" (15px/600), under it "Omnie finder jeres projekter to steder. Sæt et af dem op, eller begge." in 13px Tertiary Ink, then a row each, parted by a hairline: the Budgetark folder (the folder icon; what it is, or "/sti har ingen Budgetark endnu." once one is chosen) and Omnie Connect (its icon; what it reads, or that it is set up with no projects yet), each with a quiet 32px button with the forward chevron at its right ("Vælg mappen" or "Skift mappe", "Sæt Omnie Connect op" or "Åbn Omnie Connect") that opens that section of Indstillinger. No key figures, no export and no Spørg AI. A list that couldn't be read is not called empty: its banner says why, and under it one calm line with the hook and "Se Kilder".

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
- **The page's loudest figures:** the two expected figures are 38px/600, the page's largest, as "Hvor ender vi?" answers first; the panels under it (Tilbage af budget, Mangler at fakturere, the original DB) are secondary, their figures 24px like the key figures. How a figure is worked out (the pace line's estimate, the forecast's rule) waits behind one quiet disclosure each, "Sådan regnes det" / "Sådan laves prognosen", 12.5px, the summary in Secondary Ink as every summary is, the text in Tertiary Ink, at most 68ch; a fact about the figures (the sheet's cost to date beside e-conomic's) stays in view.
- **Key figures that disagree:** once Fra e-conomic is read, a key figure from e-conomic's project card says where the read came to something else, as a note under it: "Bogføringen siger 413.750,50 kr.: se Fra e-conomic" under Omkostning til dato, "Fakturaerne siger …" under Faktureret; to the øre as shown, for the pairing it was read for, and nothing where they agree. In the panel, the invoices beside the card's invoiced total, as the booked cost is.
- **The verdict:** under the two figures, the expected dækningsbidrag against Budget PROJEKT's, as a status line, 14px/500, tabular figures: the over icon and red for "DB ender 137.477,75 kr. under det oprindelige budget", the on-track icon and green for "… over det oprindelige budget", ink for "DB ender som i det oprindelige budget"; the words carry it, the colour only repeats them. Under it, 12.5px Tertiary Ink, what it is measured from: "Oprindeligt budget (Budget PROJEKT): DB 320.000,00 kr., DG 17,4 %." ("tab" for a loss, as the key figure says "Forventet tab"; no DG where nothing is sold). No verdict where Budget PROJEKT's DB isn't known; only the original where the expected isn't.
- **Invoicing against progress:** under the verdict, one 13.5px line in ink that names its basis first: "Efter omkostning: ca. 587.794 kr. ikke faktureret (brugt 97 %, faktureret 65 %)." ("… faktureret forud …" when ahead; "Efter omkostning: faktureringen følger arbejdet (…)" within 1 % of the contract), whole percent and whole kroner: what the work is worth, never what may be invoiced. Stade on the same page goes by the percent done set in it and gives its own amount; the basis named on each keeps the two apart (audit C12). Under it, 12.5px Tertiary Ink, how, that Stade can give another figure, and that ("Et skøn: … Det siger ikke, hvad der må faktureres: det afgør aftalen (en betalingsplan, materialer købt tidligt)."). Nothing where the contract, what is invoiced, the cost to date or the expected cost isn't known, or what is invoiced is below nothing or past the contract (changes not yet signed may be billed) (lib/pace.ts).
- **Hvorfor:** under a hairline, a 13px/500 Secondary Ink heading; first, in ink, how far the cost budget is regulated from the original ("Omkostningsbudgettet er reguleret op med 100.000,00 kr. i forhold til det oprindelige"), where it is; then the three lines furthest past their budget, judged as the cost table judges them (its Tilbage below zero): the over icon in red, then "14 Glas: 33.418,95 kr. over, 116,6 % af budgettet" in ink, 13.5px, tabular figures. Each is a button: it scrolls the line's row to the middle of the view and gives it the focus (the 2px focus-blue outline inside the row). More over says "og 4 linjer mere over budget"; lines that can't be read say so in amber with the attention icon ("1 linje kan ikke læses"); "Ingen omkostningslinjer er over budget." only where every line was read and none is over. The row takes the focus only while it has it, so a row clicked with the mouse shows no ring.
- **The rule:** last, a 12.5px Tertiary Ink paragraph, at most 88ch: each cost line ends at its revised budget, or where it stands if already over, and never below what e-conomic has booked to date; revenue the approved one, the contract and signed changes; not counted, costs not yet booked and purchases ordered. Above it, where the sheet's cost to date differs from e-conomic's, both, as the cost table says them. A line or total row that can't be read, or lines short of the sheet's total, make both figures a dash with why, never 0. No Budgetark, no panel.
- **Sections bar:** under the title, a bar of ghost buttons, 28px, 13px Ink 2 (ink on Hover, 7px radius) over a hairline, on the ground colour, sticky at the top of the window while the page scrolls, named by short words: Budget, Økonomi, e-conomic, Betalingsplan, Stade, UE, Timer, Tilbud, Disponeret, Fase, Bemanding, Kilder, only those the page has (two at least), in the order the page has them: the money first, then what is set by hand, then who is on the job, then where it comes from (audit Sales 10). Each scrolls its section's heading to just below the bar (or into view, near the page's end) and gives it the focus. On a phone it stays one row and scrolls sideways.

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
- **Style:** a panel above the key figures on a project page with problems, and one per sheet on Til rettelse (`FixPanel`): a section title, then each problem on its own line with a 16px amber attention icon and the sentence (amounts in kroner, months by name, the cell named: "(celle F42)", once: not where the sentence names it already, "Celler uden et tal …: F42"), then the file name in mono, with "Læs igen" (quiet, the refresh icon; "Læser…" with the hook turning) at its right: the sheets read again once this one is fixed, the one thing to do next. Budget PROJEKT's lines that don't add up to Indtægter i alt or Omkostninger i alt, beyond the import's rounding (half an øre a line, and one more), are one of them ("En total stemmer ikke (indtægter, Budget PROJEKT): 1.000 kr. mod 1.050 kr. (celle B6)"; a total's sentence names the column it was checked in, by its standard name), said first: a row without a label counts in the sheet's total but in none of the lines, so Solgt or the dækningsbidrag is a dash rather than a figure short or over. Figures in a month column still headed "mdr", which the import only warns about but no month counts, are one more line ("Tal i en månedskolonne uden måned …").

#### Fra e-conomic
- **Style:** on a paired project's page, under Økonomi, a panel: the heading "Fra e-conomic" with "Hent fra e-conomic" (the quiet button, the refresh icon; "Henter…" with the hook turning in its place while it reads, "Hent igen" after) at its right, the padlock chip "Gemmes ikke · aldrig til AI" beside the title, and behind its ⓘ what it is ("… læst fra e-conomic, når du beder om det, til i dag."). While the first read runs, the table's place is held by a still skeleton (a caption, three lines, a total) and the panel is `aria-busy`. Read, a plain table: the cost type's number in Tertiary Ink, its name ("Uden omkostningstype" where e-conomic gives none), the amount right-aligned and tabular; the total bold over a Strong Hairline. Under it "Faktureret netto: 650.000,00 kr. på 3 fakturaer." (singular for one; "Intet faktureret endnu."), then "Hentet for 2 min. siden, til 15. december 2026." in Tertiary Ink. A read that fails says why in a critical banner in the panel. Where the connection gives only one half (the invoicing, or the costs by type), the panel is still offered: its intro says which ("… Omnie Connect giver endnu ikke omkostningerne efter omkostningstype."), and only that half shows, with no empty table. Once read, the intro follows what came back, so it never promises a half that isn't there; the screen reader's line says a half that isn't given.
- **When:** only when the person asks (ADR-0002), and only where the project is paired and its connection grants at least one of the reads (project-cost-totals, project-invoiced); with neither there is no panel, rather than a button that can only fail.

- **What the costs are:** the table's caption says so, above it in 13px/500 Secondary Ink: "Bogført på projektet efter omkostningstype", and its total row "Bogført i alt". They are the cost booked on the project, not the project card's figure: e-conomic's card doesn't always count everything booked. So under the table, where the project's cost to date is e-conomic's card, one line sets them side by side, with when the card was read (with the project list, often before the booked cost): "Det samme som e-conomics projektkort (hentet for 4 min. siden)." to the øre as each is shown, or "e-conomics projektkort (hentet for 4 min. siden) siger 1.610.450,50 kr., 1.098.700,00 kr. mere end det bogførte." (or "mindre"), and under that, muted, why they can differ ("Projektkortet tæller ikke altid alt det bogførte på projektet med, og det kan være hentet, før det seneste blev bogført. Tallene ovenfor er bogføringen."). Nothing is compared with a cost to date from the Budgetark, or one whose read time isn't known.

#### Betalingsplan
- **Style:** on a project's page, after Fra e-conomic, a Panel only where the project's workbook has a Faktureringsskema: its PanelHead the title "Betalingsplan" with the inline tag "Faktureringsskema" (its source, as every figure in it), and "Raterne og tillæggene, som arbejdsbogens Faktureringsskema har dem, ekskl. moms." Then four figures, 13px Ink 2 labels over 20px/600 tabular amounts (not the ink gradient: these are the panel's, not the page's key figures): Kontraktsum, "Aftalt i alt (kontrakt + tillæg)" (the rows' total), Faktureret, and Mangler at fakturere with "Aftalt i alt − faktureret" under it in 12.5px Ink 3, so it is never read against the contract alone; two columns under a 760px work area.
- **Næste rate:** one 13.5px line, "Næste rate: Betaling efter montage af altaner og døre · 644.000,00 kr.": the first instalment not invoiced whose amount is more than 0 (never a 0, a blank or a deduction) (one that can't be read counts, its amount a "?"); change orders aren't instalments. "Alle rater med et beløb er faktureret." where none is left.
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
- **Style:** a quiet path above the title, 13px: the parent ("Projekter") as an Ink 3 button, 500, that turns ink on hover, the 14px forward chevron in Ink 3, and the current page ("039 Amagerbrogade 140") in Ink 2, cut with an ellipsis.


### I dag

The first place in the menu, where the organization's records can be had: what needs the person now, from every module,
only what their role may do. One sentence says what acting is worth ("592 t kr. kan faktureres, og 5 fakturaer venter på
dig") and counts down as things are done. Then up to three panels, each left out when empty: **Fakturér** (instalments
whose day has come, the largest first, then the coming week's; the line asks for the invoice's number), **Godkend**
(subcontractors' invoices, one press each, the arrow to Underentreprenører for the rest), **Følg op** (a stade not
written, hours not approved, a job sold without a payment plan; each with the way there). A line: what and whose, 14px/500,
its details in 13px Ink 3 with lateness in its status colour and icon; the amount, 16px/600; its action, in a column of its
own, under them where the work area is under 760px. Omnie opens here the first time each day, and where it was left later the same day; a new organization on Projekter, where
Kom i gang is (lib/start-place.ts). With nothing to do: the good mark and "Alt er sendt, besluttet og
skrevet."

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

#### Økonomi: costs by type
- **Style:** a Panel under the project panels, titled as every panel (15px/600), with, at its right, how many lines are over budget (red, with the over icon), how many can't be read (amber, with the attention icon), or "Ingen linjer er over budget" in Tertiary Ink. A compact table (9px row padding): the sheet's line number in a narrow column of its own (Tertiary Ink, right-aligned), so every name starts at one edge; the cost type, whole (the QA run of 2026-12-09 found a long one cut while the figures had room), wrapping where the column is narrow (a name of slashes too), its full name as its title; Budget, Brugt and Tilbage right-aligned in whole kroner; and Forbrug as a thin bar with the whole percent beside it.
- **Blocks:** lines the sheet adds up under its own subtotal sit under a bold heading row carrying the block's name and sum, indented 30px; a block of one line is just the line. A Strong Hairline separates blocks and the bold "I alt" row.
- **Past the budget:** the line's name carries the 14px over icon after its last word, held to it so it never floats off a wrapped name (with "Over budget" for screen readers), and Tilbage says "30.720 over" in red. Lines with no amounts are hidden behind "Vis N linjer uden beløb".
- **A figure there isn't:** a mark in Tertiary Ink with its reason as title and screen-reader text, never 0: a dash (–) for "Tom i arket", a blank cell, and a "?", as the chart marks it, for a figure that can't be read: "Cellen i arket er ikke et tal" for a cell holding #REF! or text, and "For stort til at regne præcist" past 18 digits. A sum resting on an unknown is unknown too, and says "Bygger på en celle i arket, der ikke er et tal"; an error in a row merged into a line, or in a row among the lines that is none of them, counts.
- **Narrow (820px work area):** names wrap as they need; the Forbrug bar gives way and its percent stays; the table scrolls inside its panel rather than widen the page.
- **Under it:** where the figures come from ("Fra Budgetarket …"), and, when the list's cost to date is e-conomic's and the sheet's own differs, both amounts in one sentence that ends on a word, not on "kr.".

#### Økonomi: budget edits ("Justeret i Omnie")
- **What:** a cost line's revised budget set in Omnie, so a forecast can be brought up to date without opening Excel. It is the amount, an optional note (at most 200 characters) and when it was set; never written to the Budgetark, which Omnie only reads. Kept as `budget-edits.json` beside the settings, readable by the user alone and saved whole or not at all (`budget_edits.rs`), as the crew plan is. It never goes to e-conomic, Omnie Connect, an AI or an agent: the AI and MCP read the Budgetarks' own figures in Rust, a test holds that no module but `budget_edits.rs` and the wiring names the edits, and Spørg AI says so where the figures asked about carry one ("Budgetjusteringer i Omnie sendes ikke med: AI ser Budgetarkenes egne tal.").
- **Editing:** the cost table has a last column whose header is named for a screen reader only ("Justér"); each line whose own budget is a figure or a blank cell, and whose number and name are the sheet's only, has a ghost "Justér" button there (28px, 13px Ink 2; its name "Justér budgettet for 14 Glas"; 4px sides where the work area is under 820px, so the table still fits a 900px window). It opens the editor as a row under the line, on Surface 2: "Justér budgettet for 14 Glas", that it is kept on this computer and the Budgetark's own figure isn't changed, then "Revideret budget (kr.)" (a field drawn as `FIELD`, right-aligned, tabular, focused and selected on opening) with "Fx 1.234,50" under it, and "Note (valgfri)". Gem (primary), Annullér (quiet), and, on an edited line, "Fjern justering" (quiet, asked first in the Confirm dialog). Escape cancels; the focus goes back to the line's Justér button whichever way it closes. The editor is as wide as the panel shows (at most 760px) and held at its left edge, so it stays whole when the table scrolls sideways.
- **Amounts:** typed the language's way: "1.234,50" in Danish ("1 234,50" and a trailing "kr." too), "1,234.50" in English; thousands separators must group by threes, or it isn't an amount (a Danish "1.5" is neither 1½ nor 15). Zero or more, at most two decimals and 12 whole digits, parsed exactly (BigInt) and sent to Rust as an exact decimal, which checks it again. A refusal is a critical banner under the fields, in words ("Det er ikke et beløb. Skriv det som 1.234,50.", "Et budget kan ikke være under 0 kr.", "Højst to decimaler (øre)."), the field marked invalid and described by it; nothing is sent. A budget below zero is refused: the model's amounts are signed and a Budgetark may hold a credit line, but a credit belongs in the sheet.
- **Showing it:** an edited figure carries the "Justeret i Omnie" tag (`TAG`, Ink 3: a source, never a status colour) before it and the Budgetark's own figure under it in 12px Ink 3 ("Budgetark 201.628"); where the work area is under 820px the tag stands over the figure, and the tag and "Budgetark 201.628" wrap to about 6em, so an edited table still fits its panel at 900px. The same on its block's sum and on I alt, which move with it. Under the line's name: "Justeret 15. december 2026 kl. 11.00 · its note". The key figure Omkostningsbudget names "Justeret i Omnie" as its source and "Budgetark 1.520.000,00 kr." under it; Tilbage af budget, the status, Hvor ender vi?, the lines over budget and Penge pr. uge all follow the edit (lib/adjust.ts applies the edits once, to the portfolio every place shows). Hvorfor says how far the edits move the budget ("Justeret i Omnie: budgettet er 48.372,00 kr. højere end Budgetarkets"), apart from the sheet's own regulation. In the list, under the budget bar: the tag, then "1.694.812 · Budgetark 1.520.000"; the list's Tilbage af budget adds the edits in and says on how many projects. Penge pr. uge says "Med budgetjusteringerne i Omnie." where a project it places has one.
- **Undo:** under the panel's head, a live region says what the last change did ("Budgettet for 14 Glas er justeret.") with "Fortryd", which puts the line back as it was (its edit before, or none) for as long as the app is open; then "Fortrudt: 14 Glas er som før.", and the focus goes to the line's button.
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
- **Style:** a place in the sidebar under Overblik, its head a PageHead. One Panel: a key (`ChartKey`) ("Arkets måneder", "Måned med tal"), a header of months (short name; the year under the first month and each January; this month in ink and bold; past 18 months only every third month, each January and this month are named; and where a month is narrower than a label needs, 34px for month names and 44px for years, thinned further so no two names come closer than that, this month kept first, then each January's year anchored on the first kept month of its year when January itself was suppressed, `spaced` in lib/timeline.ts), and a row per project, earliest start first. Its months are the shown rows', this month, and the summed months' below (a Før opstart counts in the month before a sheet's first), so the two axes cover the same months.
- **Row:** a full-width button, 42px high, with a hairline under it: the status icon in its status colour (never the bar's), the number in Tertiary Ink and the name cut to one line, and under them, where one is set and read, the project's phase in Tertiary Ink at 12px, cut to its line (it never takes the name's room; none set, nothing there), then the project's track. The sheet's months are a hollow span outlined 1px in Tertiary Ink; each month with figures (an amount other than zero, or a cell that can't be read) is a solid Secondary Ink block with a 2px gap between months, so the two differ in shape as well as shade, each above 5:1 against the panel. One 1px Secondary Ink line runs down all rows at this month. A focused row's ring is drawn inside the row and inside the pinned name cell.
- **Reading it:** the row's spoken label and title give its months, how many of the sheet's month columns have figures, the last month with figures, its status; where a phase is set and the phases are read, the phase follows the project at the label's start ("036 Strandvejen 12 Udførelse: …"), as it is seen, so the words seen begin the name (WCAG 2.5.3); Enter or a click opens the project, whose breadcrumb then leads back to Tidslinje. "Kun i gang" (the quiet toggle, its count in the sidebar's chip) keeps the projects whose months include this month and that aren't closed; with none, it says so without a header.
- **Narrow:** the names stay pinned at the left while the months scroll under them, and the months open with this month two thirds across the months in sight, right of the names (the review of 2026-12-21 found it a fifth across on a phone: two thirds of the whole scroll area, under the names).
- **Under it:** how many Budgetarks have months without a year, how many have no month columns, how many hold too much text to lay out, how many have month columns that can't be placed (out of order, a month twice, or a heading that isn't a month; "se Ret") and aren't drawn, and how many projects have no Budgetark (singular forms for one), and where the months come from. With nothing to lay out, the page says which of these it is; only with no Budgetark at all does it point to the folder.
- **All projects, month by month:** under the timeline, a section of the page (its heading an h2, naming the table too) holding the month panel of a project's page (chart, readout, table) for the projects the timeline shows, added up: costs and invoicing per month, every month from the first to the last. Each project's Før opstart is counted in the month before its own first month, as the web app dates it, and a note says so when any is. Sums are exact (BigInt over 10⁻¹² units); a month in which any project's cell can't be read is "?", resting on a bad cell, never short, and a note names the projects holding such a cell (up to five, then "2 flere"). A month with nothing reads "Intet registreret i måneden", not a blank cell. A sheet with more months than a Plan carries, or with figures in a month column still headed "mdr" (in no month), is left out and said with that reason; a sheet the timeline leaves out isn't in it either. "Kun i gang" applies to it too. Its chart runs over the timeline's months (blank before its first, its running totals carried after its last; the table and the export keep its own months) and, where the timeline's months fit without scrolling, starts its plot under them (260px in, 190px under an 820px work area), so each month's bars sit under that month's column (the QA run of 2026-12-09 found the two axes starting on different months). Its labels, as every month chart's, are thinned to the room a column has and run past a narrow column rather than be cut ("Se…").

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
- **Style:** the quiet "Eksportér" button (32px among a page's actions, 28px beside a section's heading) with a 15px download icon and the drawn 14px chevron (turned up while open), in a view's actions (the list, Tidslinje, after "Kun i gang") or at the right of a section heading (a project's Økonomi). It opens a menu of the two kinds, "Excel-projektmappe (.xlsx)" first, then "CSV-fil (.csv)": under the button, right-aligned, drawn as Omnie's menu (liquid glass, its rim, 12px radius, 4px padding, springing open from its top right); its items in ink, the selection's tint under the pointer and the focus, and an inset 1px ring of Focus ink where the keyboard put the focus. It is a menu button: it opens on its first item (on the last with ArrowUp), the arrow keys (wrapping), Home and End move, Escape and a choice close it and return to the button, and a press elsewhere closes it, leaving the focus where the press puts it. While a save is under way the button is faded and does nothing, but keeps the focus. After a save, "Gemt som projekter-2026-12-07.xlsx." in Tertiary Ink, its full text as title, the file's name always whole and only the folder before it cut, at its start ("Gemt som …el/Desktop/økonomi-036-….xlsx."; the QA run of 2026-12-09 found the name itself cut): in the list, just under the button in the gap below the header, so showing it moves nothing; beside a section heading, to the button's left. A failure says why in red, in words, beside the button where it may take several lines; a cancel says nothing. Actions wrap rather than run off a narrow window.
- **The workbook:** the same content as the CSV file, a sheet per table: the list on "Projekter" (its heads and the number and name kept in view; last, what waits on a signature, "Ikke underskrevet" and "Ikke underskrevne ændringer", for the projects the list's Til underskrift shows, an amount not known empty beside how many, so the columns before stay where they were; and last, once a project has a phase, "Fase": the project's phase, "Ingen fase" where none is set); the timeline on "Tidslinje" (a row per project shown, "Kun i gang" applying: its first and last month, its month columns and months with figures as whole numbers, its last month with figures ("ingen tal endnu" without), whether it is under way in this month, named in the heading ("I gang i december 2026"), months past the 120 a Plan carries, and last, once a project has a phase, its phase as the list has it; then, as the page says them, that nothing is under way, that only the projects under way are in it when "Kun i gang" is on, what isn't on it, and where the months come from) and, when there is one, the months added up on "Alle projekter, måned for måned" with what its panel says under it, worded for a file ("på tidslinjen"; a month that can't be added up is an empty cell with "Bygger på en celle …" beside it; "Ingen måned har tal endnu." when none has); a project's finances on "Omkostninger efter type" and "Måned for måned", and, where its Budgetark names unsigned changes, "Til underskrift" (each change by the sheet's own words, its figure in Budget PROJEKT, empty with "Cellen i arket er ikke et tal …" beside it where the cell isn't an amount, and its cell; "… og 3 flere i arket." past the 20 a Plan names; from a sheet holding too much text for its lines and months, Til underskrift alone, under a line saying so, the export shown for it), and where the workbook has a Faktureringsskema, "Betalingsplan" (each instalment and change order: its kind, amounts ex. and incl. VAT, invoice date as YYYY-MM-DD, number and amount invoiced, its state; then I alt, Faktureret, Mangler at fakturere and the contract sum in bold; a figure that isn't one empty with why; the sheet's notes and which sheet of which file under it; one that can't be read, why, and no rows), each under the project's name (bold, 13pt) and its file (grey), the table's title in bold, its heads bold over a thin line and kept in view, the total bold, notes grey. Amounts are numbers in a "#,##0.00" format and counts whole numbers in "#,##0", which a spreadsheet shows in its reader's own separators (1.234,50 in Danish); a spreadsheet holds them as doubles, 15 significant digits. Text is an inline string, never a formula, shown as written (Excel's `_xHHHH_` escapes are escaped). Columns are as wide as their widest cell, 8 to 60 characters. The same report gives the same bytes. Written in Rust from the cells the page sends (`omnie_files::xlsx_write`), read back in tests by Omnie's own reader.
- **Only some:** the list is exported as shown, its filter and search applied, and when that is fewer than every project it says so under its rows ("Kun de viste projekter: 2 af 7 (Over budget, søgning “Allé”)."), so a part is never read as the whole.
- **The file:** CSV a spreadsheet opens in the person's language (Danish: ";" and decimal comma; English: "," and decimal point), UTF-8 with its byte-order mark, every amount exact and without thousands separators, a missing figure an empty cell with its reason beside it, every figure's source in its own column, and when e-conomic was read on each row that uses it ("Tidspunkt ukendt" were it ever unknown). Lines or months left out of a long sheet are said, as the page says them. Text is safe by construction, whichever separator a spreadsheet opens the file with: every text cell is in quotes; a straight quote inside it becomes ”, so the only quotes in the file are those around cells; every control character and line break is a space; text never ends in ";", "," or a space; and a formula sign (=, +, -, @ and their full-width and other look-alike forms, past any spaces or zero-width characters) gets an apostrophe wherever a cell could begin, at the start and after any ";" or ",". Text is normalised (NFKC) first, so look-alikes are plain characters before any rule applies, and a straight apostrophe is ’, so the only apostrophes left are the guards. Checked with Python's csv on hostile names, read with ";", "," and tab, with and without the byte-order mark, sniffed, and after NFC, NFKC or ASCII transliteration. Not covered: readers set to quote with the apostrophe or to split on a space, "|" or ":", and a file transliterated to ASCII and then sniffed for its quote character.

#### Kept on this computer
- **What:** the language, the theme, whether to check for updates (and when the last check was answered), the list's order, filter tab and phase filter, Tidslinje's "Kun i gang", and the place in the sidebar the app was left on, so it opens where the person was. While the app is open (never stored), the list's search too, and where it was scrolled to, which it opens at again back from a project's page. Never a project: a project's page reopens as the place it was opened from. Only choices of how to look are kept, never a figure, a name or a project's number; a value it may not be (an older version's, or one edited by hand) is the default. (Budget edits, the crew plan and the projects' phases are kept in files of their own beside the settings, not here: see Økonomi: budget edits, Bemanding and Fase.)

#### Spørg AI
- **Drawer:** it opens over the page at the window's right edge, the window's full height, 380px wide (at most the window less 48px), liquid glass the page shows through, blurred, its lit rim on its left, 24px 22px padding, its own scroll; no scrim. Nothing on the page moves or reflows when it opens (the UI/UX critique of 2026-12-08 found the key figures and tabs rearranging). Escape closes it from anywhere on the page, not only from inside it (it covers part of the page, so whatever has the focus there, it can be put away without moving the focus first; WCAG 2.2, 2.4.11), except while a modal dialog is open over it. It covers the right of the page while open, the opening button among it: the person closes it with ✕ or Escape. With no provider set up, the focus goes to its heading, which says so. Scrolling within it doesn't scroll the page.
- **Look:** its title 15px/600, the close a 28px ghost icon button (Ink 3, ink on hover); the provider a native select and the question a textarea, drawn as shadcn/ui's field with 12.5px Secondary Ink labels above; "Vis hvad der sendes" and "Send" the primary button, "Annullér" quiet; what will be sent and the answer each under a hairline, 14px/600 headings, machine text in mono on Field (`PAYLOAD`), a long address wrapping inside the drawer rather than running past it.
- **Where:** a quiet "Spørg AI" button with the 15px ask icon in the list's actions ("Spørg til projekterne"; only while there are projects to ask about) and in a project page's header ("Spørg til 036 Strandvejen 12"). From a project's page only that project's figures are sent, and the panel says so under its title ("Kun dette projekts tal sendes, og først når du har set dem."). Either way the person sees exactly what will be sent before anything is. A project of which nothing may go (one only in e-conomic, while e-conomic's figures go to no model) says so in words instead of sending an empty question. Opened, the focus goes to the question (its placeholder asks about the project on a project's page); Escape or ✕ closes it and the focus returns to "Spørg AI". Going to another project starts its page afresh, the panel included. A new request clears the last preview first, so a failed one leaves nothing older to send. Each step leaves the focus where the person goes on: on what will be sent, on the answer after Send, back on the button after cancelling a preview, and on the question after an error (which is announced); only if the person is still in the panel, as an answer can take a while and the focus is never pulled back from elsewhere. In the AI settings a saved key keeps the focus in its field and is announced; a removed provider leaves it on the list's heading; "Fjern" and "Kopiér" say which ("Fjern Anthropic · claude-…").

#### Til rettelse
- **Style:** a place in the sidebar under Overblik, after Tidslinje, with the attention icon and a count chip of the Budgetarks with something to fix (none at nothing). The page: its PageHead, the title, "3 ting at rette i 2 Budgetark" (what a Plan leaves out counted too; singular forms), the export menu in its actions, then the problem panel above for each such sheet, in the list's order, its heading the project (the number in Tertiary Ink, then the name; weight 600, underlined on hover as a link), a button that opens the project, whose breadcrumb then leads back to Til rettelse. A sheet whose problems were too long for its Plan to carry says how many there are ("5 ting at rette i arket, som ikke kan vises her."); one with some listed says how many more ("… og 1 til i arket."). Under them: how many files couldn't be used, as Kilder words it ("Se Kilder"), and where this comes from. With nothing to fix it says so ("Intet at rette i Budgetarkene."), with no export; with no Budgetark at all it points to the folder.
- **The file:** a row per thing to fix: number, project, file, the sentence without its cell, and the cell in a column of its own; what a Plan leaves out ("… og 3 flere i arket.") on its own row; then the notes.

#### Bemanding
- **Style:** a place in the sidebar under Overblik, after Til rettelse, with the two-people icon; ⌘4. The title, "2 på holdet · Gemmes kun på denne computer: sendes aldrig til e-conomic, Omnie Connect eller en AI.", and in its actions "Tilføj person" (quiet) and "Sæt på projekt" (primary, faded until someone is on the crew), 32px. With no one yet it says what to do instead of a panel.
- **The plan:** one panel. Above it "Tidligere" and "Senere" (quiet, 28px, with the back and forward chevrons) move four weeks, "Denne uge" (faded when shown) comes back, and "Uge 51 til 9" says the weeks shown, to a screen reader too as it changes. A header of the weeks shown (twelve where they fit) by ISO number, the month's short name under the first week and each new month, this week in ink and bold; then a row per person by name, as Danish sorts it, with a hairline under it. The name (and the trade in 12px Tertiary Ink) is a button pinned at the left that opens the person; only the whole weeks that fit are shown, never one scrolled out of sight (the QA run of 2026-12-09 found weeks 7 to 9 hidden at 900px under "Uge 51 til 9", so someone booked then looked free): twelve in the usual window (200px names, 56px a week at least; under an 820px work area 168px and 52px, so eight at a 900px window), and the weeks' line, who is free, the money per week and the export follow what is shown. The bar of weeks' buttons keeps to one row at any width, Fag's field giving way first.
- **Bars:** what someone is on is a 28px bar across its weeks, Ink text on a 16% tint of its project's colour with the colour itself as a 3px leading edge, a 6px radius, its project's number in 600 and its name cut to one line; hover takes a 28% tint. The colours are five, by project number: blue, orange, aqua, violet, magenta (`--project-1, 2, 3, 7, 5`, validated in that order for every colour vision, light and dark); a sixth project and on are slate. Never yellow, green or red: those are status (the Status Rule), and a double booking's week is amber. A plan going on before or after the weeks shown ends square at that edge, and its spoken label says so. Overlapping plans go on lines of their own (4px apart), so nothing hides another. Its label: "036 Strandvejen 12: uge 51 til uge 53, 3 uger. Ret". This week is a 4% ink column; a week's empty space opens the plan for that person and week with the pointer (its title says so); the keyboard has "Sæt på projekt", which asks the same.
- **By trade:** with two trades or more on the crew, "Fag" and a select at the right of the weeks' buttons (Alle fag, then each trade once, whatever its case, as Danish sorts them; at most 16em, cut with an ellipsis). The rows, Ledige and the double bookings follow it, and the weeks' line says it ("Uge 51 til 9 · Tømrer: 2 af 3"). It lets go when fewer than two trades are left or its own is gone, and isn't taken up again when that comes back; someone saved with another trade brings all trades back; "Sæt på projekt" starts on the first person shown and offers the whole crew. The export keeps the whole crew.
- **Who is free:** under the crew, on the weeks' grid, "Ledige" and each week's count of people on no project, 12.5px Secondary Ink (a 0 in Tertiary Ink), said in full to a screen reader ("2 ledige i uge 1"). The export's week-by-week sheet ends with the same row, bold.
- **Two projects at once:** the week is Warning Soft behind the person's row, the warning icon (Warning) follows their name, which then says "På to projekter i en af disse uger" to a screen reader, and under the panel "På to projekter på én gang" lists each: "Ida Holm, uge 52: 036, 038".
- **Dialogs:** native modal dialogs on the shared dialog look (`DIALOG`: liquid glass, its rim, 14px, over the tinted, unblurred page), 14vh from the top, up to 460px wide, 20px padding, a 15px/600 heading, fields drawn as shadcn/ui's (32px, Field) with their 12.5px Secondary Ink labels above, 12px apart. A person: name (at most 80 characters, focused on opening) and trade (optional, 60). A plan: person, project (the list's projects by number; one no longer in the list stays as "(ikke længere på listen)"), the week it starts (its number and Monday, "Uge 51 · 14. december 2026", from twelve weeks before) and how many weeks (1 to 104). When changing a plan whose project is in the list, "Åbn projekt" (quiet, the forward chevron) sits at the right of its heading and opens the project's page without saving, its breadcrumb leading back to Bemanding; once anything in the dialog is changed it reads "Åbn projekt uden at gemme"; initial focus stays on the Person field. When the chosen weeks put the person on a second project (in any week, not only the twelve shown), an amber warning banner names each overlapping project and week run above the buttons without blocking save. Gem (primary, faded until it can save; "Gemmer…" while it does), Annuller, and when changing, Fjern at the right. Removing someone on a plan asks first, in the dialog: "Fjern Ida Holm fra holdet? Det, personen er sat på, fjernes også."; so does removing a plan, with "Fjern fra planen" ("Fjern Ida Holm fra 039 Amagerbrogade 140 i uge 51 til uge 5? Alle ugerne fjernes.", the plan as saved), as a plan can hold many weeks and there is no undo. The question stays in the native dialog rather than a Confirm over it, which the modal dialog would make inert. Escape closes without saving.
- **On a project's page:** under Til underskrift, a panel "Bemanding" ("Hvem der er sat på projektet i Bemanding (⌘4). Gemmes kun på denne computer."), with "Sæt på projektet" (quiet: the plan dialog with this project chosen, saved straight into the plan, the focus back on the button after) and "Åbn Bemanding" (quiet, the forward chevron, which goes there) at the right of its heading: a line per plan on the project, in the order they start, on one grid as Til underskrift's: the name (and the trade in Tertiary Ink), "Uge 51 til uge 53" with "nu" in a count chip while it holds this week, and its dates in Tertiary Ink ("14.12.2026–03.01.2027"). With no one on the project: "Ingen er sat på projektet endnu." With no one on the crew at all, or a plan that can't be read, there is no panel.
- **Penge pr. uge:** under Ledige, set off by a line, two rows on the same week columns, "Ind (t kr.)" and "Ud (t kr.)" ("In (DKK k)", "Out (DKK k)"): what is still to invoice, and still expected to spend by the project's own forecast (Hvor ender vi?: its expected cost less its cost to date), placed in each week, in thousands of kroner to one decimal, always, with tabular digits ("232,5", "1.250,0"; "< 0,1" for less), the unit said once in the label so every figure fits its column at 900px and is never read as hours, a dash for nothing, and in full to a screen reader ("232.500,00 kr. ind i uge 51"). Under each figure a 4px bar of it, 78 % of its column at most, on one scale for both rows and every week shown, in Ind og ud's colours (in: invoicing's violet, out: costs' steel blue; Highlight and CanvasText under forced colours), with the colour's 8px swatch before each row's name: a week that spends more than it brings in is seen, not worked out (the design review of 2026-12-21). It follows the whole plan, not the trade chosen. Beneath the plan, a footer "Penge pr. uge" says how it is worked out (Secondary Ink), then what falls after the weeks shown, and the projects left out: money to come but no crew, figures missing, the same number twice, not in the list; and of those placed, those invoiced beyond what was sold and those expected to spend nothing more (so a planned crew's zero going out is explained). With a trade chosen it adds "Penge pr. uge tæller alle fag med."
- **Export:** "Eksportér" in the actions once someone is on the crew, the same menu as the others, named "bemanding-2026-12-08.xlsx": a sheet "Bemanding" with every plan by person and then week (person, trade, project, its name, first and last week with their years, "Uge 51, 2026", and how many weeks) and a sheet "Uge for uge" with the weeks shown, twelve where they fit ("Uge 51, 2026 til uge 9, 2027, som vist"), a row per person and the projects they are on each week, and under it who is on two projects at once. The plan leaves the computer only this way, as the person saves it.
- **Kept here only:** the plan is a file of its own beside the settings, readable by the user alone, saved whole or not at all; a file that can't be read is said in a banner, left as it is, and nothing offers to change it. It never goes to e-conomic, Omnie Connect, an AI or an agent (crew.rs, tested).

#### Updates (DESK-066)
- **The notice:** while a newer version is on offer (and while it downloads, installs, or failed to install), a card at
  the sidebar's foot above the e-conomic card, drawn as that card (Surface, 12px radius, Hairline, the top-edge light,
  12px padding): "Ny version" 13px/600 with the hook beside it, "Omnie Project 0.13.0" in Ink 3, and "Se hvad der er
  nyt" as the card's 28px quiet button with the forward chevron, which opens Indstillinger at Om Omnie, the keyboard on
  its heading. Nothing else: no badge on a place, no dot, no toast, no dialog, and nothing when there is no update or an
  automatic check failed.
- **Om Omnie:** a row "Opdateringer" under Version. Its first line says the state in a sentence and is the live region
  ("Du har den nyeste version.", "Søger efter en nyere version…" with the hook turning, "Omnie Project 0.13.0 er klar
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

#### Disclosures
- **Style:** (index.css's base) a summary in Secondary Ink, weight 500, with the drawn 16px chevron before it, turned -90° when closed and pointing down when open. No browser marker. A toggle drawn as a button (Indstillinger's "Opsætning til agenter") takes the same look: 14px, 500, Ink 2, a 16px chevron 6px before it.

#### Banners
- **Style:** 11px 14px, 12px radius, text in the status hue on its soft wash with a 22% border of the same hue: critical (red), warning (amber), ok (green). Each leads with the status set's own 16px icon in the banner's hue (the warning triangle, the circle-exclamation, the circle-check), drawn by CSS as a mask (`.banner`, a named class in index.css's components layer, as each kind has its own icon). Used for read failures and connection states, with a link to act when there is one; a sentence that ends on what its link says ("… Prøv igen.") drops it there, so it is said once. Under a list that couldn't be read, a calm line with the hook says the projects show there once read, with "Se Kilder". Each is announced as it appears: a critical one as an alert, a warning or an ok as a status; a notice that is always there (that e-conomic's figures go to no AI model) isn't, so it isn't said again on every visit. A read failure, and what keeps e-conomic or Connect from being read, show at the top of every place, whichever the app opened on; Kilder says the latter where it is set right instead.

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
- **Do** put red, amber and green only on status, always with a drawn icon and a word, or a drawn icon and a count
  whose sentence is its tooltip and is said to a screen reader (a key figure's note).
- **Do** ask with Confirm before anything is removed.
- **Do** keep axe's WCAG 2.2 A/AA audit clean on every place and open state in both themes.
- **Do** give every fill, ring and bar a forced-colours fallback (CanvasText, Highlight, an outline).
- **Do** keep the halftone to the 8px project-page bars, the sidebar foot's frost and the Ordrebogen's dots.
- **Do** show the mark as the standalone glass octopus, with its contour and soft lift in light glass only; the Dock icon keeps
  its white tile.
- **Do** keep blur to the chrome that opens over the page, and hold its text at 4.5:1 on the composited render.

### Don't:
- **Don't** blur a money surface or the dimmed page behind a dialog; no glow, halos or decorative gradients.
- **Don't** clip a gradient to text; titles and figures are solid ink.
- **Don't** use glass blue or a status hue for a chart series; the series are slate and violet.
- **Don't** add a second motif beside the hook, or put the hook anywhere but the current place, reading, the empty
  or new, and Om Omnie.
- **Don't** recolour or redraw the mark, or put it back on a tile or background in the app.
- **Don't** animate anything beyond the bars' draw-in, the chrome's spring open, the tips' fade, the buttons' press,
  the lens's slide, the turning hook, and the Ordrebogen's dots (their settling, a slice's turn, the move between the
  pile and the projects, and the row labels' fade), and none of them under reduced motion.
- **Don't** use uppercase tracked labels outside the sidebar's two group labels.
