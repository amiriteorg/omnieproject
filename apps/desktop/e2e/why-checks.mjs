// A Budgetark whose Budget PROJEKT lines don't add up to its total: Solgt is a dash with its reason, and the panel
// to fix says which total and by what. Invented data only.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) =>
  s
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" | ")
    .replace(/[  ]/g, " ");
const d = structuredClone(p);
const row = d.projects.find((r) => r.number === "036");
row.plan.revenue = null;
row.plan.needsAttention = true;
row.plan.problems = [
  { code: "total-mismatch", cell: "B6", params: { what: "revenue", field: "project", sum: "1000", total: "1050" } },
  ...row.plan.problems,
];
row.revenue = { state: "missing", reason: "sheet-error" };
row.costBudget = { state: "missing", reason: "sheet-error" };
for (const lang of ["da", "en"]) {
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, l]) => {
      localStorage.setItem("omnie.lang", l);
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [d, settings, ai, lang],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".kpis").waitFor();
  const fix = flat(await pg.locator(".to-fix").innerText());
  const kpi = flat(await pg.locator(".kpis .kpi").first().innerText());
  const budget = flat(await pg.locator(".kpis .kpi").nth(1).innerText());
  if (lang === "da") {
    check(
      "the panel to fix names the total, both sums and the cell",
      fix.includes("En total stemmer ikke (indtægter, Budget PROJEKT): 1.000 kr. mod 1.050 kr. (celle B6)"),
      fix,
    );
    check("Omkostningsbudget too says the sheet needs fixing", budget.includes("Arket skal rettes. Se Ret i Budgetarket"), budget);
    check(
      "Solgt is a dash with its reason, never 0: the sheet needs fixing",
      kpi.includes("–") && !kpi.includes("0,00 kr.") && kpi.includes("Arket skal rettes. Se Ret i Budgetarket"),
      kpi,
    );
  } else {
    check("in English", fix.includes("A total doesn't add up (revenue, Budget PROJEKT): 1,000 DKK against 1,050 DKK (cell B6)"), fix);
    check("in English, Solgt says the sheet needs fixing", kpi.includes("The sheet needs fixing. See To fix in the Budgetark"), kpi);
  }
  await pg.close();
}
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
