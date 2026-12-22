// Nothing moves under the pointer while a place loads (found in CI, 2026-12-22: Projekter's list jumped 40px when its phase
// filter came, and a press missed its button). Each place of the demo opened by itself, on a desk, an upright iPad and a
// phone, with the browser's own measure of what moved without being asked to (layout-shift). Invented data only. Not part
// of run.mjs (the demo's records):
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/still-checks.mjs http://127.0.0.1:4810/
import { ENGINE, launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const PLACES = [
  "i-dag",
  "regneark",
  "tilbud",
  "kalkulationer",
  "projekter",
  "projekter/036",
  // One with no stade yet.
  "projekter/039",
  "tidslinje",
  "bemanding",
  "tillaeg",
  "stade",
  "timer",
  "underentreprenoerer",
  "noegletal",
  "budgetter",
  "betalingsplaner",
  "fejl-i-budgetark",
  "datakilder",
  "indstillinger",
];
// A page is still under this, a project's too: its line about the stade has its room before it is read.
const LIMIT = 0.03;

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);

if (ENGINE !== "chromium") {
  results.push("SKIP  only Chromium measures what moves");
} else {
  for (const [width, height] of [
    [1440, 900],
    [820, 1180],
    [390, 844],
  ]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1000 });
    const pg = await context.newPage();
    await pg.addInitScript(() => {
      window.__moved = [];
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.hadRecentInput) continue;
          const node = e.sources?.[0]?.node;
          const el = node?.nodeType === 1 ? node : node?.parentElement;
          window.__moved.push([e.value, String(el?.className?.baseVal ?? el?.className ?? "").slice(0, 40)]);
        }
      }).observe({ type: "layout-shift", buffered: true });
    });
    // Once first, so the server has made every module: only what the page itself does is measured.
    for (const round of ["warm", "measured"]) {
      for (const place of PLACES) {
        // Loaded anew each time: a new hash alone would only turn to the place, with everything read already.
        await pg.goto(`${url}?${round}-${place.replace("/", "-")}#/${place}`);
        await pg.locator("main h1").first().waitFor({ timeout: 30_000 });
        await pg.waitForTimeout(round === "warm" ? 300 : 1400);
        if (round === "warm") continue;
        const moved = await pg.evaluate(() => window.__moved);
        const sum = moved.reduce((a, [v]) => a + v, 0);
        const most = [...moved].sort((a, b) => b[0] - a[0])[0];
        check(
          `${place} at ${width}px stays where it is while it loads`,
          sum <= LIMIT,
          `${sum.toFixed(3)}${most ? `, most ${most[1]}` : ""}`,
        );
      }
    }
    await context.close();
  }
}

console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
