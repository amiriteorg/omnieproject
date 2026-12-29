// What the office shares of each project (ADR-0010 amendments 7 and 8) in the demo build: Disponeret, Fase and a budget revised
// say they are shared and who changed them last, a change is counted at once and carries the person's name, a month closed says who closed it, nothing
// is offered from the computer's own, a phone, and axe-core's WCAG 2.2 A and AA rules in both themes. Invented projects. Two
// people at once, a role that only reads and a store that can't be reached are in web-checks.mjs (8i). Not part of run.mjs:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/shared-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = async (at) => (await at.innerText()).replace(/\s+/g, " ").trim();

async function page({ width = 1440, height = 1000, theme = "light", lang = "da" } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript(
    ([t, l]) => {
      localStorage.setItem("omnie.theme.chosen", t);
      localStorage.setItem("omnie.lang", l);
    },
    [theme, lang],
  );
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}#/projekter/036/alt`);
  await pg.locator(".commitments-panel").waitFor({ timeout: 30_000 });
  return pg;
}
const orders = (pg) => pg.locator(".commitments-panel");
const phase = (pg) => pg.locator(".phase-panel");
const audit = async (pg) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () =>
    (
      await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })
    ).violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(" ")}`),
  );
};

{
  const pg = await page();
  const was = await flat(orders(pg));
  check(
    "Disponeret is the office's, and says who changed it last and when",
    was.includes("Delt med kontoret") && was.includes("Ændret 9. december 2026 af Line Brandt") && !was.includes("Kun på denne computer"),
    was,
  );
  const stands = await flat(phase(pg));
  // Who set it stands beside the phase; the day they did is under the pointer.
  const set = await phase(pg)
    .locator("[title]")
    .evaluateAll((all) => all.filter((e) => /Line Brandt/.test(e.innerText)).map((e) => `${e.innerText.trim()}: ${e.title}`));
  check(
    "so is the phase",
    stands.includes("Delt med kontoret") &&
      /siden 18\. juli 2026 · Line Brandt/.test(stands) &&
      set.length === 1 &&
      /^· Line Brandt: Ændret \d+\. \w+ 2026 af Line Brandt$/.test(set[0]),
    `${stands} | ${set}`,
  );
  const forecast = pg
    .locator("section, .panel")
    .filter({ has: pg.getByRole("heading", { name: /Hvor ender vi/ }) })
    .last();
  const before = await flat(forecast);
  await orders(pg).getByRole("button", { name: "Tilføj disponering", exact: true }).click();
  await orders(pg).getByLabel("Hvad er bestilt, og hos hvem").fill("Kran, Eksempel Kran A/S");
  await orders(pg).getByLabel("Beløb (kr. ekskl. moms)").fill("900.000");
  await orders(pg).getByRole("button", { name: "Gem", exact: true }).click();
  await orders(pg).locator(".commitment-form").waitFor({ state: "detached" });
  const now = await flat(orders(pg));
  check(
    "an order added stands beside the colleague's, under the person's own name",
    now.includes("Kran, Eksempel Kran A/S") &&
      now.includes("Glas til etape 2") &&
      /Ændret 15\. december 2026 af (?!Line Brandt)\S+/.test(now),
    now,
  );
  check("and the forecast counts it at once", (await flat(forecast)) !== before);
  // A budget revised: the office's as well.
  const adjust = pg.getByRole("button", { name: /^Justér budgettet for / }).first();
  const line = (await adjust.getAttribute("aria-label")).replace("Justér budgettet for ", "");
  await adjust.click();
  const form = pg.locator("form", { has: pg.getByLabel("Revideret budget (kr.)") });
  const about = await flat(form);
  check(
    "a budget is revised for the whole office, and the Budgetark isn't changed",
    about.includes("Gælder for hele kontoret") && !about.includes("denne computer"),
    about,
  );
  await form.getByLabel("Revideret budget (kr.)").fill("654.321");
  await form.getByRole("button", { name: "Gem", exact: true }).click();
  await form.waitFor({ state: "detached" });
  const status = await flat(pg.locator(".edit-status").first());
  check("it says so, with Fortryd", status.includes(line) && status.includes("Fortryd"), status);
  // Another page in the same visit has it: it is the office's, not the panel's.
  await pg.evaluate(() => {
    location.hash = "#/projekter";
  });
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  check("nothing is offered from this computer's own: there is none", (await pg.locator(".own-kept").count()) === 0);
  await pg.getByRole("button", { name: "Afslut måned", exact: true }).click();
  const dialog = pg.getByRole("alertdialog").or(pg.getByRole("dialog"));
  const says = await flat(dialog);
  check("closing a month says the whole office gets it", /kontoret/i.test(says) && !says.includes("Kun på denne computer"), says);
  await dialog.getByRole("button", { name: /^Afslut / }).click();
  await pg.getByText(/^Afslutningen af .+ er gemt\.$/).waitFor({ timeout: 30_000 });
  await pg.evaluate(() => {
    location.hash = "#/projekter/036/alt";
  });
  await orders(pg).waitFor();
  const closed = await flat(pg.locator("section.view"));
  check(
    "and the project says who closed it",
    /Afslutningen af november 2026, lavet 15\. december 2026 kl\. 12\.00 af [A-ZÆØÅ]/.test(closed),
    closed.match(/.{60}lavet.{80}/)?.[0] ?? "",
  );
  check("the order is still there", (await flat(orders(pg))).includes("Kran, Eksempel Kran A/S"));
  check("and the budget revised", (await flat(pg.locator("section.view"))).includes("654.321"));
}

{
  const pg = await page({ width: 390, height: 844, lang: "en" });
  const says = await flat(orders(pg));
  check("on a phone, in English, it says who changed it", says.includes("Changed 9 December 2026 by Line Brandt"), says);
  const over = await pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("and nothing scrolls sideways", over <= 0, `${over}px`);
}

for (const theme of ["light", "dark"]) {
  const pg = await page({ theme });
  const found = await audit(pg);
  check(`axe finds nothing on the project's page, ${theme}`, found.length === 0, found.join(" | "));
}

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
for (const r of results) console.log(r);
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`${results.length - failed} pass, ${failed} fail`);
process.exit(failed ? 1 : 0);
