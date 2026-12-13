# W6: the Tidslinje's DOM bars, measured

ADR-0009 §6 lets a WebGPU renderer for the Tidslinje's month bars ship only if it beats the current DOM tracks by at least
20%:
- on p95 frame time while scrolling, and on first render;
- at 50 and 500 projects;
- in Chromium and WebKit;
- on a named physical Apple Silicon machine;
- with no more memory.

These are the DOM tracks' numbers, the baseline it would have to beat.

## How

- **Script:** `apps/desktop/e2e/timeline-perf.mjs`, against a production build (`vite build`, served by `vite preview`) with
  the fake backend. The dev server renders React in development mode, and StrictMode twice, so its numbers aren't the app's:
  a first run on it measured 588 ms at 500 projects in Chromium, against 202 ms here.
- **Data:** invented only (`e2e/tl-data.mjs`).
  - The invented sheets the Tidslinje gives a row are copied to 50 and 500 projects, each with its own number and name.
  - The bars repeat those five sheets' patterns.
  - One invented sheet has months the Tidslinje can't read, on purpose, and gets no row, so it isn't copied.
- **First render:** from the press on Tidslinje (a capturing `pointerdown` listener, so Playwright's own steps aren't
  counted) until every row is in the page and a frame has been painted.
  - 20 runs are counted.
  - One run before them is discarded: it loads the Tidslinje's code, which every later visit already has.
  - Quantiles are nearest-rank: of 20 runs, p50 is the 10th and p95 the 19th.
- **Scrolling:**
  - The page is scrolled 40 px a frame for 2 seconds, there and back, and the time between frames is recorded.
  - The script fails if the page didn't move.
  - Horizontal scrolling of the months is measured the same way where they overflow.
- **Viewport:** 1440 × 900.

## The machine

- **Hardware:** Apple M3 Pro, the built-in Liquid Retina XDR display, on mains power.
- **Browsers:** Google Chrome 156.0.8078.80 and Playwright 1.65.2's WebKit, both headless, as `e2e/browser.mjs` launches
  them.
- **Frame rate:** the idle page's frame was 16.0 ms in both browsers (about 62 frames a second).
  - These headless runs paced frames at 60 Hz, so no frame can come sooner than about 16.7 ms here.
  - Whether a headless browser ever paces faster wasn't checked. A headed run on a 120 Hz setting would have a floor of
    8.3 ms.
- **Clock:** the timings came out in whole milliseconds, so a difference under 1 ms isn't visible.
- **Date:** 2026-12-13.

## The numbers

| Browser | Projects | First render p50 | First render p95 | Vertical scrolling p95 frame |
|---|---|---|---|---|
| Chromium | 50 | 62 ms | 69 ms | 17 ms |
| Chromium | 500 | 202 ms | 222 ms | 18 ms |
| WebKit | 50 | 67 ms | 75 ms | 17 ms |
| WebKit | 500 | 354 ms | 379 ms | 21 ms |

- **Horizontal scrolling:** at 1440 px the months fit, so the months' row didn't scroll in any run, and there was nothing to
  measure.
- **Memory** wasn't read: `performance.memory` isn't available in these runs. §6's "no more memory" would have to be
  measured before a renderer could ship.

## What it means for WebGPU

- **Scrolling is at the frame rate.**
  - In every case the p95 frame is within about 4 ms of one 60 Hz frame. In three of the four it is within 1.3 ms.
  - A 20% better p95 would be about 14 ms at 17–18 ms, and about 17 ms at WebKit's 21 ms. All of these are at or below
    one frame, which no renderer delivers while the browser shows 60 frames a second.
  - **This is partly built into the measure.** Frame time can't go below one frame, so at 60 Hz the scrolling half of the
    gate can't be met by anything once the DOM is at the frame rate.
- **First render at 500 projects is 202 ms in Chromium and 354 ms in WebKit.**
  - §6 keeps the rows as DOM buttons with their spoken names, and only the bars would be drawn. So a renderer can only
    take out what the bars cost, not what the rows cost.
  - How the time splits between rows and bars wasn't measured, so whether drawing the bars could save 20% is an open
    question, not a finding.
- **Decision under §6, provisional on these 60 Hz runs:** the WebGPU renderer stays out, and this measurement is kept.
  - It can't meet the scrolling half of the gate at the frame rate these runs had.
  - If a headed 120 Hz run shows scrolling above its frame, the gate is measured again before WebGPU is reconsidered.

## Also seen

- **The Tidslinje isn't virtualized.** All 500 rows are in the page. ADR-0009 §6 says lists are virtualized past 200
  rows, and nothing in the app is yet.
- **What virtualizing might change (an inference):** it could cut first render at 500 projects, and WebKit's
  scrolling there.
- **Before acting on it:** measure it with this same script before and after, and check the screen-reader and keyboard
  behaviour of the rows.

## Tried: `content-visibility` on the rows (2026-12-13)

- **The idea:** `content-visibility: auto` with `contain-intrinsic-size: auto 42px` on each row lets the browser skip
  laying out and painting rows off screen, while every row stays in the page (screen readers, the keyboard and finding text
  keep working).
- **Measured** the same way, a production build each, one after the other on the same machine:

  | Browser, 500 projects | First render p50 | First render p95 | Scrolling p95 frame |
  |---|---|---|---|
  | Chromium, without → with | 212 → 188 ms | 235 → 251 ms | 18 → 18 ms |
  | WebKit, without → with | 370 → 357 ms | 446 → 395 ms | 20 → 23 ms |

- **Not adopted: no benefit shown.** With one run each, the changes go both ways and can't be told from run-to-run
  variation: the "without" p50s here differ from the table above by 10 ms (Chromium) and 16 ms (WebKit), about the size of
  the p50 gains. How much p95 varies between runs wasn't measured.
- **What this suggests (an inference, not measured):** skipping layout and paint off screen didn't help, so the time is
  probably in something every row costs whether it is on screen or not: React rendering it, creating its DOM, or working out
  its style. Which of these wasn't measured. If so, only rendering fewer rows would cut first render, and that takes rows out
  of the page, which costs finding text and keyboard order unless handled with care.
- **How long it is:** a press on Tidslinje at 500 projects takes about 360 ms (p50, WebKit) to render here, unthrottled. That
  is a long interaction. Whether it breaks §6's INP budget wasn't measured: §6 measures INP with web-vitals under 4× CPU
  throttling in CI, not this way. Only 50 and 500 projects were measured; at the pilot's few dozen it is presumably nearer the
  62–74 ms measured at 50.
- "Lists are virtualized past 200 rows" stays open, to be done when a customer's portfolio comes near that size, measured
  with this script before and after.

## Running it again

```sh
cd apps/desktop
bunx vite build --outDir /tmp/w6-dist
bunx vite preview --outDir /tmp/w6-dist --port 5292 --strictPort &
node e2e/timeline-perf.mjs http://localhost:5292/
OMNIE_E2E_ENGINE=webkit node e2e/timeline-perf.mjs http://localhost:5292/
```

The display must be awake: with it asleep, Chromium can't start its display link and the run fails. Nothing else heavy
should run at the same time.
