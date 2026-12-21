// The portfolio month by month on the timeline, against invented data.
import { launch, OUT } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
pg.on("pageerror", (e) => errors.push(String(e)));
await pg.addInitScript(
  ([pf, s, a]) => {
    const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
    window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
  },
  [p, settings, ai],
);
await pg.goto(process.argv[2]);
await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
await pg.getByRole("heading", { name: "Alle projekter, måned for måned" }).waitFor();
/** What the panel adds up, behind its ⓘ: pressed, read, and pressed again. */
const aboutOf = async (p) => {
  const button = p.locator(".portfolio-months button.about");
  await button.click();
  const said = await p.locator(`[id="${await button.getAttribute("aria-controls")}"]`).innerText();
  await button.click();
  return said;
};
const adds = await aboutOf(pg);
// Read once the ⓘ has its counts (the sheets are read): the foot is drawn only when it has something to say, so none is "".
const foot = pg.locator(".portfolio-months .finance-foot");
const note = (await foot.count()) > 0 ? await foot.innerText() : "";
// The undated sheet isn't on the timeline either, which says so just above; the panel doesn't repeat it.
const above = await pg.locator(".timeline .finance-foot").innerText();
check(
  "it says how many projects it adds up (behind its ⓘ); the sheet left out is said once, above",
  adds.includes("Budgetarkene for 5 projekter ovenfor") &&
    !note.includes("ikke med") &&
    !adds.includes("ikke med") &&
    above.includes("1 Budgetark har måneder uden årstal"),
  `${note.replaceAll("\n", " | ")} // ${adds}`,
);
// The table: the sum of each month across the projects (tl-data puts 10000 + j*1000 in each recorded month).
await pg.locator(".portfolio-months").getByRole("button", { name: "Vis som tabel" }).click();
const rows = await pg.locator(".portfolio-months table tbody tr").allInnerTexts();
// Every project's Før opstart (30000 in each) is in the month before its own first month: 039 starts October 2025.
check(
  "Før opstart is dated the month before the project's first month",
  rows[0]?.startsWith("september 2025\t30.000") && rows[1]?.startsWith("oktober 2025\t10.000"),
  `${rows[0]} || ${rows[1]}`.replaceAll("\n", " "),
);
check(
  "the caption is the panel's title",
  (await pg.locator(".portfolio-months caption").innerText()) === "Alle projekter, måned for måned",
);
const blanks = await pg.locator(".portfolio-months td .missing").evaluateAll((els) => [...new Set(els.map((e) => e.title))]);
check(
  "a month with nothing is said as nothing recorded, not a blank sheet cell",
  blanks.includes("Intet registreret i måneden") && !blanks.includes("Tom i arket"),
  blanks.join(" | "),
);
check("a month for every month from the first to the last", rows.length > 20, `${rows.length} rows`);
check("this month is in it", (await pg.locator('.portfolio-months tr[aria-current="date"]').count()) === 1);
// Kun i gang: the panel follows the projects shown.
await pg.locator(".portfolio-months").getByRole("button", { name: "Vis som diagram" }).click();
await pg.getByRole("button", { name: /Kun i gang/ }).click();
const filtered = await aboutOf(pg);
check("under way only, it adds the projects shown", filtered.includes("for 4 projekter ovenfor"), filtered.replaceAll("\n", " | "));
check("one chart with its months", (await pg.locator(".portfolio-months .column").count()) > 10);
check(
  "a section of the page: an h2, the table named by it",
  (await pg.getByRole("heading", { level: 2, name: "Alle projekter, måned for måned" }).count()) === 1,
);
check("no page errors", errors.length === 0, errors.join(" | "));
{
  // 036 has a cell that can't be read in May 2026, 041's month columns are out of order, 038 has more months than a Plan
  // carries.
  const v = structuredClone(p);
  const by = (n) => v.projects.find((r) => r.number === n).plan.finances;
  const may = by("036").months.find((m) => m.month === "2026-05");
  may.figures.cost = { state: "error" };
  by("041").monthProblem = true;
  by("038").moreMonths = 3;
  by("044").unlabelledFigures = true;
  const page2 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page2.on("pageerror", (e) => errors.push(String(e)));
  await page2.addInitScript(
    ([pf, s, a]) => {
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [v, settings, ai],
  );
  await page2.goto(process.argv[2]);
  await page2.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await page2.getByRole("heading", { name: "Alle projekter, måned for måned" }).waitFor();
  const above2 = await page2.locator(".timeline .finance-foot").innerText();
  check(
    "a sheet whose months can't be placed is left off the timeline, and said",
    above2.includes("1 Budgetark har månedskolonner, der ikke kan placeres (se Fejl i Budgetark), og vises ikke.") &&
      (await page2.locator(".timeline").getByText("Frederiksberg Allé 3").count()) === 0,
    above2.replaceAll("\n", " | "),
  );
  const note2 = await page2.locator(".portfolio-months .finance-foot").innerText();
  const adds2 = await aboutOf(page2);
  check(
    "the sheets with too many months, or figures in no month, are said in sight, with the reason",
    adds2.includes("Budgetarkene for 2 projekter ovenfor") &&
      !adds2.includes("ikke med") &&
      note2.includes("1 Budgetark er ikke med: det har flere måneder, end Omnie læser (120).") &&
      note2.includes("1 Budgetark er ikke med: det har tal i en månedskolonne uden en måned."),
    note2.replaceAll("\n", " | "),
  );
  check(
    "the project with a cell that can't be read is named",
    note2.includes("Måneder vist som ? kan ikke lægges sammen: 036 Strandvejen 12 har et tal i sine måneder, der ikke kan læses."),
    note2.replaceAll("\n", " | "),
  );
  await page2.locator(".portfolio-months").getByRole("button", { name: "Vis som tabel" }).click();
  const may2 = await page2
    .locator(".portfolio-months tbody tr", { hasText: "maj 2026" })
    .locator(".missing")
    .evaluateAll((els) => els.map((e) => `${e.querySelector("[aria-hidden]")?.textContent}:${e.title}`));
  check(
    "that month is ?, resting on a bad cell, and so is the running total",
    may2.filter((m) => m === "?:Bygger på en celle i arket, der ikke er et tal").length === 2,
    may2.join(" | "),
  );
  await page2.close();
}
{
  // Every dated sheet's months can't be placed: the timeline says why, not "put the Budgetarks in the folder".
  const v = structuredClone(p);
  for (const r of v.projects) if (r.plan && r.number !== "045") r.plan.finances.monthProblem = true;
  const page3 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page3.on("pageerror", (e) => errors.push(String(e)));
  await page3.addInitScript(
    ([pf, s, a]) => {
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [v, settings, ai],
  );
  await page3.goto(process.argv[2]);
  await page3.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await page3
    .getByText("Intet Budgetark kan lægges ud efter måned endnu.")
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  const body = await page3.locator(".view-body").innerText();
  check(
    "with none placeable, it says why",
    body.includes("Intet Budgetark kan lægges ud efter måned endnu.") &&
      body.includes("5 Budgetark har månedskolonner, der ikke kan placeres") &&
      !body.includes("Læg Budgetarkene i mappen"),
    body.replaceAll("\n", " | ").slice(0, 300),
  );
  check("and there is no portfolio panel", (await page3.locator(".portfolio-months").count()) === 0);
  await page3.close();
}
check("no page errors in the variants", errors.length === 0, errors.join(" | "));
await pg.screenshot({
  path: `${OUT}/portfolio.png`,
  fullPage: true,
  animations: "disabled",
});
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
