// The frame on each device: the menu grouped by what the work is for, a rail of icons until it is unfolded, remembered as it
// is left; every place within reach however low the window; nothing under a finger too small, no field that makes iOS
// zoom in, nothing wider than the screen; and a big screen's width used. Needs the demo build, for every place:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/frame-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch({ tiles: true });
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const context = (width, height, touch = false) =>
  browser.newContext({ viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
const open = async (c, at = "noegletal") => {
  const pg = await c.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}#/${at}`);
  await pg.locator("main h1").first().waitFor({ timeout: 30_000 });
  return pg;
};
const menu = (pg) => pg.locator("#places");
const main = (pg) => pg.locator("main").evaluate((m) => Math.round(m.getBoundingClientRect().width));

{
  const c = await context(1440, 900);
  const pg = await open(c);
  // The tiles' look (2026-12-23): the menu is a rail of icons until a person unfolds it.
  const more = await main(pg);
  await pg.getByRole("button", { name: "Fold menuen ud" }).click();
  const wide = await main(pg);
  const groups = await menu(pg).evaluate((nav) => {
    const found = [];
    for (const e of nav.children) {
      if (e.tagName === "P") found.push([e.textContent]);
      else if (e.tagName === "BUTTON") (found.at(-1) ?? found[found.push([""]) - 1]).push(e.textContent.replace(/\d+$/, ""));
    }
    return found.map(([name, ...places]) => `${name}: ${places.join(", ")}`);
  });
  check(
    "the menu is grouped by what the work is for",
    groups.join(" | ") ===
      ": I dag, Regneark | Salg: Tilbud, Kalkulationer | Udførelse: Projekter, Tidslinje, Bemanding, Tillæg, Stade, Timer, Underentreprenører | Økonomi: Nøgletal, Budgetter, Betalingsplaner, Fejl i Budgetark | Opsætning: Datakilder, Historik, Indstillinger",
    groups.join(" | "),
  );
  await pg.reload();
  await pg.getByRole("button", { name: "Fold menuen sammen" }).waitFor();
  check("unfolded, it stays unfolded", (await main(pg)) === wide);
  await pg.getByRole("button", { name: "Fold menuen sammen" }).click();
  check("folded, the page has the room", (await main(pg)) === more && more - wide === 148, `${wide} → ${more}`);
  check(
    "folded, a place is still named, and says so on its icon",
    (await menu(pg).getByRole("button", { name: "Betalingsplaner" }).getAttribute("title")) === "Betalingsplaner",
  );
  await menu(pg).getByRole("button", { name: "Betalingsplaner" }).click();
  await pg.getByRole("heading", { level: 1, name: "Betalingsplaner" }).waitFor();
  await pg.addScriptTag({ content: axe });
  const found = await pg.evaluate(async () =>
    (
      await window.axe.run(document.querySelector("aside"), {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
      })
    ).violations.map((v) => v.id),
  );
  check("axe, the folded menu", found.length === 0, found.join(", "));
  await pg.reload();
  await pg.getByRole("button", { name: "Fold menuen ud" }).waitFor();
  check("left folded, it opens folded", (await main(pg)) === more);
  await pg.getByRole("button", { name: "Fold menuen ud" }).focus();
  await pg.keyboard.press("Enter");
  check(
    "…and the keyboard unfolds it, the focus staying on the button",
    (await main(pg)) === wide && (await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"))) === "Fold menuen sammen",
  );
  await c.close();
}

for (const [name, width, height] of [
  ["an iPad on its side", 1180, 820],
  ["a low window", 1280, 560],
]) {
  const c = await context(width, height, width === 1180);
  const pg = await open(c, "indstillinger");
  const seen = await menu(pg)
    .getByRole("button", { name: "Indstillinger" })
    .evaluate((b) => {
      const r = b.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("button") === b;
    });
  check(`${name}: the last place is within reach`, seen);
  if (width === 1180) check("…its menu folded from the start", (await pg.getByRole("button", { name: "Fold menuen ud" }).count()) === 1);
  await c.close();
}

{
  const c = await context(2560, 1440);
  const pg = await open(c);
  const box = await pg.locator("main").evaluate((m) => {
    const [all, work] = [m, m.querySelector(".view-body")].map((e) => e.getBoundingClientRect());
    return { width: Math.round(work.width), left: Math.round(work.left - all.left), right: Math.round(all.right - work.right) };
  });
  check(
    "a big screen is used, the page's work in its middle",
    box.width >= 1700 && box.width <= 1760 && Math.abs(box.left - box.right) <= 8,
    JSON.stringify(box),
  );
  await c.close();
}

// ── Under a finger ──────────────────────────────────────────────────────────────────────────────────────────────────
const PLACES = [
  "i-dag",
  "projekter",
  "projekter/036",
  "tidslinje",
  "noegletal",
  "bemanding",
  "tillaeg",
  "regneark",
  "kalkulationer",
  "budgetter",
  "betalingsplaner",
  "stade",
  "timer",
  "underentreprenoerer",
  "datakilder",
  "indstillinger",
];
for (const [name, width, height] of [
  ["a phone", 390, 844],
  ["an iPad", 820, 1180],
]) {
  const c = await context(width, height, true);
  const small = [];
  const zooms = [];
  const over = [];
  for (const at of PLACES) {
    const pg = await open(c, at);
    await pg.waitForTimeout(300);
    const got = await pg.evaluate(() => {
      const shown = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && getComputedStyle(e).visibility !== "hidden" && !e.closest("[inert]");
      };
      const name = (e) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 30);
      return {
        // The days of a month and a bar on a plan are as wide as a day is: WCAG's 24px, and each has a larger way in.
        small: [...document.querySelectorAll("main button, main a[href], .tabbar button")]
          .filter(shown)
          .filter((e) => e.getBoundingClientRect().height < (e.closest("table, .crew-weeks, .crew") ? 24 : 36))
          .map((e) => `${Math.round(e.getBoundingClientRect().height)}px ${name(e)}`),
        zooms: [...document.querySelectorAll("main input, main select, main textarea")]
          .filter(shown)
          .filter((e) => !["checkbox", "radio", "file", "range"].includes(e.type) && Number.parseFloat(getComputedStyle(e).fontSize) < 16)
          .map(name),
        // On a touch screen the window itself grows to hold what is too wide, so it is measured against the screen.
        over: Math.max(innerWidth, document.documentElement.scrollWidth) - screen.width,
      };
    });
    small.push(...got.small.map((s) => `${at}: ${s}`));
    zooms.push(...got.zooms.map((s) => `${at}: ${s}`));
    if (got.over > 0) over.push(`${at} ${got.over}px`);
    await pg.close();
  }
  check(`${name}: nothing too small for a finger`, small.length === 0, small.slice(0, 12).join(" | "));
  check(`${name}: no field makes iOS zoom in`, zooms.length === 0, zooms.join(" | "));
  check(`${name}: nothing wider than the screen`, over.length === 0, over.join(" | "));
  await c.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
