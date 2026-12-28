// Fejl i Budgetark against invented data: every Budgetark's problems in one place. Invented data only.
import { launch, OUT } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
async function page(data, width = 1280) {
  const pg = await browser.newPage({ viewport: { width, height: 820 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a]) => {
      window.__saved = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        save_workbook: (x) => {
          window.__saved.push(x);
          return x.name;
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [data, settings, ai],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor();
  // The places are drawn before the Budgetarks are read: the count beside this one comes with them.
  await place(pg)
    .filter({ hasText: /\d/ })
    .waitFor({ timeout: 10_000 })
    .catch(() => {});
  return pg;
}
const place = (pg) => pg.locator(".places").getByRole("button", { name: /Fejl i Budgetark/ });
{
  const pg = await page(p);
  check(
    "the sidebar counts the Budgetarks with something to fix",
    (await place(pg).innerText()).replace(/\s+/g, " ").trim() === "Fejl i Budgetark 1",
    await place(pg).innerText(),
  );
  await place(pg).click();
  await pg.getByRole("heading", { name: "Fejl i Budgetark", level: 1 }).waitFor();
  const subtitle = await pg.locator(".to-fix-says").innerText();
  // One thing says no sheet: the one panel under it is the sheet (28 December 2026).
  check(
    "it says how much there is, in how many sheets",
    subtitle === "1 at rette" && (await pg.locator(".to-fix").count()) === 1,
    `${subtitle}, ${await pg.locator(".to-fix").count()} sheets`,
  );
  const panel = await pg.locator(".to-fix").first().innerText();
  check(
    "each sheet: its project, its problems with their cells (each named once), its file",
    panel.includes("039") &&
      panel.includes("Amagerbrogade 140") &&
      panel.includes("(fx #REF! eller tekst): F42") &&
      panel.split("F42").length === 2 &&
      panel.includes("039 - Amagerbrogade 140.xlsx"),
    panel.replaceAll("\n", " | "),
  );
  const foot = await pg.locator(".view-body > .finance-foot").innerText();
  check(
    "files that couldn't be read are said, and where to look",
    foot.includes("1 fil kunne ikke bruges. Se Datakilder."),
    foot.replaceAll("\n", " | "),
  );
  await pg
    .locator(".to-fix")
    .first()
    // The heading's: "Vis ark" says its file, which has the project's name in it.
    .locator(".sheet-title")
    .getByRole("button", { name: /Amagerbrogade 140/ })
    .click();
  await pg.getByRole("heading", { name: /Amagerbrogade 140/, level: 1 }).waitFor();
  const crumb = await pg.locator(".crumbs .crumb").innerText();
  check(
    "a project's name opens it, and the way back says Fejl i Budgetark",
    crumb === "Fejl i Budgetark" && (await place(pg).getAttribute("aria-current")) === "page",
    crumb,
  );
  await pg.locator(".crumbs .crumb").click();
  await pg.getByRole("heading", { name: "Fejl i Budgetark", level: 1 }).waitFor();
  check("and leads back", true);
  await pg.locator(".view-actions").getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "Excel-projektmappe (.xlsx)" }).click();
  await pg.getByText(/^Gemt som til-rettelse-\d{4}-\d{2}-\d{2}\.xlsx\.$/).waitFor();
  const book = await pg.evaluate(() => window.__saved[0].book);
  const line = book.sheets[0].rows[3].cells.map((c) => c?.text ?? null);
  check(
    "its export: a row per thing, the cell in its own column",
    book.sheets[0].name === "Fejl i Budgetark" && line[0] === "039" && line[4] === "F42" && !line[3].includes("celle"),
    JSON.stringify(line),
  );
  await pg.close();
}
{
  // Figures in an unnamed month column, and more problems than a Plan carries.
  const v = structuredClone(p);
  const by = (n) => v.projects.find((r) => r.number === n).plan;
  by("036").finances.unlabelledFigures = true;
  by("039").moreProblems = 2;
  const pg = await page(v);
  check("both sheets counted", (await place(pg).innerText()).replace(/\s+/g, " ").trim() === "Fejl i Budgetark 2");
  await place(pg).click();
  await pg.getByRole("heading", { name: "Fejl i Budgetark", level: 1 }).waitFor();
  const subtitle = await pg.locator(".to-fix-says").innerText();
  check("what a Plan leaves out is counted too", subtitle === "4 at rette i 2 Budgetark", subtitle);
  const all = await pg.locator(".view-body").innerText();
  check(
    "figures in a month column without a month are said",
    all.includes("Tal i en månedskolonne uden en måned") && all.includes("… og 2 flere i arket."),
    "",
  );
  await pg
    .locator(".places")
    .getByRole("button", { name: /Projekter/ })
    .click();
  // Projekter first: the name is on the page being left as well.
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg
    .getByRole("heading", { name: "Ret i Budgetarket" })
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  const fix = await pg
    .locator(".to-fix")
    .innerText()
    .catch(() => "");
  check("a project page says it too", fix.includes("Tal i en månedskolonne uden en måned"), fix.replaceAll("\n", " | "));
  await pg.close();
}
{
  // A sheet whose problems were too long for its Plan to carry: said on its own, with no empty list, here and on
  // the project page; one more after a listed one in the singular.
  const v = structuredClone(p);
  const plan039 = v.projects.find((r) => r.number === "039").plan;
  plan039.problems = [];
  plan039.moreProblems = 5;
  const plan036 = v.projects.find((r) => r.number === "036").plan;
  plan036.problems = [{ code: "error-cells", cell: "F42", params: { cells: "F42" } }];
  plan036.moreProblems = 1;
  const pg = await page(v);
  await place(pg).click();
  await pg.getByRole("heading", { name: "Fejl i Budgetark", level: 1 }).waitFor();
  const panels = await pg.locator(".to-fix").allInnerTexts();
  const only = panels.find((x) => x.includes("Amagerbrogade 140")) ?? "";
  const one = panels.find((x) => x.includes("Strandvejen 12")) ?? "";
  check(
    "too long to carry: said on its own, no empty list",
    only.includes("5 ting at rette i arket, som ikke kan vises her.") &&
      (await pg.locator(".to-fix", { hasText: "Amagerbrogade 140" }).locator("ul").count()) === 0,
    only.replaceAll("\n", " | "),
  );
  check("one more, in the singular", one.includes("… og 1 til i arket."), one.replaceAll("\n", " | "));
  await pg
    .locator(".to-fix", { hasText: "Amagerbrogade 140" })
    .locator(".sheet-title")
    .getByRole("button", { name: /Amagerbrogade 140/ })
    .click();
  await pg.getByRole("heading", { name: "Ret i Budgetarket" }).waitFor();
  const onPage = await pg.locator(".to-fix").innerText();
  check(
    "the project page says it the same way",
    onPage.includes("5 ting at rette i arket, som ikke kan vises her.") && (await pg.locator(".to-fix ul").count()) === 0,
    onPage.replaceAll("\n", " | "),
  );
  await pg.close();
}
{
  // Nothing to fix.
  const v = structuredClone(p);
  for (const r of v.projects)
    if (r.plan) {
      r.plan.problems = [];
      r.plan.needsAttention = false;
    }
  const pg = await page(v);
  check("no count when there is nothing to fix", (await place(pg).innerText()).replace(/\s+/g, " ").trim() === "Fejl i Budgetark");
  await place(pg).click();
  await pg.getByRole("heading", { name: "Fejl i Budgetark", level: 1 }).waitFor();
  await pg.getByText("Intet at rette i Budgetarkene.").waitFor();
  check("it says there is nothing, with no export", (await pg.locator(".view-actions").count()) === 0);
  await pg.close();
}
{
  const pg = await page(p, 900);
  await place(pg).click();
  await pg.getByRole("heading", { name: "Fejl i Budgetark", level: 1 }).waitFor();
  check("at 900px nothing runs past the window", (await pg.evaluate(() => document.documentElement.scrollWidth)) === 900);
  await pg.screenshot({
    path: `${OUT}/to-fix-900.png`,
  });
  await pg.close();
}
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
