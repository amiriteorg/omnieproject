// The Tidslinje's current DOM month bars, measured (ADR-0009 §6, W6): first render (from the click on Tidslinje until every
// row is there) and p95 frame time while it scrolls, at 50 and 500 projects, as the baseline a WebGPU renderer must beat by
// 20% before it ships. Invented data only: the timeline's invented projects, copied to the number asked for, each with its
// own number, name and months. A measurement, not a check: it prints its numbers, and fails only if the page doesn't render.
// Usage: node e2e/timeline-perf.mjs <dev server URL>   (OMNIE_E2E_ENGINE=webkit for WebKit)
import { ENGINE, launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const RUNS = 10;
const SIZES = [50, 500];

/** The portfolio with `n` projects: copies of `sheets` (invented projects that have a sheet), each with its own number, name
 * and key. */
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

const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
};

const browser = await launch();

/** A page showing `portfolio`, on Projekter. */
async function pageWith(portfolio) {
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await pg.addInitScript(
    ([pf, s, a]) => {
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [portfolio, settings, ai],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  return pg;
}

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
  const renders = [];
  for (let run = 0; run < RUNS; run++) {
    await pg.locator(".places").getByRole("button", { name: "Projekter" }).click();
    await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
    await pg.evaluate(() => {
      window.__t0 = performance.now();
    });
    await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
    const ms = await pg.evaluate(
      (count) =>
        new Promise((resolve, reject) => {
          const check = () => {
            if (performance.now() - window.__t0 > 30_000) reject(new Error(`fewer than ${count} rows after 30 s`));
            else if (document.querySelectorAll(".tl-row").length >= count) {
              // The frame the rows are painted in, not only added.
              requestAnimationFrame(() => resolve(performance.now() - window.__t0));
            } else requestAnimationFrame(check);
          };
          check();
        }),
      n,
    );
    renders.push(ms);
  }
  // Scrolling: the timeline's scrolling element (the page's, or the rows' own), a step each frame for two seconds; the
  // time between frames.
  const frames = await pg.evaluate(
    () =>
      new Promise((resolve) => {
        const rows = document.querySelector(".tl-rows");
        let target = rows;
        while (target && target !== document.body && target.scrollHeight <= target.clientHeight) target = target.parentElement;
        const scroller = target && target !== document.body ? target : document.scrollingElement;
        const deltas = [];
        let last = performance.now();
        const end = last + 2000;
        let down = true;
        const step = (now) => {
          deltas.push(now - last);
          last = now;
          const max = scroller.scrollHeight - scroller.clientHeight;
          if (scroller.scrollTop >= max - 1) down = false;
          if (scroller.scrollTop <= 0) down = true;
          scroller.scrollTop += down ? 40 : -40;
          if (now < end) requestAnimationFrame(step);
          else resolve(deltas.slice(1));
        };
        requestAnimationFrame(step);
      }),
  );
  const heap = await pg.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
  const rows = await pg.locator(".tl-row").count();
  lines.push(
    `${ENGINE} ${n} projects (${rows} rows): first render p50 ${quantile(renders, 0.5).toFixed(1)} ms, p95 ${quantile(renders, 0.95).toFixed(1)} ms; ` +
      `scrolling p95 frame ${quantile(frames, 0.95).toFixed(1)} ms over ${frames.length} frames; ` +
      `JS heap ${heap === null ? "n/a" : `${(heap / 1024 / 1024).toFixed(1)} MB`}`,
  );
  if (rows < n) {
    console.error(`FAIL  ${n} projects: only ${rows} rows rendered`);
    process.exitCode = 1;
  }
  await pg.close();
}
await browser.close();
for (const line of lines) console.log(line);
