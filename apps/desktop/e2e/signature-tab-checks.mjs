// "Til underskrift": the list narrowed to the projects whose Solgt leaves unsigned changes out. Invented data only.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const budgetark = (rows) => rows.filter((r) => r.plan && r.revenue.state === "known" && r.revenue.source === "budgetark");
const two = structuredClone(p);
const [a, b] = budgetark(two.projects);
a.plan.unsigned = { count: 1, revenue: "34000" };
b.plan.unsigned = { count: 2, revenue: null };
const wanted = [a.number, b.number].sort();
async function page(d, { lang = "da", width = 1280 } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, l]) => {
      localStorage.setItem("omnie.lang", l);
      // A fresh start on a new page, kept across a reload (which the "remembered" check makes).
      if (!sessionStorage.getItem("started")) {
        localStorage.removeItem("omnie.filter");
        sessionStorage.setItem("started", "1");
      }
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [d, settings, ai, lang],
  );
  await pg.goto(process.argv[2]);
  await pg.locator(".tabs").waitFor();
  return pg;
}
let pg = await page(two);
const tab = pg.locator(".tabs .tab", { hasText: "Til underskrift" });
check(
  "the tab is there, with how many projects",
  (await tab.count()) === 1 && (await tab.locator(".count").innerText()) === "2",
  await pg.locator(".tabs").innerText(),
);
check("with its pen icon, not a status colour", (await tab.locator("svg.tab-unsigned, .tab-unsigned").count()) === 1);
check(
  "its title says what it is",
  (await tab.getAttribute("title")) === "Projekter med ændringer, der ikke er underskrevet",
  await tab.getAttribute("title"),
);
await tab.click();
const numbers = (await pg.locator("tbody tr td.number").allInnerTexts()).map((s) => s.trim()).sort();
check(
  "chosen, the list shows only those projects, whatever their status",
  JSON.stringify(numbers) === JSON.stringify(wanted),
  `${numbers} vs ${wanted}`,
);
check("the tab says it is chosen", (await tab.getAttribute("aria-pressed")) === "true");
const dir = process.argv[3];
if (dir) await pg.screenshot({ path: `${dir}/signature-tab-1280.png`, clip: await pg.locator(".list.panel").boundingBox() });
await pg.reload();
await pg.locator(".tabs").waitFor();
check("remembered on this computer", (await pg.locator(".tabs .tab[aria-pressed=true]").innerText()).includes("Til underskrift"));
await pg.close();
// The review of #48: at the default 1280px window (and wider) the tab row fits, so no count sits under the fade.
for (const [lang, width] of [
  ["da", 1280],
  ["en", 1280],
  ["da", 1440],
]) {
  pg = await page(two, { lang, width });
  const fit = await pg.$eval(".tabs", (e) => ({ scroll: e.scrollWidth, client: e.clientWidth }));
  check(`the tabs fit their row unscrolled (${lang}, ${width}px)`, fit.scroll <= fit.client, `${fit.scroll} in ${fit.client}`);
  await pg.close();
}
// The fade at the row's edge only where there is more to scroll to.
{
  const fade = (pg) =>
    pg.$eval(".tabs", (e) => ({
      overflow: e.scrollWidth > e.clientWidth + 1,
      mask: getComputedStyle(e).maskImage || getComputedStyle(e).webkitMaskImage,
      wrap: getComputedStyle(e).flexWrap,
    }));
  pg = await page(two, { width: 1280 });
  let f = await fade(pg);
  check("a row that fits has no fade (1280px)", !f.overflow && (f.mask === "none" || f.mask === ""), JSON.stringify(f));
  // Narrowed 20px at a time until the row scrolls: where that is depends on the font (San Francisco on a Mac, Liberation
  // Sans in CI), what follows doesn't.
  let width = 1280;
  while (!f.overflow && width > 900) {
    width -= 20;
    await pg.setViewportSize({ width, height: 900 });
    await pg.waitForTimeout(100);
    f = await fade(pg);
  }
  await pg.waitForTimeout(300);
  f = await fade(pg);
  check(`narrowed until it scrolls, it fades at its edge (${width}px)`, f.overflow && f.mask.includes("gradient"), JSON.stringify(f));
  await pg.$eval(".tabs", (e) => {
    e.scrollLeft = e.scrollWidth;
  });
  await pg.waitForTimeout(300);
  f = await fade(pg);
  check(
    "scrolled to its end, the fade lifts and the last count shows whole (1200px)",
    f.mask === "none" || f.mask === "",
    JSON.stringify(f),
  );
  await pg.setViewportSize({ width: 1280, height: 900 });
  await pg.waitForTimeout(300);
  f = await fade(pg);
  check("widened again, the fade goes", !f.overflow && (f.mask === "none" || f.mask === ""), JSON.stringify(f));
  await pg.close();
}
// The re-check of #48: a portfolio with two-digit counts (42/12/6/6/18/12) still fits 1280px in Danish, unfaded.
{
  const big = structuredClone(two);
  const base = big.projects;
  const status = (st, n) =>
    Array.from({ length: n }, (_, i) => ({
      ...structuredClone(base[0]),
      key: `${st}-${i}`,
      number: `9${st.length}${i}`,
      status: st,
      plan: { ...structuredClone(base[0].plan), unsigned: { count: 0, revenue: null } },
    }));
  big.projects = [...status("over-budget", 12), ...status("needs-attention", 6), ...status("on-track", 6), ...status("no-budgetark", 18)];
  for (const r of big.projects.slice(0, 12)) r.plan.unsigned = { count: 1, revenue: "1000" };
  pg = await page(big, { width: 1280 });
  const counts = (await pg.locator(".tabs .tab .count").allInnerTexts()).join("/");
  const f = await pg.$eval(".tabs", (e) => ({ scroll: e.scrollWidth, client: e.clientWidth, mask: getComputedStyle(e).maskImage }));
  check(
    "two-digit counts still fit at 1280px in Danish, unfaded",
    f.scroll <= f.client && f.mask === "none",
    `${counts}: ${f.scroll} in ${f.client}, ${f.mask}`,
  );
  await pg.close();
}
// A read short of the Budgetark folder isn't whole: the remembered tab stays, though nothing matches it this time;
// after a whole read with nothing to match, it is let go of.
async function remembered(data) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pg2 = await ctx.newPage();
  pg2.on("pageerror", (e) => errors.push(String(e)));
  await pg2.addInitScript(
    ([pf, s, a]) => {
      if (!sessionStorage.getItem("started")) {
        localStorage.setItem("omnie.lang", "da");
        localStorage.setItem("omnie.filter", "unsigned");
        sessionStorage.setItem("started", "1");
      }
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [data, settings, ai],
  );
  await pg2.goto(process.argv[2]);
  await pg2.locator(".tabs").waitFor();
  await pg2.waitForTimeout(300);
  const kept = await pg2.evaluate(() => localStorage.getItem("omnie.filter"));
  await ctx.close();
  return kept;
}
{
  const short = structuredClone(p);
  short.files = { ...short.files, problems: [...short.files.problems, { file: "", code: "folder-unreadable" }] };
  const kept = await remembered(short);
  check("a read short of the Budgetark folder keeps the remembered tab", kept === "unsigned", String(kept));
  const gone = await remembered(p);
  check("a whole read with nothing awaiting a signature lets it go", gone === "all", String(gone));
  const slow = structuredClone(p);
  slow.files = { ...slow.files, problems: [...slow.files.problems, { file: "x.xlsx", code: "took-too-long" }] };
  const notHeld = await remembered(slow);
  check("a file that took too long (kept so until it changes) doesn't hold a filter back", notHeld === "all", String(notHeld));
}
pg = await page(p);
check(
  "no project awaits a signature: no tab",
  (await pg.locator(".tabs .tab", { hasText: "Til underskrift" }).count()) === 0,
  await pg.locator(".tabs").innerText(),
);
await pg.close();
pg = await page(two, { lang: "en" });
check("in English", (await pg.locator(".tabs .tab", { hasText: "To be signed" }).count()) === 1, await pg.locator(".tabs").innerText());
await pg.close();
pg = await page(two, { width: 900 });
const overflow = await pg.$$eval(".tabs, .tabs *", (els) =>
  els.filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "auto").map((e) => e.className),
);
check("the tabs fit at 900px", overflow.length === 0, overflow.join(","));
if (dir) await pg.screenshot({ path: `${dir}/signature-tab-900.png`, clip: await pg.locator(".toolbar").boundingBox() });
await pg.close();
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
