// Several rows at once, in the demo build (`vite --mode demo`): found, ticked, Shift for all between, X, ⌘A and Escape;
// what is done to those picked, and taken back in one press; and on a phone, Vælg. Never done to a row out of sight.
// Invented data only. Not part of run.mjs:
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/picking-checks.mjs http://127.0.0.1:4797/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const HELD = process.platform === "darwin" ? "Meta" : "Control";

async function open(place, options = { viewport: { width: 1440, height: 1000 } }) {
  const pg = await (await browser.newContext(options)).newPage();
  pg.setDefaultTimeout(8_000);
  pg.on("pageerror", (e) => errors.push(`${place}: ${e}`));
  await pg.goto(`${url}#/${place}`);
  await pg.locator("main h1").first().waitFor({ timeout: 30_000 });
  await pg.locator("[data-pick]").first().waitFor();
  return pg;
}
const said = async (at) => (await at.innerText()).replace(/[\u00a0\s]+/g, " ").trim();
const bar = (pg) => pg.getByRole("region", { name: "De valgte" });
const ticked = (pg) => pg.locator(".pick-box:checked").count();
const tick = (pg, n) => pg.locator("[data-pick] .pick-box").nth(n);
/** The rules a page is held to (WCAG 2.2 A and AA), light or dark. */
async function audit(pg) {
  await pg.addScriptTag({ content: axe });
  await pg.waitForTimeout(400);
  return pg.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] });
    return r.violations.map((v) => `${v.id}: ${v.nodes[0].target}`).join("; ");
  });
}
/** Each part on its own: one that can't be done is a failure, not the end of the rest. */
async function part(name, work) {
  try {
    await work();
  } catch (e) {
    check(name, false, String(e).replace(/\s+/g, " ").slice(0, 1600));
  }
}

await part("picking projects", async () => {
  const pg = await open("projekter");
  const rows = await pg.locator("[data-pick]").count();
  check("no bar until something is picked", (await bar(pg).count()) === 0);
  await tick(pg, 0).click({ force: true });
  await bar(pg).waitFor();
  check("a tick picks its row, and the bar says how many", (await said(bar(pg))).startsWith("1 valgt"), await said(bar(pg)));
  await tick(pg, 3).click({ modifiers: ["Shift"], force: true });
  check("Shift picks all between", (await ticked(pg)) === 4, String(await ticked(pg)));
  await pg.keyboard.press("Escape");
  check("Escape lets go of all of them", (await ticked(pg)) === 0 && (await bar(pg).count()) === 0);
  await pg.locator("[data-pick] button").first().focus();
  await pg.keyboard.press("x");
  check("X picks the row the keyboard is on", (await ticked(pg)) === 1);
  await pg.keyboard.press(`${HELD}+a`);
  check("⌘A picks every row shown", (await ticked(pg)) === rows, `${await ticked(pg)} of ${rows}`);
  const wrong = await audit(pg);
  check("no accessibility rule broken with the bar out", wrong === "", wrong);

  // A phase for all of them, and back.
  await pg.keyboard.press("Escape");
  await tick(pg, 0).click({ force: true });
  await tick(pg, 1).click({ force: true });
  const list = pg.locator(".list-table");
  const before = await said(list);
  await bar(pg).locator("[data-act=phase]").click();
  const last = pg.getByRole("menuitem").last();
  const to = await said(last);
  await last.click();
  const done = pg.getByText(new RegExp(`^2 valgt: ${to}`)).first();
  await done.waitFor();
  check("a phase is set on both at once, and said once", true, await said(done));
  check("…and nothing is picked any longer", (await ticked(pg)) === 0 && (await bar(pg).count()) === 0);
  await pg.getByRole("button", { name: "Fortryd" }).last().click();
  await pg.getByText("Fortrudt for 2").first().waitFor();
  check("one press takes it back for both", true);
  await pg.waitForTimeout(300);
  check("…and the list is as it was", (await said(list)) === before);

  // A filter lets go of what it hides.
  await pg.locator("[data-pick] button").first().focus();
  await pg.keyboard.press(`${HELD}+a`);
  const search = pg.locator("main").getByRole("searchbox").or(pg.locator("main input[type=search], main input[type=text]")).first();
  await search.fill("Strandvejen");
  await pg.waitForFunction((n) => document.querySelectorAll("[data-pick]").length < n, rows);
  const left = await pg.locator("[data-pick]").count();
  check("a row the search hides is no longer picked", (await said(bar(pg))).startsWith(`${left} valgt`), await said(bar(pg)));
  await pg.context().close();
});

await part("picking quotes", async () => {
  const pg = await open("tilbud");
  await tick(pg, 0).click({ force: true });
  await tick(pg, 1).click({ force: true });
  check("the bar says what the quotes picked come to", /^2 valgt .*(kr\.|mio)/.test(await said(bar(pg))), await said(bar(pg)));
  const wrong = await audit(pg);
  check("no accessibility rule broken on Tilbud", wrong === "", wrong);
  await pg.context().close();
});

await part("deciding invoices together", async () => {
  const pg = await open("underentreprenoerer");
  const count = await pg.locator(".decision[data-pick], [data-pick]").count();
  await tick(pg, 0).click({ force: true });
  await tick(pg, 1).click({ force: true });
  const approve = bar(pg).locator("[data-act=approve]");
  check("invoices are approved together, with the amount said first", /^2 valgt .*kr\./.test(await said(bar(pg))), await said(bar(pg)));
  check("…and can be held together", (await bar(pg).locator("[data-act=hold]").count()) === 1);
  await approve.click();
  // Approving asks for no more than a press more, where it asks.
  const asked = pg.getByRole("alertdialog");
  if (await asked.isVisible().catch(() => false)) await asked.getByRole("button").last().click();
  await pg.waitForFunction((n) => document.querySelectorAll("[data-pick]").length <= n - 2, count);
  check("both leave the list as they are approved", true, `${count} → ${await pg.locator("[data-pick]").count()}`);
  await pg.context().close();
});

await part("picking on a phone", async () => {
  const pg = await open("tilbud", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  check("no ticks until Vælg is pressed", (await pg.locator(".pick-box:visible").count()) === 0);
  await pg.getByRole("button", { name: "Vælg", exact: true }).first().tap();
  await bar(pg).waitFor();
  await tick(pg, 0).waitFor();
  const { width, height } = await tick(pg, 0).boundingBox();
  check("Vælg puts out a tick on each row, for a finger", width >= 20 && height >= 20, `${width}×${height}`);
  await pg.locator("[data-pick] button").first().tap();
  check("a press anywhere on the row picks it, and opens nothing", (await ticked(pg)) === 1 && (await bar(pg).count()) === 1);
  const over = await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check("nothing goes past the edge", over <= 0, `${over}`);
  await bar(pg).getByRole("button", { name: "Fravælg" }).tap();
  check("Fravælg ends it", (await pg.locator(".pick-box:visible").count()) === 0);
  await pg.context().close();
});

check("nothing failed in the page", errors.length === 0, errors.slice(0, 3).join("; "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
