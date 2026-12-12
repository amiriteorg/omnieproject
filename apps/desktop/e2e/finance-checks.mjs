// Behaviour of the finances section against invented data: what screenshots don't prove.
import { launch } from "./browser.mjs";

import { ai, portfolio, settings } from "./data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
async function page(p) {
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([p, s, a]) => {
      const answers = { portfolio: () => p, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [p, settings, ai],
  );
  await pg.goto(process.argv[2]);
  return { pg, errors };
}
{
  const { pg, errors } = await page(portfolio);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  const rows = async () => pg.locator("table.costs tbody tr").count();
  const before = await rows();
  await pg.getByRole("button", { name: "Vis 2 linjer uden beløb" }).click();
  check("the two lines without amounts show on request", (await rows()) === before + 2, `${before} → ${await rows()}`);
  await pg.getByRole("button", { name: "Skjul linjer uden beløb" }).click();
  check("and hide again", (await rows()) === before);
  check(
    "over-budget lines say so in words, not colour alone",
    (await pg.locator("table.costs .over-mark .sr-only").count()) === 9,
    String(await pg.locator("table.costs .over-mark .sr-only").count()),
  );
  check("no note about e-conomic when the two agree", (await pg.getByText("e-conomic siger").count()) === 0);
  // The keyboard reaches a month and the readout follows it.
  await pg.locator(".column").nth(2).focus();
  const readout = await pg.locator(".readout").innerText();
  check(
    "a focused month fills the readout",
    readout.includes("april 2026") && readout.includes("246.180,50"),
    readout.replaceAll("\n", " "),
  );
  const label = (await pg.locator(".column").nth(2).getAttribute("aria-label"))?.replaceAll("\u00a0", " ");
  check(
    "each month column has a spoken label with both figures",
    label?.startsWith("april 2026: omkostninger 246.180,50 kr., faktureret 214.666,67 kr.;") === true,
    label,
  );
  check("this month is marked", (await pg.locator('.column[aria-current="date"]').count()) === 1);
  check("no page errors", errors.length === 0, errors.join(" | "));
  await pg.close();
}
{
  // e-conomic says more was spent than the sheet: the page says both.
  const p = structuredClone(portfolio);
  p.projects[0].costToDate = { state: "known", amount: "1650000", source: "economic" };
  const { pg } = await page(p);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  // In the cost table's own panel: Hvor ender vi? says the same where it applies (views/ending.tsx).
  const note = pg.locator("section.finance").getByText("ifølge arket", { exact: false });
  const said = (await note.innerText().catch(() => "")).replaceAll("\u00a0", " ");
  check(
    "a sheet that disagrees with e-conomic is pointed out",
    said === "Brugt i alt: 1.610.450,50 kr. ifølge arket, 1.650.000,00 kr. ifølge e-conomic.",
    said,
  );
  await pg.close();
}
{
  // An e-conomic project without a Budgetark has no finances section.
  const { pg } = await page(portfolio);
  await pg.getByRole("button", { name: "Valby Langgade 60" }).click();
  await pg.getByRole("heading", { name: "Valby Langgade 60", level: 1 }).waitFor();
  check("no Budgetark, no finances section", (await pg.getByRole("heading", { name: "Økonomi" }).count()) === 0);
  await pg.close();
}
{
  const { pg } = await page(portfolio);
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Finances" }).waitFor();
  const text = await pg.locator(".finances").innerText();
  const danish = ["Omkostninger", "Faktureret", "Tilbage", "Før", "linjer"].filter((w) => text.includes(w));
  check("in English, no Danish words in the section", danish.length === 0, danish.join(", "));
  check("English summary", text.includes("7 of 16 lines over budget"));
  await pg.close();
}
{
  // A #REF! where Affald's spent amount should be: a dash saying so, the line and the sums unknown, never zero.
  const p = structuredClone(portfolio);
  const fin = p.projects[0].plan.finances;
  const affald = fin.groups[2].lines[1];
  affald.figures = { budget: affald.figures.budget, toDate: { state: "error" }, left: { state: "error" } };
  fin.groups[2].total = { ...fin.groups[2].total, toDate: { state: "error" }, left: { state: "error" } };
  fin.total = { ...fin.total, toDate: { state: "error" }, left: { state: "error" } };
  const { pg } = await page(p);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  const row = pg.locator("table.costs tr", { hasText: "Affald" });
  const said = await row.innerText();
  check(
    "an error cell is a question mark with its reason, not zero",
    said.includes("Cellen i arket er ikke et tal") && !/\b0\b/.test(said.split("\t").slice(2).join(" ")),
    said.replaceAll("\n", " | "),
  );
  const marks = await row
    .locator(".missing")
    .evaluateAll((els) => els.map((e) => `${e.querySelector("[aria-hidden]")?.textContent}:${e.title}`));
  check(
    "it shows ?, as the chart marks it, where a blank shows a dash",
    marks.length > 0 && marks.every((m) => m.startsWith("?:")),
    marks.join(" | "),
  );
  check(
    "the summary counts lines that can't be read, in the singular for one",
    (await pg.locator("section.finance").getByText("1 linje kan ikke læses", { exact: true }).count()) === 1,
  );
  const total = (await pg.locator("table.costs tfoot tr").innerText()).replaceAll("\n", " | ");
  check(
    "the total is unknown, said as resting on a bad cell, not a partial sum",
    total.includes("Bygger på en celle i arket, der ikke er et tal") && !total.includes("1.610.451"),
    total,
  );
  await pg.close();
}
{
  // The keyboard: one tab stop for the whole chart, arrows move along it.
  const { pg } = await page(portfolio);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  check("the chart is one tab stop", (await pg.locator('.column[tabindex="0"]').count()) === 1);
  await pg.locator('.column[tabindex="0"]').scrollIntoViewIfNeeded();
  // The pointer off the chart: a column under it would rightly take the readout.
  await pg.mouse.move(5, 5);
  await pg.locator('.column[tabindex="0"]').focus();
  const start = await pg.locator(".readout .readout-month").innerText();
  await pg.keyboard.press("ArrowLeft");
  const after = await pg.locator(".readout .readout-month").innerText();
  await pg.keyboard.press("Home");
  const home = await pg.locator(".readout .readout-month").innerText();
  check(
    "arrow keys move along the months and the readout follows",
    start === "november 2026" && after === "oktober 2026" && home === "Før opstart",
    `${start} → ${after} → ${home}`,
  );
  // A month after the last recorded one shows no running totals.
  await pg.keyboard.press("End");
  const future = await pg.locator(".readout").innerText();
  check(
    "a month not yet reached has no running totals",
    future.startsWith("februar 2027") && !future.includes("i alt til da"),
    future.replaceAll("\n", " "),
  );
  await pg.getByRole("button", { name: "Vis som tabel" }).click();
  // This month has come: its running totals show, nothing booked or not. January hasn't.
  const dec = await pg.locator("table.months tr", { hasText: "december 2026" }).innerText();
  const jan = await pg.locator("table.months tr", { hasText: "januar 2027" }).innerText();
  check(
    "in the table too: this month shows its totals, a month to come doesn't",
    dec.includes("1.580.451") && !jan.includes("1.580.451") && jan.includes("–"),
    `${dec} || ${jan}`.replaceAll("\n", " | "),
  );
  // The invented months add up to 30.000 kr. less than the lines: both are named.
  const note = (await pg.getByText("ifølge månederne", { exact: false }).innerText()).replaceAll("\u00a0", " ");
  check(
    "months that don't add up to the lines are pointed out",
    note === "Omkostninger i alt: 1.580.450,50 kr. ifølge månederne, 1.610.450,50 kr. ifølge linjerne.",
    note,
  );
  await pg.close();
}
{
  // A month whose cost cell holds #REF!: marked in the chart, and its spoken label says so.
  const p = structuredClone(portfolio);
  const m = p.projects[0].plan.finances.months[3];
  m.figures.cost = { state: "error" };
  const { pg } = await page(p);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  check("a month that can't be read is marked in the chart", (await pg.locator(".column").nth(4).locator(".bar-unknown").count()) === 1);
  const label = (await pg.locator(".column").nth(4).getAttribute("aria-label"))?.replaceAll("\u00a0", " ") ?? "";
  check(
    "its spoken label says why, and the running totals",
    label.startsWith("juni 2026: omkostninger Cellen i arket er ikke et tal") && label.includes("i alt til da omkostninger"),
    label,
  );
  const april = (await pg.locator(".column").nth(2).getAttribute("aria-label"))?.replaceAll("\u00a0", " ") ?? "";
  check(
    "a month's spoken label carries its running totals",
    april ===
      "april 2026: omkostninger 246.180,50 kr., faktureret 214.666,67 kr.; i alt til da omkostninger 458.580,50 kr., faktureret 582.666,67 kr.",
    april,
  );
  await pg.close();
}
{
  // Every month's cells hold errors: the chart still draws its months, each marked, not "no months yet".
  const p = structuredClone(portfolio);
  const fin = p.projects[0].plan.finances;
  fin.beforeStart = { cost: { state: "blank" }, revenue: { state: "blank" } };
  for (const m of fin.months) {
    m.figures = { cost: { state: "error" }, revenue: { state: "error" } };
    m.running = { cost: { state: "error" }, revenue: { state: "error" } };
  }
  const { pg, errors } = await page(p);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  check(
    "months of nothing but errors are drawn, each marked",
    (await pg.getByText("Arket har endnu ingen månedskolonner med tal.").count()) === 0 &&
      (await pg.locator(".bar-unknown").count()) === 24,
    String(await pg.locator(".bar-unknown").count()),
  );
  check("and nothing breaks", errors.length === 0, errors.join(" | "));
  await pg.close();
}
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
