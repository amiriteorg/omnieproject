// What needs a project manager's attention is said on the list itself (the usability critique of 2026-12-13): the remaining budget's
// key figure says how many projects are over budget and by how much in all, exactly, since its total adds them in with those under
// budget; and a project whose Budgetark needs fixing says what, in words under its status, not only in a hover title. Invented data
// only (data.mjs: 036 is over by 90.450,50 kr. and 041 by 80.000 kr., so 170.450,50 kr. in all; 039 has a cell without a number).
import { launch } from "./browser.mjs";
import { ai, portfolio, settings } from "./data.mjs";
import { p as withSheets } from "./tl-data.mjs";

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
    .replace(/[\u00a0\u202f\u2060]/g, " ");

async function list(d, lang = "da") {
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, l]) => {
      localStorage.setItem("omnie.lang", l);
      localStorage.setItem("omnie.place", "projects");
      localStorage.removeItem("omnie.filter");
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [d, settings, ai, lang],
  );
  await pg.goto(process.argv[2]);
  await pg.locator(".kpis").waitFor();
  await pg.locator("table.list-table tbody tr").first().waitFor();
  return pg;
}
const kpis = async (pg) => (await pg.locator(".kpi").allInnerTexts()).map(flat);
const left = (all, label) => all.find((k) => k.startsWith(label)) ?? "";

{
  const pg = await list(portfolio);
  const card = left(await kpis(pg), "Tilbage af budget");
  check(
    "the remaining budget says how many projects are over budget, and by how much in all, exactly",
    card.includes("heraf 2 over budget med i alt 170.450,50 kr."),
    card,
  );
  // The audit of 2026-12-21 (shell 7): 138 words of small print over the four figures. Where each is from is a tip on
  // the figure and said to a screen reader; the table's columns under them name each source too.
  const tiles = await pg.locator(".kpis .kpi").evaluateAll((ks) =>
    ks.map((k) => ({
      shown: [...k.querySelectorAll("dd:not(.sr-only):not(.kpi-value)")].map((d) => d.innerText).join(" | "),
      tip: k.querySelector(".kpi-value")?.getAttribute("title") ?? "",
      said: k.querySelector(".kpi-from")?.textContent ?? "",
    })),
  );
  check(
    "where each figure is from is a tip on it and said to a screen reader, not a line under it",
    tiles.length === 4 &&
      tiles.every((s) => !/fra (Budgetark|e-conomic)|omkostning til dato/.test(s.shown) && s.tip !== "" && s.tip === s.said) &&
      tiles[2].tip === "Omkostningsbudget − omkostning til dato",
    JSON.stringify(tiles),
  );
  const row = pg.locator("table.list-table tbody tr", { hasText: "039" });
  const reason = flat(await row.locator(".status-cell").innerText());
  check("a project whose Budgetark needs fixing says what, in words under its status", /Kræver handling \| .*F42/.test(reason), reason);
  const reasons = await pg.locator("table.list-table .status-reason").count();
  check("and only that one: no other project says anything more under its status", reasons === 1, `${reasons} reasons`);
  check("nothing about it is left in a hover title only", (await row.locator(".status[title]").count()) === 0);
  // The table rounds to whole kroner while the key figures above it show øre: said under the table (the owner's decision of
  // 2026-12-13), and on a project's page under its costs and its months.
  const listNote = await pg.locator(".list .rounded-note").allInnerTexts();
  check(
    "the list says its amounts are rounded to whole kroner",
    listNote.length === 1 && listNote[0] === "Afrundet til hele kr.",
    listNote.join(" | "),
  );
  await pg.locator("table.list-table tbody tr", { hasText: "036" }).getByRole("button").first().click();
  // The project's page: the list (and its note) gone. Its cost table says so; its months, shown as a chart (whose readout is
  // to the øre), say so only once they are shown as a table.
  await pg.locator(".list .rounded-note").waitFor({ state: "detached" });
  await pg.locator(".finance-foot .rounded-note").first().waitFor();
  const asChart = await pg.locator(".rounded-note").count();
  await pg.getByRole("button", { name: "Vis som tabel" }).click();
  await pg.locator("table.months").waitFor();
  const asTable = await pg.locator(".rounded-note").count();
  check(
    "a project's cost table says so, and its months once shown as a table",
    asChart === 1 && asTable === 2,
    `${asChart} with the chart, ${asTable} with the table`,
  );
  await pg.close();
}

{
  const pg = await list(portfolio, "en");
  const card = left(await kpis(pg), "Budget left");
  check("in English", card.includes("2 of them over budget by DKK 170,450.50 in all"), card);
  await pg.close();
}

{
  // One over budget: the singular, with its own amount.
  const d = structuredClone(portfolio);
  const r041 = d.projects.find((r) => r.number === "041");
  // 041 brought under budget, consistently: what it has spent, what is left and its status.
  r041.costToDate = { state: "known", amount: "1130000", source: "economic" };
  r041.budgetLeft = { state: "known", amount: "80000", source: "calculated" };
  r041.status = "on-track";
  const pg = await list(d);
  const card = left(await kpis(pg), "Tilbage af budget");
  check("one over budget is said in the singular, with its amount", card.includes("heraf 1 over budget med 90.450,50 kr."), card);
  await pg.close();
}

{
  // None over budget: nothing is said of it.
  const d = structuredClone(portfolio);
  for (const r of d.projects) {
    if (r.budgetLeft.state === "known" && r.budgetLeft.amount.startsWith("-")) {
      r.budgetLeft = { state: "known", amount: r.budgetLeft.amount.slice(1), source: "calculated" };
    }
  }
  const pg = await list(d);
  const card = left(await kpis(pg), "Tilbage af budget");
  check("with none over budget, the card says nothing of overruns", !card.includes("over budget"), card);
  await pg.close();
}

{
  // A project heading for a loss says so under its status, whatever its cost to date (the owner's decision of 2026-12-13), with the
  // same figure as its page's Hvor ender vi? (tl-data.mjs: 041, 044 and 045 end at a loss by the forecast's rule; the rest don't).
  const pg = await list(withSheets);
  const lines = await pg
    .locator("table.list-table tbody tr")
    .evaluateAll((rs) =>
      rs.map((r) => [r.querySelector(".number")?.textContent ?? "", r.querySelector(".status-forecast")?.textContent ?? ""]),
    );
  const losing = lines
    .filter(([, line]) => line)
    .map(([n]) => n)
    .sort();
  check("the projects heading for a loss say so on the list, and only those", losing.join(",") === "041,044,045", losing.join(","));
  const line045 = flat(lines.find(([n]) => n === "045")?.[1] ?? "");
  check("with the expected loss in kroner and øre", line045.includes("Forventet tab 477.477,75 kr."), line045);
  await pg.locator("table.list-table tbody tr", { hasText: "045" }).getByRole("button").first().click();
  await pg.locator(".ending-figures").waitFor();
  const page = flat(await pg.locator(".ending-figures").innerText());
  check("the same figure as the project's Hvor ender vi?", page.includes("Forventet tab | 477.477,75 kr."), page);
  await pg.close();
}

check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
