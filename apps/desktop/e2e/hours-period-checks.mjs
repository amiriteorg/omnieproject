// Hours approved by a period (docs/plans/org-settings.md) in the demo build (`vite --mode demo`), on the fixed clock
// (Tuesday 15 December 2026). Arbejdsgang: monthly by default; weekly in a press, said with Fortryd; the next periods
// shown with their deadlines; the deadline's days; a custom period, and a number out of range said. Timer by the week:
// it opens on last week (its deadline not passed), the weeks past their deadline said in one line, and a week approved
// for one person. Mine timer, seen as that person: the week's days frozen with who approved them, this week's open.
// Monthly again: Timer is the month, as before. English on a phone; axe-core's WCAG 2.2 A and AA rules, light and dark.
// Invented data only. Not part of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4798 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/hours-period-checks.mjs http://127.0.0.1:4798/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";
import { seeAs } from "./menu.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4798/";
const browser = await launch();

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/\s+/g, " ").trim();

async function page(width = 1280) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  pg.on("dialog", (d) => void d.accept());
  await pg.goto(url);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor({ timeout: 30_000 });
  return pg;
}
const toPlace = (pg, name) => pg.getByRole("navigation").getByRole("button", { name }).first().click();
/** Indstillinger, at Arbejdsgang. */
async function toWorkflow(pg, settings = /^Indstillinger/, section = "Arbejdsgang") {
  await toPlace(pg, settings);
  await pg.locator(".workflow").waitFor({ timeout: 15_000 });
  await pg.locator("nav[aria-label]").last().getByRole("button", { name: section, exact: true }).click();
}
const toHours = async (pg) => {
  await pg.getByRole("navigation").getByRole("button", { name: "Timer", exact: true }).click();
  await pg.locator(".team-grid").waitFor({ timeout: 15_000 });
};
const pressed = (pg, group) =>
  pg
    .getByRole("group", { name: group })
    .locator("[aria-pressed=true]")
    .innerText()
    .then((s) => s.trim());
const said = (pg, text) =>
  pg
    .locator(".workflow-said", { hasText: text })
    .waitFor({ timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
const periods = (pg) =>
  pg
    .locator(".workflow-periods li")
    .allInnerTexts()
    .then((all) => all.map(flat));
/** The period shown, as the picker in the page's bar says it, and the sentence that leads the page. */
const period = (pg) => pg.locator(".view-body header fieldset [aria-live]").innerText().then(flat);
const answer = (pg) => pg.locator(".hours-says-text").innerText().then(flat);
/** What the grid says of each person's period: "Godkendt", "Åben", or "Godkend", the press that approves it. */
const states = (pg) =>
  pg
    .locator(".team-table tbody tr td:last-child")
    .allInnerTexts()
    .then((all) => all.map(flat).join("|"));
/** axe-core's WCAG 2.2 A and AA rules on the part of the page the selector names: what they find. */
const audit = async (pg, within) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async (selector) => {
    const r = await window.axe.run(document.querySelector(selector), {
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

const pg = await page();

// ── Arbejdsgang: the period ─────────────────────────────────────────────────────────────────────────────────────────
await toWorkflow(pg);
const hours = pg.getByRole("group", { name: "Timer godkendes" });
check(
  "monthly by default, the next periods with their deadlines, this one first",
  (await pressed(pg, "Timer godkendes")) === "Månedlig" &&
    (await periods(pg)).join(" | ") === "Nu: 1.–31. dec. frist 5. jan. | 1.–31. jan. frist 5. feb. | 1.–28. feb. frist 5. mar.",
  (await periods(pg)).join(" | "),
);
await hours.getByRole("button", { name: "Ugentlig" }).click();
check(
  "weekly in a press: said with Fortryd, and the next periods are this week's and on",
  (await said(pg, "Timer godkendes nu hver uge.")) &&
    (await pressed(pg, "Timer godkendes")) === "Ugentlig" &&
    (await periods(pg))[0] === "Nu: 14.–20. dec. frist 25. dec.",
  (await periods(pg)).join(" | "),
);
await pg.locator(".workflow-said").getByRole("button", { name: "Fortryd" }).click();
check("Fortryd takes it back to monthly", (await said(pg, "Fortrudt")) && (await pressed(pg, "Timer godkendes")) === "Månedlig");
await hours.getByRole("button", { name: "Ugentlig" }).click();
await said(pg, "Timer godkendes nu hver uge.");

// The deadline: days after the period's last.
const due = pg.getByLabel("Frist", { exact: true });
await due.fill("3");
await due.press("Enter");
check(
  "the deadline's days, kept as they are left: each period's deadline moves",
  (await said(pg, "Fristen er nu 3 dage efter perioden.")) && (await periods(pg))[0] === "Nu: 14.–20. dec. frist 23. dec.",
  (await periods(pg))[0],
);
await due.fill("5");
await due.press("Enter");
await said(pg, "Fristen er nu 5 dage efter perioden.");

// A custom period: every 10 days; a number out of range said, and not kept.
await hours.getByRole("button", { name: "Tilpas" }).click();
const every = pg.getByLabel("Hver", { exact: true });
await pg.getByLabel("Enhed", { exact: true }).selectOption({ label: "dage" });
await every.fill("10");
await every.press("Enter");
check(
  "Tilpas: every 10 days, said, and the periods are 10 days long",
  (await said(pg, "Timer godkendes nu hver 10. dag.")) && /^Nu: \d+\.–\d+\. dec\./.test((await periods(pg))[0] ?? ""),
  (await periods(pg)).join(" | "),
);
await every.fill("99");
await every.press("Enter");
check(
  "a number out of range is said beside the field, and not kept",
  (await pg.getByText("Fra 1 til 62.").isVisible()) &&
    (await every.getAttribute("aria-invalid")) === "true" &&
    !(await said(pg, "hver 99. dag")),
);
for (const theme of ["light", "dark"]) {
  await pg.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
  await pg.waitForTimeout(200);
  const found = await audit(pg, "#settings-workflow");
  check(`axe, Arbejdsgang with a custom period (${theme})`, found.length === 0, found.join(", "));
}
await pg.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
await hours.getByRole("button", { name: "Ugentlig" }).click();
await said(pg, "Timer godkendes nu hver uge.");

// ── Timer by the week ───────────────────────────────────────────────────────────────────────────────────────────────
await toHours(pg);
check(
  "Timer opens on last week: over, and its deadline not passed",
  (await period(pg)) === "7.–13. dec. 2026" &&
    (await states(pg)) === "Godkend|Godkend|Godkend|Godkend|Godkend" &&
    /^[\d,]+ t ikke godkendt · frist 18\. december$/.test(await answer(pg)),
  `${await period(pg)} | ${await answer(pg)} | ${await states(pg)}`,
);
{
  const late = (await pg.locator(".banner.warning").allInnerTexts()).map(flat).filter((s) => s.includes("ikke godkendt"));
  check(
    "the weeks past their deadline are said in one line, with the way to the oldest",
    late.length === 1 && late[0]?.startsWith("5 perioder er ikke godkendt, og fristen er gået. Den ældste: 2.–8. nov. 2026"),
    late.join(" || "),
  );
}
check(
  "the grid is the period's days, not the month's",
  flat(await pg.locator(".team-grid").getByRole("heading").first().innerText()) === "Dag for dag",
);
await pg.getByRole("button", { name: "Godkend 7.–13. dec. 2026 for Mads Kjær" }).click();
const dialog = pg.getByRole("alertdialog");
await dialog.waitFor();
check(
  "approving the week asks whose, with the note said for the office",
  (await dialog.getByRole("heading").innerText()) === "Godkend 7.–13. dec. 2026 for Mads Kjær?",
);
await dialog.getByRole("button", { name: "Godkend" }).click();
await pg.getByRole("status").filter({ hasText: "Godkendt for 1 person." }).waitFor({ timeout: 10_000 });
check(
  "approved: said, the row says so, and one of five",
  flat(await pg.locator(".team-table tbody tr").filter({ hasText: "Mads Kjær" }).innerText()).endsWith("Godkendt") &&
    (await states(pg)) === "Godkend|Godkendt|Godkend|Godkend|Godkend" &&
    /^[\d,]+ t ikke godkendt · [\d,]+ t godkendt · frist 18\. december$/.test(await answer(pg)),
  `${await states(pg)} | ${await answer(pg)}`,
);
for (const theme of ["light", "dark"]) {
  await pg.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
  await pg.waitForTimeout(200);
  const found = await audit(pg, ".view-body");
  check(`axe, Timer by the week (${theme})`, found.length === 0, found.join(", "));
}
await pg.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));

// ── Mine timer, seen as Mads Kjær ───────────────────────────────────────────────────────────────────────────────────
await seeAs(pg, "demo-fitter");
await pg.getByRole("heading", { name: "Mine timer", exact: true }).waitFor({ timeout: 15_000 });
await pg.setViewportSize({ width: 390, height: 844 });
const day = pg.locator(".day-card");
await day.waitFor();
// On the day, off who the demo is seen as: there the arrows go on to the next person.
await day.locator("h2").click();
for (let i = 0; i < 5; i += 1) await pg.keyboard.press("ArrowLeft");
await day.getByRole("heading", { name: "Torsdag 10. december" }).waitFor();
const fields = () => day.locator("input").evaluateAll((es) => es.map((e) => e.disabled || e.readOnly));
check(
  "a day in the approved week: frozen, with who approved it and when",
  flat(await day.innerText()).includes("Godkendt af Dorthe Dam 15. december. Er noget forkert, så tal med kontoret.") &&
    (await fields()).length > 0 &&
    (await fields()).every(Boolean),
  flat(await day.innerText()),
);
for (let i = 0; i < 4; i += 1) await pg.keyboard.press("ArrowRight");
await day.getByRole("heading", { name: "Mandag 14. december" }).waitFor();
check(
  "a day of this week: open",
  !flat(await day.innerText()).includes("Godkendt") && (await fields()).length > 0 && !(await fields()).some(Boolean),
);
await pg.setViewportSize({ width: 1280, height: 900 });
await seeAs(pg, "demo");

// ── Monthly again: Timer is the month, as before ────────────────────────────────────────────────────────────────────
await toWorkflow(pg);
await pg.getByRole("group", { name: "Timer godkendes" }).getByRole("button", { name: "Månedlig" }).click();
await said(pg, "Timer godkendes nu hver måned.");
await toHours(pg);
check(
  "monthly again: Timer is December, not over, as before",
  (await period(pg)) === "December 2026" &&
    // The days it can be approved in: from the day after the month to the deadline.
    /^[\d,]+ t · godkendes 1\.–5\. januar$/.test(await answer(pg)),
  `${await period(pg)} | ${await answer(pg)}`,
);
// The audit of 2026-12-21: back in the month, Mads's approved week was gone from his row ("Åben", no mark), yet its days
// stayed locked, said as "En godkendt måned kan ikke rettes". The row says how many days are approved, and the day says
// which week.
const mads = pg.locator(".team-table tbody tr").filter({ hasText: "Mads Kjær" });
check(
  "monthly again: Mads's row says the week's 7 days are approved, with the mark",
  flat(await mads.innerText()).endsWith("7 dage godkendt") && (await mads.locator("td").last().locator("svg").count()) === 1,
  flat(await mads.innerText()),
);
await mads.getByRole("button", { name: "Mads Kjær" }).click();
const officeDay = pg.locator(".day-card");
await officeDay.waitFor({ timeout: 15_000 });
for (let i = 0; i < 5; i += 1) await officeDay.getByRole("button", { name: "Forrige dag" }).click();
await officeDay.getByRole("heading", { name: "Torsdag 10. december" }).waitFor();
check(
  "…and his Thursday 10 December, opened by the office, says which week is approved",
  flat(await officeDay.innerText()).includes("7.–13. dec. er godkendt af Dorthe Dam 15. december og kan ikke rettes."),
  flat(await officeDay.innerText()).slice(0, 200),
);
await pg.close();

// English, on a phone: every word whole, and the choice within the screen.
{
  const en = await page(390);
  await en.getByRole("button", { name: "Åbn menu" }).first().click();
  await en.getByRole("button", { name: "EN", exact: true }).click();
  await toWorkflow(en, /^Settings/, "Workflow");
  const group = en.getByRole("group", { name: "Hours approved" });
  const box = await group.boundingBox();
  check(
    "in English on a phone: Workflow › Hours approved, monthly, the choice within the screen",
    (await pressed(en, "Hours approved")) === "Monthly" && box !== null && box.x >= 0 && box.x + box.width <= 390,
    JSON.stringify(box),
  );
  check("…and nothing is wider than the phone", await en.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await en.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
