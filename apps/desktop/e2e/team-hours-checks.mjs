// Timer (module 7) in the demo build (`vite --mode demo`): the office's view of its five invented fitters' hours, on the
// fixed clock (Tuesday 15 December). The month opens with everyone by name and each day's hours; days still to come and
// approving wait for the month to be over; November, left unapproved for one person past the 5th, is said above the page
// with the way to it; there it is approved from its row, the note said for the office and asked for when cleared; an
// approved month isn't asked about again; a month before anyone registered says who is missing; a person's month opens
// as Mine timer does, its correction saved only with a reason, and the grid shows it on the way back; the export offers a
// workbook and CSV; Gå til finds Timer; English in a narrow window; and axe-core's WCAG 2.2 A and AA rules, light and dark.
// Invented data only. Not part of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/team-hours-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";
import { seeAs } from "./menu.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const PEOPLE = ["Ahmed Rahimi", "Mads Kjær", "Nora Bech", "Peter Holm", "Sara Lind"];

async function page(width = 1280) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  pg.on("dialog", (d) => void d.accept());
  await pg.goto(url);
  await pg.getByRole("heading", { name: /^(Projekter|Projects)$/ }).waitFor({ timeout: 30_000 });
  return pg;
}
const toHours = async (pg, name = "Timer") => {
  await pg.getByRole("navigation").getByRole("button", { name, exact: true }).click();
  await pg.locator(".team-grid").waitFor({ timeout: 15_000 });
};
const audit = async (pg) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () => {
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
};
/** The month shown, as the picker in the page's bar says it. */
const month = (pg) => pg.locator(".view-body header fieldset [aria-live]").innerText();
/** Waits for the grid to be a month's ("november 2026"). */
const monthIn = (pg, name) =>
  pg
    .locator(".team-table caption")
    .filter({ hasText: `Timer i ${name} ` })
    .waitFor({ timeout: 10_000 });
/** What the grid says of each person's month: "Godkendt", "Åben", "Ingen timeseddel", or the press that approves it. */
const states = async (pg) => (await pg.locator(".team-table tbody tr td:last-child").allInnerTexts()).map((s) => s.trim());
const names = (pg) => pg.locator(".team-table tbody th").allInnerTexts();
/** A person's hours on a day of the month shown, as the grid writes them ("" for none). */
const cell = (pg, person, day) =>
  pg
    .locator(".team-table tbody tr")
    .filter({ has: pg.getByRole("rowheader", { name: person }) })
    .locator("td")
    .nth(day - 1)
    .innerText();
/** The sentence that leads the page, its no-break spaces made plain. */
const answer = async (pg) => (await pg.locator(".hours-says-text").innerText()).replace(/[\u00a0\u2009\u202f]/g, " ");

const pg = await page();
await toHours(pg);

// ── December, not over ───────────────────────────────────────────────────────────────────────────────────────────────
check("Timer opens on this month, everyone by name", (await names(pg)).join("|") === PEOPLE.join("|"), (await names(pg)).join("|"));
check(
  "the month is said in the page's bar, and its hours right under it",
  (await month(pg)) === "December 2026" && /^[\d,]+ t · /.test(await answer(pg)),
  `${await month(pg)} | ${await answer(pg)}`,
);
// A day with no hours is said with its hours, 0, and its date, never two full stops ("tors. 3. dec.. Glemt …", the QC of
// 2026-12-20: the short date ends with one of its own), and with the way to the day.
{
  const gaps = (await pg.locator(".team-flaws li").allInnerTexts()).map((s) => s.replace(/\s+/g, " ")).filter((s) => /: 0 t /.test(s));
  check(
    "a day without hours: whose, 0 t and the date, no double full stop, and the way to the day",
    gaps.length > 0 &&
      gaps.every((s) => /^\S+ \S+: 0 t (man|tirs|ons|tors|fre)\. \d+\. dec\. Vis dagen$/.test(s) && PEOPLE.some((p) => s.startsWith(p))),
    gaps.join(" | "),
  );
}
// …and the same days are marked in the grid, outlined in Warning: on the dark card an empty day was 1.1:1, all but gone
// (the QC of 2026-12-20).
{
  const said = (await pg.locator(".team-flaws li").allInnerTexts()).filter((s) => /: 0 t /.test(s)).length;
  const marked = await pg
    .locator(".team-grid td[data-gap]")
    .evaluateAll((cs) => cs.map((c) => ({ outline: getComputedStyle(c).outlineStyle, text: c.innerText.trim() })));
  check(
    "those days are marked in the grid, with a dashed outline, as many as are said",
    said > 0 && marked.length === said && marked.every((m) => m.outline === "dashed" && m.text === ""),
    `${said} said · ${JSON.stringify(marked)}`,
  );
}
check(
  "a day's hours are in its cell; today and the days to come have none",
  /^\d+(,\d+)?$/.test(await cell(pg, "Mads Kjær", 14)) &&
    (await cell(pg, "Mads Kjær", 15)) === "" &&
    (await cell(pg, "Mads Kjær", 22)) === "",
  `${await cell(pg, "Mads Kjær", 14)} | ${await cell(pg, "Mads Kjær", 15)}`,
);
check(
  "a month not over can't be approved yet, and says so in sight",
  (await pg.getByRole("button", { name: /^Godkend/ }).count()) === 0 &&
    // The days it can be approved in: from the day after the month to the deadline.
    /^[\d,]+ t · godkendes 1\.–5\. januar$/.test(await answer(pg)),
  await answer(pg),
);
check("the next month can't be chosen", await pg.getByRole("button", { name: "Næste måned" }).isDisabled());
// The audit of 2026-12-20 (P22): a month not over said "Ikke godkendt" and "Godkendt 0 af 5" before it could be
// approved, and its export was named "timer-2026-12-2026-12-15", the month and the day of the export run together.
const status = await states(pg);
check(
  "a month not over is open: its rows say Åben, and neither they nor its answer that it is not approved",
  !(await pg.locator(".team-grid").innerText()).includes("Ikke godkendt") &&
    !(await answer(pg)).includes("ikke godkendt") &&
    status.length === PEOPLE.length &&
    status.filter((s) => s === "Åben").length >= 4,
  status.join(" | "),
);
{
  await pg.evaluate(() => {
    window.showSaveFilePicker = undefined;
  });
  const [download] = await Promise.all([
    pg.waitForEvent("download", { timeout: 15_000 }),
    (async () => {
      await pg.getByRole("button", { name: "Eksportér" }).click();
      await pg.getByRole("menuitem", { name: /CSV-fil/ }).click();
    })(),
  ]);
  check(
    "the export is named by the month, then the day it was made",
    download.suggestedFilename() === "timer-december-2026-2026-12-15.csv",
    download.suggestedFilename(),
  );
}
const late = pg.getByRole("note").filter({ hasText: "November 2026: Ahmed Rahimi mangler godkendelse" });
check("last month, not approved for one person past the 5th, is said above the page", (await late.count()) === 1);
check(
  "the page fits its window; the grid scrolls within its panel",
  await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
);

// ── November: approved from its row ──────────────────────────────────────────────────────────────────────────────────
await late.getByRole("button", { name: "Vis november 2026" }).click();
await monthIn(pg, "november 2026");
check("the way to November opens it", (await month(pg)) === "November 2026", await month(pg));
check(
  "four of five Novembers are approved",
  (await states(pg)).join("|") === "Godkend|Godkendt|Godkendt|Godkendt|Godkendt",
  (await states(pg)).join("|"),
);
// That it isn't approved is its row's button, with the deadline on it: not said again under the grid (2026-12-28).
const flawsText = await pg.locator(".team-flaws").innerText();
const due = await pg.getByRole("button", { name: "Godkend november 2026 for Ahmed Rahimi" }).getAttribute("title");
check(
  "what Omnie finds is only in the month not approved, and the deadline is on its button",
  due === "Ahmed Rahimi: november 2026 er ikke godkendt. Fristen var 5. december." &&
    flawsText.includes("Ahmed Rahimi: 0 t") &&
    !/ikke godkendt|Mads Kjær|Nora Bech|Peter Holm|Sara Lind/.test(flawsText),
  flawsText.replace(/\s+/g, " "),
);
await pg.getByRole("button", { name: "Godkend november 2026 for Ahmed Rahimi" }).click();
const dialog = pg.getByRole("alertdialog");
await dialog.waitFor();
const note = dialog.getByRole("textbox", { name: "Note til godkendelsen" });
check(
  "approving asks whose month, with the note said for the office",
  (await dialog.getByRole("heading").innerText()) === "Godkend november 2026 for Ahmed Rahimi?" &&
    (await note.inputValue()) === "Gennemgået og godkendt",
  await dialog.getByRole("heading").innerText(),
);
// The audit of 2026-12-20: the focus stayed on Godkend behind the dialog, and Tab went on through the page behind it.
check("the dialog opens with the focus in its note", await note.evaluate((e) => e === document.activeElement));
await note.fill("");
await dialog.getByRole("button", { name: "Godkend" }).click();
check(
  "an approval without a note is refused before it is sent",
  (await dialog.getByRole("alert").innerText()) === "Skriv en note til godkendelsen.",
);
await note.fill("Set igennem med Ahmed");
await dialog.getByRole("button", { name: "Godkend" }).click();
await pg.getByRole("status").filter({ hasText: "1 måned er godkendt." }).waitFor({ timeout: 10_000 });
await pg.waitForTimeout(300);
// The dialog gives the focus back just after it is gone (Radix, in a timeout): waited for, at most 2 s.
const keptOn = await pg
  .waitForFunction(() => document.activeElement !== null && document.activeElement !== document.body, null, { timeout: 2_000 })
  .then(
    () => true,
    () => false,
  );
check(
  "approved, the focus isn't left on the page",
  keptOn,
  await pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent?.trim().slice(0, 40)}`),
);
check(
  "approved: the row says so, five of five, and nothing more is asked about the month",
  (await pg.locator(".team-table tbody tr").first().innerText()).includes("Godkendt") &&
    (await states(pg)).join("|") === "Godkendt|Godkendt|Godkendt|Godkendt|Godkendt" &&
    /^[\d,]+ t godkendt$/.test(await answer(pg)) &&
    (await pg.locator(".team-flaws").count()) === 0,
  `${(await states(pg)).join("|")} | ${await answer(pg)}`,
);

// ── October: before anyone registered ────────────────────────────────────────────────────────────────────────────────
await pg.getByRole("button", { name: "Forrige måned" }).click();
await monthIn(pg, "oktober 2026");
await pg.locator(".team-flaws").waitFor({ timeout: 10_000 });
check(
  "a month over with people on a crew and no timesheet says who, with the way to their month",
  (await pg.locator(".team-flaws li").filter({ hasText: "Ahmed Rahimi: sat på i oktober 2026, ingen timeseddel." }).count()) === 1 &&
    (await pg.locator(".team-flaws").getByRole("button", { name: "Åbn måneden" }).count()) === 5,
);
// The audit of 2026-12-21 (people 5): November's "1 måned er godkendt." stayed, and no timesheet read "Godkendt 0 af 0".
check(
  "another month doesn't say November's approval, and with no timesheets says so, not 0 of 0",
  (await pg.getByRole("status").filter({ hasText: "er godkendt." }).count()) === 0 &&
    (await answer(pg)) === "Ingen timer" &&
    (await states(pg)).join("|") === PEOPLE.map(() => "Ingen timeseddel").join("|"),
  `${await answer(pg)} | ${(await states(pg)).join("|")} | ${await pg.getByRole("status").allInnerTexts()}`,
);

// ── December again: a person's month corrected by the office ─────────────────────────────────────────────────────────
await pg.getByRole("button", { name: "Næste måned" }).click();
await pg.getByRole("button", { name: "Næste måned" }).click();
await monthIn(pg, "december 2026");
check(
  "the late month is no longer said once it is approved",
  (await pg.getByRole("note").filter({ hasText: "mangler godkendelse" }).count()) === 0,
);
await pg.getByRole("button", { name: "Mads Kjær", exact: true }).click();
await pg.getByRole("heading", { name: "Mads Kjær", level: 1 }).waitFor({ timeout: 10_000 });
await pg.locator(".day-card").waitFor();
// The audit of 2026-12-20: opened from Timer, the person's month left the focus on the page.
check(
  "a person's month opens with the focus on its heading",
  await pg
    .waitForFunction(() => document.activeElement?.matches("main h1") && document.activeElement.textContent === "Mads Kjær", null, {
      timeout: 2_000,
    })
    .then(
      () => true,
      () => false,
    ),
  await pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent?.trim().slice(0, 40)}`),
);
check(
  "a person's month opens on today, as Mine timer, with what correcting means",
  (await pg.locator(".day-card h2").innerText()) === "Tirsdag 15. december" &&
    (await pg.getByRole("note").filter({ hasText: "Du retter timerne for Mads Kjær." }).count()) === 1,
  await pg.locator(".day-card h2").innerText(),
);
await pg.locator(".day-card .same").click();
const reason = pg.getByRole("textbox", { name: "Hvorfor timerne rettes" });
await reason.waitFor();
await pg.keyboard.press(`${MOD}+s`);
await pg.getByRole("alert").filter({ hasText: "Skriv hvorfor timerne rettes, før de gemmes." }).waitFor({ timeout: 5_000 });
check(
  "a correction isn't saved without its reason, and the reason's field has the focus",
  await reason.evaluate((e) => e === document.activeElement),
);
await reason.fill("Glemt at skrive i går");
await reason.press("Enter");
await pg.locator(".save-bar").filter({ hasText: /Gemt/ }).waitFor({ timeout: 10_000 });
check("with its reason, the correction is saved", (await pg.locator(".save-bar").innerText()).includes("Gemt"));
await pg.locator(".crumbs").getByRole("button", { name: "Timer" }).click();
await pg.locator(".team-grid").waitFor({ timeout: 10_000 });
await pg.waitForTimeout(300);
check(
  "back on Timer, the grid has the corrected day",
  /^\d+(,\d+)?$/.test(await cell(pg, "Mads Kjær", 15)),
  await cell(pg, "Mads Kjær", 15),
);

// ── A correction not saved yet is kept on the way back ──────────────────────────────────────────────────────────────
// The audit of 2026-12-20: back to Timer, or to another place, and the office's changes were gone without a word.
await pg.getByRole("button", { name: "Nora Bech", exact: true }).click();
await pg.getByRole("heading", { name: "Nora Bech", level: 1 }).waitFor({ timeout: 10_000 });
await pg.locator(".day-card .same").click();
await pg.locator(".save-bar").filter({ hasText: "1 dag ikke gemt" }).waitFor({ timeout: 5_000 });
await pg.getByRole("textbox", { name: "Hvorfor timerne rettes" }).fill("Syg om formiddagen");
await pg.locator(".crumbs").getByRole("button", { name: "Timer" }).click();
await pg.locator(".team-grid").waitFor({ timeout: 10_000 });
const keptNote = pg.getByRole("note").filter({ hasText: "1 dag ikke gemt for Nora Bech" });
check("back on Timer, the hours not saved are said, with whose they are", (await keptNote.count()) === 1);
await pg.getByRole("button", { name: "Projekter" }).first().click();
await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor({ timeout: 10_000 });
await toHours(pg);
check("and still after going to another place and back", (await keptNote.count()) === 1);
const reopen = keptNote.getByRole("button", { name: "Åbn og gem" });
if ((await reopen.count()) === 1) await reopen.click();
await pg
  .getByRole("heading", { name: "Nora Bech", level: 1 })
  .waitFor({ timeout: 5_000 })
  .catch(() => undefined);
const bar = await pg
  .locator(".save-bar")
  .innerText()
  .catch(() => "");
const why = await pg
  .getByRole("textbox", { name: "Hvorfor timerne rettes" })
  .inputValue()
  .catch(() => "");
check(
  "opened again, the change and its reason are there to save",
  bar.includes("1 dag ikke gemt") && why === "Syg om formiddagen",
  `${bar} | ${why}`,
);
if (why) {
  await pg.keyboard.press(`${MOD}+s`);
  await pg.locator(".save-bar").filter({ hasText: /Gemt/ }).waitFor({ timeout: 10_000 });
  await pg.locator(".crumbs").getByRole("button", { name: "Timer" }).click();
  await pg.locator(".team-grid").waitFor({ timeout: 10_000 });
}
check("saved, Timer no longer says it", (await pg.getByRole("note").filter({ hasText: "ikke gemt for" }).count()) === 0);

// …and met again where someone else changed the month since: both are there, it is said, and theirs isn't written over.
{
  const other = await page();
  const gem = () => other.locator(".save-bar").getByRole("button", { name: "Gem", exact: true });
  const back = other.getByRole("button", { name: "Forrige dag" });
  const first = () => other.locator(".day-card input").first();
  await toHours(other);
  await other.getByRole("button", { name: "Mads Kjær", exact: true }).click();
  await other.locator(".day-card").waitFor();
  await back.click();
  const wasMonday = await first().inputValue();
  await first().fill("2,25");
  await first().blur();
  await other.locator(".save-bar").filter({ hasText: "1 dag ikke gemt" }).waitFor();
  await seeAs(other, "demo-fitter");
  await other.locator(".day-card").waitFor();
  await first().fill("1,75");
  await first().blur();
  await gem().click();
  await other.getByText(/^Gemt kl\./).waitFor();
  await seeAs(other, "demo");
  await toHours(other);
  await other.getByRole("button", { name: "Mads Kjær", exact: true }).click();
  await other.locator(".day-card").waitFor();
  const said = (await other.locator(".save-bar").innerText()).replace(/\s+/g, " ");
  const today = await first().inputValue();
  await back.click();
  check(
    "a correction left, and the person's own hours saved since: both are there when it is opened again, and it is said",
    /Måneden blev ændret imens/.test(said) && today === "1,75" && (await first().inputValue()) === "2,25" && wasMonday !== "2,25",
    `${said} | ${today} | ${await first().inputValue()}`,
  );
  await other.close();
}

// ── Export and Gå til ────────────────────────────────────────────────────────────────────────────────────────────────
await pg.getByRole("button", { name: "Eksportér" }).click();
check(
  "the month exports as a workbook or CSV",
  (await pg.getByRole("menuitem", { name: /Excel-projektmappe/ }).count()) === 1 &&
    (await pg.getByRole("menuitem", { name: /CSV-fil/ }).count()) === 1,
);
await pg.keyboard.press("Escape");
await pg.keyboard.press(`${MOD}+k`);
await pg.getByRole("dialog").getByRole("combobox").fill("timer");
check("Gå til finds Timer", (await pg.getByRole("option", { name: "Timer" }).count()) === 1);
await pg.keyboard.press("Escape");
await pg.close();

// ── The day totals, and the projects' bars on a phone ────────────────────────────────────────────────────────────────
// The audit of 2026-12-20: at 1280 two days' totals ran together ("37,537,5"), and at 390 the biggest project had no bar.
{
  const pg = await page();
  await toHours(pg);
  const cramped = await pg
    .locator(".team-table tfoot td")
    .evaluateAll((tds) => tds.filter((td) => td.scrollWidth > td.clientWidth).map((td) => td.textContent));
  check("at 1280, every day's total fits its column", cramped.length === 0, cramped.join(" | "));
  // The audit of 2026-12-22: each row had columns of its own, so an hour was longer in one than in another.
  const perHour = await pg.locator(".team-projects li").evaluateAll((all) =>
    all.map((li) => {
      const hours = Number(
        li
          .querySelector(".font-medium")
          .textContent.replace(/[^\d,]/g, "")
          .replace(",", "."),
      );
      return li.querySelector("[data-bar]").getBoundingClientRect().width / hours;
    }),
  );
  check(
    "every project's bar is measured alike",
    perHour.length > 1 && Math.max(...perHour) / Math.min(...perHour) < 1.02,
    perHour.map((x) => x.toFixed(2)).join(", "),
  );
  await pg.close();
}
{
  const pg = await page(390);
  await pg.getByRole("button", { name: "Åbn menu" }).first().click();
  await toHours(pg);
  await pg.locator(".team-projects li").first().waitFor({ timeout: 10_000 });
  const bars = await pg
    .locator(".team-projects li [data-bar]")
    .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
  const widest = Math.max(0, ...bars);
  check(
    "at 390, every project has its bar, the biggest across the row",
    bars.length > 0 && bars.every((b) => b > 0) && widest >= 250,
    bars.join(", "),
  );
  await pg.close();
}

// ── The answer first, and days taken (place 7 of docs/plans/thinking-out-loud.md) ──────────────────────────────────────
{
  /** Hours as the grid writes them ("7,5") read back, in quarters so every sum is exact. */
  const q = (text) => (text.trim() === "" || text.trim() === "–" ? 0 : Math.round(Number(text.trim().replace(",", ".")) * 4));
  const says = answer;
  const day = (pg, d) => pg.locator(`.team-grid thead button[data-day="2026-12-${String(d).padStart(2, "0")}"]`);
  const totals = (pg) => pg.locator(".team-table tbody tr td:nth-last-child(2)").allInnerTexts();
  const focusedDay = (pg) => pg.evaluate(() => document.activeElement?.getAttribute("data-day") ?? "");
  /** A person's day in the grid, to point at. */
  const box = (pg, person, d) =>
    pg
      .locator(".team-table tbody tr")
      .filter({ has: pg.getByRole("rowheader", { name: person }) })
      .locator(`td[data-day="2026-12-${String(d).padStart(2, "0")}"]`);
  const pg = await page();
  await toHours(pg);
  const opening = "353 t · godkendes 1.–5. januar";
  check(
    "Timer leads with its answer: the period's hours so far, and when it can be approved",
    (await says(pg)) === opening,
    await says(pg),
  );
  check(
    "…the same hours as the grid's total, and as the people's added up",
    (await pg.locator(".team-table tfoot td:nth-last-child(2)").innerText()) === "353" &&
      (await totals(pg)).reduce((a, x) => a + q(x), 0) === 353 * 4,
    `${await pg.locator(".team-table tfoot td:nth-last-child(2)").innerText()} · ${(await totals(pg)).join(" + ")}`,
  );
  const look = await pg.locator(".hours-says-text").evaluate((el) => {
    const s = getComputedStyle(el);
    const h1 = getComputedStyle(document.querySelector("h1"));
    return { size: s.fontSize, weight: s.fontWeight, color: s.color, ink: h1.color, live: el.getAttribute("aria-live") };
  });
  check(
    "…at 20px, semibold, in the titles' solid ink, said to a screen reader as it changes",
    look.size === "20px" && look.weight === "590" && look.color === look.ink && look.live === "polite",
    JSON.stringify(look),
  );

  // ── Take hold: a drag across the days ──
  const from = await box(pg, "Mads Kjær", 7).boundingBox();
  const to = await box(pg, "Nora Bech", 11).boundingBox();
  await pg.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await pg.mouse.down();
  await pg.mouse.move(from.x + 60, from.y + 8, { steps: 3 });
  await pg.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
  await pg.mouse.up();
  check(
    "a drag across 7–11 December: the sentence adds the days up",
    (await says(pg)) === "7.–11. december: 173,5 t fra 5 personer",
    await says(pg),
  );
  // The audit of 2026-12-21 (charts 3): after a drag the keyboard was on the page, where Escape put nothing back.
  check(
    "after the drag the keyboard is on the day let go on, so Escape puts the days back",
    await pg.evaluate(() => document.activeElement?.getAttribute("data-day") === "2026-12-11"),
    await pg.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("data-day")}`),
  );
  await pg.keyboard.press("Escape");
  check("… Escape puts them back", (await says(pg)) !== "7.–11. december: 173,5 t fra 5 personer", await says(pg));
  await pg.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await pg.mouse.down();
  await pg.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
  await pg.mouse.up();
  const sums = await totals(pg);
  const own = [];
  for (const person of PEOPLE) {
    let sum = 0;
    for (const d of [7, 8, 9, 10, 11]) sum += q(await cell(pg, person, d));
    own.push(sum);
  }
  check(
    "…each person's total is the days' own hours added up, to the quarter, and so is the grid's",
    sums.map(q).join("|") === own.join("|") &&
      q(await pg.locator(".team-table tfoot td:nth-last-child(2)").innerText()) === own.reduce((a, b) => a + b, 0) &&
      own.reduce((a, b) => a + b, 0) === 694,
    `${sums.join(" ")} · ${own.join(" ")}`,
  );
  check(
    "…the column says which days it adds up",
    (await pg.locator(".team-table thead th:nth-last-child(2)").innerText()).replace(/\s+/g, " ") === "7.–11. dec.",
    await pg.locator(".team-table thead th:nth-last-child(2)").innerText(),
  );
  const shades = await pg.evaluate(() => {
    const at = (d) => document.querySelector(`.team-table tbody tr td[data-day="2026-12-${d}"]`);
    const look = (el) => ({ bg: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color });
    return {
      inside: look(at("08")),
      outside: look(at("02")),
      ink3: getComputedStyle(document.querySelector(".team-table thead th")).color,
    };
  });
  check(
    "…the days taken keep their shade, the others go quiet with their hours still there",
    shades.inside.bg !== "rgba(0, 0, 0, 0)" && shades.outside.bg === "rgba(0, 0, 0, 0)" && shades.outside.color === shades.ink3,
    JSON.stringify(shades),
  );
  check("…and the drag selects no text", (await pg.evaluate(() => getSelection()?.toString() ?? "")) === "");
  // The audit of 2026-12-21 (charts 6): the shades and the bars were the selection's blue, as the days taken are. The shades
  // are the hours' own colour now, and each project's bar the colour it has everywhere else, its number beside it.
  const colours = await pg.evaluate(() => {
    const cells = [...document.querySelectorAll(".team-table tbody td[data-day]")].map((td) => td.className);
    const resolved = (name) => {
      const probe = document.createElement("i");
      probe.style.color = `var(${name})`;
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    };
    // The demo's projects by number, as the app gives them their colours (lib/project-colours.ts).
    const known = ["036", "038", "039", "041", "044", "046", "048"];
    const bars = [...document.querySelectorAll(".team-projects li")].map((li) => ({
      project: li.textContent.slice(0, 3),
      colour: getComputedStyle(li.querySelector("[data-bar]")).backgroundColor,
    }));
    return {
      shadedByHours: cells.filter((c) => c.includes("var(--heat)")).length,
      shadedByAccent: cells.filter((c) => c.includes("var(--accent)")).length,
      bars,
      own: bars.map((b) => resolved(`--project-${known.indexOf(b.project) + 1}`)),
      accent: resolved("--accent"),
    };
  });
  check(
    "the days' shades are the hours' colour, each project's bar its own, the selection's blue left to the days taken",
    colours.shadedByHours > 0 &&
      colours.shadedByAccent === 0 &&
      colours.bars.length > 1 &&
      colours.bars.every((b, i) => b.colour === colours.own[i] && b.colour !== colours.accent) &&
      new Set(colours.bars.map((b) => b.colour)).size === colours.bars.length,
    JSON.stringify(colours),
  );

  // ── Shift and the arrows, a plain arrow, Escape, Enter ──
  await day(pg, 14).focus();
  await pg.keyboard.press("Shift+ArrowLeft");
  await pg.keyboard.press("Shift+ArrowLeft");
  check(
    "Shift and the arrows take days from the one with the keyboard, past a weekend nobody worked",
    (await says(pg)) === "10.–14. december: 112 t fra 5 personer" && (await focusedDay(pg)) === "2026-12-10",
    `${await says(pg)} · ${await focusedDay(pg)}`,
  );
  await pg.keyboard.press("ArrowRight");
  check(
    "a plain arrow puts every day back and moves on",
    (await says(pg)) === opening && (await focusedDay(pg)) === "2026-12-11",
    `${await says(pg)} · ${await focusedDay(pg)}`,
  );
  // From the 11th: Shift takes the 10th and 11th, and the keyboard is on the 10th.
  await pg.keyboard.press("Shift+ArrowLeft");
  await pg.keyboard.press("Escape");
  check("Escape puts every day back", (await says(pg)) === opening, await says(pg));
  await pg.keyboard.press("Enter");
  const one = await says(pg);
  await pg.keyboard.press("Enter");
  check(
    "Enter takes the day, and again puts it back",
    one === "10. december: 37,5 t fra 5 personer" && (await says(pg)) === opening,
    `${one} · ${await says(pg)}`,
  );
  await day(pg, 9).click();
  const clicked = await says(pg);
  await day(pg, 9).click();
  check(
    "a click takes a day, and on the one day taken puts it back",
    clicked.startsWith("9. december: ") && (await says(pg)) === opening,
    clicked,
  );

  // ── Læg tilbage ──
  await day(pg, 2).focus();
  await pg.keyboard.press("Shift+ArrowRight");
  const putBack = pg.getByRole("button", { name: "Læg tilbage" });
  await putBack.click();
  check(
    "Læg tilbage puts the days back, goes, and hands the keyboard to the days",
    (await says(pg)) === opening && (await putBack.count()) === 0 && (await focusedDay(pg)) === "2026-12-03",
    `${await says(pg)} · ${await focusedDay(pg)}`,
  );

  // ── Speed: a Shift press answered within 100 ms ──
  await day(pg, 1).focus();
  const times = [];
  for (const key of ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowLeft", "ArrowRight", "ArrowRight"]) {
    times.push(
      await pg.evaluate((k) => {
        const el = document.querySelector(".hours-says-text");
        const was = el.textContent;
        const t0 = performance.now();
        return new Promise((done) => {
          const seen = new MutationObserver(() => {
            if (el.textContent === was) return;
            seen.disconnect();
            done(Math.round(performance.now() - t0));
          });
          seen.observe(el, { childList: true, characterData: true, subtree: true });
          setTimeout(() => {
            seen.disconnect();
            done(Number.POSITIVE_INFINITY);
          }, 2000);
          document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey: true, bubbles: true }));
        });
      }, key),
    );
  }
  check("every Shift press is answered within 100 ms", Math.max(...times) < 100, `${times.join(", ")} ms`);

  // ── axe, days taken, both themes ──
  const light = await audit(pg);
  check("axe: days taken, light", light.length === 0, light.join(" | "));
  await pg.getByRole("button", { name: "Mørk" }).click();
  const dark = await audit(pg);
  check("axe: days taken, dark", dark.length === 0, dark.join(" | "));

  // ── Another period: no days taken, and its own answer ──
  await pg.getByRole("button", { name: "Forrige måned" }).click();
  await monthIn(pg, "november 2026");
  const rows = await pg.locator(".team-table tbody tr").evaluateAll((trs) =>
    trs.map((tr) => ({
      total: tr.querySelector("td:nth-last-child(2)")?.textContent ?? "",
      approved: tr.querySelector("td:last-child")?.textContent?.trim() === "Godkendt",
    })),
  );
  const approved = rows.filter((r) => r.approved).reduce((a, r) => a + q(r.total), 0);
  const waiting = rows.filter((r) => !r.approved).reduce((a, r) => a + q(r.total), 0);
  const words = (quarters) => `${String(quarters / 4).replace(".", ",")} t`;
  check(
    "a period over, its deadline gone: its hours approved and waiting, to the quarter, as its rows have them",
    (await says(pg)) === `${words(waiting)} ikke godkendt · ${words(approved)} godkendt · fristen var 5. december` &&
      waiting > 0 &&
      approved > 0,
    await says(pg),
  );
  check("…and the days taken in December aren't carried over", (await pg.getByRole("button", { name: "Læg tilbage" }).count()) === 0);
  await pg.close();
}
{
  // A finger: across the days' names it takes them; across the days themselves the grid scrolls, so a tap there takes none.
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(url);
  await pg.getByRole("heading", { name: /^(Projekter|Projects)$/ }).waitFor({ timeout: 30_000 });
  await pg.locator('.tabbar button[aria-controls="places-drawer"]').tap();
  await toHours(pg);
  // The hours are what the page is for (the audit of 2026-12-23): they began at the foot of a phone's first screen, under four
  // figures and a list that say again what the grid shows.
  const foot = await pg.locator(".team-table tfoot").boundingBox();
  const bar = await pg.locator(".tabbar").boundingBox();
  check("a phone's first screen has the whole crew's days", foot.y + foot.height <= bar.y, `${foot.y + foot.height} | ${bar.y}`);
  // What was found in them comes right under them, its count in the same first screen: no press to reach it.
  const found = await pg.evaluate(() => {
    const title = document.getElementById("hours-look");
    return {
      says: title?.innerText.trim() ?? "",
      foot: title?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY,
      next: document.querySelector(".team-grid")?.nextElementSibling?.classList.contains("team-flaws") ?? false,
    };
  });
  check(
    "what Omnie found is right under them, its count in the first screen",
    found.says === "3 at se på" && found.next && found.foot <= bar.y,
    `${JSON.stringify(found)} | ${bar.y}`,
  );
  const says = () => answer(pg);
  const before = await says();
  // A tap doesn't scroll: the grid brought into sight first.
  // To the middle: at the foot it lay under the bar of places, which took the tap and at times left the page.
  await pg
    .locator('.team-table tbody tr td[data-day="2026-12-14"]')
    .first()
    .evaluate((e) => e.scrollIntoView({ block: "center" }));
  const body = await pg.locator('.team-table tbody tr td[data-day="2026-12-14"]').first().boundingBox();
  await pg.touchscreen.tap(body.x + body.width / 2, body.y + body.height / 2);
  const afterBody = await says();
  const head = await pg.locator('.team-grid thead button[data-day="2026-12-14"]').boundingBox();
  await pg.touchscreen.tap(head.x + head.width / 2, head.y + head.height / 2);
  check(
    "a finger: a tap on a day's hours takes nothing, on its name it takes the day",
    afterBody === before && (await says()).startsWith("14. december: "),
    `${afterBody} · ${await says()}`,
  );
  await ctx.close();
}

// ── English, in a narrow window ──────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page(760);
  await pg
    .getByRole("button", { name: "Open menu" })
    .or(pg.getByRole("button", { name: "Åbn menu" }))
    .first()
    .click();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await toHours(pg, "Hours");
  await pg.getByRole("heading", { name: "Hours", level: 1 }).waitFor();
  const legend = await pg.locator(".team-grid").innerText();
  const fits = await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  const scrolls = await pg.locator(".team-grid .overflow-x-auto").evaluate((e) => e.scrollWidth > e.clientWidth);
  check(
    "English, a narrow window: the page fits and the grid scrolls within its panel",
    legend.trim().endsWith("no hours") &&
      (await month(pg)) === "December 2026" &&
      /^353 h · to approve 1 – 5 January$/.test(await answer(pg)) &&
      fits &&
      scrolls,
    `${await month(pg)} | ${await answer(pg)} | ${legend.trim().slice(-20)} | ${fits} ${scrolls}`,
  );
  await pg.close();
}

// ── axe-core's WCAG 2.2 A and AA rules, light and dark ───────────────────────────────────────────────────────────────
for (const theme of ["light", "dark"]) {
  const pg = await page();
  if (theme === "dark") await pg.getByRole("button", { name: "Mørk" }).click();
  await toHours(pg);
  // The review of 2026-12-21: the days' four shades were hard to tell apart (OKLab lightness 0.047 apart on white).
  // Each step is now 0.06 or more from the next, darker as the hours grow, and the hours' ink keeps 4.5:1 on the darkest.
  const heat = await pg.evaluate(() => {
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    const rgb = (css) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((v) => v / 255);
    };
    const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const okL = ([r, g, b]) => {
      const [R, G, B] = [r, g, b].map(lin);
      const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
      const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
      const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
      return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    };
    const lum = (c) => {
      const [R, G, B] = c.map(lin);
      return 0.2126 * R + 0.7152 * G + 0.0722 * B;
    };
    // The month may not have a day of every shade: each is drawn from the grid's own classes, on the grid's card.
    const steps = [1, 2, 3, 4].map((i) => {
      const day = document.createElement("i");
      day.className = `bg-[color-mix(in_srgb,var(--heat)_var(--heat-${i}),var(--surface))]`;
      document.querySelector(".team-grid").append(day);
      const colour = rgb(getComputedStyle(day).backgroundColor);
      day.remove();
      return colour;
    });
    // …and the days there are wear one of them, a darker one the more hours it has.
    const worn = [...document.querySelectorAll(".team-table tbody td[data-day]")].flatMap((td) => {
      const step = /var\(--heat\)_var\(--heat-(\d)\)/.exec(td.className)?.[1];
      return step ? [{ step: Number(step), hours: Number(td.textContent.trim().replace(",", ".")) }] : [];
    });
    const ink = rgb(getComputedStyle(document.querySelector(".team-table tbody td[data-day]")).color);
    const [hi, lo] = [lum(ink), lum(steps[3])].sort((a, b) => b - a);
    const L = steps.map(okL);
    return {
      apart: L.slice(1).map((l, i) => Math.abs(l - L[i])),
      worn: worn.length,
      byHours: worn.every((a) => worn.every((b) => a.hours <= b.hours || a.step >= b.step)),
      monotone: L.slice(1).every((l, i) => (l - L[i]) * (L[1] - L[0]) > 0),
      contrast: (hi + 0.05) / (lo + 0.05),
    };
  });
  check(
    `Timer's four shades are told apart, each a step on from the last, the hours readable on the darkest (${theme})`,
    heat.apart.every((d) => d >= 0.06) && heat.monotone && heat.worn > 0 && heat.byHours && heat.contrast >= 4.5,
    `${heat.worn} days · ΔL ${heat.apart.map((d) => d.toFixed(3)).join(" ")} · ink ${heat.contrast.toFixed(2)}:1`,
  );
  const grid = await audit(pg);
  check(`axe, Timer (${theme})`, grid.length === 0, grid.join(", "));
  await pg.getByRole("button", { name: "Mads Kjær", exact: true }).click();
  await pg.locator(".day-card").waitFor();
  const person = await audit(pg);
  check(`axe, a person's month from Timer (${theme})`, person.length === 0, person.join(", "));
  await pg.close();
}

// A phone: the month's grid is wider than the window, and opens where the work is, today in this month, the totals and
// states in a month that is over (the QC of 2026-12-20: it opened at the 1st, this week, I alt and Status off-screen).
{
  const pg = await browser.newPage({ viewport: { width: 390, height: 844 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(() => localStorage.setItem("omnie.place", "hours"));
  await pg.goto(url);
  await pg.locator(".team-grid").waitFor({ timeout: 30_000 });
  await pg.waitForTimeout(300);
  const inView = (selector) =>
    pg.locator(".team-table").evaluate((table, sel) => {
      const box = table.parentElement.getBoundingClientRect();
      const sticky = table.querySelector("thead th").getBoundingClientRect().width;
      const cell = table.querySelector(sel)?.getBoundingClientRect();
      return cell ? { left: Math.round(cell.left - box.left - sticky), right: Math.round(box.right - cell.right) } : null;
    }, selector);
  const today = await inView("thead th.text-ring");
  check("Timer on a phone opens on today's column", today !== null && today.left >= -1 && today.right >= -1, JSON.stringify(today));
  await pg.getByRole("button", { name: "Forrige måned" }).click();
  await monthIn(pg, "november 2026");
  await pg.waitForTimeout(300);
  const total = await inView("thead th:nth-last-child(2)");
  check("…and a month that is over on its totals", total !== null && total.left >= -1 && total.right >= -1, JSON.stringify(total));
  await pg.close();
}

// The QC of 2026-12-20: on a phone the days' totals ran together ("37,537,5"), 2 px apart; at 1280 px too. Each is apart
// from the next by 4 px or more, at both.
{
  const pg = await page();
  await toHours(pg);
  const closest = () =>
    pg.locator(".team-grid tfoot td").evaluateAll((tds) => {
      const boxes = tds
        .map((td) => {
          const r = document.createRange();
          r.selectNodeContents(td);
          const b = r.getBoundingClientRect();
          return { text: td.innerText, left: b.left, right: b.right };
        })
        .filter((b) => b.text);
      return Math.min(...boxes.slice(1).map((b, i) => b.left - boxes[i].right));
    });
  const wide = await closest();
  await pg.setViewportSize({ width: 390, height: 844 });
  await pg.waitForTimeout(200);
  const phone = await closest();
  check(
    "the days' totals stand apart, 4 px or more, at 1280 px and on a phone",
    wide >= 4 && phone >= 4,
    `${wide.toFixed(1)} / ${phone.toFixed(1)}`,
  );
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failed} pass, ${failed} fail`);
process.exit(failed ? 1 : 0);
