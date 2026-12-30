// Tillæg against invented data: every Budgetark's change orders in one place, what needs attention first, the totals,
// the filters, the way to a project, the export, both languages, the keyboard, and the layout from 900 to 1600px.
// Invented data only; nothing is sent anywhere (the fake backend answers only what the page reads).
import { launch, opened } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/[\u00a0\u202f]/g, " ").replace(/\s*[\n\t]\s*/g, " | ");
async function page(data, { width = 1280, lang = "da" } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, l]) => {
      localStorage.setItem("omnie.lang", l);
      window.__saved = [];
      window.__asked = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        save_workbook: (x) => {
          window.__saved.push(x);
          return x.name;
        },
        save_export: (x) => {
          window.__saved.push(x);
          return x.name;
        },
      };
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          window.__asked.push(cmd);
          return answers[cmd] ? answers[cmd](args) : null;
        },
        transformCallback: () => 0,
      };
    },
    [data, settings, ai, lang],
  );
  await pg.goto(process.argv[2]);
  await opened(pg);
  await pg.locator("h1").first().waitFor();
  return pg;
}
// The commands the page may send, each by its exact name: the reads the list and the shell make, and the two saves of an
// export the person chose. Anything else, a write above all, fails the read-only check.
const READS = new Set([
  "portfolio",
  "settings",
  "ai_settings",
  "phases",
  "closes",
  "commitments",
  "budget_edits",
  "crew",
  "economic_project",
  "update_check",
]);
const SAVES = new Set(["save_workbook", "save_export"]);
const readOnly = (asked) => asked.every((c) => READS.has(c) || SAVES.has(c));
const place = (pg, name = "Tillæg") => pg.locator(".places").getByRole("button", { name: new RegExp(`^${name}`) });
const rows = (pg) => pg.locator("table.change-order-table tbody tr").allInnerTexts();
// What the change orders shown come to: the table's last row, how many and their sum (its last cell, under the two states, is empty).
const totalRow = async (pg) =>
  flat(await pg.locator("table.change-order-table tfoot").innerText())
    .trim()
    .replace(/ \|$/, "");
// What is said under the figures of an exported workbook: the sheets with no change orders are named there, not on the page.
const exportNotes = async (pg, { action, item }) => {
  const before = await pg.evaluate(() => window.__saved.length);
  await pg.locator(".view-actions").getByRole("button", { name: action }).click();
  await pg.getByRole("menuitem", { name: item }).click();
  await pg.waitForFunction((n) => window.__saved.length > n, before);
  const book = await pg.evaluate(() => window.__saved.at(-1).book);
  return book.sheets[0].rows.filter((r) => r.look === "note").map((r) => r.cells[0].text);
};
const XLSX_DA = { action: "Eksportér", item: "Excel-projektmappe (.xlsx)" };

{
  const pg = await page(p);
  check(
    "the sidebar has Tillæg after Projekter's siblings, with ⌘5, and Datakilder moves to ⌘6",
    (await pg.locator(".places button").allInnerTexts()).map((s) => s.trim().split("\n")[0]).join(" | ") ===
      "Projekter | Tidslinje | Bemanding | Tillæg | Nøgletal | Fejl i Budgetark | Datakilder | Indstillinger" &&
      (await place(pg).getAttribute("aria-keyshortcuts")) === "Meta+5" &&
      (await place(pg, "Datakilder").getAttribute("aria-keyshortcuts")) === "Meta+6",
    (await pg.locator(".places button").allInnerTexts()).join(" | "),
  );
  await pg.keyboard.press("Meta+5");
  await pg.getByRole("heading", { name: "Tillæg", level: 1 }).waitFor();
  check("⌘5 goes there, and it is the current place", (await place(pg).getAttribute("aria-current")) === "page");
  const say = flat(await pg.locator(".change-orders-say").innerText());
  check("the page's one sentence: what waits for a signature, exact to the krone", say === "9.800 kr. uden underskrift", say);
  // The head says its title alone: how many there are, and what they come to, is the table's last row, and in how many projects
  // the Projekt filter's choices.
  const all = await totalRow(pg);
  check("the last row says how many, and what they come to", all === "6 tillæg | 59.601 | Ikke faktureret: 40.901", all);
  await pg.locator(".change-order-list").getByRole("button", { name: "Projekt", exact: true }).click();
  const inProjects = pg
    .getByRole("dialog")
    .filter({ hasText: "036 Strandvejen 12" })
    .or(pg.getByRole("listbox"))
    .or(pg.getByRole("menu"))
    .last();
  const projects = flat(await inProjects.innerText());
  check(
    "the Projekt filter names the 4 projects they are in, each with how many",
    projects === "036 Strandvejen 12 | 2 | 038 Østerbrogade 88 | 2 | 039 Amagerbrogade 140 | 1 | 041 Frederiksberg Allé 3, bagbygning | 1",
    projects,
  );
  await pg.keyboard.press("Escape");
  // As tiles: what each stage comes to, in short, and how many are in it.
  await pg.locator(".view-actions").getByRole("button", { name: "Vis som fliser" }).click();
  await pg.locator(".change-stages").waitFor();
  const stages = flat(await pg.locator(".change-stages").innerText());
  check(
    "as tiles, the totals: unsigned, not invoiced (what is left of them), and invoicing not known, in short",
    stages.includes("Uden underskrift | 9.800 kr. | 1") &&
      stages.includes("Ikke faktureret | 41 t kr. | 2") &&
      stages.includes("Faktureret ukendt | 19 t kr. | 1"),
    stages,
  );
  // As a sheet: the list rounds to whole kroner, and an amount is exact in the bar once its cell is chosen.
  await pg.locator(".view-actions").getByRole("button", { name: "Vis som ark" }).click();
  await pg.getByText("12.401", { exact: true }).first().click();
  const inBar = await pg
    .getByText("12.400,50", { exact: true })
    .waitFor({ timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  check("as a sheet, a chosen amount is said to the øre", inBar);
  await pg.locator(".view-actions").getByRole("button", { name: "Vis som liste" }).click();
  await pg.locator("table.change-order-table").waitFor();
  const list = (await rows(pg)).map(flat);
  const inCell = await pg.locator("table.change-order-table tbody th[scope=row]").evaluateAll((ths) => ths.map((th) => th.title));
  const signed = (await pg.locator("table.change-order-table tbody .change-signed").allInnerTexts()).map(flat);
  check(
    "what needs attention first: unsigned, then not invoiced, then not known, then the rest; each with its project, words, amount and status, its cell a tip on its words",
    list.length === 6 &&
      list[0] === "036 Strandvejen 12 | Aftaleseddel Nr. 02 Flytning af nedløb | 9.800 | Nej | Nej" &&
      list[1] === "038 Østerbrogade 88 | Tilvalg 1 Ekstra lysninger | 12.401 | Ikke markeret | – | Nej" &&
      inCell[0] === "celle B6" &&
      inCell[1] === "celle B5" &&
      inCell.every((c) => /^celle [A-Z]+\d+$/.test(c)) &&
      list[2].includes("Tillægsaftale nr. 2 Miljøsanering") &&
      list[2].includes("Delvis: 10.000,00 kr. af 38.500,00 kr.") &&
      list[3].includes("Ukendt: arket har intet i Indt. til dato for det") &&
      list[4].startsWith("036 Strandvejen 12 | Tillægsaftale nr. 1 Ekstra gelænder") &&
      list[5].includes("| −64.000 |") &&
      /\| Ikke markeret \| – \| Ja$/.test(list[5].trim()) &&
      // Never "Ja" for signed: the sheet marks only what isn't signed (the review of #56).
      signed.length === 6 &&
      signed[0].trim() === "Nej" &&
      signed.slice(1).every((s) => s.startsWith("Ikke markeret")),
    `${list.join(" // ")} // ${inCell.join(", ")} // ${signed.join(", ")}`,
  );
  // The audit of 2026-12-21 (sales 10): "Ingen dato i arket" on every row. The sheet has no date for a change order: no
  // row says one, and the page's ⓘ says so once (checked below).
  check(
    "no age is shown: no row and no column has a date",
    // "Indt. til dato" is what is invoiced to date, not an age.
    list.every((r) => !r.includes("Ingen dato")) && (await pg.locator("table.change-order-table th", { hasText: "Dato" }).count()) === 0,
    list.join(" // "),
  );
  const table = await pg.evaluate(() => {
    const t = document.querySelector("table.change-order-table");
    return {
      caption: t.querySelector("caption")?.textContent,
      cols: [...t.querySelectorAll("thead th[scope=col]")].map((th) => th.textContent),
      rowHeads: t.querySelectorAll("tbody th[scope=row]").length,
    };
  });
  check(
    "a real table: a caption, column heads and a row head for each change order",
    table.caption?.length > 0 && table.cols.join("|") === "Projekt|Tillæg|Beløb|Underskrevet|Faktureret" && table.rowHeads === 6,
    JSON.stringify(table),
  );
  const foot = flat(await pg.locator(".view-body > .finance-foot").innerText());
  check(
    "the files that couldn't be read are said under the list, and nothing of the sheets that simply have none (the export names them)",
    foot.trim() === "1 fil kunne ikke bruges. Se Datakilder.",
    foot,
  );
  // How the list is read, and that the sheet has no date for a change order, wait behind the page's ⓘ.
  const about = pg.getByRole("button", { name: "Forklaring Tillæg", exact: true });
  const aboutText = pg.locator(`[id="${await about.getAttribute("aria-controls")}"]`);
  const shut = !(await aboutText.isVisible());
  await about.click();
  const behind = flat(await aboutText.innerText());
  check(
    "that the sheet has no date for a change order is said behind the page's ⓘ, not in the footer",
    shut && behind.includes("Arket har ingen dato for et tillæg") && !foot.includes("Arket har ingen dato for et tillæg"),
    behind,
  );
  await about.click();
  // The filters.
  const tabs = flat(await pg.locator(".change-order-list .tabs").innerText());
  check("the filter tabs, each with its count", tabs === "Alle | 6 | Uden underskrift | 1 | Ikke faktureret | 2", tabs);
  await pg
    .locator(".change-order-list .tabs")
    .getByRole("button", { name: /^Uden underskrift/ })
    .click();
  const unsigned = (await rows(pg)).map(flat);
  check(
    "Uden underskrift: only the unsigned one",
    unsigned.length === 1 && unsigned[0].includes("Aftaleseddel Nr. 02 Flytning af nedløb") && unsigned[0].trim().endsWith("| Nej | Nej"),
    unsigned.join(" // "),
  );
  await pg
    .locator(".change-order-list .tabs")
    .getByRole("button", { name: /^Ikke faktureret/ })
    .click();
  const notInvoiced = (await rows(pg)).map(flat);
  check(
    "Ikke faktureret: the signed ones not invoiced in full",
    notInvoiced.length === 2 && notInvoiced[0].includes("Tilvalg 1") && notInvoiced[1].includes("Miljøsanering"),
    notInvoiced.join(" // "),
  );
  // 12.400,50 of the one, and 28.500 of the other, 10.000 of its 38.500 being invoiced: their amounts alone are 50.900,50.
  const left = flat(await pg.locator(".view-body").innerText());
  check(
    "…and what is left to invoice of them, 40.900,50 kr., at least to the krone",
    left.includes("40.900,50") || left.includes("40.901"),
    await totalRow(pg),
  );
  // The export, as shown.
  await pg.locator(".view-actions").getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "Excel-projektmappe (.xlsx)" }).click();
  await pg.getByText(/^Gemt som tillæg-\d{4}-\d{2}-\d{2}\.xlsx\.$/).waitFor();
  const book = await pg.evaluate(() => window.__saved[0].book);
  const sheet = book.sheets[0];
  const cells = (r) => r.cells.map((c) => c?.text ?? c?.amount ?? null);
  const header = cells(sheet.rows.find((r) => r.look === "header"));
  const body = sheet.rows.filter((r) => r.look === "plain" && r.cells.length > 0).map(cells);
  const said = sheet.rows.filter((r) => r.look === "note").map((r) => r.cells[0].text);
  check(
    "its xlsx export: the list as shown, exact amounts, that it is only some of them, and the sheets with none",
    sheet.name === "Tillæg" &&
      header.join("|") === "Nr.|Projekt|Tillæg|Celle|Beløb|Note|Underskrevet|Faktureret|Indt. til dato|Dato" &&
      body.length === 2 &&
      body[0][0] === "038" &&
      body[0][4] === "12400.5" &&
      body[1][8] === "10000" &&
      said.some((n) => n.startsWith("Kun de viste projekter: 2 af 6 (Ikke faktureret)")) &&
      // The sheets with none are said in words, never as 0; a project without a Budgetark isn't one of them.
      said.some((n) => n === "2 projekter har ingen tillæg i Budgetarket: 044 Nørre Allé 7, 045 Vesterbrogade 21."),
    JSON.stringify({ header, body, said }),
  );
  await pg.locator(".view-actions").getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "CSV-fil (.csv)" }).click();
  await pg.getByText(/^Gemt som tillæg-\d{4}-\d{2}-\d{2}\.csv\.$/).waitFor();
  const csv = await pg.evaluate(() => window.__saved.at(-1).content ?? "");
  check(
    "its CSV export: the same, in the language's style",
    csv.includes('"038";"Østerbrogade 88";"Tilvalg 1 Ekstra lysninger";"B5";12400,5;') && csv.includes('"Ingen dato i arket"'),
    csv.slice(0, 300),
  );
  // The keyboard: the filter tabs, then a project, which opens its page; the way back says Tillæg.
  await pg.locator(".change-order-list .tabs").getByRole("button", { name: /^Alle/ }).click();
  await pg
    .locator("table.change-order-table")
    .getByRole("button", { name: /Strandvejen 12/ })
    .first()
    .focus();
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: /Strandvejen 12/, level: 1 }).waitFor();
  const crumb = await pg.locator(".crumbs .crumb").innerText();
  check(
    "a project opens its page from the keyboard, and the way back says Tillæg",
    crumb === "Tillæg" && (await place(pg).getAttribute("aria-current")) === "page",
    crumb,
  );
  await pg.locator(".crumbs .crumb").click();
  await pg.getByRole("heading", { name: "Tillæg", level: 1 }).waitFor();
  // Nothing is written or sent: the page asked only for what the list reads, and to save the person's own exports.
  const asked = [...new Set(await pg.evaluate(() => window.__asked))].sort();
  check("read-only: nothing asked of the backend but the list's reads and the saves the person chose", readOnly(asked), asked.join(", "));
  // The check itself refuses a write, whatever its name begins with (the review of #56).
  check(
    "the read-only check refuses every write",
    [
      "closes_save",
      "closes_key_create",
      "commitments_save",
      "crew_save",
      "budget_edit_set",
      "budget_edit_remove",
      "phase_set",
      "phase_remove",
    ].every((c) => !readOnly([c])),
  );
  await pg.close();
}
{
  // English.
  const pg = await page(p, { lang: "en" });
  await place(pg, "Change orders").click();
  await pg.getByRole("heading", { name: "Change orders", level: 1 }).waitFor();
  const say = flat(await pg.locator(".change-orders-say").innerText());
  const first = flat((await rows(pg))[0] ?? "").trim();
  const second = flat((await rows(pg))[1] ?? "").trim();
  const total = await totalRow(pg);
  const notes = await exportNotes(pg, { action: "Export", item: "Excel workbook (.xlsx)" });
  check(
    "in English too",
    say === "DKK 9,800 unsigned" &&
      total === "6 change orders | 59,601 | Not invoiced: 40,901" &&
      second.endsWith("| 12,401 | Not marked | – | No") &&
      first.endsWith("| 9,800 | No | No") &&
      notes.includes("2 projects have no change orders in their Budgetark: 044 Nørre Allé 7, 045 Vesterbrogade 21."),
    `${say} // ${total} // ${first} // ${second} // ${notes.join(" / ")}`,
  );
  await pg.close();
}
{
  // A sheet whose amount can't be read, one with more than its Plan carries, one with a row the import didn't read, and
  // one read before change orders were carried: said in words, the totals unknown rather than short.
  const v = structuredClone(p);
  const by = (n) => v.projects.find((r) => r.number === n).plan;
  by("036").changeOrders.items[1].amount = { state: "error" };
  by("038").changeOrders.more = 2;
  by("039").changeOrders.rowsUnread = true;
  delete by("044").changeOrders;
  const pg = await page(v);
  await place(pg).click();
  await pg.getByRole("heading", { name: "Tillæg", level: 1 }).waitFor();
  const first = flat((await rows(pg))[0] ?? "");
  check(
    "an amount that can't be read says why, never 0",
    first.includes("| Cellen i arket er ikke et tal |") && !/\| 0(,00)?( kr\.)? \|/.test(first),
    first,
  );
  const total = await totalRow(pg);
  const say = flat(await pg.locator(".change-orders-say").innerText());
  check(
    "a total that can't be whole is unknown, with why in words, and the sentence says how many alone",
    total === "6 tillæg | Et ark kan have flere tillæg, end listen viser. Se noterne under listen | –" && say === "1 uden underskrift",
    `${total} // ${say}`,
  );
  const foot = flat(await pg.locator(".view-body > .finance-foot").innerText());
  check(
    "each sheet that can't be listed in full says so",
    foot.includes("038 Østerbrogade 88: 2 tillæg mere i arket vises ikke og er ikke talt med.") &&
      foot.includes("039 Amagerbrogade 140: en linje under Indtægter kan ikke læses, så et tillæg kan mangle.") &&
      foot.includes("1 Budgetark er læst, før tillæg blev talt med, så dets kendes ikke. Hent nyeste."),
    foot,
  );
  const notes = await exportNotes(pg, XLSX_DA);
  check(
    "…and in the export too, where the one that was read in full and has none is named",
    notes.includes("1 projekt har ingen tillæg i Budgetarket: 045 Vesterbrogade 21.") &&
      notes.includes("038 Østerbrogade 88: 2 tillæg mere i arket vises ikke og er ikke talt med."),
    notes.join(" / "),
  );
  await pg.close();
}
{
  // No change orders anywhere: said, never a list of zeros.
  const v = structuredClone(p);
  for (const r of v.projects) if (r.plan) r.plan.changeOrders = { items: [], more: 0, rowsUnread: false, reconciliation: "reconciled" };
  const pg = await page(v);
  await place(pg).click();
  await pg.getByRole("heading", { name: "Tillæg", level: 1 }).waitFor();
  const body = flat(await pg.locator(".view-body").innerText());
  check(
    "no change orders at all: said in words, no totals and no table",
    body.includes("Ingen tillæg i Budgetarkene.") &&
      (await pg.locator(".change-orders-say, .change-stages").count()) === 0 &&
      (await pg.locator("table").count()) === 0,
    body,
  );
  await pg.close();
}
{
  // The review of #56: a file that couldn't be read, a sheet whose lines don't add up, and an amount of 0.
  const v = structuredClone(p);
  v.files = { read: 6, problems: [...p.files.problems, { file: "Låst kalkule.xlsx", code: "unreadable" }] };
  const by = (n) => v.projects.find((r) => r.number === n).plan;
  by("041").changeOrders.reconciliation = "mismatch";
  by("039").changeOrders.reconciliation = "total-blank";
  by("038").changeOrders.items[0].amount = { state: "amount", amount: "0" };
  const pg = await page(v);
  await place(pg).click();
  await pg.getByRole("heading", { name: "Tillæg", level: 1 }).waitFor();
  const total = await totalRow(pg);
  check(
    "a file that couldn't be read leaves the total unknown, said in words",
    total === "6 tillæg | Et Budgetark kunne ikke læses, så dets tillæg mangler. Se Datakilder | –",
    total,
  );
  const foot = flat(await pg.locator(".view-body > .finance-foot").innerText());
  check(
    "a sheet whose lines don't add up to Indtægter i alt is said, and one that can't be reconciled with it",
    foot.includes("041 Frederiksberg Allé 3, bagbygning: linjerne under Indtægter giver ikke arkets Indtægter i alt") &&
      foot.includes("039 Amagerbrogade 140: Arket kan ikke afstemmes: Indtægter i alt er tom"),
    foot,
  );
  const zero = flat((await rows(pg)).find((r) => r.includes("Tilvalg 1 Ekstra lysninger")) ?? "");
  check(
    "an amount of 0 is nothing to invoice, and not among what isn't invoiced",
    zero.trim().endsWith("| 0 | Ikke markeret | – | Intet at fakturere"),
    zero,
  );
  const tabs = flat(await pg.locator(".change-order-list .tabs").innerText());
  check("so Ikke faktureret counts one", tabs.includes("Ikke faktureret | 1"), tabs);
  await pg.close();
}
{
  // None listed, but a sheet not read in full: the page never says there are none (the review of #56).
  const v = structuredClone(p);
  for (const r of v.projects) if (r.plan) r.plan.changeOrders = { items: [], more: 0, rowsUnread: false, reconciliation: "reconciled" };
  v.projects.find((r) => r.number === "039").plan.changeOrders.rowsUnread = true;
  const pg = await page(v);
  await place(pg).click();
  await pg.getByRole("heading", { name: "Tillæg", level: 1 }).waitFor();
  const body = flat(await pg.locator(".view-body").innerText());
  check(
    "none listed with a sheet not read in full: says it of the sheets read in full only, and the notes say which",
    !body.includes("Ingen tillæg i Budgetarkene.") &&
      body.includes("Ingen tillæg i de Budgetark, der kunne læses helt.") &&
      body.includes("039 Amagerbrogade 140: en linje under Indtægter kan ikke læses"),
    body,
  );
  await pg.close();
}
{
  // The layout: every width from 900 to 1600px, 10px apart, both languages: nothing leaves its cell, and the table fits
  // its panel. Long words and large amounts.
  const v = structuredClone(p);
  const long = v.projects.find((r) => r.number === "038").plan.changeOrders.items[0];
  long.label = `Tilvalg 1 ${"Ekstralysningerogfacadeændringer ".repeat(4)}`;
  long.amount = { state: "amount", amount: "999999999999.99" };
  let bad = 0;
  let checked = 0;
  const where = [];
  for (const lang of ["da", "en"]) {
    const pg = await page(v, { width: 900, lang });
    await place(pg, lang === "da" ? "Tillæg" : "Change orders").click();
    await pg.locator("table.change-order-table").waitFor();
    for (let width = 900; width <= 1600; width += 10) {
      await pg.setViewportSize({ width, height: 900 });
      const out = await pg.evaluate(() => {
        const found = [];
        const panel = document.querySelector(".change-order-list").getBoundingClientRect();
        const table = document.querySelector("table.change-order-table").getBoundingClientRect();
        if (table.right > panel.right + 1) found.push(`table ${Math.round(table.right - panel.right)}px past its panel`);
        // The change order's own words keep room to be read: never squeezed to a few letters a line.
        const words = document.querySelector("table.change-order-table th.change-head").getBoundingClientRect().width;
        if (words < 160) found.push(`the change order's column is ${Math.round(words)}px`);
        for (const cell of document.querySelectorAll("table.change-order-table td, table.change-order-table th")) {
          const box = cell.getBoundingClientRect();
          const style = getComputedStyle(cell);
          const left = box.left + Number.parseFloat(style.paddingLeft) - 1;
          const right = box.right - Number.parseFloat(style.paddingRight) + 1;
          for (const el of cell.querySelectorAll("*")) {
            const b = el.getBoundingClientRect();
            // A row's tick stands in the cell's own margin, left of its words: whole within the cell, and never over them.
            if (el.matches("input.pick-box")) {
              const words = cell.querySelector("button")?.getBoundingClientRect();
              if (b.width > 0 && (b.left < box.left || !words || b.right > words.left)) found.push("a tick over its row's words");
              continue;
            }
            if (b.width > 0 && (b.right > right || b.left < left)) found.push(`${el.tagName} ${el.className} past its cell`);
          }
        }
        return found;
      });
      checked++;
      if (out.length > 0) {
        bad++;
        where.push(`${lang} ${width}: ${out.slice(0, 2).join(", ")}`);
      }
    }
    await pg.close();
  }
  check(
    `the layout holds at ${checked} widths, both languages`,
    bad === 0,
    `${bad} widths: ${where.slice(0, 4).join(" // ")} … ${where.slice(-2).join(" // ")}`,
  );
}
await browser.close();
check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
for (const r of results) console.log(r);
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
