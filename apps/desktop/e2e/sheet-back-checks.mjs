// A record worked in as a spreadsheet and given back, in the demo build: a budget, a payment plan, a stade and a person's
// month of hours, each opened in Regneark with Åbn som regneark, changed there, and back in the record in one step Undo
// takes back; what can't be read said by its cell with nothing changed, and the sheet a press from being put right; a file
// that isn't Omnie's refused; the phone; and axe-core's WCAG 2.2 A and AA rules. What each sheet holds and takes is
// lib/sheet-back.test.ts. Invented data only. Not part of run.mjs:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/sheet-back-checks.mjs http://127.0.0.1:4810/ [a folder for pictures]
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";
import { fromMenu } from "./menu.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const pictures = process.argv[3] ?? null;
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page({ width = 1440, height = 900, theme = "light" } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript((t) => {
    localStorage.setItem("omnie.theme.chosen", t);
    window.__saved = [];
    window.showSaveFilePicker = async (o) => ({
      name: o.suggestedName,
      createWritable: async () => ({
        write: async (blob) => void window.__saved.push([...new Uint8Array(await blob.arrayBuffer())]),
        close: async () => {},
      }),
    });
  }, theme);
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  pg.on("dialog", (d) => void d.accept());
  await pg.goto(url);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor({ timeout: 30_000 });
  return pg;
}
const picture = async (pg, name) => {
  if (pictures) await pg.screenshot({ path: `${pictures}/${name}.png` });
};
const toPlace = (pg, name) => pg.getByRole("navigation").getByRole("button", { name }).click();
const grid = (pg) => pg.locator("#workbook-sheet");
const flat = (s) => s.replace(/\s+/g, " ").trim();
const asSheet = async (pg) => {
  await fromMenu(pg, "Åbn som regneark");
  await grid(pg).waitFor({ timeout: 15_000 });
};
const go = async (pg, to) => {
  const address = pg.getByLabel("Celle, eller et ord at finde");
  await address.fill(to);
  await address.press("Enter");
};
const content = (pg) => pg.getByLabel("Cellens indhold", { exact: true }).inputValue();
const write = async (pg, cell, text) => {
  await go(pg, cell);
  await grid(pg).focus();
  await pg.keyboard.type(text);
  await pg.keyboard.press("Enter");
};
/** The cell with exactly this text, and one so many columns to its right: "C14". */
const find = (pg, text, right = 0) =>
  pg.evaluate(
    ([t, n]) => {
      const at = [...document.querySelectorAll("#workbook-sheet [role=gridcell]")].find((e) => e.textContent.trim() === t)?.id;
      const [, row, column] = /^wb-(\d+)-(\d+)$/.exec(at ?? "") ?? [];
      return row === undefined ? "" : `${String.fromCharCode(65 + Number(column) + n)}${Number(row) + 1}`;
    },
    [text, right],
  );
const give = (pg) => pg.getByRole("button", { name: "Gem i Omnie" }).click();
const said = async (pg, where) => {
  // Past what an unsaved draft says as it is opened again, a moment before the sheet is read.
  await pg.waitForFunction(
    (w) => !/^(Læser|Dine ændringer, der ikke er gemt|$)/.test(document.querySelector(w)?.textContent.trim() ?? ""),
    where,
    { timeout: 15_000 },
  );
  return flat(await pg.locator(where).innerText());
};
const undo = (pg, where) => pg.locator(where).getByRole("button", { name: "Fortryd" }).click();
const audit = async (pg) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () =>
    (
      await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })
    ).violations.map(
      (v) =>
        `${v.id}: ${v.nodes
          .map((n) => n.target.join(" "))
          .slice(0, 3)
          .join("; ")}`,
    ),
  );
};

// ── A budget ────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await toPlace(pg, /^Budgetter/);
  await pg.locator(".budgets-ready li", { hasText: "Lyngby Hovedgade 22" }).getByRole("button", { name: "Lav budget" }).click();
  const cost = pg.getByLabel("Omkostning, 4", { exact: true });
  await cost.waitFor();
  const before = await cost.inputValue();
  await asSheet(pg);
  await picture(pg, "budget-ark");
  check("the sheet opens on its title, not on the hidden keys", (await content(pg)).startsWith("048 Lyngby"), await content(pg));
  await grid(pg).focus();
  await pg.keyboard.press("Home");
  await pg.keyboard.press("ArrowLeft");
  check("…and the arrows and Home never go to a hidden column", (await content(pg)).startsWith("048 Lyngby"), await content(pg));
  const four = await find(pg, "4", 2);
  await write(pg, four, "30000");
  await give(pg);
  const changed = await said(pg, ".budget-message");
  await picture(pg, "budget-tilbage");
  check(
    "a budget not saved yet, changed in Regneark, is changed in Omnie, and says so",
    changed.startsWith("Ændret efter regnearket") && (await cost.inputValue()) === "30.000" && before === "24.000",
    `${before} → ${await cost.inputValue()} | ${changed}`,
  );
  await undo(pg, ".budget-message");
  check("…in one step Undo takes back", (await cost.inputValue()) === before, await cost.inputValue());

  // Put down and opened again from the list, the sheet still knows whose it is (the audit of 2026-12-22).
  await asSheet(pg);
  await write(pg, four, "28000");
  await pg.getByRole("button", { name: /^Tilbage til/ }).click();
  await cost.waitFor();
  await toPlace(pg, /^Regneark/);
  await pg.locator(".workbooks").getByRole("button", { name: /48/ }).first().click();
  await grid(pg).waitFor();
  await give(pg);
  await said(pg, ".budget-message");
  check("a sheet left and opened again is still given back to its budget", (await cost.inputValue()) === "28.000", await cost.inputValue());
  await undo(pg, ".budget-message");

  // Not a number: said by its cell, nothing changed, and the sheet again as it was left.
  await asSheet(pg);
  await write(pg, four, "cirka 30");
  await give(pg);
  const refused = await said(pg, ".budget-message");
  await picture(pg, "budget-ikke-laest");
  check(
    "a cost that isn't a number is said by its cell, and nothing is changed",
    refused.includes(`${four}: ikke et tal`) && refused.includes("Intet er ændret") && (await cost.inputValue()) === before,
    refused,
  );
  await pg.locator(".budget-message").getByRole("button", { name: "Ret i regnearket" }).click();
  await grid(pg).waitFor();
  await go(pg, four);
  check("the sheet opens again as it was left", (await content(pg)) === "cirka 30", await content(pg));
  await write(pg, four, "31000");
  await give(pg);
  await said(pg, ".budget-message");
  check("put right, it is taken", (await cost.inputValue()) === "31.000", await cost.inputValue());

  // A sheet from before the budget was changed here: asked, not taken over it (the audit of 2026-12-22, where it was).
  await fromMenu(pg, "Eksportér til Excel");
  await pg.waitForFunction(() => window.__saved.length > 0, null, { timeout: 15_000 });
  const file = {
    name: "ark.xlsx",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(await pg.evaluate(() => window.__saved.at(-1))),
  };
  await cost.fill("35000");
  await cost.press("Tab");
  await pg.locator('.budget-editor input[type="file"]').setInputFiles(file);
  await pg.locator(".budget-message", { hasText: "efter regnearket blev lavet" }).waitFor();
  await picture(pg, "budget-aeldre-ark");
  check(
    "an older sheet doesn't undo what was changed here since: it asks",
    (await cost.inputValue()) === "35.000",
    await cost.inputValue(),
  );
  await pg.locator(".budget-message").getByRole("button", { name: "Brug regnearket" }).click();
  await pg.locator(".budget-message", { hasText: "Ændret efter regnearket" }).waitFor();
  check("…and takes it when told to", (await cost.inputValue()) === "31.000", await cost.inputValue());
  await undo(pg, ".budget-message");
  check("…in one step Undo takes back", (await cost.inputValue()) === "35.000", await cost.inputValue());

  // The back way: a payment plan's file, or any other, isn't the budget's.
  await pg.locator('.budget-editor input[type="file"]').setInputFiles({
    name: "noget.xlsx",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("ikke en projektmappe"),
  });
  const other = await said(pg, ".budget-message");
  check(
    "a file that isn't a workbook is refused, with no way to put it right",
    other.includes("noget.xlsx kan ikke læses") && !other.includes("Ret i regnearket"),
    other,
  );
  check("the budget's page has no axe violations", (await audit(pg)).length === 0, (await audit(pg)).join(" | "));
  await pg.context().close();
}

// ── A payment plan ──────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await toPlace(pg, /^Betalingsplaner/);
  await pg.locator(".payment-plan-records").waitFor();
  await pg.locator(".payment-plan-records tbody button").first().click();
  await pg.locator(".payment-plan-editor").waitFor();
  const names = () =>
    pg
      .locator('.payment-plan-editor [data-fix^="name-"] input, .payment-plan-editor input[data-fix^="name-"]')
      .evaluateAll((e) => e.map((x) => x.value));
  const before = await names();
  await asSheet(pg);
  await picture(pg, "plan-ark");
  const first = await find(pg, before[0]);
  await write(pg, first, "Opstart");
  await give(pg);
  const changed = await said(pg, ".payment-plan-message");
  await picture(pg, "plan-tilbage");
  check(
    "a payment plan's instalment renamed in Regneark is renamed in Omnie, the others as they were",
    changed.startsWith("Ændret efter regnearket") && (await names()).join() === ["Opstart", ...before.slice(1)].join(),
    `${before.join()} → ${(await names()).join()} | ${changed}`,
  );
  await undo(pg, ".payment-plan-message");
  check("…in one step Undo takes back", (await names()).join() === before.join(), (await names()).join());
  // Its share is worked out from the amount: written over, it is said, not passed over.
  await asSheet(pg);
  await write(pg, "E11", "40");
  await give(pg);
  const over = await said(pg, ".payment-plan-message");
  check(
    "a figure Omnie works out, written over, is said by its cell",
    over.startsWith("E11 regner Omnie selv ud") && !over.includes("Intet er ændret"),
    over,
  );
  await asSheet(pg);
  await write(pg, "B1", "En overskrift");
  await give(pg);
  const same = await said(pg, ".payment-plan-message");
  check("a change to what isn't Omnie's changes nothing, and says so", same.startsWith("Regnearket er som her"), same);
  check("the plan's page has no axe violations", (await audit(pg)).length === 0, (await audit(pg)).join(" | "));
  await pg.context().close();
}

// ── A stade ─────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await toPlace(pg, "Stade");
  await pg.locator(".stade-table").waitFor();
  await pg.locator(".stade-table tbody button, .stade-table tbody a").first().click();
  await pg.locator(".stade-editor").waitFor();
  const cells = () =>
    pg
      .locator('.stade-editor [data-fix^="cell-"]')
      .evaluateAll((e) => e.map((x) => (x.matches("input") ? x : x.querySelector("input")).value));
  const before = await cells();
  await asSheet(pg);
  await picture(pg, "stade-ark");
  // The last month of the first part: the last yellow percent on its row.
  const at = await pg.evaluate(() => {
    const row = [...document.querySelectorAll("#workbook-sheet [role=gridcell]")]
      .map((e) => ({ e, m: /^wb-(\d+)-(\d+)$/.exec(e.id) }))
      .filter((x) => x.m && Number(x.m[1]) === 5 && x.e.textContent.trim() !== "");
    return `${String.fromCharCode(65 + Number(row.at(-1).m[2]))}6`;
  });
  await go(pg, at);
  const was = await content(pg);
  await write(pg, at, "77");
  await give(pg);
  const changed = await said(pg, ".stade-message");
  await picture(pg, "stade-tilbage");
  const after = await cells();
  check(
    "a stade changed in Regneark is changed in Omnie, one figure only",
    changed.startsWith("Ændret efter regnearket") && after.filter((v, i) => v !== before[i]).join() === "77",
    `${at} ${was} → ${after.filter((v, i) => v !== before[i]).join()} | ${changed}`,
  );
  await undo(pg, ".stade-message");
  check("…in one step Undo takes back", (await cells()).join() === before.join());
  check("the stade's page has no axe violations", (await audit(pg)).length === 0, (await audit(pg)).join(" | "));
  await pg.context().close();
}

// ── A month of hours ────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await toPlace(pg, "Timer");
  await pg.locator(".team-grid").waitFor();
  await pg.getByRole("button", { name: "Mads Kjær", exact: true }).click();
  await pg.locator(".my-hours .day-card").waitFor();
  const strip = () => pg.locator(".my-hours .week").innerText().then(flat);
  const before = await strip();
  await asSheet(pg);
  await picture(pg, "timer-ark");
  // The days are from row 6: the 14th is on row 19, the 24th, still to come, on row 29. E and F are Mads' two projects.
  await write(pg, "E19", "5,25");
  await give(pg);
  const changed = await said(pg, ".hours-message");
  await picture(pg, "timer-tilbage");
  check(
    "a person's month changed in Regneark is changed in Omnie, on their month, not saved yet",
    changed.startsWith("Ændret efter regnearket") &&
      (await pg.getByRole("heading", { level: 1 }).innerText()) === "Mads Kjær" &&
      (await strip()) !== before &&
      (await strip()).includes("8,75"),
    `${before} → ${await strip()} | ${changed}`,
  );
  await undo(pg, ".hours-message");
  check("…in one step Undo takes back", (await strip()) === before);
  await asSheet(pg);
  await write(pg, "E29", "7,5");
  await give(pg);
  const ahead = await said(pg, ".hours-message");
  check("hours on a day still to come are refused by the day", ahead.includes("C29: ikke kommet endnu"), ahead);
  check("the month's page has no axe violations", (await audit(pg)).length === 0, (await audit(pg)).join(" | "));
  // Back without giving it back: the person again, nothing changed.
  await pg.locator(".hours-message").getByRole("button", { name: "Ret i regnearket" }).click();
  await grid(pg).waitFor();
  await pg.getByRole("button", { name: "Tilbage til Mads Kjær" }).click();
  await pg.locator(".my-hours .day-card").waitFor();
  check("back without giving it back, nothing is changed", (await strip()) === before);
  await pg.context().close();
}

// ── The phone, dark ─────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page({ width: 390, height: 844, theme: "dark" });
  await pg.goto(`${url}#/betalingsplaner`);
  await pg.locator(".payment-plan-records").waitFor();
  await pg.locator(".payment-plan-records tbody button").first().click();
  await pg.locator(".payment-plan-editor").waitFor();
  await pg.getByRole("button", { name: "Mere", exact: true }).click();
  await picture(pg, "telefon-menu");
  const items = await pg.getByRole("menuitem").allInnerTexts();
  check(
    "on a phone the page's menu has the sheet, Excel, CSV and the way back in",
    ["Åbn som regneark", "Eksportér til Excel", "CSV-fil (.csv)", "Indlæs fra Excel"].every((x) => items.includes(x)),
    items.join(" | "),
  );
  check(
    "…inside the window",
    await pg.evaluate(() => {
      const r = document.querySelector("[role=menu]").getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
    }),
  );
  await pg.context().close();
}

check("no errors in the page", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
