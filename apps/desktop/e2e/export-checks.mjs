// The export buttons against a fake backend that keeps what would be saved. Invented data only.
import { launch, NOW, OUT } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
async function page(save = "ok") {
  const pg = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  const errors = [];
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, mode]) => {
      window.__saved = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        save_workbook: (args) => {
          window.__saved.push({ ...args, kind: "xlsx" });
          if (mode === "fail") return Promise.reject("export-not-saved");
          if (mode === "cancel") return null;
          return args.name;
        },
        save_export: (args) => {
          window.__saved.push(args);
          if (mode === "fail") return Promise.reject("export-not-saved");
          if (mode === "cancel") return null;
          return args.name;
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [p, settings, ai, save],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor();
  return { pg, errors, saved: () => pg.evaluate(() => window.__saved) };
}
// Opens the export menu under `scope` and picks a kind.
async function exportAs(pg, kind, scope = pg, name = "Eksportér") {
  await scope.getByRole("button", { name }).click();
  await pg.getByRole("menuitem", { name: kind }).click();
}
{
  const { pg, errors, saved } = await page();
  await exportAs(pg, "CSV-fil (.csv)");
  await pg.getByText(/^Gemt som projekter-\d{4}-\d{2}-\d{2}\.csv\.$/).waitFor();
  const [first] = await saved();
  const lines = first.content.split("\r\n").filter((l) => l !== "");
  check("the list exports every project shown, with a header", lines.length === 1 + p.projects.length, `${lines.length} lines`);
  check(
    "in Danish: semicolons and decimal commas",
    lines[0].startsWith('"Nr.";"Projekt";"Status";"Solgt";') && first.content.includes("1610450,5"),
  );
  check("a plain file name is suggested", /^projekter-\d{4}-\d{2}-\d{2}\.csv$/.test(first.name), first.name);
  // The filter applies.
  await pg.getByRole("button", { name: /^Over budget/ }).click();
  await exportAs(pg, "CSV-fil (.csv)");
  await pg.waitForTimeout(300);
  const second = (await saved())[1];
  const secondLines = second.content.split("\r\n").filter((l) => l !== "");
  check("with a filter on, only the projects shown", secondLines.length === 1 + 2 + 1, second.content.split("\r\n")[1]);
  check("and the file says so", secondLines.at(-1) === '"Kun de viste projekter: 2 af 7 (Over budget)."', secondLines.at(-1));
  // A project's finances.
  await pg
    .getByRole("button", { name: "Alle" })
    .click()
    .catch(() => {});
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  await exportAs(pg, "CSV-fil (.csv)", pg.locator(".finances-head"));
  await pg.waitForTimeout(300);
  const third = (await saved())[2];
  check(
    "a project's finances export holds its cost lines and months",
    third.content.includes("Omkostninger efter type") &&
      third.content.includes("Måned for måned") &&
      /^økonomi-036-Strandvejen-12-\d{4}-\d{2}-\d{2}\.csv$/.test(third.name),
    third.name,
  );
  check("no page errors", errors.length === 0, errors.join(" | "));
  await pg.close();
}
{
  const { pg } = await page("fail");
  await exportAs(pg, "Excel-projektmappe (.xlsx)");
  await pg.getByText("Eksporten kunne ikke gemmes", { exact: false }).waitFor();
  check("a failed save says why, in words", (await pg.locator(".export-said.neg").count()) === 1);
  check("and the button works again", await pg.getByRole("button", { name: "Eksportér" }).isEnabled());
  await pg.close();
}
{
  const { pg } = await page("cancel");
  await exportAs(pg, "Excel-projektmappe (.xlsx)");
  await pg.waitForTimeout(300);
  check("a cancelled save says nothing", (await pg.locator(".export-said").innerText()) === "");
  await pg.close();
}
{
  const { pg, saved } = await page();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await pg.getByRole("heading", { name: "Projects" }).waitFor();
  await exportAs(pg, "CSV file (.csv)", pg, "Export");
  await pg.getByText(/^Saved as /).waitFor();
  const [first] = await saved();
  check(
    "in English: commas and decimal points, English headers",
    first.content.startsWith('"No.","Project","Status","Sold",') && first.content.includes("1610450.5") && /^projects-/.test(first.name),
    first.content.split("\r\n")[0],
  );
  await pg.close();
}
{
  // The Excel workbook: the list on one sheet, a project's finances on two, as the page shows them.
  const { pg, errors, saved } = await page();
  await exportAs(pg, "Excel-projektmappe (.xlsx)");
  await pg.getByText(/^Gemt som projekter-\d{4}-\d{2}-\d{2}\.xlsx\.$/).waitFor();
  const [list] = await saved();
  const sheet = list.book?.sheets?.[0];
  check(
    "Excel: the list is one sheet, its name first, its heads and the number and name kept in view",
    list.kind === "xlsx" &&
      list.book.sheets.length === 1 &&
      sheet.name === "Projekter" &&
      sheet.rows[0].look === "title" &&
      sheet.rows[0].cells[0].text === "Projekter" &&
      sheet.freezeRows === 3 &&
      sheet.freezeColumns === 2,
    `${list.name} ${sheet?.name} ${sheet?.freezeRows}/${sheet?.freezeColumns}`,
  );
  check(
    "Excel: every project shown, amounts as amounts, and the total under them",
    sheet.rows.length === 4 + p.projects.length &&
      sheet.rows.at(-1).look === "strong" &&
      JSON.stringify(sheet.rows).includes('{"kind":"amount","amount":"1610450.5"}'),
    `${sheet.rows.length} rows`,
  );
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  await exportAs(pg, "Excel-projektmappe (.xlsx)", pg.locator(".finances-head"));
  await pg.waitForTimeout(300);
  const fin = (await saved())[1];
  check(
    "Excel: a project's costs and months on a sheet each",
    fin.book.sheets.map((s) => s.name).join("|") === "Omkostninger efter type|Måned for måned" &&
      /^økonomi-036-Strandvejen-12-\d{4}-\d{2}-\d{2}\.xlsx$/.test(fin.name),
    fin.name,
  );
  const { writeFileSync } = await import("node:fs");
  writeFileSync(`${OUT}/list.json`, JSON.stringify(list.book));
  writeFileSync(`${OUT}/finances.json`, JSON.stringify(fin.book));
  check("Excel: no page errors", errors.length === 0, errors.join(" | "));
  await pg.close();
}
{
  // The menu from the keyboard: it opens on its first item, the arrows move, Escape closes it and returns, and so
  // does a press elsewhere.
  const { pg, saved } = await page();
  const button = pg.getByRole("button", { name: "Eksportér" });
  check(
    "the button says it opens a menu, closed",
    (await button.getAttribute("aria-haspopup")) === "menu" && (await button.getAttribute("aria-expanded")) === "false",
  );
  await button.focus();
  await pg.keyboard.press("Enter");
  const focused = () => pg.evaluate(() => document.activeElement?.textContent ?? "");
  const items = await pg.getByRole("menuitem").allInnerTexts();
  check(
    "Excel first, then CSV, the focus on Excel",
    items.join("|") === "Excel-projektmappe (.xlsx)|CSV-fil (.csv)" &&
      (await focused()) === "Excel-projektmappe (.xlsx)" &&
      (await button.getAttribute("aria-expanded")) === "true",
    `${items.join("|")} / ${await focused()}`,
  );
  await pg.keyboard.press("ArrowDown");
  const second = await focused();
  await pg.keyboard.press("ArrowDown");
  const wrapped = await focused();
  await pg.keyboard.press("End");
  const end = await focused();
  check(
    "the arrows move and wrap; End goes last",
    second === "CSV-fil (.csv)" && wrapped === "Excel-projektmappe (.xlsx)" && end === "CSV-fil (.csv)",
    `${second} / ${wrapped} / ${end}`,
  );
  await pg.keyboard.press("Escape");
  check(
    "Escape closes it and returns to the button",
    (await pg.getByRole("menu").count()) === 0 && (await focused()).includes("Eksportér"),
  );
  await pg.keyboard.press("ArrowDown");
  check("ArrowDown on the button opens it", (await pg.getByRole("menu").count()) === 1);
  await pg.keyboard.press("Escape");
  await pg.keyboard.press("ArrowUp");
  check("ArrowUp opens it on the last item", (await focused()) === "CSV-fil (.csv)", await focused());
  await pg.keyboard.press("Escape");
  await pg.keyboard.press("ArrowDown");
  await pg.mouse.click(20, 800);
  check("a press elsewhere closes it", (await pg.getByRole("menu").count()) === 0);
  await button.click();
  await pg.keyboard.press("ArrowDown");
  await pg.keyboard.press("Enter");
  await pg.getByText(/^Gemt som projekter-.*\.csv\.$/).waitFor();
  check("Enter on an item saves that kind", (await saved()).length === 1 && (await saved())[0].name.endsWith(".csv"));
  check("after the choice, the focus is back on the button", (await focused()).includes("Eksportér"), await focused());
  await pg.close();
}
{
  // The timeline as shown, and the months added up: "Kun i gang" applies to both.
  const { pg, errors, saved } = await page();
  await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await pg.getByRole("heading", { name: "Alle projekter, måned for måned" }).waitFor();
  await exportAs(pg, "Excel-projektmappe (.xlsx)", pg.locator(".view-actions"));
  await pg.getByText(/^Gemt som tidslinje-\d{4}-\d{2}-\d{2}\.xlsx\.$/).waitFor();
  const [all] = await saved();
  const names = all.book.sheets.map((s) => s.name).join("|");
  const lane = all.book.sheets[0].rows;
  check(
    "timeline: two sheets, the projects and the months added up",
    names === "Tidslinje|Alle projekter, måned for måned" && /^tidslinje-/.test(all.name),
    names,
  );
  check(
    "timeline: a row per project shown, counts as numbers",
    lane.length >= 3 + 5 && lane[3].cells[5]?.kind === "count" && lane[3].cells[6]?.kind === "count",
    `${lane.length} rows; ${JSON.stringify(lane[3].cells.slice(3, 9))}`,
  );
  const said = JSON.stringify(all.book.sheets[0].rows.slice(8)) + JSON.stringify(all.book.sheets[1].rows.slice(-3));
  check(
    "timeline: what isn't on it is said, and what the sum is",
    said.includes("1 Budgetark har måneder uden årstal") && said.includes("Budgetarkene for 5 projekter på tidslinjen"),
    said.slice(0, 200),
  );
  await pg.getByRole("button", { name: /Kun i gang/ }).click();
  await exportAs(pg, "CSV-fil (.csv)", pg.locator(".view-actions"));
  await pg.getByText(/^Gemt som tidslinje-.*\.csv\.$/).waitFor();
  const csv = (await saved())[1].content;
  const lines = csv.split("\r\n");
  // The rows, then the notes, then a blank line before the sum: a row has ten cells, a note one.
  const rowsShown = lines.slice(1, lines.indexOf("")).filter((l) => l.split(";").length === 10).length;
  check(
    "timeline: under way only, the CSV has the projects shown and their sum",
    rowsShown === 4 && csv.includes("Budgetarkene for 4 projekter på tidslinjen") && csv.includes('"Ja"'),
    `${rowsShown} rows`,
  );
  const month = new Intl.DateTimeFormat("da-DK", { month: "long", year: "numeric", timeZone: "Europe/Copenhagen" }).format(NOW);
  check(
    "timeline: the filter and the month are said",
    csv.includes(`"Kun projekterne i gang i ${month}."`) && csv.includes(`"I gang i ${month}"`),
    month,
  );
  check("timeline: no page errors", errors.length === 0, errors.join(" | "));
  await pg.close();
}
{
  // Nothing under way (every project closed): the file says so, as the page does, rather than an empty table.
  const closed = structuredClone(p);
  for (const r of closed.projects) r.status = "closed";
  const pg = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  await pg.addInitScript(
    ([pf, s, a]) => {
      window.__saved = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        save_export: (x) => {
          window.__saved.push(x);
          return x.name;
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [closed, settings, ai],
  );
  await pg.goto(process.argv[2]);
  await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await pg.getByRole("button", { name: /Kun i gang/ }).click();
  await pg.getByText("Intet projekt er i gang denne måned.").waitFor();
  await exportAs(pg, "CSV-fil (.csv)", pg.locator(".view-actions"));
  await pg.getByText(/^Gemt som/).waitFor();
  const csv = await pg.evaluate(() => window.__saved[0].content);
  check(
    "timeline: with nothing under way, the file says so",
    csv.split("\r\n")[1] === '"Intet projekt er i gang denne måned."',
    csv.split("\r\n").slice(0, 3).join(" / "),
  );
  await pg.close();
}
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
