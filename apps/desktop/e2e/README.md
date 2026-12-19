# The desktop webview's browser checks

What the desktop app's pages do, checked in a real browser against a fake backend: the page's
`window.__TAURI_INTERNALS__` answers its commands with an invented portfolio (`data.mjs`, `tl-data*.mjs`). Nothing
reads a Budgetark, e-conomic or a model, and nothing is sent anywhere. Invented data only: never a client's.

```sh
bun run --cwd apps/desktop dev      # the webview on http://127.0.0.1:4795/
bun run --cwd apps/desktop e2e      # every suite against it; exit 1 if any fails
node apps/desktop/e2e/db-checks.mjs http://127.0.0.1:4795/   # one suite
```

- `OMNIE_E2E_CHROME`: the Chrome or Chromium to drive; without it, the usual place on this platform (`browser.mjs`).
- `OMNIE_E2E_ENGINE=webkit`: the same suites in Playwright's own WebKit build (headless), the engine of the Mac app's
  WKWebView, telling the page it is Safari on a Mac; without it, Chrome as above. It needs the WebKit build this
  playwright-core names in Playwright's browser cache. `run.mjs` says how many checks a suite skipped.
  - WebKit on a Mac tabs only to text fields unless macOS's Keyboard navigation is on, and a click doesn't focus a
    button. So a check that tabs to a button presses `TAB` (⌥Tab under WebKit, Safari's Tab to every control), and
    one about where the focus goes back to presses its button with `pressButton` (Enter under WebKit), as a keyboard
    or VoiceOver user does.
  - Skipped under WebKit, each saying why: the text-on-glass contrast measured on the rendered pixels
    (`liquid-checks.mjs`; Playwright's WebKit screenshots don't paint `backdrop-filter`, though the window on screen
    does), and the forced colours checks that need the browser's own forced colours mode (`qa2-checks.mjs`; WebKit
    matches the emulated media query but has no `forced-color-adjust` and forces no colours, and macOS has no such
    mode).
- `OMNIE_E2E_OUT`: where saved workbooks and screenshots go; without it, `omnie-e2e` in the system's temporary
  folder. A suite that takes screenshots takes a folder for them as its second argument.
- Every page lives in mid-December 2026, the invented portfolio's "now" (`NOW` in `browser.mjs`), so a check that
  reads this month reads the same on any day.

- `*-checks.mjs`: each prints a `PASS` or `FAIL` line per check and exits 1 on a failure.
- `list-sweep2.mjs`: the project list at window widths from 900 to 1600px, 10px apart, both languages, Ask AI open
  and closed, long names and amounts (1,136 layouts): no cell's content leaves its box.
- `axe-audit.mjs`: axe-core's WCAG 2.2 A and AA rules on every place and open state, dark and light, Danish and
  English; `axe-unsigned.mjs` and `axe-to-sign.mjs` run it with unsigned changes shown, and `axe-payments.mjs` with a
  project's Betalingsplan and Timer (`tl-data-sheets.mjs`). An automated audit, not a
  conformance claim.

They read the rendered text (`innerText`), as a person sees it, so Biome's `useDomNodeTextContent` is off for this
folder (`biome.json`).

CI runs every suite on each pull request (the `webview` job in `.forgejo/workflows/ci.yml`), in Chrome for Testing's
headless shell: the build playwright-core names, from Google's storage, checked against its SHA-256 before it runs.
A newer playwright-core names a newer build, so its version, URL and hash move together in that job.

Every page tells the app it is on a Mac (`MAC_AGENT` in `browser.mjs`), the platform it is made for, so a check
presses ⌘ wherever it runs. On Linux the app's font stack would fall to DejaVu Sans, far wider than San Francisco:
the job points `system-ui` and `sans-serif` at Liberation Sans instead (`fonts.conf`), and a check that depends on
where text runs out of room finds that point rather than assuming one width.

## Kalkulationer, in the demo build (module 1)

`calculation-checks.mjs` is not part of the runs above either: Kalkulationer is offered only where the organization's
records can be had, and the desktop's dev server has none. It runs against the demo build's dev server, whose records
are the demo's invented ones, kept in the page's memory with the portal's rules (`src/lib/demo/records.ts`):

```sh
(cd apps/desktop && bunx vite --mode demo --port 4797 --strictPort)   # the demo on http://127.0.0.1:4797/
node apps/desktop/e2e/calculation-checks.mjs http://127.0.0.1:4797/
```

A calculation opened, changed, undone, saved as a new version, its versions shown, approved with a reason and then
read only; a new one and a copy; typing it fast (Enter down the lines and on into a new one, a line typed before
brought back whole, a sum worked out in a field); a type removed and brought back by Undo; changes discarded; unsaved
changes kept across the list and other places; English; a 700px window; to Excel and back (the workbook saved through
the browser's save dialog, stood in for; read back unchanged, read back with a count changed and taken back by Undo, a
cell that can't be read named, a file that isn't a calculation refused, a file dropped on the page, a new calculation
from a file on the list; the WebAssembly writes and reads, so `bun run wasm:web` first after a change in Rust); and
axe-core's WCAG 2.2 A and AA rules on the list and the editor, light and dark.

## The web build's checks (ADR-0009)

`web-checks.mjs` is not part of the runs above (`run.mjs` leaves it out): it needs the web version built and its own server.

```sh
bun run --cwd apps/desktop check:web:e2e   # builds (build:web, which builds the WebAssembly), serves dist-web, runs each engine
```

- It builds the web version, writes invented Budgetarks with `cargo run -p omnie-wasm --example parity_fixtures` (the ones
  the parity run reads, and the native answers its figures are checked against), and serves `dist-web` with `vite preview`
  under the CSP of ADR-0009 decision 7 (`web-csp.ts`), over TLS with a throwaway certificate (`openssl`): the CSP's
  `upgrade-insecure-requests` would send WebKit's requests for `http://127.0.0.1` to https.
- It runs in Chromium, WebKit and Firefox, each in its own process: three Budgetarks added through the file input, the list's
  figures, a reload, a second tab, a corrupt file, a file over 20 MiB, the OPFS layout and `move()`, no page errors, the CSP
  in force, and a corrupt `settings.json` left as it is. An engine Playwright hasn't installed is skipped and said so
  (`bunx playwright-core install firefox`). `OMNIE_E2E_ENGINES=chromium,webkit` picks engines; `--no-build` reuses `dist-web`.
- `reload-mid-read.mjs` (#59) reloads on purpose while the worker still reads the files, and while a save of the commitments
  is in flight, and checks the new document and every file's bytes. `OMNIE_E2E_MIDREAD_ROUNDS` sets its rounds (a whole number, at least 1; default 3);
  `OMNIE_E2E_MIDREAD_ROUNDS=10` for a run under load.
- WebKit gets a persistent context: Playwright's ephemeral one has no private file system (`getDirectory()` throws, as in
  Safari's private windows, where the page says so).
