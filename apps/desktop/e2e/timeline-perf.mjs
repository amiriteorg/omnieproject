// The Tidslinje's current DOM month bars, measured (ADR-0009 §6, W6): first render (from the press on Tidslinje until every
// row is there and painted) and p95 frame time while it scrolls, at 50 and 500 projects, as the baseline a WebGPU renderer
// must beat by 20% before it ships. Invented data only: the timeline's invented projects, copied to the number asked for,
// each with its own number, name and months. A measurement, not a check: it prints its numbers, and fails only if the page
// doesn't render or doesn't scroll.
// Usage: node e2e/timeline-perf.mjs <URL of a production build served by `vite preview`>   (OMNIE_E2E_ENGINE=webkit for WebKit)
// The dev server renders React in development mode (and StrictMode twice), so its numbers aren't the app's.
import { ENGINE, launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const RUNS = 20;
const SIZES = [50, 500];

/** The portfolio with `n` projects: copies of `sheets` (invented projects that have a sheet), each with its own number, name
 * and key. The bars repeat the sheets' few patterns. */
function portfolioOf(n, sheets) {
  const projects = Array.from({ length: n }, (_, i) => {
    const r = structuredClone(sheets[i % sheets.length]);
    const number = String(1000 + i);
    r.number = number;
    r.name = `Invented Vej ${i + 1}`;
    r.key = `plan:${number}`;
    r.plan = { ...r.plan, number, name: r.name };
    return r;
  });
  return { ...p, projects };
}

/** The nearest-rank quantile: with 20 values, p95 is the 19th smallest and p50 the 10th. */
const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)];
};

/** Frame times while `selector`'s scrolling element (or the page's, for "page") is scrolled `axis` 40 px a frame for two
 * seconds, there and back; and how far it moved, so a box that didn't scroll isn't taken for a fast one. */
function scrollFrames(pg, target, axis) {
  return pg.evaluate(
    ([target, axis]) =>
      new Promise((resolve) => {
        let scroller;
        if (target === "page") {
          // The rows' nearest ancestor that scrolls vertically, else the page.
          let el = document.querySelector(".tl-rows");
          while (el && el !== document.body && el.scrollHeight <= el.clientHeight) el = el.parentElement;
          scroller = el && el !== document.body ? el : document.scrollingElement;
        } else scroller = document.querySelector(target);
        const pos = axis === "y" ? "scrollTop" : "scrollLeft";
        const size = axis === "y" ? "scrollHeight" : "scrollWidth";
        const client = axis === "y" ? "clientHeight" : "clientWidth";
        const max = scroller ? scroller[size] - scroller[client] : 0;
        if (!scroller || max < 1) {
          resolve({ frames: [], moved: 0, max: 0, name: scroller ? scroller.className || scroller.nodeName : "none" });
          return;
        }
        scroller[pos] = 0;
        const deltas = [];
        let moved = 0;
        let last = performance.now();
        const end = last + 2000;
        let forward = true;
        const step = (now) => {
          deltas.push(now - last);
          last = now;
          if (scroller[pos] >= max - 1) forward = false;
          if (scroller[pos] <= 0) forward = true;
          const before = scroller[pos];
          scroller[pos] += forward ? 40 : -40;
          moved += Math.abs(scroller[pos] - before);
          if (now < end) requestAnimationFrame(step);
          else resolve({ frames: deltas.slice(1), moved, max, name: scroller.className || scroller.nodeName });
        };
        requestAnimationFrame(step);
      }),
    [target, axis],
  );
}

/** The time between frames on the idle page, so the scrolling numbers can be read against what one frame is here. */
function idleFrame(pg) {
  return pg.evaluate(
    () =>
      new Promise((resolve) => {
        const deltas = [];
        let last = performance.now();
        const step = (now) => {
          deltas.push(now - last);
          last = now;
          if (deltas.length < 61) requestAnimationFrame(step);
          else resolve(deltas.slice(1).sort((a, b) => a - b)[30]);
        };
        requestAnimationFrame(step);
      }),
  );
}

const browser = await launch();
try {
  /** A page showing `portfolio`, on Projekter. */
  const pageWith = async (portfolio) => {
    const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await pg.addInitScript(
      ([pf, s, a]) => {
        const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
        window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
        // The clock starts at the press itself, so Playwright's own steps before it aren't counted.
        document.addEventListener("pointerdown", () => (window.__t0 = performance.now()), { capture: true });
      },
      [portfolio, settings, ai],
    );
    await pg.goto(process.argv[2]);
    await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
    return pg;
  };

  // Only sheets the Tidslinje gives a row are copied (one invented sheet's months can't be read, on purpose), so `n` projects
  // are `n` rows. Found by showing each sheet once.
  const withSheet = p.projects.filter((r) => r.plan);
  const probe = await pageWith({ ...p, projects: withSheet });
  await probe.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await probe.locator(".tl-row").first().waitFor();
  await probe.waitForTimeout(1000);
  const shown = new Set((await probe.locator(".tl-row").allInnerTexts()).map((t) => t.trim().split(/\s/)[0]));
  await probe.close();
  const sheets = withSheet.filter((r) => shown.has(r.number));
  if (sheets.length === 0) throw new Error("the Tidslinje showed none of the invented sheets");

  const lines = [];
  for (const n of SIZES) {
    const pg = await pageWith(portfolioOf(n, sheets));
    const frame = await idleFrame(pg);
    const renders = [];
    // One run more than counted: the first loads the Tidslinje's code, which every later visit has.
    for (let run = 0; run <= RUNS; run++) {
      await pg.locator(".places").getByRole("button", { name: "Projekter" }).click();
      await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
      await pg.evaluate(() => {
        window.__t0 = null;
      });
      await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
      const ms = await pg.evaluate(
        (count) =>
          new Promise((resolve, reject) => {
            const started = performance.now();
            const check = () => {
              if (performance.now() - started > 30_000) reject(new Error(`fewer than ${count} rows after 30 s`));
              else if (window.__t0 !== null && document.querySelectorAll(".tl-row").length >= count) {
                // The frame the rows are painted in, not only added.
                requestAnimationFrame(() => resolve(performance.now() - window.__t0));
              } else requestAnimationFrame(check);
            };
            check();
          }),
        n,
      );
      if (run > 0) renders.push(ms);
    }
    const down = await scrollFrames(pg, "page", "y");
    const across = await scrollFrames(pg, ".tl-scroll", "x");
    if (down.moved === 0) {
      console.error(`FAIL  ${n} projects: the page didn't scroll (${down.name})`);
      process.exitCode = 1;
    }
    const heap = await pg.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
    const rows = await pg.locator(".tl-row").count();
    const scrolled = (s) =>
      s.frames.length === 0
        ? `doesn't scroll (${s.name})`
        : `p95 frame ${quantile(s.frames, 0.95).toFixed(1)} ms over ${s.frames.length} frames`;
    lines.push(
      `${ENGINE} ${n} projects (${rows} rows; idle frame ${frame.toFixed(1)} ms): first render p50 ${quantile(renders, 0.5).toFixed(1)} ms, ` +
        `p95 ${quantile(renders, 0.95).toFixed(1)} ms over ${renders.length} runs; vertical ${scrolled(down)}; ` +
        `horizontal ${scrolled(across)}; JS heap ${heap === null ? "n/a" : `${(heap / 1024 / 1024).toFixed(1)} MB`}`,
    );
    if (rows < n) {
      console.error(`FAIL  ${n} projects: only ${rows} rows rendered`);
      process.exitCode = 1;
    }
    await pg.close();
  }
  for (const line of lines) console.log(line);
} finally {
  await browser.close();
}
