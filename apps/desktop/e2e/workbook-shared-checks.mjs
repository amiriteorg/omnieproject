// Regneark shared with the office (ADR-0012 step 3) in the demo build: shared, changed, saved with ⌘S, an earlier version seen,
// changes left and found again, discarded; a file that can't be put back; the phone; and axe-core's WCAG 2.2 A and AA rules,
// light and dark. Two people in the same workbook are checked against the portal itself (apps/portal/e2e). Not part of run.mjs:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/workbook-shared-checks.mjs http://127.0.0.1:4810/ [folder for pictures]
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const pictures = process.argv[3];
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const MOD = process.platform === "darwin" ? "Meta" : "Control";

async function page({ width = 1440, height = 900, theme = "light", ...more } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, ...more });
  await context.addInitScript((t) => localStorage.setItem("omnie.theme.chosen", t), theme);
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}#/regneark`);
  await pg.getByRole("heading", { level: 1, name: "Regneark" }).waitFor({ timeout: 30_000 });
  await pg.getByRole("button", { name: "Åbn et eksempel" }).click();
  await pg.locator("#workbook-sheet").waitFor();
  return pg;
}
const button = (pg, name) => pg.getByRole("button", { name, exact: true });
const dialog = (pg) => pg.getByRole("alertdialog");
const head = async (pg) => (await pg.locator(".view-head").innerText()).replace(/\s+/g, " ");
const cell = (pg) => pg.getByLabel("Celle, eller et ord at finde");
const bar = (pg) => pg.getByLabel("Cellens indhold", { exact: true });
const go = async (pg, to) => {
  await cell(pg).fill(to);
  await cell(pg).press("Enter");
};
const write = async (pg, to, what) => {
  await go(pg, to);
  await bar(pg).fill(what);
  await bar(pg).press("Enter");
};
const holds = async (pg, at) => {
  await go(pg, at);
  return bar(pg).inputValue();
};
const until = async (test) => {
  for (let i = 0; i < 50; i++) {
    if (await test()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};
const share = async (pg) => {
  await button(pg, "Del").click();
  await dialog(pg).getByRole("button", { name: "Del", exact: true }).click();
  await dialog(pg).waitFor({ state: "detached" });
};
const menu = async (pg, name) => {
  await pg.locator(".view-head").getByRole("button", { name: "Mere", exact: true }).click();
  await pg.getByRole("menuitem", { name }).click();
};
const seen = async (pg, name) => {
  if (pictures) await pg.screenshot({ path: `${pictures}/${name}.png` });
};
const audit = async (pg, name) => {
  await pg.waitForTimeout(400);
  await seen(pg, name);
  await pg.addScriptTag({ content: axe });
  const found = await pg.evaluate(async () =>
    (
      await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })
    ).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3)}`),
  );
  check(`axe: ${name}`, found.length === 0, found.join(" | "));
};

{
  const pg = await page();
  await pg.getByRole("tab", { name: "Satser", exact: true }).click();
  await write(pg, "B4", "400");
  await button(pg, "Del").click();
  check("sharing says who sees it, and where it is kept", /Montører ser den ikke.*server i EU/.test(await dialog(pg).innerText()));
  await seen(pg, "share");
  await dialog(pg).getByRole("button", { name: "Annullér", exact: true }).click();
  check("sharing can be left", (await button(pg, "Del").count()) === 1);
  await share(pg);
  check("a shared one says so, and which version", /Delt med kontoret\. Version 1, /.test(await head(pg)), await head(pg));
  check("it stays on the sheet and the cell", (await holds(pg, "B4")) === "400");
  check("there is nothing to save yet", await button(pg, "Gem").isDisabled());
  await write(pg, "B4", "410");
  check("a change waits to be saved", (await button(pg, "Gem").isEnabled()) && /ikke gemt endnu/.test(await head(pg)));
  await pg.keyboard.press(`${MOD}+s`);
  check("⌘S saves it as the next version", await until(async () => /Version 2, /.test(await head(pg))), await head(pg));
  check("and says so", (await pg.getByRole("status").filter({ hasText: "Gemt." }).count()) === 1);

  await write(pg, "B4", "999");
  await menu(pg, "Versioner");
  await dialog(pg).getByText("Version 1").waitFor();
  check(
    "with something unsaved no other version takes its place",
    (await dialog(pg).getByRole("button", { name: /Vis/ }).count()) === 0 && /Gem eller kassér/.test(await dialog(pg).innerText()),
  );
  await dialog(pg).getByRole("button", { name: "Luk", exact: true }).click();
  await pg.waitForTimeout(500);
  await button(pg, "Alle regneark").first().click();
  await pg.getByRole("heading", { level: 1, name: "Regneark" }).waitFor();
  const row = pg.locator("li").filter({ hasText: "Delt med kontoret" });
  await row.waitFor();
  check("the list shows it once, with what isn't saved", (await row.count()) === 1 && /Ikke gemt/.test(await row.innerText()));
  await audit(pg, "list");
  await row.getByRole("button").first().click();
  await pg.locator("#workbook-sheet").waitFor();
  await pg.getByRole("tab", { name: "Satser", exact: true }).click();
  check("what wasn't saved is there again", (await holds(pg, "B4")) === "999" && (await button(pg, "Gem").isEnabled()));
  await menu(pg, "Kassér ændringer");
  await dialog(pg).getByRole("button", { name: "Kassér ændringer", exact: true }).click();
  await dialog(pg).waitFor({ state: "detached" });
  await pg.getByRole("tab", { name: "Satser", exact: true }).click();
  check("discarded, it is as it was last saved", (await holds(pg, "B4")) === "410" && (await button(pg, "Gem").isDisabled()));

  await menu(pg, "Versioner");
  await dialog(pg).getByText("Version 1").waitFor();
  await audit(pg, "versions");
  await dialog(pg).getByRole("button", { name: "Vis: Version 1" }).click();
  await dialog(pg).waitFor({ state: "detached" });
  await pg.getByRole("tab", { name: "Satser", exact: true }).click();
  check("an earlier version is shown as it was", (await holds(pg, "B4")) === "400");
  await audit(pg, "earlier");
  await button(pg, "Til den nyeste").click();
  await until(async () => (await button(pg, "Til den nyeste").count()) === 0);
  await pg.getByRole("tab", { name: "Satser", exact: true }).click();
  check("and the newest again", (await holds(pg, "B4")) === "410");
  await menu(pg, "Versioner");
  await dialog(pg).getByRole("button", { name: "Vis: Version 1" }).click();
  await dialog(pg).waitFor({ state: "detached" });
  await button(pg, "Gem").click();
  check("an earlier version saved is the newest", await until(async () => /Version 3, /.test(await head(pg))));
  await pg.getByRole("tab", { name: "Satser", exact: true }).click();
  check("with what it said", (await holds(pg, "B4")) === "400");
  await pg.context().close();
}

for (const [name, how] of [
  ["light", {}],
  ["dark", { theme: "dark" }],
  ["ipad", { width: 820, height: 1180, hasTouch: true }],
  ["phone", { width: 390, height: 844, hasTouch: true, isMobile: true }],
]) {
  const pg = await page(how);
  await button(pg, "Del").click();
  await audit(pg, `${name}-share`);
  await dialog(pg).getByRole("button", { name: "Del", exact: true }).click();
  await dialog(pg).waitFor({ state: "detached" });
  await audit(pg, `${name}-shared`);
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check(`${name}: nothing runs out over the side`, wide <= 0, String(wide));
  await pg.context().close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
