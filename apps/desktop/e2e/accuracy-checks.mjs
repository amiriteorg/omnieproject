// Hvor godt ramte vi? (Nøgletal) in the demo build, on the fixed clock: what each kind of cost was calculated at and what it
// ended at. That the closed project is what the figures are worked out on and the ones going are rings; that a bar goes the
// way its figure says, from the line at what was calculated, in the middle, as long as its kroner; that how far off in all is
// said first; that a press lists the projects and one of them opens it; the keyboard, a phone and a tablet, English, and
// axe-core's WCAG 2.2 A and AA rules, light and dark. Invented data only.
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/accuracy-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { ENGINE, launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/\s+/g, " ").replace(/−/g, "-").trim();

async function open(browser, { width = 1280, height = 900, dark = false, touch = false, english = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch });
  const pg = await ctx.newPage();
  await pg.addInitScript(
    ([d, en]) => {
      if (d) localStorage.setItem("omnie.theme.chosen", "dark");
      if (en) localStorage.setItem("omnie.lang", "en");
    },
    [dark, english],
  );
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}#/noegletal`);
  await pg.locator(".accuracy").first().waitFor({ timeout: 30_000 });
  return pg;
}
const hits = (pg) => pg.locator(".accuracy .hit");
const kind = (pg, name) => hits(pg).filter({ hasText: name }).first();
const audit = async (pg) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () => {
    const r = await window.axe.run(document.querySelector(".accuracy"), {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return r.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(" ")}`);
  });
};

const browser = await launch();
{
  const pg = await open(browser);
  const rows = await hits(pg).evaluateAll((l) =>
    l.map((e) => {
      const mid = (x) => {
        const r = x.getBoundingClientRect();
        return r.left + r.width / 2;
      };
      const bar = e.querySelector(".hit-bar").getBoundingClientRect();
      const plot = e.querySelector(".hit-plot").getBoundingClientRect();
      const zero = mid(e.querySelector(".hit-zero"));
      return {
        said: e.querySelector(".hit-off").textContent,
        middle: Math.abs(zero - (plot.left + plot.width / 2)) < 1.5,
        way: Math.abs(bar.left - zero) < 1.5 ? 1 : Math.abs(bar.right - zero) < 1.5 ? -1 : 0,
        long: bar.width / plot.width,
        inside: [...e.querySelectorAll(".hit-dot")].every((d) => mid(d) >= plot.left - 1 && mid(d) <= plot.right + 1),
        closed: e.querySelectorAll(".hit-dot[data-closed]").length,
      };
    }),
  );
  check("a line for each kind of cost", rows.length === 5, `${rows.length}`);
  check(
    "each bar goes from the middle the way its figure says: right where it cost more, left where it cost less",
    rows.every((r) => r.middle && r.way === (r.said.startsWith("+") ? 1 : -1)),
    JSON.stringify(rows.map((r) => [r.said, r.way])),
  );
  check(
    "each kind has the closed project's own mark, filled, and every mark is within the drawing",
    rows.every((r) => r.closed === 1 && r.inside),
  );
  // The audit of 2026-12-26: drawn in percent, 13 t kr. was as long as 52 t kr.
  const size = (r) => Number(r.said.replace(/[^\d]/g, "")) * (r.said.includes(" t") || r.said.includes("\u00a0t") ? 1000 : 1);
  const [most, next] = [...rows].sort((a, b) => size(b) - size(a));
  check(
    "the bars are as long as their kroner",
    Math.abs(next.long / most.long - size(next) / size(most)) < 0.05,
    JSON.stringify(rows.map((r) => [r.said, r.long])),
  );
  const first = flat(await pg.locator(".accuracy > p").first().innerText());
  check("how far off in all stands first", /^(I alt )?\+4,2 % \+50 t kr\.$/.test(first), first);
  const key = flat(await pg.locator(".accuracy > p").nth(1).innerText());
  check("it says how many closed projects the figures are worked out on", key === "1 lukket projekt I gang Som kalkuleret", key);

  // What it says is Kalkyle's: the closed project's labour, budgeted for the project and realised.
  const row = kind(pg, "Egen montage");
  const press = row.locator("button").first();
  check("a kind is closed at first", (await press.getAttribute("aria-expanded")) === "false");
  await press.focus();
  await pg.keyboard.press("Enter");
  const jobs = row.locator(".hit-jobs button");
  check("Enter lists its projects", (await press.getAttribute("aria-expanded")) === "true" && (await jobs.count()) === 2);
  // The one it hit hardest first; the one the figures are worked out on is the second.
  const said = flat(await jobs.nth(1).innerText());
  check(
    "each with what was calculated and what it ended at",
    /^Frederiksberg Allé 3, bagbygning.*468 t kr\..*506 t kr\. \+8,1 %$/.test(said),
    said,
  );
  check("the ones going are said to be", flat(await jobs.first().innerText()).includes("i gang"));
  await kind(pg, "Altaner").locator("button").first().click();
  check("one kind is open at a time", (await pg.locator(".hit-jobs").count()) === 1);
  const found = await audit(pg);
  check("axe finds nothing, in the light", found.length === 0, found.join("; "));
  await press.click();
  await jobs.nth(1).click();
  await pg.waitForFunction(() => !location.hash.startsWith("#/noegletal"));
  check(
    "a project pressed opens it",
    /041/.test(await pg.evaluate(() => decodeURIComponent(location.hash))),
    await pg.evaluate(() => location.hash),
  );
  await pg.context().close();

  const dark = await open(browser, { dark: true });
  await hits(dark).first().locator("button").first().click();
  const f = await audit(dark);
  check("nor in the dark", f.length === 0, f.join("; "));
  await dark.context().close();

  const en = await open(browser, { english: true });
  const text = flat(await en.locator(".accuracy").innerText());
  check(
    "in English every word and amount is English",
    text.includes("1 closed project") && !/kr\.|lukket|kalkul/i.test(text),
    text.slice(0, 120),
  );
  await en.context().close();
}
await browser.close();

// ── On the tiles, on a phone and a tablet ───────────────────────────────────────────────────────────────────────────
{
  const tiles = await launch({ tiles: true });
  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [834, 1194],
  ]) {
    const pg = await open(tiles, { width, height, touch: ENGINE !== "webkit" });
    await hits(pg).first().locator("button").first().click();
    const seen = await pg.evaluate(() => {
      const all = [...document.querySelectorAll(".accuracy button")].map((b) => b.getBoundingClientRect().height);
      const cut = [...document.querySelectorAll(".accuracy .hit span:not(.sr-only)")].filter(
        (s) => s.scrollWidth > s.clientWidth + 1 && getComputedStyle(s).overflow !== "visible",
      );
      return { low: Math.min(...all), cut: cut.length, wide: document.documentElement.scrollWidth - innerWidth };
    });
    check(
      `at ${width}px each has a finger's room, nothing is cut and the page is no wider`,
      seen.low >= 44 && seen.cut === 0 && seen.wide <= 0,
      JSON.stringify(seen),
    );
    if (width === 390) {
      await pg.locator(".kf-accuracy-tile .tile-more").click();
      await pg.locator("#kf-accuracy").waitFor();
      check("the tile leads to its section", await pg.locator("#kf-accuracy").isVisible());
    }
    await pg.context().close();
  }
  await tiles.close();
}

for (const r of results) console.log(r);
if (errors.length) console.log(`FAIL  no page errors  (${errors.join(" | ")})`);
const failed = results.filter((r) => r.startsWith("FAIL")).length + (errors.length ? 1 : 0);
console.log(`\n${results.length - failed + (errors.length ? 1 : 0)} pass, ${failed} fail`);
process.exit(failed ? 1 : 0);
