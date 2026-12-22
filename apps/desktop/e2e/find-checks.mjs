// Gå til (⌘K) finds what the organization has written as well as its projects: a subcontractor, an invoice by its number, a
// person, a calculation; and opens each where it is (the audit of 2026-12-22, U6). Needs the demo build, for its records:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/find-checks.mjs http://127.0.0.1:4810/
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/\s+/g, " ").trim();

const open = async (viewport = { width: 1280, height: 800 }) => {
  const pg = await (await browser.newContext({ viewport })).newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}#/tidslinje`);
  await pg.getByRole("heading", { level: 1, name: "Tidslinje" }).waitFor({ state: "attached" });
  return pg;
};
/** Types `query` in Gå til, once what it finds is read, and answers the choices. */
const find = async (pg, query, first) => {
  await pg.keyboard.press("Meta+k");
  const dialog = pg.locator("dialog.palette");
  await dialog.waitFor();
  await pg.keyboard.type(query);
  await dialog.getByRole("option", { name: first }).first().waitFor({ timeout: 10_000 });
  return (await dialog.getByRole("option").allInnerTexts()).map(flat);
};
const inSight = (locator) =>
  locator.evaluate((e) => {
    const box = e.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight;
  });

{
  const pg = await open();
  const firm = await find(pg, "fuge", /^Fugemester Nord/);
  check(
    "a subcontractor by part of its name, its invoices after it",
    firm[0] === "Fugemester Nord ApS Firma · 038" && firm.length === 3 && firm.slice(1).every((x) => x.endsWith("Faktura")),
    firm.join(" / "),
  );
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { level: 1, name: "Underentreprenører" }).waitFor();
  const row = pg.locator('.ue-firms tr[aria-current="true"]').first();
  await row.waitFor();
  check(
    "…chosen, the place is that firm's, its row open",
    flat(await row.innerText()).startsWith("Fugemester Nord ApS") &&
      (await row.getByRole("button").getAttribute("aria-expanded")) === "true" &&
      (await pg.locator(".ue-decisions li").count()) === 2,
  );

  const waiting = await find(pg, "ga77", /GA-77/);
  check(
    "an invoice by its number, typed without its hyphen",
    waiting.join() === "Glasværket Amager ApS GA-77 Faktura",
    waiting.join(" / "),
  );
  await pg.keyboard.press("Enter");
  const line = pg.locator(".ue-decisions li").filter({ hasText: "GA-77" });
  await line.waitFor();
  await pg.waitForFunction(() => document.activeElement?.closest(".ue-decisions li") !== null);
  check("…waiting, it opens where it is decided, the keyboard on it", await inSight(line));

  await find(pg, "TØ-322", /TØ-322/);
  await pg.keyboard.press("Enter");
  const bill = pg.locator('.ue-firm-open tr[aria-current="true"]');
  await bill.waitFor();
  check("…decided, it is marked in its firm's list, in sight", flat(await bill.innerText()).startsWith("TØ-322") && (await inSight(bill)));

  const person = await find(pg, "kjær", /^Mads Kjær/);
  check("a person by their last name", person[0] === "Mads Kjær Bemanding", person.join(" / "));
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { level: 1, name: "Bemanding" }).waitFor();
  const who = pg.locator('.crew-row[aria-current="true"]');
  await who.waitFor();
  check("…chosen, their row in Bemanding is marked and in sight", (await who.innerText()).includes("Mads Kjær") && (await inSight(who)));
  await pg
    .getByRole("button", { name: /^Tidslinje/ })
    .first()
    .click();
  await pg.getByRole("heading", { level: 1, name: "Tidslinje" }).waitFor();
  await pg
    .getByRole("button", { name: /^Bemanding/ })
    .first()
    .click();
  await pg.locator(".crew-row").first().waitFor();
  check("…and come back to later, no one is", (await who.count()) === 0);

  await find(pg, "ahornvej", /^Ahornvej 12/);
  await pg.keyboard.press("Enter");
  await pg.locator(".calculation-editor").waitFor();
  check("a calculation by its title still opens", true);
  await pg.close();
}
{
  const pg = await open({ width: 390, height: 844 });
  await find(pg, "nordlys", /^Nordlys/);
  check(
    "on a phone the choices fit, each saying what it is",
    (await pg.evaluate(() => document.documentElement.scrollWidth)) === 390 &&
      (await pg.locator("dialog.palette .option-side").evaluateAll((l) => l.every((e) => e.getBoundingClientRect().right <= innerWidth))),
  );
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
