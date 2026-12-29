// Aftalesedler (module 4) on Tillæg, in the demo build (`vite --mode demo`): the demo's invented records, kept in the page's
// memory with the portal's rules (lib/demo/records.ts). The page with none yet, above what the Budgetarks say; a change
// order written in a few keys, its project's next number given, its cost on the lines of the project's budget in force
// (offered as they are typed, a line the budget doesn't have said), a line taken away and Undo; saved; a second one whose
// number the project has, given the next in a press; a deduction; one signed with how the customer signed, then frozen;
// the totals of what is signed and what waits for the customer, and the filters; a rejected one, said not to be signable,
// with its fix; unsaved changes kept across places; a signed one and the project's budget (module 4c): said not to be in
// it on Tillæg and the project's page, with what it would do to DB and DG, made into a revision in a press that takes it
// in (its price on the revenue, its cost on the line, the reason written), taken out and back with Undo, approved, then
// said to be in it; English; a narrow window; and axe-core's WCAG 2.2 A and AA rules on the list, the editor and the
// project's page, light and dark. Invented data only. Not part of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/change-order-record-checks.mjs http://127.0.0.1:4797/
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const MOD = process.platform === "darwin" ? "Meta" : "Control";

async function page(width = 1280) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  pg.on("dialog", (d) => void d.accept());
  await pg.goto(url);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor({ timeout: 30_000 });
  return pg;
}
const toPlace = async (pg, name) => {
  await pg.getByRole("navigation").getByRole("button", { name }).click();
};
const toChangeOrders = async (pg) => {
  await toPlace(pg, /^Tillæg|^Change orders/);
  // Read: until there are own ones the page is the Budgetarks' alone, and it says that it reads while it does.
  await pg.waitForFunction(
    () =>
      document.querySelector(".change-order-records, .change-order-editor") !== null ||
      (document.querySelector("table.change-order-table") !== null &&
        ![...document.querySelectorAll("main [role=status]")].some((e) =>
          /^(Læser aftalesedlerne|Reading the change orders)/.test(e.textContent),
        )),
    undefined,
    { timeout: 15_000 },
  );
};
const kpis = (pg) =>
  pg
    .locator("dl.kpis")
    .first()
    .innerText()
    .then((s) => s.replace(/\s+/g, " "));
const message = (pg) =>
  pg
    .locator(".change-order-message")
    .innerText()
    .catch(() => "");
const flaws = (pg) => pg.locator("[data-flaw]").evaluateAll((els) => els.map((e) => e.getAttribute("data-flaw")));
const save = async (pg) => {
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });
};
const toList = async (pg) => {
  await pg.getByRole("button", { name: "Alle aftalesedler" }).click();
  await pg.locator(".change-order-records").waitFor();
};
const addLine = async (pg, number, name = "") => {
  // A combobox where the budget's lines are offered, a textbox where there are none.
  await pg.getByLabel("Nr.", { exact: true }).fill(number);
  if (name) await pg.getByLabel("Budgetlinje", { exact: true }).fill(name);
  await pg.getByRole("button", { name: "Tilføj budgetlinje" }).click();
  await pg.locator(`tr[data-line="${number}"]`).waitFor();
};
const lineCost = (pg, number) => pg.getByLabel(`Omkostning, ${number}`, { exact: true });
/** A number field's Danish text ("2.547.200,5", grouped once it is left) as a number. */
const amount = (text) => Number(text.replaceAll(".", "").replace(",", "."));
/** axe-core's WCAG 2.2 A and AA rules on the page, or the part of it the selector names: what they find. */
const audit = async (pg, within = null) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async (selector) => {
    const r = await window.axe.run(selector ? document.querySelector(selector) : document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return r.violations.map(
      (v) =>
        `${v.id}: ${v.nodes
          .map((n) => n.target.join(" "))
          .slice(0, 3)
          .join("; ")}`,
    );
  }, within);
};
/** A project's original budget, made from its sold calculation in Budgetter and approved: its lines are the change
 * orders'. */
async function approvedBudget(pg) {
  await toPlace(pg, /^Budgetter/);
  await pg.locator(".budgets-ready li", { hasText: "Lyngby Hovedgade 22" }).getByRole("button", { name: "Lav budget" }).click();
  await pg.locator(".budget-editor").waitFor();
  const line1 = await pg.getByLabel("Budgetlinje, 1", { exact: true }).inputValue();
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });
  await pg.getByRole("button", { name: "Godkend", exact: true }).click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.getByRole("textbox", { name: "Hvorfor den godkendes" }).fill("Overdraget til produktion");
  await dialog.getByRole("button", { name: "Godkend" }).click();
  await pg.locator(".budget-approved").waitFor();
  return line1;
}

{
  const pg = await page();
  await toChangeOrders(pg);
  const head = await pg.locator(".view-head").first().innerText();
  const theirs = await pg.locator("table.change-order-table tbody tr").count();
  const counted = await pg.locator("table.change-order-table tfoot th").innerText();
  check(
    "Tillæg: no change orders yet, the button to write one, and the Budgetarks' change orders the page's own, how many they are in their foot and their export in the bar",
    (await pg.locator(".change-order-records").count()) === 0 &&
      (await pg.getByRole("button", { name: "Ny aftaleseddel" }).count()) === 1 &&
      (await pg.getByRole("heading", { name: "I Budgetarkene", level: 2 }).count()) === 1 &&
      theirs > 0 &&
      (await pg.getByRole("button", { name: /^Eksportér/ }).count()) === 1 &&
      (await pg
        .locator(".page-bar")
        .getByRole("button", { name: /^Eksportér/ })
        .count()) === 1 &&
      counted === `${theirs} tillæg`,
    `${head} | ${theirs} | ${counted}`,
  );
  const [says, sheets] = await Promise.all(
    [pg.locator(".change-orders-say"), pg.locator("table.change-order-table")].map((x) => x.evaluate((e) => e.getBoundingClientRect().top)),
  );
  check("…and what the Budgetarks say comes first, their list under it", says < sheets, `${says} ${sheets}`);
  // Who presses Ny aftaleseddel, or looks for one they wrote, is told that Omnie has none: the list shown is the Budgetarks'.
  check(
    "…and it is said that none is written in Omnie yet",
    // Whose the list is stands over it: the Budgetarks', the only heading there is, and nothing of Omnie's.
    (await pg.locator("main h2:visible").allInnerTexts()).join() === "I Budgetarkene",
    (await pg.locator("main h2:visible").allInnerTexts()).join(),
  );

  // The audit of 2026-12-22: 036's Budgetark has nr. 1 and nr. 02, and a new one was given 1 again.
  await pg.getByRole("button", { name: "Ny aftaleseddel" }).click();
  await pg.getByLabel("Projekt", { exact: true }).selectOption({ label: "036 Strandvejen 12" });
  const after = await pg.getByLabel("Nummer", { exact: true }).inputValue();
  check("a new one's number goes on from those in the project's Budgetark", after === "03", after);
  await pg.getByRole("button", { name: "Kassér ændringer" }).click();

  const budgetLine1 = await approvedBudget(pg);
  await toChangeOrders(pg);

  // Written: the project chosen gives its next number, the first; the line the budget has is named as the budget names it.
  await pg.getByRole("button", { name: "Ny aftaleseddel" }).click();
  await pg.locator(".change-order-editor").waitFor();
  const number = pg.getByLabel("Nummer", { exact: true });
  check(
    "a new one starts without a project, and nothing is found wrong before a word is written",
    (await pg.getByLabel("Projekt", { exact: true }).inputValue()) === "" &&
      (await flaws(pg)).length === 0 &&
      (await number.getAttribute("aria-invalid")) === null,
    (await flaws(pg)).join(","),
  );
  await pg.getByRole("textbox", { name: "Hvad der er aftalt" }).fill("Ekstra");
  check(
    "a word written, it says that it has no project and no number",
    (await flaws(pg)).join(",") === "no-project,no-number" && (await number.getAttribute("aria-invalid")) === "true",
    (await flaws(pg)).join(","),
  );
  await pg.getByLabel("Projekt", { exact: true }).selectOption({ label: "048 Lyngby Hovedgade 22" });
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: aftaleseddel 1", level: 1 }).waitFor();
  check("the project chosen, its next number is given: the first", (await pg.getByLabel("Nummer", { exact: true }).inputValue()) === "1");
  await pg.getByRole("textbox", { name: "Hvad der er aftalt" }).fill("Ekstra rækværk på altan 3\n\nInkl. montage");
  await pg.getByRole("textbox", { name: "Pris for kunden" }).fill("12000");
  const offered = await pg.locator("datalist option").evaluateAll((els) => els.map((e) => e.getAttribute("value")));
  check("the budget's lines are offered as the number is typed", offered.includes("1") && offered.length > 3, offered.join(","));
  await addLine(pg, "1");
  check(
    "a line the budget has is named as the budget names it",
    (await pg.getByLabel("Budgetlinje, 1", { exact: true }).inputValue()) === budgetLine1,
    budgetLine1,
  );
  // The audit of 2026-12-20: a change order at a loss showed DB and DG in plain ink and its line in the neutral colour. The
  // figures are now in the bad colour with the icon and say "Tab", and the line is a warning.
  await lineCost(pg, "1").fill("14000");
  // The audit of 2026-12-21 (sales 8): the strip of figures was named "Omkostning pr. budgetlinje", as the lines under it.
  check("the editor's figures are named for what they are", (await pg.locator('dl.kpis[aria-label="Aftalesedlens tal"]').count()) === 1);
  const lossDb = pg.locator("dl.kpis .kpi").filter({ hasText: "DB" }).first();
  const lossLine = pg.locator('[data-flaw="loss"]');
  check(
    "at a loss, DB says so with the icon and the word, and the line is a warning",
    (await lossDb.locator("svg").count()) === 1 &&
      (await lossDb.innerText()).includes("Tab") &&
      ((await lossLine.getAttribute("class").catch(() => "")) ?? "").includes("text-warn"),
    `${(await lossDb.innerText()).replace(/\s+/g, " ")} | ${await lossLine.getAttribute("class").catch(() => "")}`,
  );
  await lineCost(pg, "1").fill("8000");
  const figures = await kpis(pg);
  check(
    "price, cost, DB and DG, worked out as it is typed",
    figures.includes("12.000,00 kr.") && figures.includes("8.000,00 kr.") && figures.includes("4.000,00 kr.") && figures.includes("33,3 %"),
    figures,
  );
  await addLine(pg, "99", "Kran");
  check("a line the budget doesn't have is said", (await flaws(pg)).includes("not-in-budget"), (await flaws(pg)).join(","));
  await pg.getByRole("button", { name: "Fjern budgetlinje 99" }).click();
  check(
    "a line taken away, said with Undo",
    (await message(pg)).includes("Kran") && (await pg.locator('tr[data-line="99"]').count()) === 0,
  );
  await pg.locator(".change-order-message").getByRole("button", { name: "Fortryd" }).click();
  check("Undo puts it back", (await pg.locator('tr[data-line="99"]').count()) === 1);
  await pg.getByRole("button", { name: "Fjern budgetlinje 99" }).click();
  await pg.getByLabel("Status", { exact: true }).selectOption({ label: "Sendt til kunden" });
  check("nothing to look at", (await flaws(pg)).length === 0 && (await pg.getByText("Intet at se på.").count()) === 1);
  // The audit of 2026-12-22: a change order couldn't be handed to the customer who is to sign it.
  await pg.evaluate(() => {
    window.__saved = [];
    window.showSaveFilePicker = async (options) => ({
      name: options.suggestedName,
      createWritable: async () => ({
        write: async (blob) => {
          window.__saved.push({ name: options.suggestedName, bytes: [...new Uint8Array(await blob.arrayBuffer())] });
        },
        close: async () => {},
      }),
    });
  });
  await pg.getByRole("button", { name: "PDF til kunden" }).click();
  await pg.getByText(/^Gemt som aftaleseddel-048-1-.+\.pdf\.$/).waitFor({ timeout: 15_000 });
  const paper = await pg.evaluate(() => window.__saved.at(-1));
  const words = Buffer.from(paper?.bytes ?? []).toString("latin1");
  if (process.env.OMNIE_PAPER) writeFileSync(process.env.OMNIE_PAPER, Buffer.from(paper?.bytes ?? []));
  check(
    "PDF til kunden: what is agreed and its price, a draft until it is saved, never the cost",
    words.startsWith("%PDF-1.") &&
      words.includes("12.000,00") &&
      words.includes("UDKAST") &&
      !words.includes("8.000,00") &&
      !words.includes("4.000,00"),
    `${paper?.name} | ${words.length}`,
  );
  // Saved with the keyboard, as everything is.
  await pg.keyboard.press(`${MOD}+s`);
  await pg.locator(".save-bar").waitFor({ state: "detached" });
  const state = await pg.locator(".change-order-state").innerText();
  check(
    "saved with ⌘S: version 1, sent to the customer, ready to be signed",
    state === "Sendt til kunden" &&
      (await pg.getByText("Intet at se på: klar til at blive underskrevet.").count()) === 1 &&
      (await pg.getByText(/^Version 1/).count()) === 1,
    state,
  );

  // A second one: the number the project has is said, and the next given in a press; a deduction lowers DB, said as no loss.
  await toList(pg);
  await pg.getByRole("button", { name: "Ny aftaleseddel" }).click();
  await pg.getByLabel("Projekt", { exact: true }).selectOption({ label: "048 Lyngby Hovedgade 22" });
  check("the next is the project's second", (await pg.getByLabel("Nummer", { exact: true }).inputValue()) === "2");
  await pg.getByLabel("Nummer", { exact: true }).fill(" 1 ");
  check("a number the project has is said", (await flaws(pg)).includes("number-taken"), (await flaws(pg)).join(","));
  await pg.getByRole("button", { name: "Brug 2" }).click();
  check(
    "given the next in a press, said with Undo",
    (await pg.getByLabel("Nummer", { exact: true }).inputValue()) === "2" &&
      !(await flaws(pg)).includes("number-taken") &&
      (await message(pg)).includes("2"),
  );
  await pg.getByRole("textbox", { name: "Hvad der er aftalt" }).fill("Udgår: maling af gelændere");
  await pg.getByRole("textbox", { name: "Pris for kunden" }).fill("-5000");
  await addLine(pg, "1");
  await lineCost(pg, "1").fill("-4000");
  const deduction = await kpis(pg);
  check(
    "a deduction: DB lowered, no loss said",
    // Written with a true minus.
    deduction.includes("−5.000,00 kr.") && deduction.includes("−1.000,00 kr.") && (await flaws(pg)).length === 0,
    `${deduction} ${(await flaws(pg)).join(",")}`,
  );
  await save(pg);

  // The first one signed: how the customer signed kept with it, and it is frozen.
  await toList(pg);
  await pg.locator("table.change-order-records-table").getByRole("button", { name: "1", exact: true }).click();
  await pg.locator(".change-order-editor").waitFor();
  await pg.getByRole("button", { name: "Marker som underskrevet" }).click();
  const dialog = pg.getByRole("alertdialog");
  const asks = await dialog.innerText();
  await dialog.getByRole("textbox", { name: "Hvordan kunden har skrevet under" }).fill("Underskrevet på mail 19/12");
  await dialog.getByRole("button", { name: "Marker som underskrevet" }).click();
  await pg.locator(".change-order-signed").waitFor();
  const signedText = await pg.locator(".change-order-signed").innerText();
  check(
    "signed: the dialog asks how, and the change order says it, frozen",
    asks.includes("Har kunden underskrevet") &&
      signedText.includes("Underskrevet af kunden") &&
      signedText.includes("Underskrevet på mail 19/12") &&
      (await pg.locator(".change-order-state").innerText()) === "Underskrevet" &&
      (await pg.getByRole("textbox", { name: "Pris for kunden" }).isDisabled()) &&
      (await pg.getByRole("button", { name: "Marker som underskrevet" }).count()) === 0,
    signedText,
  );

  // The list: what is signed and what waits, in total; the filters.
  await toList(pg);
  const totals = await kpis(pg);
  const rows = await pg
    .locator("table.change-order-records-table tbody tr")
    .evaluateAll((trs) => trs.map((tr) => tr.getAttribute("data-status")));
  check(
    "the list: signed 12.000 at a DB of 4.000 (33,3 %), nothing with the customer; the draft before the signed one",
    totals.includes("Underskrevet 12.000,00 kr. 1 aftaleseddel · koster 8.000") &&
      totals.includes("DB af de underskrevne 4.000,00 kr. DG 33,3 %") &&
      totals.trim().endsWith("Venter på kunden 0,00 kr.") &&
      rows.join(",") === "draft,signed",
    `${totals} | ${rows.join(",")}`,
  );
  const answer = pg.locator(".change-order-records-say");
  check(
    "the page's answer comes first, over both lists, and larger than the Budgetarks' own",
    (await answer.innerText()) === "1 underskrevet, ikke i budgettet" &&
      (await answer.evaluate((el) => {
        const theirs = document.querySelector(".change-orders-say");
        const size = (e) => Number.parseFloat(getComputedStyle(e).fontSize);
        return theirs !== null && (el.compareDocumentPosition(theirs) & 4) !== 0 && size(el) > size(theirs);
      })),
    await answer.innerText(),
  );
  const summary = (await pg.locator(".change-order-records .tabs").innerText()).replace(/\s+/g, " ");
  check("the page says how many, and the drafts", /^Alle 2 /.test(summary) && /(^| )Kladder 1$/.test(summary), summary);
  await pg
    .getByRole("radio", { name: /Underskrevet/ })
    .or(pg.getByRole("button", { name: /^Underskrevet\s*1/ }))
    .first()
    .click();
  const signedRows = await pg.locator("table.change-order-records-table tbody tr").count();
  check("the filter for the signed shows only those", signedRows === 1, String(signedRows));
  await pg
    .getByRole("radio", { name: /^Alle/ })
    .or(pg.getByRole("button", { name: /^Alle\s*2/ }))
    .first()
    .click();

  // Rejected: said not to be signable, to whoever may sign, with the fix.
  await pg.locator("table.change-order-records-table").getByRole("button", { name: "2", exact: true }).click();
  await pg.locator(".change-order-editor").waitFor();
  await pg.getByLabel("Status", { exact: true }).selectOption({ label: "Afvist" });
  await save(pg);
  check("a rejected one is said not to be signable", (await flaws(pg)).includes("closed"), (await flaws(pg)).join(","));
  await pg.getByRole("button", { name: "Sæt den til sendt" }).click();
  check(
    "the fix sets it back to submitted, not saved yet",
    (await pg.getByLabel("Status", { exact: true }).inputValue()) === "submitted" && (await pg.locator(".save-bar").count()) === 1,
  );

  // Unsaved changes are kept across places, and said when it is opened again.
  await pg.getByRole("textbox", { name: "Pris for kunden" }).fill("-6000");
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await toChangeOrders(pg);
  check(
    "unsaved changes kept across places",
    (await pg.locator(".change-order-editor").count()) === 1 &&
      (await pg.getByRole("textbox", { name: "Pris for kunden" }).inputValue()) === "-6.000" &&
      (await pg.locator(".save-bar").count()) === 1,
  );
  await toList(pg);
  const marked = await pg.locator('table.change-order-records-table tbody tr[data-status="rejected"]').innerText();
  check("the list says which has changes not saved", marked.includes("ikke gemt"), marked);
  await pg.close();
}

{
  // A signed change order and the project's budget (module 4c).
  const pg = await page();
  await approvedBudget(pg);
  const sold = amount(await pg.getByLabel("Omsætning", { exact: true }).inputValue());
  const line1 = amount(await lineCost(pg, "1").inputValue());
  await toChangeOrders(pg);
  await pg.getByRole("button", { name: "Ny aftaleseddel" }).click();
  await pg.getByLabel("Projekt", { exact: true }).selectOption({ label: "048 Lyngby Hovedgade 22" });
  await pg.getByRole("textbox", { name: "Hvad der er aftalt" }).fill("Ekstra rækværk på altan 3\nInkl. montage");
  await pg.getByRole("textbox", { name: "Pris for kunden" }).fill("12000");
  await addLine(pg, "1");
  await lineCost(pg, "1").fill("8000");
  await pg.getByLabel("Status", { exact: true }).selectOption({ label: "Sendt til kunden" });
  await save(pg);
  await pg.getByRole("button", { name: "Marker som underskrevet" }).click();
  const signing = pg.getByRole("alertdialog");
  await signing.getByRole("textbox", { name: "Hvordan kunden har skrevet under" }).fill("Underskrevet på mail");
  await signing.getByRole("button", { name: "Marker som underskrevet" }).click();
  await pg.locator(".change-order-budget").waitFor();
  check(
    "signed: said not to be in the project's budget yet, with the way to a revision that takes it in",
    (await pg.locator(".change-order-budget").innerText()).includes("Den er ikke i projektets budget endnu.") &&
      (await pg.locator(".change-order-budget").getByRole("button", { name: "Lav revision med den" }).count()) === 1,
    await pg.locator(".change-order-budget").innerText(),
  );
  await toList(pg);
  const row = await pg.locator('table.change-order-records-table tbody tr[data-status="signed"]').innerText();
  const listSays = await pg.locator(".change-order-records-say").innerText();
  check(
    "the list says it isn't in the budget, and how many signed aren't",
    row.includes("Ikke i budgettet endnu") && listSays === "1 underskrevet, ikke i budgettet",
    `${row} | ${listSays}`,
  );

  // The project's page: what isn't in the budget, what it would do, and the press that makes the revision.
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.getByText("Lyngby Hovedgade 22").first().click();
  await pg.locator(".project-budget-change-orders").waitFor({ timeout: 15_000 });
  const notice = (await pg.locator(".project-budget-change-orders").innerText()).replace(/\s+/g, " ");
  check(
    "the project's page: 1 signed not in the budget, 12.000 more in revenue, with DB and DG as they would be",
    notice.includes("1 underskreven aftaleseddel er ikke i budgettet: 12.000,00 kr. mere i omsætning.") &&
      /Med dem: DB [\d.,]+ kr\., DG [\d,]+ %\./.test(notice),
    notice,
  );
  for (const theme of ["light", "dark"]) {
    if (theme === "dark") await pg.getByRole("button", { name: "Mørk" }).click();
    const found = await audit(pg, ".project-budget");
    check(`axe, the project's budget with a signed change order not in it (${theme})`, found.length === 0, found.join(", "));
  }
  await pg.locator(".project-budget-change-orders").getByRole("button", { name: "Lav revision med den" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: Revision 1", level: 1 }).waitFor({ timeout: 15_000 });
  const revenue = async () => amount(await pg.getByLabel("Omsætning", { exact: true }).inputValue());
  const taken = pg.locator('.budget-change-orders [data-change-order="1"]');
  check(
    "made in a press: a revision taking it in, its price on the revenue, its cost on the line, the reason written",
    (await revenue()) === sold + 12000 &&
      amount(await lineCost(pg, "1").inputValue()) === line1 + 8000 &&
      (await pg.getByRole("textbox", { name: "Hvorfor den revideres" }).inputValue()) === "Aftaleseddel 1: Ekstra rækværk på altan 3" &&
      (await taken.count()) === 1 &&
      !(await flaws(pg)).includes("change-orders-waiting"),
    `${await revenue()} vs ${sold + 12000}; ${(await flaws(pg)).join(",")}`,
  );
  const panel = await audit(pg, ".budget-change-orders");
  check("axe, the revision's change orders (dark)", panel.length === 0, panel.join(", "));
  await taken.getByRole("button", { name: "Tag ud: aftaleseddel 1" }).click();
  check(
    "taken out: the revenue as it was, said with Undo, and the revision says a signed one waits",
    (await revenue()) === sold &&
      (await pg.locator(".budget-message").innerText()).includes("taget ud igen") &&
      (await flaws(pg)).includes("change-orders-waiting"),
    `${await revenue()}; ${(await flaws(pg)).join(",")}`,
  );
  const waitingPanel = await audit(pg, ".budget-change-orders");
  check("axe, the revision's change orders, one waiting (dark)", waitingPanel.length === 0, waitingPanel.join(", "));
  check(
    "the one taken out waits, with Tag med",
    (await pg.locator('.budget-change-orders [data-change-order="1"]').getByRole("button", { name: "Tag med: aftaleseddel 1" }).count()) ===
      1,
  );
  await pg.locator(".budget-message").getByRole("button", { name: "Fortryd" }).click();
  check("Undo takes it in again", (await revenue()) === sold + 12000 && (await taken.count()) === 1, String(await revenue()));
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });
  await pg.getByRole("button", { name: "Godkend", exact: true }).click();
  const approving = pg.getByRole("alertdialog");
  await approving.getByRole("textbox", { name: "Hvorfor den godkendes" }).fill("Aftaleseddel 1 underskrevet");
  await approving.getByRole("button", { name: "Godkend" }).click();
  await pg.locator(".budget-approved").waitFor();

  // Approved: in the budget, on Tillæg and the project's page alike.
  await toChangeOrders(pg);
  const inBudget = await pg.locator('table.change-order-records-table tbody tr[data-status="signed"]').innerText();
  const saysNow = await pg.locator(".change-order-records-say").innerText();
  await pg.locator("table.change-order-records-table").getByRole("button", { name: "1", exact: true }).click();
  await pg.locator(".change-order-budget").waitFor();
  const said = await pg.locator(".change-order-budget").innerText();
  check(
    "approved, it is in the budget: the list, the page's answer and the change order say so",
    inBudget.includes("I budgettet") &&
      saysNow === "Intet venter på kunden" &&
      said.includes("Den er med i projektets budget, Revision 1.") &&
      (await pg.getByRole("button", { name: "Lav revision med den" }).count()) === 0,
    `${inBudget} | ${saysNow} | ${said}`,
  );
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.getByText("Lyngby Hovedgade 22").first().click();
  await pg.locator(".project-budget-current").waitFor({ timeout: 15_000 });
  check("the project's page says nothing waits", (await pg.locator(".project-budget-change-orders").count()) === 0);
  await pg.close();
}

{
  // English, a narrow window: the page doesn't run off.
  const pg = await page(700);
  await pg
    .getByRole("button", { name: "Open menu" })
    .or(pg.getByRole("button", { name: "Åbn menu" }))
    .first()
    .click();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await toChangeOrders(pg);
  await pg.getByRole("heading", { name: "Change orders", level: 1 }).waitFor();
  const list = await pg.locator(".change-order-list thead").innerText();
  await pg.getByRole("button", { name: "New change order" }).click();
  await pg.locator(".change-order-editor").waitFor();
  await pg.getByLabel("Project", { exact: true }).selectOption({ label: "048 Lyngby Hovedgade 22" });
  const editor = await pg.locator(".change-order-editor").innerText();
  check(
    "in English",
    /Project\s+Change order\s+Amount\s+Signed\s+Invoiced/.test(list) &&
      (await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: change order 1" }).count()) === 1 &&
      editor.includes("Price to the customer") &&
      editor.includes("Nothing to look at."),
    editor.slice(0, 200),
  );
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("700px wide: nothing runs off the page", wide <= 0, `${wide}px`);
  await pg.close();
}

// The list on a phone and in a narrow window (the QC of 2026-12-20): the fixed money columns left the project and the change
// order 0px, "048 Lyngby Hovedgade 22" one letter to a line. Narrower than 760px the project is a line under the change order;
// on a phone DB is left to the opened one.
{
  const pg = await page();
  await toChangeOrders(pg);
  await pg.getByRole("button", { name: "Ny aftaleseddel" }).click();
  await pg.getByLabel("Projekt", { exact: true }).selectOption({ label: "048 Lyngby Hovedgade 22" });
  await pg.getByRole("textbox", { name: "Pris for kunden" }).fill("12000");
  await addLine(pg, "1", "Montage");
  await lineCost(pg, "1").fill("8000");
  await save(pg);
  await toList(pg);
  const row = pg.locator(".change-order-records-table tbody tr").first();
  const measure = () =>
    row.evaluate((tr) => {
      const order = tr.querySelector("th[scope=row]");
      const line = [...order.querySelectorAll("span")].find((s) => s.textContent.includes("Lyngby"));
      const shown = (el) => el !== undefined && el !== null && getComputedStyle(el).display !== "none";
      return {
        order: Math.round(order.getBoundingClientRect().width),
        row: Math.round(tr.getBoundingClientRect().height),
        line: shown(line) ? line.innerText : null,
        projectColumn: shown(tr.querySelector("td")),
        wide: document.documentElement.scrollWidth,
      };
    });
  const wide = await measure();
  check(
    "a change order's list, 1280px: the project in its own column, not again under the change order",
    wide.projectColumn && wide.line === null,
    JSON.stringify(wide),
  );
  for (const width of [390, 600]) {
    await pg.setViewportSize({ width, height: 900 });
    await pg.waitForTimeout(200);
    const m = await measure();
    check(
      `a change order's list, ${width}px: the change order has room, the project is a line under it`,
      m.order >= 120 && m.row <= 120 && !m.projectColumn && (m.line ?? "").replace(/\s+/g, " ").includes("048 Lyngby Hovedgade 22"),
      JSON.stringify(m),
    );
    check(`a change order's list, ${width}px: the page doesn't scroll sideways`, m.wide <= width, `${m.wide}px`);
  }
  await pg.close();
}

// axe-core's WCAG 2.2 A and AA rules on the list and the editor, light and dark.
for (const theme of ["light", "dark"]) {
  const pg = await page();
  if (theme === "dark") await pg.getByRole("button", { name: "Mørk" }).click();
  await toChangeOrders(pg);
  // A saved one in the list, so the list is drawn with its totals and filters.
  await pg.getByRole("button", { name: "Ny aftaleseddel" }).click();
  await pg.getByLabel("Projekt", { exact: true }).selectOption({ label: "048 Lyngby Hovedgade 22" });
  await pg.getByRole("textbox", { name: "Pris for kunden" }).fill("12000");
  await addLine(pg, "1", "Montage");
  await lineCost(pg, "1").fill("8000");
  await pg.getByLabel("Status", { exact: true }).selectOption({ label: "Uenighed" });
  const editor = await audit(pg);
  check(`axe, the editor (${theme})`, editor.length === 0, editor.join(", "));
  await save(pg);
  await toList(pg);
  const list = await audit(pg);
  check(`axe, the list (${theme})`, list.length === 0, list.join(", "));
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
