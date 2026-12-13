# W6: the Tidslinje's DOM bars, measured

ADR-0009 §6 lets a WebGPU renderer for the Tidslinje's month bars ship only if it beats the current DOM tracks by at least
20%:
- on p95 frame time while scrolling, and on first render;
- at 50 and 500 projects;
- in Chromium and WebKit;
- on a named physical Apple Silicon machine.

These are the DOM tracks' numbers, the baseline it would have to beat.

## How

- **Script:** `apps/desktop/e2e/timeline-perf.mjs`, against the Vite dev server with the fake backend.
- **Data:** invented only (`e2e/tl-data.mjs`). The invented sheets the Tidslinje gives a row are copied to 50 and 500
  projects, each with its own number and name.
- **First render:** from the click on Tidslinje until every row is in the page and a frame has been painted, over 10 runs.
- **Scrolling:** the timeline scrolled 40 px a frame for 2 seconds, and the time between frames.
- **Viewport:** 1440 × 900.

## The machine

- **Hardware:** Apple M3 Pro, the built-in Liquid Retina XDR display, on mains power.
- **Browsers:** Google Chrome 156.0.8078.80 and Playwright 1.65.2's WebKit, both headless, as `e2e/browser.mjs` launches
  them.
- **Frame rate:** both browsers delivered about 62 frames a second (124 frames in 2 s), so one frame is 16.7 ms.
  - These headless runs paced frames at 60 Hz, so the scrolling floor is 16.7 ms here. Whether a headless browser ever
    paces faster wasn't checked.
  - A headed run on a 120 Hz setting would have a floor of 8.3 ms. That would change the scrolling half of the gate, and
    this note's decision would be measured again before WebGPU is reconsidered.
- **Date:** 2026-12-13.

## The numbers

| Browser | Projects | First render p50 | First render p95 | Scrolling p95 frame |
|---|---|---|---|---|
| Chromium | 50 | 134 ms | 253 ms | 17.0 ms |
| Chromium | 500 | 588 ms | 846 ms | 18.0 ms |
| WebKit | 50 | 147 ms | 177 ms | 18.0 ms |
| WebKit | 500 | 644 ms | 754 ms | 22.0 ms |

Memory wasn't read: `performance.memory` isn't available in these runs.

## What it means for WebGPU

- **Scrolling is already at the frame rate.**
  - In three of the four cases the p95 frame is within about 1.3 ms of one 60 Hz frame (16.7 ms).
  - A 20% better p95 would be about 14 ms, shorter than a frame. No renderer delivers that while the browser shows 60
    frames a second.
  - Only WebKit at 500 projects (22 ms) has room.
- **First render is spent on the rows, not the bars.**
  - §6 keeps the rows as DOM buttons with their spoken names, and only the bars would be drawn.
  - At 500 projects, the 500 row buttons and their labels are built either way. A renderer for the bars alone can't take
    out what the rows cost.
  - The split between rows and bars wasn't measured, so this is an inference.
- **Decision under §6:** the WebGPU renderer stays out, and this measurement is kept. It can't meet the scrolling half of
  the gate in Chromium at either size, at the 60 Hz these runs had.

## What would help instead

- **The Tidslinje isn't virtualized.** All 500 rows are in the page. ADR-0009 §6 says lists are virtualized past 200
  rows, and nothing in the app is yet.
- Virtualizing the Tidslinje's rows is the change most likely to cut first render at 500 projects, and WebKit's
  scrolling there. It is a step of its own, measured with this same script before and after.

## Running it again

```sh
cd apps/desktop
bunx vite --port 5291 --strictPort &
node e2e/timeline-perf.mjs http://localhost:5291/
OMNIE_E2E_ENGINE=webkit node e2e/timeline-perf.mjs http://localhost:5291/
```

The display must be awake: with it asleep, Chromium can't start its display link and the run fails.
