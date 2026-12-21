// Dækningsbidrag and dækningsgrad on a project's page. Invented data only.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
async function project(data, name, lang = "da", read = null) {
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, l]) => {
      localStorage.setItem("omnie.lang", l);
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [data, settings, ai, lang],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("button", { name }).click();
  await pg.locator(".stands").waitFor();
  if (read) {
    const got = await read(pg);
    await pg.close();
    return got;
  }
  const panel = (await pg.locator(".stand").nth(2).innerText())
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" | ")
    .replace(/[\u00a0\u202f]/g, " ");
  await pg.close();
  return panel;
}
const strand = await project(p, "Strandvejen 12");
check(
  "DB is Budget PROJEKT's revenue less its cost, with its formula and DG",
  strand.startsWith("Dækningsbidrag (DB), oprindeligt budget | 320.000,00 kr.") &&
    strand.includes("Indtægter − omkostninger i Budget PROJEKT") &&
    strand.includes("Dækningsgrad (DG) 17,4 %"),
  strand,
);
// Without a Budgetark there is no DB, budget left or cost budget: the audit of 2026-12-21 (shell 5) found two panels of
// dashes and "Intet Budgetark" said four times. One line says what isn't there, never 0 and no DG, with the way to
// Datakilder; the status beside the heading leads there too.
const valby = await project(p, "Valby Langgade 60", "da", async (pg) => {
  const stands = await pg.locator(".stand").allInnerTexts();
  const line = await pg
    .locator(".no-sheet")
    .innerText()
    .catch(() => "");
  const chip = pg.getByRole("button", { name: "Intet Budgetark: Gå til Datakilder" });
  const pressed = (await chip.count()) === 1;
  if (pressed) await chip.click();
  const focus = await pg.evaluate(() => document.activeElement?.id ?? "");
  return { stands: stands.map((x) => x.split("\n")[0]), line: line.replace(/\s+/g, " ").trim(), pressed, focus };
});
check(
  "without a Budgetark, no panels of dashes: one line says what isn't there, never 0, no DG, with the way to Datakilder",
  valby.stands.join() === "Mangler at fakturere" &&
    valby.line === "Uden Budgetark: intet omkostningsbudget, tilbage af budget eller DB. Gå til Datakilder" &&
    !valby.line.includes("0,00") &&
    !valby.line.includes("Dækningsgrad"),
  JSON.stringify(valby),
);
check(
  '…and "Intet Budgetark" beside the heading leads to Datakilder',
  valby.pressed && valby.focus === "sources-title",
  JSON.stringify(valby),
);
const loss = structuredClone(p);
const row = loss.projects.find((r) => r.number === "036");
row.plan.costBudgetProject = "2000000";
const lost = await project(loss, "Strandvejen 12");
check(
  "a loss on the original budget says so, as an amount past zero, and a negative DG",
  lost.startsWith("Underskud, oprindeligt budget | 160.000,00 kr.") && lost.includes("Dækningsgrad (DG) −8,7 %"),
  lost,
);
// The review of #43: a revised cost budget (with regulations) never enters the margin: Budget PROJEKT's does.
const revised = structuredClone(p);
revised.projects.find((r) => r.number === "036").costBudget = { state: "known", amount: "1700000", source: "budgetark" };
const sameBasis = await project(revised, "Strandvejen 12");
check(
  "a revised cost budget leaves the margin on Budget PROJEKT alone",
  sameBasis.startsWith("Dækningsbidrag (DB), oprindeligt budget | 320.000,00 kr."),
  sameBasis,
);
const nothing = structuredClone(p);
nothing.projects.find((r) => r.number === "036").plan.revenue = "0";
const unsold = await project(nothing, "Strandvejen 12");
check("nothing sold: no DG, and why", unsold.includes("Dækningsgrad (DG): ingen, da intet er solgt"), unsold);
const en = await project(p, "Strandvejen 12", "en");
check("in English", en.startsWith("Contribution margin (DB), original budget") && en.includes("Contribution ratio (DG) 17.4%"), en);
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
