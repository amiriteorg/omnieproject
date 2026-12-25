// Budget edits made in Omnie, against a fake backend that keeps them as budget_edits.rs would (in the page, never on
// disk): editing a line of a project's cost table, with its validation, cancel, remove with a confirmation and undo;
// the totals, the key figure, Hvor ender vi? and the list following the edit; a sheet changed since; the exports; Penge
// pr. uge; and English. Invented data only; nothing is sent anywhere.
import { launch, TAB } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const text = (l) => l.innerText().then((s) => s.replace(/\s+/g, " ").trim());

/** An edit as Rust keeps it. */
const edit = (name, number, amount, sheet, note = "") => ({
  project: "036",
  projectName: "Strandvejen 12",
  file: "036 - Strandvejen 12.xlsx",
  line: { number, name },
  amount,
  note,
  sheet,
  at: "2026-12-15T10:00:00Z",
});
const crew = {
  people: [{ id: "p1", name: "Ida Holm", role: "Tømrer" }],
  assignments: [{ id: "a1", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2026-12-21", weeks: 2 }],
};

/** A page on the invented portfolio, with `edits` saved before it opens; `fail` makes a command fail with its code. */
async function page({
  lang = "da",
  edits = [],
  width = 1280,
  height = 900,
  project = "Strandvejen 12",
  fail = {},
  failOnce = {},
  theme = "dark",
  data = p,
} = {}) {
  const pg = await browser.newPage({ viewport: { width, height } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, c, language, start, failing, look, once]) => {
      localStorage.setItem("omnie.lang", language);
      localStorage.setItem("omnie.theme.chosen", look);
      window.__asked = [];
      window.__edits = start;
      window.__saved = [];
      // As budget_edits.rs takes an amount: exact, zero or more, at most two decimals and 12 whole digits.
      const AMOUNT = /^(0|[1-9]\d{0,11})(\.\d{0,1}[1-9])?$/;
      const same = (x, y) => x.number === y.number && x.name === y.name;
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        crew: () => c,
        budget_edits: () => ({ edits: window.__edits }),
        budget_edit_set: ({ who, line, amount, note, sheet, at: first }) => {
          const { project, projectName, file } = who;
          if (!AMOUNT.test(amount)) return Promise.reject("budget-edit-invalid-amount");
          const at = window.__edits.findIndex((e) => e.project === project && same(e.line, line));
          // Kept or put back, an edit keeps the time it was first made (budget_edits.rs); otherwise it is stamped now.
          const when = first ?? "2026-12-15T10:00:00Z";
          const next = { project, projectName, file, line, amount, note, sheet, at: when };
          window.__edits = at === -1 ? [...window.__edits, next] : window.__edits.map((e, i) => (i === at ? next : e));
          return { edits: window.__edits };
        },
        budget_edit_remove: ({ project, line }) => {
          window.__edits = window.__edits.filter((e) => !(e.project === project && same(e.line, line)));
          return { edits: window.__edits };
        },
        save_export: (args) => {
          window.__saved.push(args);
          return args.name;
        },
        save_workbook: (args) => {
          window.__saved.push({ ...args, kind: "xlsx" });
          return args.name;
        },
      };
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          window.__asked.push({ cmd, args });
          if (failing[cmd]) return Promise.reject(failing[cmd]);
          // A command that fails until the test says otherwise (a file set right while the app is open, say).
          if (once[cmd] && !window.__mended) return Promise.reject(once[cmd]);
          return answers[cmd] ? answers[cmd](args) : null;
        },
        transformCallback: () => 0,
      };
    },
    [data, settings, ai, crew, lang, edits, fail, theme, failOnce],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: lang === "da" ? "Projekter" : "Projects", level: 1 }).waitFor();
  if (project) {
    await pg.getByRole("button", { name: project }).click();
    await pg.locator(".crumbs").waitFor();
    await pg.locator("table.costs").waitFor();
  }
  return pg;
}

const asked = (pg, cmd) => pg.evaluate((c) => window.__asked.filter((x) => x.cmd === c).map((x) => x.args), cmd);
const glasRow = (pg) => pg.locator("table.costs tr", { has: pg.locator(".line-name", { hasText: /^Glas$/ }) }).first();
const budgetCell = (row) => row.locator("td").nth(1);
const endCost = (pg) => text(pg.locator("section.ending .ending-figures .kpi").first());
const costBudgetKpi = (pg) => text(pg.getByRole("list", { name: "Nøgletal" }).or(pg.locator(".kpis").first()).locator(".kpi").nth(1));
const focusedId = (pg) => pg.evaluate(() => document.activeElement?.id ?? document.activeElement?.tagName);

// ── Editing, validation and cancel ──────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  const buttons = pg.locator("table.costs").getByRole("button", { name: /^Justér budgettet for / });
  const groupsAndTotal = await pg.locator("table.costs tr.cost-group button, table.costs tr.cost-total button").count();
  check(
    "every line of the cost table has its Justér button, a block's and the total row none",
    (await buttons.count()) === 16 && groupsAndTotal === 0,
    `${await buttons.count()}`,
  );
  const before = await endCost(pg);
  check("the premise: Hvor ender vi? from the sheet's own budgets", before.startsWith("Forventet omkostning 1.657.477,75 kr."), before);

  // From the keyboard: Tab from the line above to the line's button, then Enter.
  await pg.locator("#cost-line-0-4-edit").focus();
  await pg.keyboard.press(TAB);
  const ring = await pg.evaluate(() => [document.activeElement?.id, getComputedStyle(document.activeElement).boxShadow]);
  check(
    "Tab reaches the line's Justér button, which shows its focus ring",
    ring[0] === "cost-line-0-5-edit" && ring[1] !== "none" && ring[1] !== "",
    ring.join(" "),
  );
  await pg.keyboard.press("Enter");
  const form = pg.locator("form.edit-form");
  await form.waitFor();
  const field = form.getByRole("textbox", { name: "Revideret budget (kr.)" });
  check(
    "Enter opens the editor under the line, its amount field focused, holding the sheet's own figure",
    (await field.evaluate((el) => el === document.activeElement)) && (await field.inputValue()) === "201628",
    await field.inputValue(),
  );
  check(
    "it says the edit stays on this computer and the Budgetark isn't changed, with the sheet's figure",
    (await text(form)).includes("Gemmes kun på denne computer og sendes ingen steder. Budgetarkets eget tal, 201.628,00 kr., ændres ikke."),
    await text(form),
  );
  check(
    "it is opened from the button, which says so",
    (await glasRow(pg).getByRole("button", { name: "Justér budgettet for 14 Glas" }).getAttribute("aria-expanded")) === "true",
  );

  // Validation, in words, nothing sent.
  for (const [typed, said] of [
    ["", "Skriv et beløb."],
    ["abc", "Det er ikke et beløb. Skriv det som 1.234,50."],
    ["1234.50", "Det er ikke et beløb. Skriv det som 1.234,50."],
    ["-5.000", "Et budget kan ikke være under 0 kr."],
    ["1,005", "Højst to decimaler (øre)."],
    ["1.000.000.000.000", "Beløbet er for stort: højst 12 cifre før kommaet."],
  ]) {
    await field.fill(typed);
    await pg.keyboard.press("Enter");
    const alert = form.getByRole("alert");
    const got = (await alert.count()) > 0 ? await text(alert) : "";
    const invalid = await field.getAttribute("aria-invalid");
    const described = (await field.getAttribute("aria-describedby")) ?? "";
    const alertId = (await alert.count()) > 0 ? await alert.getAttribute("id") : null;
    check(
      `"${typed}" is refused in words, the field marked and described by it`,
      got === said && invalid === "true" && alertId !== null && described.split(" ").includes(alertId),
      `${got} | ${invalid} | ${described}`,
    );
  }
  check("nothing refused is sent", (await asked(pg, "budget_edit_set")).length === 0);
  await field.fill("1");
  check("typing again clears the error", (await form.getByRole("alert").count()) === 0);

  // Cancel: Annullér, and Escape.
  await field.fill("999.999");
  await form.getByRole("button", { name: "Annullér" }).click();
  check(
    "Annullér closes it, sends nothing, keeps the sheet's figure, and puts the focus back on the line's button",
    (await form.count()) === 0 &&
      (await asked(pg, "budget_edit_set")).length === 0 &&
      (await text(budgetCell(glasRow(pg)))) === "201.628" &&
      (await focusedId(pg)) === "cost-line-0-5-edit",
    `${await text(budgetCell(glasRow(pg)))} ${await focusedId(pg)}`,
  );
  await pg.keyboard.press("Enter");
  await form.waitFor();
  await field.fill("5");
  await pg.keyboard.press("Escape");
  check(
    "Escape does the same",
    (await form.count()) === 0 && (await asked(pg, "budget_edit_set")).length === 0 && (await focusedId(pg)) === "cost-line-0-5-edit",
  );

  // Save, from the keyboard, with a note.
  await pg.keyboard.press("Enter");
  await form.waitFor();
  await field.fill("250.000,00");
  await pg.keyboard.press("Tab");
  await pg.keyboard.type("Ekstra glas, aftalt med bygherren");
  await pg.keyboard.press("Enter");
  await form.waitFor({ state: "detached" });
  const sent = (await asked(pg, "budget_edit_set"))[0];
  check(
    "Gem sends the exact amount, the note, the line and the sheet's figure it was made against",
    JSON.stringify(sent) ===
      JSON.stringify({
        who: { project: "036", projectName: "Strandvejen 12", file: "036 - Strandvejen 12.xlsx" },
        line: { number: "14", name: "Glas" },
        amount: "250000",
        note: "Ekstra glas, aftalt med bygherren",
        sheet: "201628",
        at: null,
      }),
    JSON.stringify(sent),
  );
  check("the focus goes back to the line's button", (await focusedId(pg)) === "cost-line-0-5-edit", await focusedId(pg));
  check(
    "the line says it was adjusted in Omnie, with the Budgetark's own figure beside it",
    (await text(budgetCell(glasRow(pg)))) === "Justeret i Omnie 250.000 Budgetark 201.628",
    await text(budgetCell(glasRow(pg))),
  );
  check(
    "and when, with its note",
    (await text(glasRow(pg).locator(".edited-note"))).startsWith("Justeret 15. december 2026") &&
      (await text(glasRow(pg).locator(".edited-note"))).endsWith("· Ekstra glas, aftalt med bygherren"),
    await text(glasRow(pg).locator(".edited-note")),
  );
  const tagColour = await glasRow(pg)
    .locator(".tag")
    .evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el.parentElement).color]);
  check(
    "the tag is in Ink 3, not a status colour",
    tagColour[0] !== "" && !/rgb\((2[34]\d|1[89]\d), 1[01]\d, 10\d\)/.test(tagColour[0]),
    tagColour.join(" "),
  );
  const altaner = pg.locator("table.costs tr.cost-group").first();
  check(
    "its block's sum moves with it, and says so",
    (await text(budgetCell(altaner))).replace(/\s/g, "") === "JusteretiOmnie638.372Budgetark590.000",
    await text(budgetCell(altaner)),
  );
  const total = pg.locator("table.costs tfoot tr");
  check(
    "and the sheet's total",
    (await text(budgetCell(total))).replace(/\s/g, "") === "JusteretiOmnie1.568.372Budgetark1.520.000",
    await text(budgetCell(total)),
  );
  const kpi = await costBudgetKpi(pg);
  check(
    "the key figure Omkostningsbudget uses the edit, names its source and the Budgetark's own",
    kpi.includes("1.568.372,00 kr.") && kpi.includes("Justeret i Omnie") && kpi.includes("Budgetark 1.520.000,00 kr."),
    kpi,
  );
  const after = await endCost(pg);
  check("Hvor ender vi? ends Glas at its edited budget", after.startsWith("Forventet omkostning 1.672.430,80 kr."), after);
  // Drawn in Hvor ender vi?'s bridge, which Hvorfor no longer says again (the QC of 2026-12-20).
  const why = await text(pg.locator("section.ending .ending-bridge"));
  check("and Hvor ender vi?'s bridge says how far the edits move the budget", why.includes("Budgettet rettet i Omnie −48.372 kr."), why);
  check("Glas is no longer over budget", !why.includes("14 Glas"), why);
  // One of the page's two places for it (the cost table and Kalkyle) says it: the one it was done in.
  const status = pg.locator(".edit-status:not(:empty)");
  check("what was done is said, with Fortryd", (await text(status)) === "Budgettet for 14 Glas er justeret. Fortryd", await text(status));
  check("the status line is a live region", (await status.getAttribute("role")) === "status");

  // Undo.
  await status.getByRole("button", { name: "Fortryd" }).click();
  await pg.waitForFunction(() => !document.querySelector("table.costs .edited-amount"));
  check(
    "Fortryd takes the edit back: removed, as there was none before",
    (await asked(pg, "budget_edit_remove")).length === 1 && (await pg.evaluate(() => window.__edits.length)) === 0,
  );
  check(
    "the figures are the sheet's own again",
    (await text(budgetCell(glasRow(pg)))) === "201.628" && (await endCost(pg)).startsWith("Forventet omkostning 1.657.477,75 kr."),
    await endCost(pg),
  );
  check(
    "it says so, with no Fortryd left, and the focus on the line's button",
    (await text(status)) === "Fortrudt: 14 Glas er som før." && (await focusedId(pg)) === "cost-line-0-5-edit",
    `${await text(status)} ${await focusedId(pg)}`,
  );
  await pg.close();
}

// ── Remove with a confirmation, and undoing a change to an edit ─────────────────────────────────────────────────────
{
  const pg = await page({ edits: [edit("Glas", "14", "250000", "201628", "Ekstra glas")] });
  check("an edit saved before is shown when the page opens", (await text(budgetCell(glasRow(pg)))).includes("Justeret i Omnie"));
  await glasRow(pg).getByRole("button", { name: "Justér budgettet for 14 Glas" }).click();
  const form = pg.locator("form.edit-form");
  check(
    "the editor holds the edit and its note",
    (await form.getByRole("textbox", { name: "Revideret budget (kr.)" }).inputValue()) === "250000" &&
      (await form.getByRole("textbox", { name: "Note (valgfri)" }).inputValue()) === "Ekstra glas",
  );
  // A change, then Fortryd: the edit before comes back.
  await form.getByRole("textbox", { name: "Revideret budget (kr.)" }).fill("260.000");
  await form.getByRole("button", { name: "Gem" }).click();
  await form.waitFor({ state: "detached" });
  await pg.locator(".edit-status:not(:empty)").getByRole("button", { name: "Fortryd" }).click();
  await pg.waitForFunction(() => window.__edits[0]?.amount === "250000");
  check(
    "Fortryd after a change sets the edit before it again, its note too",
    (await pg.evaluate(() => window.__edits[0].note)) === "Ekstra glas",
  );

  await glasRow(pg).getByRole("button", { name: "Justér budgettet for 14 Glas" }).click();
  await form.getByRole("button", { name: "Fjern justering" }).click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.waitFor();
  check(
    "Fjern justering asks first, saying what the line goes back to",
    (await text(dialog)).startsWith(
      "Fjern justeringen? 14 Glas får igen Budgetarkets eget budget på 201.628,00 kr., og noten fjernes også.",
    ),
    await text(dialog),
  );
  await pg.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  check(
    "Escape in the dialog closes only the dialog: the editor stays, and nothing is removed",
    (await form.count()) === 1 && (await asked(pg, "budget_edit_remove")).length === 0,
    `${await form.count()}`,
  );
  await form.getByRole("button", { name: "Fjern justering" }).click();
  await dialog.getByRole("button", { name: "Annullér" }).click();
  check("Annullér in the dialog removes nothing", (await pg.evaluate(() => window.__edits.length)) === 1);
  await form.getByRole("button", { name: "Fjern justering" }).click();
  await dialog.getByRole("button", { name: "Fjern justering" }).click();
  await form.waitFor({ state: "detached" });
  await pg.waitForFunction(() => window.__edits.length === 0);
  check(
    "its own button removes it: the sheet's figure is back, and it is said",
    (await text(budgetCell(glasRow(pg)))) === "201.628" &&
      (await text(pg.locator(".edit-status:not(:empty)"))) === "Justeringen af 14 Glas er fjernet. Fortryd" &&
      (await focusedId(pg)) === "cost-line-0-5-edit",
    `${await text(pg.locator(".edit-status:not(:empty)"))} ${await focusedId(pg)}`,
  );
  await pg.close();
}

// ── The sheet changed since ─────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page({
    edits: [edit("Glas", "14", "250000", "190000"), edit("Gammel linje", "99", "10000", "8000", "Fra sidste uge")],
  });
  const row = glasRow(pg);
  check(
    "a line whose sheet figure changed since says so, in amber with its icon and words",
    (await text(row.locator(".edited-changed"))) === "Budgetarket er ændret siden justeringen" &&
      (await row.locator(".edited-changed svg").count()) === 1 &&
      (await row.locator(".edited-changed").evaluate((el) => el.className)).includes("text-warn"),
  );
  check("and its edit is still used until the person decides", (await endCost(pg)).startsWith("Forventet omkostning 1.672.430,80 kr."));
  const unplaced = pg.getByRole("region", { name: "Budgetarket er ændret siden disse justeringer" });
  check(
    "an edit whose line is gone is named, with why it isn't used",
    (await text(unplaced)).includes("99 Gammel linje: linjen findes ikke længere i Budgetarket. Justeringen på 10.000,00 kr. bruges ikke."),
    await text(unplaced),
  );
  await row.getByRole("button", { name: "Justér budgettet for 14 Glas" }).click();
  const form = pg.locator("form.edit-form");
  check(
    "the editor says what the sheet said then and says now",
    (await text(form)).includes("Arket sagde 190.000,00 kr., da budgettet blev justeret, og siger nu 201.628,00 kr. i stedet."),
    await text(form),
  );
  await form.getByRole("button", { name: "Behold justering" }).click();
  await form.waitFor({ state: "detached" });
  const kept = (await asked(pg, "budget_edit_set")).at(-1);
  check(
    "Behold justering keeps the edit against the sheet as it is now",
    kept?.amount === "250000" && kept?.sheet === "201628" && (await row.locator(".edited-changed").count()) === 0,
    JSON.stringify(kept),
  );
  await unplaced.getByRole("button", { name: "Fjern justering" }).click();
  const dialog = pg.getByRole("alertdialog");
  check(
    "removing an edit whose line is gone asks first",
    (await text(dialog)).includes("Justeringen af 99 Gammel linje og dens note fjernes. Budgetarket ændres ikke."),
    await text(dialog),
  );
  await dialog.getByRole("button", { name: "Fjern justering" }).click();
  await unplaced.waitFor({ state: "detached" });
  check("and then it is gone", (await pg.evaluate(() => window.__edits.map((e) => e.line.name).join())) === "Glas");
  await pg.close();
}

// ── The list, its totals and statuses ───────────────────────────────────────────────────────────────────────────────
{
  const edits = [edit("Glas", "14", "250000", "201628"), edit("Montage altaner (Timeløn)", null, "700000", "573560")];
  const pg = await page({ edits, project: null });
  const row = pg.locator("table.list-table tbody tr", { has: pg.getByRole("button", { name: "Strandvejen 12" }) });
  check(
    "the list's budget bar is drawn against the edited budget",
    (await text(row.locator(".budget-bar"))).includes("af 1.694.812") &&
      (await text(row.locator(".budget-bar"))).includes("84.362 tilbage"),
    await text(row.locator(".budget-bar")),
  );
  check(
    "under it, the tag, the edited figure and the Budgetark's own beside it",
    (await row.locator(".bar-edited").isVisible()) &&
      (await text(row.locator(".bar-edited"))) === "Justeret i Omnie 1.694.812 · Budgetark 1.520.000",
    await text(row.locator(".bar-edited")),
  );
  check(
    "no longer over budget, the project's status follows",
    (await text(row.locator(".status"))) === "På sporet",
    await text(row.locator(".status")),
  );
  const left = await text(pg.locator(".kpis .kpi").nth(2));
  check(
    "the list's Budget tilbage adds the edit in, and says how many projects carry one",
    left.includes("1.994.361,50 kr.") && left.includes("Justeret i Omnie på 1 projekt"),
    left,
  );
  // An export of the list: the source says it, and the sheet's own is at the end.
  await pg.getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "CSV-fil (.csv)" }).click();
  await pg.waitForFunction(() => window.__saved.length === 1);
  const csv = (await pg.evaluate(() => window.__saved[0].content)).split("\r\n");
  const line036 = csv.find((l) => l.startsWith('"036"')) ?? "";
  check(
    "the list's CSV names the edited cost budget's source and ends with the Budgetark's own",
    csv[0].endsWith(';"Omkostningsbudget i Budgetark"') && line036.includes(';1694812;"Justeret i Omnie";') && line036.endsWith(";1520000"),
    `${csv[0].slice(-60)} | ${line036}`,
  );
  await pg.close();
}

// ── A project's export ──────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page({ edits: [edit("Glas", "14", "250000", "201628", "Ekstra glas")] });
  for (const kind of ["CSV-fil (.csv)", "Excel-projektmappe (.xlsx)"]) {
    await pg.locator(".finances-head").getByRole("button", { name: "Eksportér" }).click();
    await pg.getByRole("menuitem", { name: kind }).click();
  }
  await pg.waitForFunction(() => window.__saved.length === 2);
  const [csvSaved, book] = await pg.evaluate(() => window.__saved);
  const lines = csvSaved.content.split("\r\n");
  const header = lines.find((l) => l.startsWith('"Nr.";"Omkostningstype"')) ?? "";
  const glas = lines.find((l) => l.startsWith('"14";"Glas"')) ?? "";
  check(
    "a project's CSV has the Budgetark's own budget and the edit beside the columns there always are",
    header.endsWith(';"Budget i Budgetark";"Justeret i Omnie"') &&
      glas.includes(";250000;") &&
      glas.endsWith(';201628;"Justeret i Omnie 2026-12-15 11:00: Ekstra glas"'),
    `${header} | ${glas}`,
  );
  const total = lines.find((l) => l.includes('"I alt"')) ?? "";
  check("its total, edited, and the sheet's own", total.includes(";1568372;") && total.endsWith(";1520000;"), total);
  const sheet = book.book.sheets[0];
  const cells = (r) => r.cells.map((c) => (c === null ? "" : (c.text ?? c.amount ?? c.count))).join("|");
  const bookGlas = sheet.rows.find((r) => r.cells[1]?.text === "Glas");
  check(
    "the workbook says the same, the amounts as numbers",
    sheet.rows.some((r) => cells(r).endsWith("Budget i Budgetark|Justeret i Omnie")) &&
      bookGlas?.cells[3]?.kind === "amount" &&
      bookGlas.cells[3].amount === "250000" &&
      bookGlas.cells[7]?.amount === "201628" &&
      bookGlas.cells[8]?.text === "Justeret i Omnie 2026-12-15 11:00: Ekstra glas",
    bookGlas ? cells(bookGlas) : "no Glas",
  );
  await pg.close();
}

// ── Penge pr. uge, Ask AI, a failed save, and edits that can't be read ─────────────────────────────────────────────
{
  const out = async (edits) => {
    const pg = await page({ edits, project: null });
    await pg
      .getByRole("button", { name: /^Bemanding/ })
      .first()
      .click();
    await pg.locator(".crew-cash").first().waitFor();
    const said = await pg.locator(".crew-cash.out .sr-only").allInnerTexts();
    const note = await pg.locator(".crew-cash-edited").count();
    await pg.close();
    return { week52: (said.find((s) => s.endsWith("uge 52")) ?? "").replace(/\s/g, " "), note };
  };
  const plain = await out([]);
  const edited = await out([edit("Glas", "14", "250000", "201628")]);
  check(
    "Penge pr. uge spends the same forecast as the project's page: with the edit, more goes out",
    plain.week52 === "23.513,63 kr. ud i uge 52" && edited.week52 === "30.990,15 kr. ud i uge 52",
    `${plain.week52} → ${edited.week52}`,
  );
  check("and says it uses the edits", plain.note === 0 && edited.note === 1);
}
{
  const pg = await page({ edits: [edit("Glas", "14", "250000", "201628")] });
  await pg.getByRole("button", { name: "Spørg AI" }).click();
  check(
    "Spørg AI says budget edits aren't sent",
    (await text(pg.locator(".ask-edited"))) === "Budgetjusteringer i Omnie sendes ikke med: AI ser Budgetarkenes egne tal.",
  );
  await pg.close();
}
{
  const pg = await page({ fail: { budget_edit_set: "budget-edits-not-saved" } });
  await glasRow(pg).getByRole("button", { name: "Justér budgettet for 14 Glas" }).click();
  const form = pg.locator("form.edit-form");
  await form.getByRole("textbox", { name: "Revideret budget (kr.)" }).fill("250.000");
  await form.getByRole("button", { name: "Gem" }).click();
  await form.getByRole("alert").waitFor();
  check(
    "a save that fails says so in words, and the editor stays with what was typed",
    (await text(form.getByRole("alert"))) === "Justeringen kunne ikke gemmes. Tjek at der er plads på disken, og prøv igen." &&
      (await form.getByRole("textbox", { name: "Revideret budget (kr.)" }).inputValue()) === "250.000",
  );
  await pg.close();
}
{
  const pg = await page({ fail: { budget_edits: "budget-edits-unreadable" } });
  check(
    "edits that can't be read: said, the sheets' own figures shown, and nothing can be edited",
    (await text(pg.locator(".banner.warning").first())).startsWith("Budgetjusteringerne kunne ikke læses.") &&
      (await pg
        .locator("table.costs")
        .getByRole("button", { name: /^Justér/ })
        .count()) === 0,
  );
  await pg.close();
}

// ── English ─────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page({ lang: "en" });
  await glasRow(pg).getByRole("button", { name: "Adjust the budget for 14 Glas" }).click();
  const form = pg.locator("form.edit-form");
  const field = form.getByRole("textbox", { name: "Revised budget (DKK)" });
  await field.fill("1.234,50");
  await form.getByRole("button", { name: "Save" }).click();
  check(
    "in English, the Danish way of writing it is refused in English words",
    (await text(form.getByRole("alert"))) === "That isn't an amount. Write it as 1,234.50.",
  );
  await field.fill("250,000.50");
  await form.getByRole("button", { name: "Save" }).click();
  await form.waitFor({ state: "detached" });
  check("and its own way is read exactly", (await asked(pg, "budget_edit_set"))[0]?.amount === "250000.5");
  check(
    "the line says so in English",
    (await text(budgetCell(glasRow(pg)))) === "Adjusted in Omnie 250,001 Budgetark 201,628" &&
      (await text(pg.locator(".edit-status:not(:empty)"))) === "The budget for 14 Glas is adjusted. Undo",
    `${await text(budgetCell(glasRow(pg)))} | ${await text(pg.locator(".edit-status:not(:empty)"))}`,
  );
  const why = await text(pg.locator("section.ending .ending-bridge"));
  check("and Hvor ender vi? too", why.includes("Budget edited in Omnie −DKK 48,372 In-house"), why);
  await pg.close();
}

// ── On a phone (the audit of 2026-12-22: what is left of each cost type was past the edge) ─────────────────────────────
{
  const pg = await page({ width: 390, theme: "light" });
  await glasRow(pg).waitFor();
  const cost = await glasRow(pg).evaluate((row) => {
    const box = (s) => row.querySelector(s)?.getBoundingClientRect();
    const all = [".cost-name", ".cost-spent", ".cost-budget", ".cost-left", ".meter-value"].map(box);
    return {
      inside: all.every((r) => r && r.width > 0 && r.left >= 0 && r.right <= innerWidth),
      page: document.documentElement.scrollWidth,
    };
  });
  check(
    "on a phone a cost type has its budget, what is spent and what is left on the screen",
    cost.inside && cost.page <= 390,
    JSON.stringify(cost),
  );
  await glasRow(pg).getByRole("button", { name: "Justér budgettet for 14 Glas" }).click();
  const form = await pg
    .locator("form.edit-form")
    .evaluate((e) => ({ left: e.getBoundingClientRect().left, right: e.getBoundingClientRect().right }));
  check("…and its budget can be adjusted there", form.left >= 0 && form.right <= 390, JSON.stringify(form));
  await pg.close();
}

// ── At 900px, in the light theme ────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page({ width: 900, theme: "light", edits: [edit("Glas", "14", "250000", "190000", "Ekstra glas")] });
  await glasRow(pg).getByRole("button", { name: "Justér budgettet for 14 Glas" }).click();
  const fits = await pg.evaluate(() => {
    const form = document.querySelector("form.edit-form")?.getBoundingClientRect();
    const box = document.querySelector("table.costs")?.parentElement?.getBoundingClientRect();
    return {
      page: document.documentElement.scrollWidth <= window.innerWidth,
      inView: form && box ? form.left >= box.left && form.right <= box.right : false,
    };
  });
  check(
    "at 900px the page never scrolls sideways, and the editor is whole within the panel",
    fits.page && fits.inView,
    JSON.stringify(fits),
  );
  // Scrolled sideways, the editor stays where it is.
  await pg.locator("table.costs").evaluate((t) => {
    t.parentElement.scrollLeft = 200;
  });
  const still = await pg.evaluate(() => {
    const form = document.querySelector("form.edit-form")?.getBoundingClientRect();
    const box = document.querySelector("table.costs")?.parentElement?.getBoundingClientRect();
    return form && box ? form.left >= box.left && form.right <= box.right : false;
  });
  check("and stays whole in view when the table is scrolled sideways", still);
  await pg.close();
}

// ── At 900px, an edited table fits its panel, in both languages ────────────────────────────────────────────────────
for (const lang of ["da", "en"]) {
  const pg = await page({
    lang,
    width: 900,
    edits: [edit("Glas", "14", "250000", "201628"), edit("Montage altaner (Timeløn)", null, "700000", "573560")],
  });
  const fit = await pg.locator("table.costs").evaluate((t) => ({ table: t.scrollWidth, box: t.parentElement.clientWidth }));
  check(`at 900px (${lang}), the cost table with edits fits its panel: no sideways scroll`, fit.table <= fit.box, JSON.stringify(fit));
  await pg.close();
}

// ── A sheet too large to list its lines, and lines past the 100 shown ──────────────────────────────────────────────
{
  const big = structuredClone(p);
  const r = big.projects.find((x) => x.number === "036");
  r.plan.finances = { ...r.plan.finances, leftOut: true };
  // The page has no cost table then: opened without waiting for one.
  const opened = await page({ data: big, edits: [edit("Glas", "14", "250000", "201628")], project: null });
  await opened.getByRole("button", { name: "Strandvejen 12" }).click();
  await opened.locator(".crumbs").waitFor();
  const banner = opened.getByRole("region", { name: "Budgetarket er ændret siden disse justeringer" });
  await banner.waitFor();
  const said = await text(banner);
  check(
    "on a sheet too large to list its lines, an edit is said and why it isn't used, never called gone",
    said.includes(
      "14 Glas: kan ikke vises, arket er for stort til at vise linjerne. Justeringen på 250.000,00 kr. bruges ikke, og summerne er Budgetarkets egne.",
    ) && !said.includes("findes ikke længere"),
    said,
  );
  const kpi = await costBudgetKpi(opened);
  check("and the key figure stays the Budgetark's own", kpi.includes("1.520.000,00 kr.") && !kpi.includes("Justeret i Omnie"), kpi);
  await opened.close();
}
{
  const more = structuredClone(p);
  more.projects.find((x) => x.number === "036").plan.finances.moreLines = 4;
  const pg = await page({ data: more, edits: [edit("Linje 104", "104", "5000", "4000")] });
  const said = await text(pg.getByRole("region", { name: "Budgetarket er ændret siden disse justeringer" }));
  check(
    "a line past the 100 shown isn't called gone either",
    said.includes("104 Linje 104: kan ikke vises, arket er for stort til at vise linjerne.") && !said.includes("findes ikke længere"),
    said,
  );
  await pg.close();
}

// ── Another project with the number ─────────────────────────────────────────────────────────────────────────────────
{
  const theirs = { ...edit("Glas", "14", "250000", "201628"), projectName: "Gammel Kongevej 1", at: "2026-12-01T08:30:00Z" };
  const list = await page({ edits: [theirs], project: null });
  const row036 = list.locator("table.list-table tbody tr", { has: list.getByRole("button", { name: "Strandvejen 12" }) });
  check(
    "the list says an edit made for another project of the number isn't used, in amber with its icon",
    (await text(row036.locator(".bar-other"))) ===
      "Justeringer lavet for 036 Gammel Kongevej 1 bruges ikke: nummeret hører nu til et andet projekt" &&
      (await row036.locator(".bar-other svg").count()) === 1 &&
      (await row036.locator(".bar-edited").count()) === 0 &&
      (await text(row036.locator(".status"))) === "Over budget",
    await text(row036.locator(".budget-bar").locator("..")),
  );
  // The list's export says it too, as the project's does.
  await list.getByRole("button", { name: "Eksportér" }).click();
  await list.getByRole("menuitem", { name: "CSV-fil (.csv)" }).click();
  await list.waitForFunction(() => window.__saved.length === 1);
  const listCsv = await list.evaluate(() => window.__saved[0].content);
  check(
    "the list's export says the edit made for another project isn't used",
    listCsv.includes(
      '"14 Glas: justeringen blev lavet for 036 Gammel Kongevej 1, men nummeret hører nu til 036 Strandvejen 12. Den bruges ikke, før du beholder den for 036 Strandvejen 12."',
    ),
    listCsv.split("\r\n").slice(-3).join(" | "),
  );
  await list.close();
  const pg = await page({ edits: [theirs] });
  const row = glasRow(pg);
  check(
    "on the project's page it isn't used: the line, the key figure and Hvor ender vi? are the Budgetark's own",
    (await text(budgetCell(row))) === "201.628" &&
      (await endCost(pg)).startsWith("Forventet omkostning 1.657.477,75 kr.") &&
      (await costBudgetKpi(pg)).includes("1.520.000,00 kr."),
    `${await text(budgetCell(row))} | ${await costBudgetKpi(pg)}`,
  );
  check(
    "and the key figure says why",
    (await costBudgetKpi(pg)).includes("Justeringer lavet for 036 Gammel Kongevej 1 bruges ikke: nummeret hører nu til et andet projekt"),
    await costBudgetKpi(pg),
  );
  const banner = pg.getByRole("region", { name: "Budgetarket er ændret siden disse justeringer" });
  check(
    "over the table, the edit, who it was made for, and that it isn't used until kept",
    (await text(banner)).includes(
      "14 Glas: justeringen blev lavet for 036 Gammel Kongevej 1, men nummeret hører nu til 036 Strandvejen 12. Den bruges ikke, før du beholder den for 036 Strandvejen 12.",
    ),
    await text(banner),
  );
  await pg.locator(".finances-head").getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "CSV-fil (.csv)" }).click();
  await pg.waitForFunction(() => window.__saved.length === 1);
  const csv = await pg.evaluate(() => window.__saved[0].content);
  check(
    "its export keeps the sheet's figures and says the edit isn't used, and why",
    csv.includes('"14";"Glas";"Altaner";201628;') &&
      csv.includes(
        '"14 Glas: justeringen blev lavet for 036 Gammel Kongevej 1, men nummeret hører nu til 036 Strandvejen 12. Den bruges ikke, før du beholder den for 036 Strandvejen 12."',
      ),
    csv
      .split("\r\n")
      .filter((l) => l.includes("Glas"))
      .join(" | "),
  );
  await banner.getByRole("button", { name: "Behold justering" }).click();
  await banner.waitFor({ state: "detached" });
  const kept = (await asked(pg, "budget_edit_set")).at(-1);
  check(
    "Behold justering keeps it for the project as it is named now, against the line's figure now",
    kept?.who.projectName === "Strandvejen 12" &&
      kept?.who.file === "036 - Strandvejen 12.xlsx" &&
      kept?.sheet === "201628" &&
      kept?.at === "2026-12-01T08:30:00Z",
    JSON.stringify(kept),
  );
  check(
    "then it is used, and keeps the time it was made",
    (await text(budgetCell(row))) === "Justeret i Omnie 250.000 Budgetark 201.628" &&
      (await endCost(pg)).startsWith("Forventet omkostning 1.672.430,80 kr.") &&
      (await text(row.locator(".edited-note"))).startsWith("Justeret 1. december 2026"),
    await text(row.locator(".edited-note")),
  );
  // Fortryd puts it back as it was: for the project it was made for, with the time it was made, and not used.
  await pg.locator(".edit-status:not(:empty)").getByRole("button", { name: "Fortryd" }).click();
  await pg.waitForFunction(() => window.__edits[0]?.projectName === "Gammel Kongevej 1");
  check(
    "Fortryd after Behold justering puts the edit back with the time it was made",
    (await pg.evaluate(() => window.__edits[0].at)) === "2026-12-01T08:30:00Z" && (await text(budgetCell(row))) === "201.628",
    await pg.evaluate(() => JSON.stringify(window.__edits[0])),
  );
  await pg.close();
}

// ── Another project's edit with no line to keep it on ──────────────────────────────────────────────────────────────
for (const [lang, region, said, keep] of [
  [
    "da",
    "Budgetarket er ændret siden disse justeringer",
    "99 Gammel linje: justeringen blev lavet for 036 Gammel Kongevej 1, men nummeret hører nu til 036 Strandvejen 12, og linjen findes ikke i dets Budgetark. Den bruges ikke.",
    "Behold justering",
  ],
  [
    "en",
    "The Budgetark has changed since these adjustments",
    "99 Gammel linje: the adjustment was made for 036 Gammel Kongevej 1, but the number now belongs to 036 Strandvejen 12, and the line isn't in its Budgetark. It isn't used.",
    "Keep adjustment",
  ],
]) {
  const theirs = { ...edit("Gammel linje", "99", "10000", "8000"), projectName: "Gammel Kongevej 1" };
  const pg = await page({ lang, edits: [theirs] });
  const banner = pg.getByRole("region", { name: region });
  const text1 = await text(banner);
  check(
    `(${lang}) another project's edit whose line is gone says so and why, and offers only to remove it`,
    text1.includes(said) && !/beholder|keep it/i.test(text1) && (await banner.getByRole("button", { name: keep }).count()) === 0,
    text1,
  );
  await pg
    .locator(".finances-head")
    .getByRole("button", { name: lang === "da" ? "Eksportér" : "Export" })
    .click();
  await pg.getByRole("menuitem", { name: lang === "da" ? "CSV-fil (.csv)" : "CSV file (.csv)" }).click();
  await pg.waitForFunction(() => window.__saved.length === 1);
  const csv = await pg.evaluate(() => window.__saved[0].content);
  // A CSV cell writes a straight apostrophe as ’ (lib/export.ts).
  check(
    `(${lang}) and its export says the same`,
    csv.includes(`"${said.replaceAll("'", "\u2019")}"`),
    csv
      .split("\r\n")
      .filter((l) => l.includes("99 Gammel"))
      .join(" | "),
  );
  await pg.close();
}

// ── Fortryd after Fjern justering ───────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page({ edits: [{ ...edit("Glas", "14", "250000", "201628", "Ekstra glas"), at: "2026-12-02T07:00:00Z" }] });
  await glasRow(pg).getByRole("button", { name: "Justér budgettet for 14 Glas" }).click();
  await pg.locator("form.edit-form").getByRole("button", { name: "Fjern justering" }).click();
  await pg.getByRole("alertdialog").getByRole("button", { name: "Fjern justering" }).click();
  await pg.waitForFunction(() => window.__edits.length === 0);
  await pg.locator(".edit-status:not(:empty)").getByRole("button", { name: "Fortryd" }).click();
  await pg.waitForFunction(() => window.__edits.length === 1);
  check(
    "Fortryd after Fjern justering puts the edit back with its note and the time it was made",
    (await text(glasRow(pg).locator(".edited-note"))) === "Justeret 2. december 2026 kl. 08.00 · Ekstra glas" &&
      (await pg.evaluate(() => window.__edits[0].at)) === "2026-12-02T07:00:00Z",
    await text(glasRow(pg).locator(".edited-note")),
  );
  await pg.close();
}

// ── Edits for projects not found now, in Indstillinger ─────────────────────────────────────────────────────────────
{
  const gone = (name, number, amount) => ({
    ...edit(name, number, amount, null),
    project: "031",
    projectName: "Gammel Kongevej 1",
    file: "031.xlsx",
  });
  const pg = await page({
    edits: [edit("Glas", "14", "250000", "201628"), gone("Glas", "14", "100000"), gone("Stål", "2", "5000")],
    project: null,
  });
  await pg
    .getByRole("button", { name: /^Indstillinger/ })
    .first()
    .click();
  const list = pg.getByRole("region", { name: "Justeringer for projekter, der ikke findes nu" });
  await list.waitFor();
  check(
    "Indstillinger lists the edits for projects not found now, with their lines",
    (await text(list)).includes("031 Gammel Kongevej 1 · 2 linjer: 14 Glas (100.000,00 kr.), 2 Stål (5.000,00 kr.)") &&
      (await text(list)).includes("Ikke i mappen nu, eller lagt til side, fordi en anden fil har samme nummer.") &&
      !(await text(list)).includes("Strandvejen"),
    await text(list),
  );
  await list.getByRole("button", { name: "Fjern justeringerne" }).click();
  const dialog = pg.getByRole("alertdialog");
  check(
    "removing them asks first",
    (await text(dialog)).includes("Justeringerne for 031 Gammel Kongevej 1 (2 linjer) fjernes fra denne computer. Intet Budgetark ændres."),
    await text(dialog),
  );
  await dialog.getByRole("button", { name: "Annullér" }).click();
  check("Annullér removes nothing", (await pg.evaluate(() => window.__edits.length)) === 3);
  await list.getByRole("button", { name: "Fjern justeringerne" }).click();
  await dialog.getByRole("button", { name: "Fjern justeringerne" }).click();
  await pg.waitForFunction(() => window.__edits.length === 1);
  check(
    "then they are gone, and it is said; the project found now keeps its edit",
    (await pg.evaluate(() => window.__edits[0].project)) === "036" &&
      (await text(pg.locator(".orphan-status"))) === "Justeringerne for 031 Gammel Kongevej 1 er fjernet.",
    await text(pg.locator(".orphan-status")),
  );
  await pg.close();
}

// ── Edits for a project whose Budgetark can't be read now aren't said to be gone ───────────────────────────────────
{
  const gone = { ...edit("Glas", "14", "100000", null), project: "031", projectName: "Gammel Kongevej 1", file: "031.xlsx" };
  for (const [problems, said] of [
    [[{ file: "031.xlsx", code: "unreadable" }], "031.xlsx kan ikke læses nu, så det vides ikke, om projektet er der."],
    [[{ file: "Andet.xlsx", code: "took-too-long" }], "Ikke alle Budgetark kan læses nu, så det vides ikke, om projektet er der."],
  ]) {
    const data = structuredClone(p);
    data.files.problems = problems;
    const pg = await page({ data, edits: [gone], project: null });
    await pg
      .getByRole("button", { name: /^Indstillinger/ })
      .first()
      .click();
    const list = pg.getByRole("region", { name: "Justeringer for projekter, der ikke findes nu" });
    await list.waitFor();
    check(
      `an edit whose project may be in a file that can't be read is said so, and not offered for removal (${problems[0].code})`,
      (await text(list)).includes(said) &&
        !(await text(list)).includes("Ikke i mappen nu") &&
        (await list.getByRole("button", { name: "Fjern justeringerne" }).count()) === 0,
      await text(list),
    );
    await pg.close();
  }
}

// ── A read that failed is tried again when the cost table opens ────────────────────────────────────────────────────
{
  const pg = await page({
    failOnce: { budget_edits: "budget-edits-unreadable" },
    edits: [edit("Glas", "14", "250000", "201628")],
    project: null,
  });
  // Said once its words have come: they are no part of the first screen.
  await pg.locator(".banner.warning", { hasText: "Budgetjusteringerne" }).waitFor();
  check(
    "the premise: the edits couldn't be read when the app opened",
    (await pg.locator(".banner.warning", { hasText: "Budgetjusteringerne" }).count()) === 1,
  );
  await pg.evaluate(() => {
    window.__mended = true;
  });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator("table.costs").waitFor();
  await glasRow(pg)
    .getByRole("button", { name: "Justér budgettet for 14 Glas" })
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  check(
    "after a failed read, opening the cost table reads the edits again: they show, and can be edited",
    (await text(budgetCell(glasRow(pg)))).includes("Justeret i Omnie") &&
      (await pg.locator(".banner.warning", { hasText: "Budgetjusteringerne" }).count()) === 0,
  );
  await pg.close();
}

console.log(results.join("\n"));
console.log(errors.length ? `FAIL  no page errors  (${errors.join(" | ")})` : "PASS  no page errors");
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) || errors.length ? 1 : 0);
