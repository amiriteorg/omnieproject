---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: ["src/app.tsx","src/index.css","src/styles.css","src/components/shell/sidebar.tsx","src/views/settings.tsx"]
---

# Surface: Omnie Project desktop app (apps/desktop)

Mode: Operate. Users: owner/management, finance, project managers (PRODUCT.md). Job: see where every project stands (sold, budget, spent, invoiced, where it ends) and act; connect sources; ask AI. Constraints: Danish default + English, status never by colour alone, every figure names its source, invented data in all mocks.

History: Walbox-derived dark glass (2026-12-07), then "Ink on Graphite" from the old octopus icon (DESK-057, 2026-12-08). Both superseded.

Replaced (2026-12-10, DESK-070): the owner gave a new app icon, a translucent frosted-glass octopus on white, and said: "I want the glass icon I uploaded to be the icon/appicon and have the visual aesthetic and feel of the app match it." Confirmed the same day: layout, navigation and shortcuts stay exactly as they are; light glass is the default, with a dark variant of the same world one click away.

Scene: owners and project managers at an office desk by a window, and on a laptop in a site hut in daylight; the bookkeeper on a bright monitor. Daylight forces light as the default.

## Direction contract

THESIS: The glass octopus opened up: a project's money read through clear, frosted ice glass, every figure in slate naming its source. It refuses the grey dashboard with one blue accent and decorative glassmorphism (blur for show, glow, gradients on everything); blur only where chrome opens over the page, never on money.

OWN-WORLD: Light: cool white ground, a frosted ice sidebar, clear glass panels (white with a cool 1px edge and a white top highlight), the icon's darker glass edge for strong lines, slate ink, actions and selection in deep glass blue, an ice-blue focus ring; titles in solid slate, weight and size carrying them; red/amber/green only as status with icon and word; platform sans, tabular figures; shadcn/ui themed by tokens. Dark: night glass, the same system on deep blue-black with ice edges and ice ink. The arm's squared hook replaces the curl as the one motif.

STORY: The person opens Omnie, sees the glass octopus and their company at the sidebar's top, reads the portfolio as before, and finds every place, shortcut and setting where it always was.

FIRST VIEWPORT: Unchanged shell: sidebar 232px with the glass octopus (the icon's own render) + "Omnie" + organization; Gå til ⌘K; Overblik; Opsætning; the current place a frosted glass pill with the hook; foot: e-conomic card, DA/EN, theme. Main: title in slate, summary, actions right, then the work. Signature move: budget and progress bars as glass ribbons, a clear tube inside the glass's darker rim, the spent part solid glass with a light line along its top, an overrun red with its icon; the remainder clear, and the icon's halftone in the sidebar's frost and in the project page's bar. And the glass lens: one pane under the chosen segment, filter tab and current place that slides to the next choice with a spring (still under reduced motion, gone under forced colours).

FORM: seed: none (pinned) — "I want the glass icon I uploaded to be the icon/appicon and have the visual aesthetic and feel of the app match it" (the owner, 2026-12-10), with "Layout, navigation, shortcuts" kept and "Light default + dark".

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
