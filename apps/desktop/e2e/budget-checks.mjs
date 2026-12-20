// Budgetter (module 3) in the demo build (`vite --mode demo`): the demo's invented records, kept in the page's memory with
// the portal's rules (lib/demo/records.ts). The sold calculation made into its project's budget in a press, changed,
// undone, saved and approved; revised with a reason, set beside the budget it revises, approved; what is to be looked at
// said in place with its fix; unsaved changes kept across places; a calculation approved in Kalkulationer found in
// Budgetter; English; a narrow window; and axe-core's WCAG 2.2 A and AA rules on the list and the editor, light and dark.
// Invented data only. Not part of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/budget-checks.mjs http://127.0.0.1:4797/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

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
const toBudgets = async (pg) => {
  await toPlace(pg, /^Budgetter|^Budgets/);
  await pg.locator(".budgets-ready, table.budgets, .budget-editor, .empty").first().waitFor();
};
const kpis = (pg) =>
  pg
    .locator("dl.kpis")
    .innerText()
    .then((s) => s.replace(/\s+/g, " "));
const message = (pg) =>
  pg
    .locator(".budget-message")
    .innerText()
    .catch(() => "");
const flaws = (pg) => pg.locator("[data-flaw]").evaluateAll((els) => els.map((e) => e.getAttribute("data-flaw")));
const cost = (pg, number) => pg.getByLabel(`Omkostning, ${number}`, { exact: true });
const approve = async (pg, why) => {
  await pg.getByRole("button", { name: "Godkend", exact: true }).click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.getByRole("textbox", { name: "Hvorfor den godkendes" }).fill(why);
  await dialog.getByRole("button", { name: "Godkend" }).click();
  await pg.locator(".budget-approved").waitFor();
};
const save = async (pg) => {
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });
};
const toList = async (pg) => {
  await pg.getByRole("button", { name: "Alle budgetter" }).click();
  await pg.locator("table.budgets, .budgets-ready").first().waitFor();
};

{
  const pg = await page();
  await toBudgets(pg);
  const ready = await pg.locator(".budgets-ready").innerText();
  check(
    "the sold calculation waits for a budget, with its project; there are no budgets yet",
    /Lyngby Hovedgade 22, solgt\s*048 Lyngby Hovedgade 22/.test(ready) &&
      (await pg.getByText("Ingen budgetter endnu").count()) === 1 &&
      !ready.includes("Eksempelvej 7"),
    ready,
  );

  // Made in a press: the calculation's price and its cost on each budget line, to the øre.
  await pg.getByRole("button", { name: "Lav budget" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: Oprindeligt budget", level: 1 }).waitFor();
  const made = await kpis(pg);
  const total = await pg.locator(".budget-total").innerText();
  check(
    "the budget is the calculation's price and cost: revenue, cost, DB and DG",
    made.includes("2.547.200,00 kr.") &&
      made.includes("2.090.209,80 kr.") &&
      made.includes("456.990,20 kr.") &&
      made.includes("17,9 %") &&
      total.includes("2.090.209,80"),
    `${made} | ${total}`,
  );
  check(
    "it says what it is made from, and has nothing to look at",
    (await pg.locator(".budget-basis").innerText()).includes("kalkulationen “Lyngby Hovedgade 22, solgt”, version 1") &&
      (await pg.getByText("Intet at se på.").count()) === 1,
  );

  // A change, worked out at once, and Undo; a line removed, and brought back from what is said.
  await cost(pg, "4").fill("30000");
  check("a line's cost changes the figures at once", (await kpis(pg)).includes("2.096.209,80 kr."), await kpis(pg));
  await pg.getByRole("button", { name: "Fortryd" }).click();
  check("Undo takes it back", (await kpis(pg)).includes("2.090.209,80 kr.") && (await cost(pg, "4").inputValue()) === "24000");
  await pg.getByRole("button", { name: "Fjern budgetlinje 8" }).click();
  const removed = await message(pg);
  await pg.locator(".budget-message").getByRole("button", { name: "Fortryd" }).click();
  check(
    "a line removed is said, and Undo beside it brings it back",
    removed.startsWith("8 Container") && (await cost(pg, "8").count()) === 1,
    removed,
  );

  await save(pg);
  check(
    "saved as version 1, a draft",
    (await message(pg)).includes("version 1") && (await pg.locator(".budget-state").innerText()) === "Kladde",
  );
  await toList(pg);
  const listed = await pg.locator("table.budgets tbody").innerText();
  check(
    "in the list: the project, none approved yet, the original a draft; the calculation no longer waits",
    /048 Lyngby Hovedgade 22\s+Intet godkendt endnu[\s\S]*Oprindeligt budget, kladde/.test(listed) &&
      (await pg.locator(".budgets-ready").count()) === 0,
    listed,
  );

  // Approved: in force, read only, revised from here.
  await pg.getByRole("button", { name: "048 Lyngby Hovedgade 22" }).click();
  await pg.locator(".budget-editor").waitFor();
  await approve(pg, "Overdraget til produktion");
  // In force once the list is read again with it approved.
  await pg.locator(".budget-state", { hasText: "Gældende" }).waitFor();
  check(
    "approved: in force, nothing can be changed, and it is revised from here",
    (await pg.locator(".budget-state").innerText()) === "Gældende" &&
      (await cost(pg, "1").isDisabled()) &&
      (await pg.getByRole("button", { name: "Revidér" }).count()) === 1 &&
      (await pg.getByRole("button", { name: "Godkend", exact: true }).count()) === 0 &&
      (await pg.locator("table.budget-chain").innerText()).includes("Oprindeligt budget · Gældende"),
    (
      await pg
        .locator("table.budget-chain")
        .innerText()
        .catch(() => "no chain")
    ).replace(/\s+/g, " "),
  );

  // A revision: says why, set beside the budget it revises.
  await pg.getByRole("button", { name: "Revidér" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: Revision 1", level: 1 }).waitFor();
  check(
    "a revision starts as the budget in force, and asks why it is made",
    JSON.stringify(await flaws(pg)) === JSON.stringify(["no-reason", "unchanged"]) &&
      (await pg.locator(".budget-basis").innerText()).startsWith("En revision af Oprindeligt budget"),
    JSON.stringify(await flaws(pg)),
  );
  await pg.getByRole("button", { name: "Skriv hvorfor" }).click();
  const inReason = await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  check("Skriv hvorfor puts the person in the reason", inReason === "Hvorfor den revideres", String(inReason));
  await pg.keyboard.type("Tillæg 1: ekstra altan");
  await pg.getByLabel("Omsætning", { exact: true }).fill("2647200");
  await cost(pg, "1").fill("369400");
  const line1 = await pg.locator('tr[data-line="1"]').innerText();
  const beside = await kpis(pg);
  check(
    "beside the budget it revises: each line before, now and the change; DG's change in points",
    line1.includes("309.400") && line1.includes("+60.000") && /point fra Oprindeligt budget/.test(beside) && (await flaws(pg)).length === 0,
    `${line1.replace(/\s+/g, " ")} | ${beside}`,
  );
  await save(pg);
  await approve(pg, "Tillæg 1 godkendt");
  await toList(pg);
  const now = await pg.locator("table.budgets tbody").innerText();
  check(
    "the list shows the revision in force, with its revenue and DG",
    /Revision 1\s+2\.647\.200\s+2\.150\.209,80\s+18,8 %/.test(now.replace(/\u00a0/g, " ")),
    now,
  );

  // Changes not saved are kept across places, and said in the list.
  await pg.getByRole("button", { name: "048 Lyngby Hovedgade 22" }).click();
  await pg.getByRole("button", { name: "Revidér" }).click();
  await pg.getByLabel("Omsætning", { exact: true }).fill("2700000");
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await toBudgets(pg);
  check(
    "another place and back: the revision open as it was left, not saved",
    (await pg.getByLabel("Omsætning", { exact: true }).inputValue()) === "2700000" &&
      (await pg.getByText("Dine ændringer, der ikke er gemt, er her stadig.").count()) === 1,
  );
  await toList(pg);
  check(
    "the list says the revision isn't saved",
    (await pg.locator("table.budgets tbody").innerText()).includes("Revision 2, ikke gemt"),
    await pg.locator("table.budgets tbody").innerText(),
  );

  // A calculation approved in Kalkulationer is in Budgetter: the demo's store is one for the page.
  await toPlace(pg, /^Kalkulationer/);
  await pg.getByRole("button", { name: "Eksempelvej 7, tilbud" }).click();
  await pg.getByRole("heading", { name: "Eksempelvej 7, tilbud", level: 1 }).waitFor();
  await pg.getByRole("button", { name: "Godkend", exact: true }).click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.getByRole("textbox", { name: "Hvorfor den godkendes" }).fill("Solgt");
  await dialog.getByRole("button", { name: "Godkend" }).click();
  await pg.locator(".calc-approved").waitFor();
  await toBudgets(pg);
  await toList(pg).catch(() => {});
  const waiting = await pg.locator(".budgets-ready").innerText();
  check(
    "approved in Kalkulationer, it waits in Budgetter; its project is chosen in the budget",
    /Eksempelvej 7, tilbud\s*Intet projekt endnu: vælges i budgettet/.test(waiting),
    waiting,
  );
  await pg.locator(".budgets-ready li", { hasText: "Eksempelvej 7" }).getByRole("button", { name: "Lav budget" }).click();
  await pg.locator(".budget-editor").waitFor();
  check("without a project: said, with its fix", (await flaws(pg)).includes("no-project"), JSON.stringify(await flaws(pg)));
  await pg.getByRole("button", { name: "Vælg projekt" }).click();
  const inProject = await pg.evaluate(() => document.activeElement?.tagName);
  check("Vælg projekt puts the person in the project", inProject === "SELECT", String(inProject));
  // A project that has a budget in force: this one can't be approved; the fix opens the one in force.
  await pg.locator('select[data-fix="project"]').selectOption("048");
  check(
    "a project with a budget in force: said, and offered to open that one",
    (await flaws(pg)).includes("exists") && (await pg.getByRole("button", { name: "Åbn Revision 1" }).count()) === 1,
    JSON.stringify(await flaws(pg)),
  );
  await pg.getByRole("button", { name: "Åbn Revision 1" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: Revision 1", level: 1 }).waitFor();
  check("the fix opens the budget in force", (await pg.locator(".budget-state").innerText()) === "Gældende");
  await pg.close();
}

{
  // English, a narrow window: the tables scroll inside their panels, the page doesn't.
  const pg = await page(700);
  await pg
    .getByRole("button", { name: "Open menu" })
    .or(pg.getByRole("button", { name: "Åbn menu" }))
    .first()
    .click();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await toBudgets(pg);
  await pg.getByRole("heading", { name: "Budgets", level: 1 }).waitFor();
  await pg.getByRole("button", { name: "Make budget" }).click();
  await pg.locator(".budget-editor").waitFor();
  const text = await kpis(pg);
  check("in English", text.includes("Contribution ratio (DG)") && (await pg.getByText("Nothing to look at.").count()) === 1, text);
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("700px wide: nothing runs off the page", wide <= 0, `${wide}px`);
  await pg.close();
}

// axe-core's WCAG 2.2 A and AA rules on the list and the editor, light and dark.
for (const theme of ["light", "dark"]) {
  const pg = await page();
  if (theme === "dark") await pg.getByRole("button", { name: "Mørk" }).click();
  await toBudgets(pg);
  await pg.addScriptTag({ content: axe });
  const audit = () =>
    pg.evaluate(async () => {
      const r = await window.axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
      });
      return r.violations.map(
        (v) =>
          `${v.id}: ${v.nodes
            .map((n) => n.target.join(" "))
            .slice(0, 3)
            .join("; ")}`,
      );
    });
  const list = await audit();
  check(`axe, the list (${theme})`, list.length === 0, list.join(", "));
  await pg.getByRole("button", { name: "Lav budget" }).click();
  await pg.locator(".budget-editor").waitFor();
  const editor = await audit();
  check(`axe, the editor (${theme})`, editor.length === 0, editor.join(", "));
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
