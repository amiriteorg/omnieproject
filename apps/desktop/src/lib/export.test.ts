import { type DesktopUi, desktopUi, fill } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import bookCase from "./book-case.json";
import {
  amountCell,
  changeOrderRecordsReport,
  exportName,
  financesCsv,
  financesReport,
  onlySome,
  paymentPlanReport,
  paymentPlansReport,
  portfolioCsv,
  portfolioReport,
  reportBook,
  reportCsv,
  stadesReport,
  stamp,
  styleFor,
  textCell,
  timelineReport,
  toCsv,
  toFixReport,
} from "./export.ts";
import type { Figure, Finances, ProjectRow, SheetValue } from "./ipc.ts";
import type { EconomicInvoiced } from "./payment-plan.ts";
import type { TimelineRow } from "./timeline.ts";

const da = styleFor("da");
const en = styleFor("en");

/** Reads CSV text as real parsers do (Python's csv, Excel): a quote opens a field only as its first character,
 * anywhere else it is an ordinary character; after a closing quote, what follows up to the separator is kept;
 * a line break outside quotes ends a record. Returns the records. */
function read(text: string, separator: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  let start = true;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (start && c === '"') {
      quoted = true;
      start = false;
    } else if (c === separator) {
      record.push(cell);
      cell = "";
      start = true;
    } else if (c === "\r" || c === "\n") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      record.push(cell);
      records.push(record);
      record = [];
      cell = "";
      start = true;
    } else {
      cell += c;
      start = false;
    }
  }
  if (cell !== "" || record.length > 0) {
    record.push(cell);
    records.push(record);
  }
  return records;
}

/** The records with something in them: a blank line between two tables is no record. */
const filled = (records: string[][]) => records.filter((r) => r.some((cell) => cell.replace(/^\uFEFF/, "") !== ""));

// A cell a spreadsheet would evaluate: a formula sign first (after spaces), unless it is a plain number.
const FORMULA = /^[\s​-‍⁠﻿᠎]*[=+\-@＝＋－＠﹢﹣﹦⁼₌−]/u;
const NUMBER = /^-?\d+([.,]\d+)?$/;
const evaluated = (cell: string) => FORMULA.test(cell) && !NUMBER.test(cell.trim());

describe("textCell", () => {
  // A name a spreadsheet would run as a formula stays text (the plan's "formula injection on export").
  it.each([
    ['=HYPERLINK("http://x")', "'=HYPERLINK(”http://x”)"],
    ["+45 1234", "'+45 1234"],
    ["-2+3", "'-2+3"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["\t=Tab", " '=Tab"],
    ["  =1+1", "  '=1+1"],
    ["\uFF1D1+1", "'=1+1"],
    ["\uFE66 1", "'= 1"],
    ["x\uFF0C=1", "x,'=1"],
    ["Hus,=1+1,x", "Hus,'=1+1,x"],
    ["Hus; @SUM(A1)", "Hus; '@SUM(A1)"],
    ["\u200B=1", "'=1"],
    ["x,\u201D=1", "x,\u201D'=1"],
  ])("keeps %j as text", (text, expected) => {
    expect(read(textCell(text), ";")[0]).toEqual([expected]);
  });

  it("is always one quoted cell, with no quote inside it and no separator, space or line break at its end", () => {
    expect(textCell("Strandvejen 12")).toBe('"Strandvejen 12"');
    expect(textCell('Sagt "nej"')).toBe('"Sagt ”nej”"');
    expect(textCell("Peter's hus")).toBe('"Peter’s hus"');
    expect(textCell("a\\")).toBe('"a"');
    expect(textCell("Frederiksberg Allé 3, bagbygning")).toBe('"Frederiksberg Allé 3, bagbygning"');
    expect(textCell("foo, ;")).toBe('"foo"');
    expect(textCell("To\nlinjer\r\n\tog\u0000\u001e\u0085 mere")).toBe('"To linjer og mere"');
    expect(textCell("")).toBe('""');
  });

  it("writes exact amounts as the language reads numbers, with no thousands separator", () => {
    expect(amountCell("1610450.5", da)).toBe("1610450,5");
    expect(amountCell("-90450.5", da)).toBe("-90450,5");
    expect(amountCell("1610450.5", en)).toBe("1610450.5");
    expect(amountCell("12345678901234567.12", da)).toBe("12345678901234567,12");
    // Anything that isn't a plain decimal is text, and guarded.
    expect(amountCell("=1+1", da)).toBe('"\'=1+1"');
  });

  it("ends lines as spreadsheets expect", () => {
    expect(toCsv([["a", "b"], ["c"]], da)).toBe("a;b\r\nc\r\n");
  });

  it("dates a file and a figure the same way in both languages, in Copenhagen", () => {
    expect(stamp("2026-12-07T06:21:18Z")).toBe("2026-12-07 07:21");
    expect(exportName(["projekter", "Strandvejen 12/Ø"], new Date("2026-12-07T23:30:00Z"))).toBe(
      "projekter-Strandvejen-12-Ø-2026-12-08.csv",
    );
    expect(exportName(["../../"], new Date("2026-12-07T10:00:00Z"))).toBe("omnie-2026-12-07.csv");
    expect(exportName(["projekter"], new Date("2026-12-07T10:00:00Z"), "xlsx")).toBe("projekter-2026-12-07.xlsx");
    // Hangul fillers are letters to \p{L} but show as nothing, and the Rust side refuses a name holding one: they
    // go, so such a project still exports (the review of #33).
    expect(exportName(["a\u3164b\uFFA0c\u115Fd\u1160e"], new Date("2026-12-07T10:00:00Z"))).toBe("abcde-2026-12-07.csv");
  });
});

const known = (amount: string, source: "budgetark" | "economic" | "calculated"): Figure => ({ state: "known", amount, source });
const missing: Figure = { state: "missing", reason: "not-read" };

function row(overrides: Partial<ProjectRow>): ProjectRow {
  return {
    key: "plan:036",
    number: "036",
    name: "Strandvejen 12",
    plan: null,
    economic: null,
    revenue: known("1840000", "budgetark"),
    costBudget: known("1520000", "budgetark"),
    costToDate: known("1610450.5", "economic"),
    invoiced: known("1200000", "economic"),
    leftToInvoice: known("640000", "calculated"),
    budgetLeft: known("-90450.5", "calculated"),
    status: "over-budget",
    ...overrides,
  } as ProjectRow;
}

const a = (x: string): SheetValue => ({ state: "amount", amount: x });
const blank: SheetValue = { state: "blank" };
const finances: Finances = {
  groups: [
    {
      kind: "sheet",
      label: "Altaner",
      total: { budget: a("300"), toDate: { state: "error" }, left: { state: "error" } },
      lines: [
        { number: "1", name: "Beton", labour: false, figures: { budget: a("100"), toDate: { state: "error" }, left: { state: "error" } } },
        { number: "2", name: "Stål", labour: false, figures: { budget: a("200"), toDate: a("50.5"), left: a("149.5") } },
      ],
    },
  ],
  total: { budget: a("300"), toDate: { state: "error" }, left: { state: "error" } },
  moreLines: 0,
  beforeStart: { cost: a("10"), revenue: blank },
  months: [
    { month: "2026-11", label: "November", figures: { cost: a("40.5"), revenue: blank }, running: { cost: a("50.5"), revenue: blank } },
    { month: "2027-01", label: "Januar", figures: { cost: blank, revenue: blank }, running: { cost: a("50.5"), revenue: blank } },
  ],
  moreMonths: 0,
  leftOut: false,
  monthProblem: false,
  unlabelledFigures: false,
};

// A project on the timeline: March 2026 to February 2027, figures in 9 of its 12 months, the last in November.
function lane(overrides: Partial<TimelineRow>): TimelineRow {
  const march = 2026 * 12 + 2;
  return {
    row: row({}),
    from: march,
    to: march + 11,
    recorded: new Set(Array.from({ length: 9 }, (_, i) => march + i)),
    lastRecorded: march + 8,
    columns: 12,
    moreMonths: 0,
    ...overrides,
  };
}

// Names that got past earlier attempts (the reviews of #29), and others like them.
const HOSTILE = [
  "Hus,=1+1,x",
  "Hus;=1+1;x",
  "Hus,@SUM(A1),x",
  'Hus;=HYPERLINK("x");y',
  "Hus\t=1+1\tx",
  "x\n=1+1,",
  "Hus, ＝1",
  'x,"=1+2,',
  'x;"=1+2;',
  "x,\"=cmd|' /C calc'!A0,",
  'x, "=1+2,',
  "foo,",
  "foo;",
  "=1+2'",
  "'=1+2",
  "x\u001e=1+2",
  "x\u0000=1+2",
  'x,""=1+2',
  "x,​=1+2",
  "x,﹦ 1",
  "﻿=1+2",
  "q;'a';'a';'a';'a';'a';'a';'a';'a';'a';'a';'=1+1';'b'",
  "x\u037E=1+1",
  "x\uFF0C=1+1",
  "x\uFF1B=1+1",
  "x,\u201D=1",
  "x,\uFE6B1",
  "x,\u2A75 1",
  "a\\",
];

// A file made in one language may be opened with the other's separator, or with tab: every record stays one
// record, and no cell any reader produces starts a formula.
describe("a file read with any separator", () => {
  it.each([["da"], ["en"]] as const)("%s: no hostile name gets a formula through, nor merges records", (lang) => {
    const t = desktopUi(lang);
    for (const name of HOSTILE) {
      const hostileGroups = [
        { ...finances.groups[0], label: name, lines: [{ number: name, name, labour: false, figures: finances.total }] },
      ];
      const files = [
        portfolioCsv(t, lang, [row({ name }), row({ name: "Prøvevej 2", number: "037" })], null),
        financesCsv(t, lang, row({ name, number: name }), { ...finances, groups: hostileGroups as Finances["groups"] }, "2026-12"),
      ];
      for (const file of files) {
        const lines = file.split("\r\n").filter((l) => l !== "").length;
        for (const separator of [";", ",", "\t"]) {
          for (const text of [file, `﻿${file}`]) {
            const records = read(text, separator);
            const where = `${JSON.stringify(name)} (${lang}) read with ${JSON.stringify(separator)}`;
            expect(records.flat().find(evaluated), where).toBeUndefined();
            expect(filled(records), where).toHaveLength(lines);
          }
        }
      }
    }
  });

  it("reads back exactly with the file's own separator", () => {
    for (const lang of ["da", "en"] as const) {
      const t = desktopUi(lang);
      const records = read(
        portfolioCsv(t, lang, [row({ name: "Frederiksberg Allé 3, bagbygning; nord" })], null),
        styleFor(lang).separator,
      );
      expect(records[1]?.[1]).toBe("Frederiksberg Allé 3, bagbygning; nord");
    }
  });
});

describe("portfolioCsv", () => {
  const t = desktopUi("da");
  const parsed = (csv: string) => read(csv, ";");

  it("writes each project's figures with their sources, and when e-conomic was read", () => {
    const [header, line] = parsed(portfolioCsv(t, "da", [row({})], "2026-12-07T06:21:18Z"));
    expect(header).toEqual([
      "Nr.",
      "Projekt",
      "Status",
      "Solgt",
      "Solgt – kilde",
      "Omkostningsbudget",
      "Omkostningsbudget – kilde",
      "Omkostning til dato",
      "Omkostning til dato – kilde",
      "Faktureret",
      "Faktureret – kilde",
      "Tilbage af budget",
      "Tilbage af budget – kilde",
      "Mangler at fakturere",
      "Mangler at fakturere – kilde",
      "e-conomic læst",
      "Ikke underskrevet",
      "Ikke underskrevne ændringer",
    ]);
    expect(line).toEqual([
      "036",
      "Strandvejen 12",
      "Over budget",
      "1840000",
      "Budgetark",
      "1520000",
      "Budgetark",
      "1610450,5",
      "e-conomic",
      "1200000",
      "e-conomic",
      "-90450,5",
      "Beregnet",
      "640000",
      "Beregnet",
      "2026-12-07 07:21",
      "",
      "",
    ]);
  });

  it("says when it is only some of the projects, under them", () => {
    const records = parsed(portfolioCsv(t, "da", [row({})], null)).filter((r) => r.some((c) => c !== ""));
    expect(records).toHaveLength(2);
    const note = "Kun de viste projekter: 1 af 7 (Over budget).";
    const some = parsed(reportCsv(portfolioReport(t, [row({})], null, [note]), "da")).filter((r) => r.some((c) => c !== ""));
    expect(some.at(-1)).toEqual([note]);
  });

  it("ends each row with what waits on a signature, as many cells as the header has", () => {
    const signing = row({ plan: { unsigned: { count: 2, revenue: "34000.5", changes: [] } } as unknown as ProjectRow["plan"] });
    const unknown = row({ plan: { unsigned: { count: 3, revenue: null, changes: [] } } as unknown as ProjectRow["plan"] });
    for (const lang of ["da", "en"] as const) {
      const [header, one, two, none] = read(
        portfolioCsv(desktopUi(lang), lang, [signing, unknown, row({})], null),
        lang === "da" ? ";" : ",",
      );
      for (const line of [one, two, none]) expect(line).toHaveLength(header?.length ?? 0);
      expect(header?.slice(-2)).toEqual(
        lang === "da" ? ["Ikke underskrevet", "Ikke underskrevne ændringer"] : ["Unsigned amount", "Unsigned changes"],
      );
      expect(one?.slice(-2)).toEqual([lang === "da" ? "34000,5" : "34000.5", "2"]);
      // Not known: empty, never 0, beside how many.
      expect(two?.slice(-2)).toEqual(["", "3"]);
      expect(none?.slice(-2)).toEqual(["", ""]);
    }
  });

  it("says the read time isn't known, rather than leave it blank, on a row using e-conomic", () => {
    // The read time is the column after the figures (15); what waits on a signature follows it.
    expect(parsed(portfolioCsv(t, "da", [row({})], null))[1]?.[15]).toBe("Tidspunkt ukendt");
  });

  it("leaves a missing figure empty, never 0, with why beside it; no read time without e-conomic figures", () => {
    const rows = [row({ costToDate: missing, invoiced: missing, budgetLeft: missing, leftToInvoice: missing })];
    const cells = parsed(portfolioCsv(t, "da", rows, null))[1] ?? [];
    expect(cells.slice(7, 9)).toEqual(["", t.missing["not-read"]]);
    expect(cells[15]).toBe("");
  });

  it("guards a name that would be a formula", () => {
    expect(read(portfolioCsv(t, "en", [row({ name: "=cmd|' /C calc'!A0" })], null), ",")[1]?.[1]).toBe("'=cmd|’ /C calc’!A0");
  });
});

describe("financesCsv", () => {
  const t = desktopUi("da");
  const records = filled(read(financesCsv(t, "da", row({ plan: null }), finances, "2026-12"), ";"));

  it("writes the cost lines with their block, and an unreadable figure as empty with why", () => {
    // Without a Budgetark file there is no file line.
    expect(records.slice(0, 2)).toEqual([["036 Strandvejen 12"], ["Omkostninger efter type"]]);
    expect(records[2]).toEqual(["Nr.", "Omkostningstype", "Blok", "Budget", "Brugt", "Tilbage", "Note"]);
    expect(records[3]).toEqual(["1", "Beton", "Altaner", "100", "", "", t.finances.error]);
    expect(records[4]).toEqual(["2", "Stål", "Altaner", "200", "50,5", "149,5", ""]);
    expect(records[5]).toEqual(["", "I alt", "", "300", "", "", t.finances.error]);
  });

  it("writes the months by their YYYY-MM, Før opstart first, with no running totals for months to come", () => {
    const at = records.findIndex((r) => r[0] === "Måned for måned");
    expect(records.slice(at + 2)).toEqual([
      ["Før opstart", "10", "", "10", "", ""],
      ["2026-11", "40,5", "", "50,5", "", ""],
      ["2027-01", "", "", "", "", ""],
    ]);
  });

  // The page says when lines or months were left out; so does the file (the review of #29).
  it("says when lines or months were left out", () => {
    const cut = financesCsv(t, "da", row({ plan: null }), { ...finances, moreLines: 250, moreMonths: 3 }, "2026-12");
    // Text is normalised (NFKC), so the ellipsis is three dots.
    expect(cut).toContain("... og 250 linjer mere i arket, som ikke vises.");
    expect(cut).toContain("... og 3 måneder mere i arket, som ikke vises.");
    const one = financesCsv(desktopUi("en"), "en", row({ plan: null }), { ...finances, moreLines: 1, moreMonths: 1 }, "2026-12");
    expect(one).toContain("... and 1 more line in the sheet, not shown.");
    expect(one).toContain("... and 1 more month in the sheet, not shown.");
  });
});

const STADES = [
  { number: "036", name: "Strandvejen 12", month: "2026-11", percent: "95", earned: "1789800", invoiced: "1700000", difference: "-89800" },
  { number: "038", name: "Østerbro", month: "2026-11", percent: "52.5", earned: "1227668.4", invoiced: "1309000", difference: "81331.6" },
];

describe("reportBook", () => {
  it("says what the sheet is, not only what is said of it, and leads the eye: names, shares and what they add up to", () => {
    const t = desktopUi("da");
    const [sheet] = reportBook(stadesReport(t, "da", STADES)).sheets;
    const rows = sheet?.rows ?? [];
    expect(rows.slice(0, 3).map((r) => r.look)).toEqual(["title", "note", "note"]);
    expect(rows[0]?.cells).toEqual([{ kind: "text", text: "Stade" }]);
    expect(sheet?.reads).toEqual({ lead: [1], quiet: [0, 2], bars: [3] });
    const first = rows.findIndex((r) => r.look === "header") + 1;
    expect(rows[first]?.cells[3]).toEqual({ kind: "percent", percent: "95" });
    // The total is a formula that follows what a person changes, or filters, with the exact figure beside it.
    expect(rows.at(-1)).toEqual({
      cells: [
        null,
        { kind: "text", text: "I alt" },
        null,
        null,
        { kind: "formula", formula: `SUBTOTAL(9,E${first + 1}:E${first + 2})`, amount: "3017468.4" },
        { kind: "formula", formula: `SUBTOTAL(9,F${first + 1}:F${first + 2})`, amount: "3009000" },
        { kind: "formula", formula: `SUBTOTAL(9,G${first + 1}:G${first + 2})`, amount: "-8468.4" },
      ],
      look: "strong",
    });
    // CSV has the rows alone, a share as the number it was.
    const csv = reportCsv(stadesReport(t, "da", STADES), "da");
    expect(csv).toContain('"Østerbro";"november 2026";52,5;');
    expect(csv).not.toContain("I alt");
  });

  it("lists the office's own change orders, under the tab they are narrowed to, their sums at the foot", () => {
    const t = desktopUi("da");
    const order = { project: "036", name: "Strandvejen 12", description: "Ekstra gelænder", status: "Underskrevet", inBudget: "" };
    const book = reportBook(
      changeOrderRecordsReport(
        t,
        [
          { ...order, number: "1", revenue: "44000", cost: "30000", margin: "14000" },
          { ...order, number: "2", revenue: "-1000.5", cost: "0", margin: "-1000.5" },
        ],
        "Underskrevet",
      ),
    ).sheets[0];
    expect(book?.rows[1]?.cells[0]).toEqual({ kind: "text", text: "Underskrevet" });
    expect(book?.rows.at(-1)?.cells.map((c) => (c?.kind === "formula" ? c.amount : null))).toEqual([
      null,
      null,
      null,
      null,
      "42999.5",
      "30000",
      "12999.5",
      null,
      null,
    ]);
  });

  it("adds up no column a figure is missing from, and nothing where there is one row", () => {
    const t = desktopUi("da");
    const [one, other] = STADES;
    if (!one || !other) throw new Error("two rows");
    const missing = reportBook(stadesReport(t, "da", [one, { ...other, invoiced: null, difference: null }])).sheets[0]?.rows.at(-1);
    expect(missing?.cells.map((c) => c?.kind ?? null)).toEqual([null, "text", null, null, "formula", null, null]);
    expect(reportBook(stadesReport(t, "da", [one])).sheets[0]?.rows.some((r) => r.look === "strong")).toBe(false);
  });

  const t = desktopUi("da");
  const cells = (book: ReturnType<typeof reportBook>, sheet: number, row: number) => book.sheets[sheet]?.rows[row]?.cells;

  it("puts the list on one sheet, its heads and the number and name kept in view, amounts as amounts", () => {
    const book = reportBook(portfolioReport(t, [row({ invoiced: known("1e5", "economic") })], "2026-12-07T06:21:18Z"));
    expect(book.sheets).toHaveLength(1);
    const [sheet] = book.sheets;
    expect([sheet?.name, sheet?.freezeRows, sheet?.freezeColumns]).toEqual(["Projekter", 3, 2]);
    // A list has no heading of its own: its sheet starts with what it is.
    expect(sheet?.rows.slice(0, 3).map((r) => r.look)).toEqual(["title", "plain", "header"]);
    expect(cells(book, 0, 0)).toEqual([{ kind: "text", text: "Projekter" }]);
    expect(cells(book, 0, 2)?.slice(0, 4)).toEqual([
      { kind: "text", text: "Nr." },
      { kind: "text", text: "Projekt" },
      { kind: "text", text: "Status" },
      { kind: "text", text: "Solgt" },
    ]);
    const line = cells(book, 0, 3);
    expect(line?.slice(0, 5)).toEqual([
      { kind: "text", text: "036" },
      { kind: "text", text: "Strandvejen 12" },
      { kind: "text", text: t.status["over-budget"] },
      { kind: "amount", amount: "1840000" },
      { kind: "text", text: "Budgetark" },
    ]);
    // Anything that isn't an exact decimal goes as text, never as a number Excel would read its own way.
    expect(line?.[9]).toEqual({ kind: "text", text: "1e5" });
    expect(line?.[15]).toEqual({ kind: "text", text: "2026-12-07 07:21" });
  });

  it("ends each project with what waits on a signature: the amount, never 0 where unknown, and how many", () => {
    const signing = (unsigned: unknown, revenue = known("1840000", "budgetark")) =>
      row({ revenue, plan: { unsigned } as unknown as ProjectRow["plan"] });
    const book = reportBook(
      portfolioReport(
        t,
        [
          signing({ count: 2, revenue: "34000.5", changes: [] }),
          signing({ count: 1, revenue: null, changes: [] }),
          signing({ count: 0, revenue: null, changes: [] }),
          // Solgt not the Budgetark's: not among them, as the list's Til underskrift has it.
          signing({ count: 1, revenue: "1", changes: [] }, known("1", "economic")),
          row({}),
        ],
        null,
      ),
    );
    expect(cells(book, 0, 2)?.slice(-2)).toEqual([
      { kind: "text", text: "Ikke underskrevet" },
      { kind: "text", text: "Ikke underskrevne ændringer" },
    ]);
    expect([3, 4, 5, 6, 7].map((r) => cells(book, 0, r)?.slice(-2))).toEqual([
      [
        { kind: "amount", amount: "34000.5" },
        { kind: "count", count: 2 },
      ],
      [null, { kind: "count", count: 1 }],
      [null, null],
      [null, null],
      [null, null],
    ]);
  });

  it("leaves a missing figure empty, never 0, with why beside it", () => {
    const book = reportBook(portfolioReport(t, [row({ costToDate: missing })], null));
    expect(cells(book, 0, 3)?.slice(7, 9)).toEqual([null, { kind: "text", text: t.missing["not-read"] }]);
  });

  it("says beside the sum which project's cost the page's own figure leaves out, having no budget to be held against", () => {
    const last = (rows: readonly ProjectRow[]) => reportBook(portfolioReport(t, rows, null)).sheets[0]?.rows.at(-1);
    const none = { ...row({ costBudget: missing }), number: "061" };
    const total = last([row({}), none]);
    expect(total?.look).toBe("strong");
    expect(total?.cells[7]?.kind).toBe("formula");
    expect(total?.cells[8]).toEqual({
      kind: "text",
      text: "Med projekt 061, som intet omkostningsbudget har",
    });
    expect(last([row({}), row({})])?.cells[8]).toBeNull();
    // No cost either: no sum to say it of.
    expect(last([row({}), { ...none, costToDate: missing }])?.cells[8]).toBeNull();
    // The CSV has no sums, and is a row per project as before.
    expect(reportCsv(portfolioReport(t, [row({}), none], null), "da")).not.toContain("Med projekt");
  });

  it("puts a project's costs and months on a sheet each, under its name and file, the total bold", () => {
    const withFile = row({ plan: { file: "036 - Strandvejen 12.xlsx" } as ProjectRow["plan"] });
    const book = reportBook(financesReport(t, "da", withFile, { ...finances, moreMonths: 3 }, "2026-12"));
    expect(book.sheets.map((s) => [s.name, s.freezeRows])).toEqual([
      ["Omkostninger efter type", 5],
      ["Måned for måned", 5],
    ]);
    const costs = book.sheets[0]?.rows ?? [];
    expect(costs.slice(0, 5).map((r) => [r.look, r.cells[0]])).toEqual([
      ["title", { kind: "text", text: "036 Strandvejen 12" }],
      ["note", { kind: "text", text: `${t.project.file}: 036 - Strandvejen 12.xlsx` }],
      ["plain", undefined],
      ["section", { kind: "text", text: "Omkostninger efter type" }],
      ["header", { kind: "text", text: "Nr." }],
    ]);
    expect(costs[5]?.cells).toEqual([
      { kind: "text", text: "1" },
      { kind: "text", text: "Beton" },
      { kind: "text", text: "Altaner" },
      { kind: "amount", amount: "100" },
      null,
      null,
      { kind: "text", text: t.finances.error },
    ]);
    expect(costs.at(-1)?.look).toBe("strong");
    const months = book.sheets[1]?.rows ?? [];
    expect(months.slice(5, 7).map((r) => r.cells.slice(0, 2))).toEqual([
      [
        { kind: "text", text: "Før opstart" },
        { kind: "amount", amount: "10" },
      ],
      [
        { kind: "text", text: "2026-11" },
        { kind: "amount", amount: "40.5" },
      ],
    ]);
    expect(months.at(-1)).toEqual({ cells: [{ kind: "text", text: fill(t.finances.moreMonths, { count: 3 }) }], look: "note" });
  });

  it("adds Til underskrift where the sheet names unsigned changes: each by its words, figure and cell", () => {
    const unsigned = {
      count: 3,
      revenue: null,
      changes: [
        { label: "Tillægsaftale nr. 2 Radiator (ikke underskrevet)", revenue: "34000", cell: "B5" },
        { label: "Tillægsaftale nr. 3 (ikke underskrevet)", revenue: null, cell: "B6" },
      ],
    };
    const signing = row({ plan: { file: "036.xlsx", unsigned } as unknown as ProjectRow["plan"] });
    const book = reportBook(financesReport(t, "da", signing, finances, "2026-12"));
    expect(book.sheets.map((s) => s.name)).toEqual(["Omkostninger efter type", "Måned for måned", "Til underskrift"]);
    const rows = book.sheets[2]?.rows ?? [];
    expect(rows[4]?.cells).toEqual([
      { kind: "text", text: "Ændring" },
      { kind: "text", text: "Budget PROJEKT" },
      { kind: "text", text: "Note" },
      { kind: "text", text: "Celle" },
    ]);
    expect(rows[5]?.cells).toEqual([
      { kind: "text", text: "Tillægsaftale nr. 2 Radiator (ikke underskrevet)" },
      { kind: "amount", amount: "34000" },
      null,
      { kind: "text", text: "B5" },
    ]);
    // A figure that isn't an amount: empty, never 0, with why beside it.
    expect(rows[6]?.cells).toEqual([
      { kind: "text", text: "Tillægsaftale nr. 3 (ikke underskrevet)" },
      null,
      { kind: "text", text: t.finances.error },
      { kind: "text", text: "B6" },
    ]);
    expect(rows.at(-1)).toEqual({ cells: [{ kind: "text", text: "… og 1 til i arket." }], look: "note" });
    // In CSV too, under its title.
    expect(reportCsv(financesReport(t, "da", signing, finances, "2026-12"), "da")).toContain("Til underskrift");
  });

  it("has no Til underskrift where nothing is unsigned, nor for a Plan from before changes were named", () => {
    const names = (plan: unknown) =>
      reportBook(financesReport(t, "da", row({ plan: plan as ProjectRow["plan"] }), finances, "2026-12")).sheets.map((s) => s.name);
    expect(names({ file: "036.xlsx", unsigned: { count: 0, revenue: null, changes: [] } })).toHaveLength(2);
    expect(names({ file: "036.xlsx", unsigned: { count: 1, revenue: "34000" } })).toHaveLength(2);
    expect(names(null)).toHaveLength(2);
  });

  it("never says fewer than none more, though a Plan counted fewer than it names", () => {
    const odd = row({
      plan: {
        file: "x.xlsx",
        unsigned: {
          count: 1,
          revenue: null,
          changes: [
            { label: "a", revenue: "1", cell: "B5" },
            { label: "b", revenue: "1", cell: "B6" },
          ],
        },
      } as unknown as ProjectRow["plan"],
    });
    const sheet = reportBook(financesReport(t, "da", odd, finances, "2026-12")).sheets[2];
    expect(JSON.stringify(sheet?.rows)).not.toContain("-1");
  });

  it("from a sheet too large for its lines and months, carries Til underskrift alone, and says why", () => {
    const unsigned = { count: 1, revenue: "34000", changes: [{ label: "Tillægsaftale nr. 2", revenue: "34000", cell: "B5" }] };
    const big = row({ plan: { file: "036.xlsx", unsigned } as unknown as ProjectRow["plan"] });
    const report = financesReport(t, "da", big, { ...finances, leftOut: true, groups: [], months: [] }, "2026-12");
    expect(report.heading).toEqual(["036 Strandvejen 12", `${t.project.file}: 036.xlsx`, t.finances.leftOut]);
    expect(reportBook(report).sheets.map((s) => s.name)).toEqual(["Til underskrift"]);
  });

  it("names its sheets as Excel takes them, in both languages", () => {
    const names = (lang: "da" | "en") => {
      const u = desktopUi(lang);
      return [
        ...reportBook(portfolioReport(u, [], null)).sheets,
        ...reportBook(financesReport(u, lang, row({}), finances, "2026-12")).sheets,
        ...reportBook(
          financesReport(
            u,
            lang,
            row({
              plan: {
                unsigned: { count: 1, revenue: "1", changes: [{ label: "x", revenue: "1", cell: "B5" }] },
              } as unknown as ProjectRow["plan"],
            }),
            finances,
            "2026-12",
          ),
        ).sheets,
        ...reportBook(timelineReport(u, [], [], { finances, notes: [] }, lang, "2026-12")).sheets,
      ].map((s) => s.name);
    };
    for (const name of [...names("da"), ...names("en")]) {
      expect(name).toMatch(/^[\p{L}\p{N} ,.()&-]{1,31}$/u);
    }
  });
});

// What the webview sends save_workbook, kept as a file that export.rs's tests write and read back: the two sides
// agree on every field, as Rust reads them strictly.
function caseBook() {
  const t = desktopUi("da");
  // With unsigned changes named, so Til underskrift is among the sheets Rust writes and reads back.
  const unsigned = {
    count: 3,
    revenue: null,
    changes: [
      { label: "Tillægsaftale nr. 2 Radiator (ikke underskrevet)", revenue: "34000", cell: "B5" },
      { label: "Tillægsaftale nr. 3 (ikke underskrevet)", revenue: null, cell: "B6" },
    ],
  };
  const withFile = row({ plan: { file: "036 - Strandvejen 12.xlsx", unsigned } as unknown as ProjectRow["plan"] });
  return {
    sheets: [
      ...reportBook(
        portfolioReport(
          t,
          [
            row({
              invoiced: known("1e5", "economic"),
              plan: { unsigned: { count: 2, revenue: "34000", changes: [] } } as unknown as ProjectRow["plan"],
            }),
            row({ costToDate: missing }),
          ],
          "2026-12-07T06:21:18Z",
        ),
      ).sheets,
      ...reportBook(financesReport(t, "da", withFile, { ...finances, moreLines: 2, moreMonths: 3 }, "2026-12")).sheets,
      ...reportBook(
        timelineReport(
          t,
          [lane({}), lane({ recorded: new Set(), lastRecorded: null, moreMonths: 1 })],
          ["Note"],
          { finances, notes: ["Sum"] },
          "da",
          "2026-12",
        ),
      ).sheets,
      ...reportBook(stadesReport(t, "da", STADES)).sheets,
    ],
  };
}

describe("the phase in the list's and the timeline's exports (DESK-076)", () => {
  const t = desktopUi("da");
  // As the page gives it: 036 in Udførelse, any other number without one.
  const phaseOf = (number: string) => (number === "036" ? "Udførelse" : t.phases.none);
  const other = row({ number: "038", name: "Østerbro" });

  it("ends the list's rows with each project's phase, or Ingen fase, the columns before where they were", () => {
    const without = filled(read(reportCsv(portfolioReport(t, [row({}), other], null, [], "da"), "da"), ";"));
    const withPhase = filled(read(reportCsv(portfolioReport(t, [row({}), other], null, [], "da", phaseOf), "da"), ";"));
    expect(withPhase[0]).toEqual([...(without[0] ?? []), "Fase"]);
    expect(withPhase[1]).toEqual([...(without[1] ?? []), "Udførelse"]);
    expect(withPhase[2]).toEqual([...(without[2] ?? []), "Ingen fase"]);
  });

  it("ends the timeline's rows the same way, after the note", () => {
    const lanes = [lane({}), lane({ row: other })];
    const without = filled(read(reportCsv(timelineReport(t, lanes, [], null, "da", "2026-12"), "da"), ";"));
    const withPhase = filled(read(reportCsv(timelineReport(t, lanes, [], null, "da", "2026-12", phaseOf), "da"), ";"));
    expect(withPhase[0]).toEqual([...(without[0] ?? []), "Fase"]);
    // The first row's note is empty: the phase still stands in its own column, not in the note's.
    expect(withPhase[1]).toEqual([...(without[1] ?? []), "Udførelse"]);
    expect(withPhase[2]).toEqual([...(without[2] ?? []), "Ingen fase"]);
  });

  it("has no phase column when the phases aren't read", () => {
    const header = filled(read(reportCsv(timelineReport(t, [lane({})], [], null, "da", "2026-12", null), "da"), ";"))[0];
    expect(header).not.toContain("Fase");
    const list = filled(read(reportCsv(portfolioReport(t, [row({})], null, [], "da", null), "da"), ";"))[0];
    expect(list).not.toContain("Fase");
  });
});

describe("timelineReport", () => {
  const t = desktopUi("da");
  const months = { finances, notes: [fill(t.timeline.portfolioNote, { count: 2 })] };
  const report = timelineReport(
    t,
    [
      lane({}),
      lane({ row: row({ number: "038", name: "Østerbro", status: "closed" }), recorded: new Set(), lastRecorded: null, moreMonths: 1 }),
    ],
    ["1 Budgetark har måneder uden årstal og vises ikke."],
    months,
    "da",
    "2026-12",
  );

  it("lays out a row per project with its months, counts as numbers, under way in words", () => {
    const records = filled(read(reportCsv(report, "da"), ";"));
    expect(records[0]).toEqual([
      "Nr.",
      "Projekt",
      "Status",
      "Første måned",
      "Sidste måned",
      "Månedskolonner",
      "Måneder med tal",
      "Sidst med tal",
      "I gang i december 2026",
      "Note",
    ]);
    expect(records[1]).toEqual(["036", "Strandvejen 12", t.status["over-budget"], "2026-03", "2027-02", "12", "9", "2026-11", "Ja", ""]);
    // A closed project isn't under way, whatever its months; one month past the 120 is said in the singular.
    expect(records[2]).toEqual([
      "038",
      "Østerbro",
      t.status.closed,
      "2026-03",
      "2027-02",
      "12",
      "0",
      t.timeline.nothingYet,
      "Nej",
      t.timeline.moreMonthsOne,
    ]);
    expect(records[3]).toEqual(["1 Budgetark har måneder uden årstal og vises ikke."]);
  });

  it("adds the months added up, under their title, with what the panel says under them", () => {
    const records = filled(read(reportCsv(report, "da"), ";"));
    const at = records.findIndex((r) => r[0] === t.timeline.portfolioMonths);
    expect(records[at + 1]?.[0]).toBe("Måned");
    expect(records[at + 2]).toEqual(["Før opstart", "10", "", "10", "", ""]);
    expect(records.at(-1)).toEqual([fill(t.timeline.portfolioNote, { count: 2 })]);
  });

  it("says a summed month that can't be read rests on a cell, as the page does, not that it is one", () => {
    const bad = {
      ...finances,
      months: [
        {
          month: "2026-11",
          label: "November",
          figures: { cost: { state: "error" }, revenue: blank },
          running: { cost: { state: "error" }, revenue: blank },
        },
      ],
    } as Finances;
    const records = filled(read(reportCsv(timelineReport(t, [lane({})], [], { finances: bad, notes: [] }, "da", "2026-12"), "da"), ";"));
    expect(records.find((r) => r[0] === "2026-11")).toEqual(["2026-11", "", "", "", "", t.finances.errorDerived]);
  });

  it("sends a count Rust wouldn't take as a number as text", () => {
    const odd = reportBook(timelineReport(t, [lane({ columns: 1.5 }), lane({ columns: -1 })], [], null, "da", "2026-12"));
    expect(odd.sheets[0]?.rows.slice(3).map((r) => r.cells[5])).toEqual([
      { kind: "text", text: "1.5" },
      { kind: "text", text: "-1" },
    ]);
  });

  it("is two sheets in a workbook, the first with its number and name kept in view; one without a sum", () => {
    const book = reportBook(report);
    expect(book.sheets.map((s) => [s.name, s.freezeRows, s.freezeColumns])).toEqual([
      ["Tidslinje", 3, 2],
      ["Alle projekter, måned for måned", 2, 0],
    ]);
    expect(book.sheets[0]?.rows[3]?.cells.slice(5, 7)).toEqual([
      { kind: "count", count: 12 },
      { kind: "count", count: 9 },
    ]);
    expect(reportBook(timelineReport(t, [lane({})], [], null, "da", "2026-12")).sheets).toHaveLength(1);
  });
});

describe("the workbook save_workbook is sent", () => {
  it("is book-case.json, which Rust writes and reads back (export.rs)", () => {
    expect(caseBook()).toEqual(bookCase);
  });
});

describe("toFixReport", () => {
  const t = desktopUi("da");
  const sheet = {
    row: row({ plan: { file: "036 - Strandvejen 12.xlsx" } as ProjectRow["plan"] }),
    fixes: [
      { shown: "Celler uden et tal: F42 (celle F42)", text: "Celler uden et tal: F42", cell: "F42" },
      { shown: t.toFix.unlabelled, text: t.toFix.unlabelled, cell: null },
    ],
    more: 3,
  };

  it("is a row per thing to fix, with its project, file and cell, then what a Plan left out, then the notes", () => {
    const records = filled(read(reportCsv(toFixReport(t, [sheet], [t.toFix.note]), "da"), ";"));
    expect(records).toEqual([
      ["Nr.", "Projekt", "Fil", "Fejl i Budgetark", "Celle"],
      ["036", "Strandvejen 12", "036 - Strandvejen 12.xlsx", "Celler uden et tal: F42", "F42"],
      ["036", "Strandvejen 12", "036 - Strandvejen 12.xlsx", t.toFix.unlabelled.replaceAll('"', "\u201D"), ""],
      ["036", "Strandvejen 12", "036 - Strandvejen 12.xlsx", "... og 3 flere i arket.", ""],
      [t.toFix.note],
    ]);
  });

  it("says what a Plan left out on its own when it listed nothing", () => {
    const records = filled(read(reportCsv(toFixReport(t, [{ ...sheet, fixes: [], more: 5 }], []), "da"), ";"));
    expect(records[1]?.[3]).toBe("5 ting at rette i arket, som ikke kan vises her.");
  });

  it("is one sheet in a workbook, its number and name kept in view", () => {
    const book = reportBook(toFixReport(t, [sheet], []));
    expect(book.sheets.map((s) => [s.name, s.freezeRows, s.freezeColumns])).toEqual([["Fejl i Budgetark", 3, 2]]);
  });
});

// The re-check of #38: the note's words, for each way the list can be only some of the projects.
describe("onlySome", () => {
  const da = desktopUi("da");
  const en = desktopUi("en");
  it.each([
    ["a filter", { filter: "Over budget", query: "", shown: 2, all: 7 }, "Kun de viste projekter: 2 af 7 (Over budget)."],
    ["a search", { filter: null, query: " Allé ", shown: 2, all: 7 }, "Kun de viste projekter: 2 af 7 (søgning “Allé”)."],
    ["both", { filter: "Over budget", query: "Allé", shown: 1, all: 7 }, "Kun de viste projekter: 1 af 7 (Over budget, søgning “Allé”)."],
  ])("says %s, in Danish", (_, shown, said) => {
    expect(onlySome(da, shown)).toEqual([said]);
  });

  it("says it in English", () => {
    expect(onlySome(en, { filter: "Over budget", query: "Allé", shown: 1, all: 7 })).toEqual([
      "Only the projects shown: 1 of 7 (Over budget, search “Allé”).",
    ]);
  });

  it("says nothing for every project: no filter or search, a search of spaces, or one that matches them all", () => {
    expect(onlySome(da, { filter: null, query: "", shown: 7, all: 7 })).toEqual([]);
    expect(onlySome(da, { filter: null, query: "   ", shown: 7, all: 7 })).toEqual([]);
    expect(onlySome(da, { filter: null, query: "e", shown: 7, all: 7 })).toEqual([]);
  });
});

// Betalingsplan in a project's export (DESK-068). Invented rows and amounts only.
describe("the payment plan in a project's export", () => {
  const t = desktopUi("da");
  const v = (amount: string): SheetValue => ({ state: "amount", amount });
  const blank: SheetValue = { state: "blank" };
  const paymentPlan = {
    sheet: "Faktureringsskema",
    problem: null,
    contract: { label: "Kontraktsum", cell: "A7", amount: v("500000") },
    items: [
      {
        kind: "milestone",
        label: "Betaling ved underskrift",
        cell: "A10",
        inclVat: v("125000"),
        exclVat: v("100000"),
        invoice: { date: "2026-03-02", number: "1043", amount: v("100000") },
      },
      { kind: "milestone", label: "Betaling ved levering", cell: "A12", inclVat: v("250000"), exclVat: { state: "error" }, invoice: null },
      { kind: "change-order", label: "Tillægsaftale nr. 1", cell: "A16", inclVat: v("12500"), exclVat: v("10000"), invoice: null },
    ],
    moreItems: 0,
    total: { state: "error" },
    invoiced: v("100000"),
    notInvoiced: { state: "error" },
    invoicedWithoutAmount: 0,
    stated: { total: null, invoiced: null, notInvoiced: null },
    notes: ["Indekseres IKKE jf. kontrakt"],
    moreNotes: 0,
    withheld: 1,
    leftOut: false,
  };
  const withPlan = (plan: unknown) => row({ plan: { file: "036.xlsx", paymentPlan: plan } as unknown as ProjectRow["plan"] });

  it("adds Betalingsplan: each row with its amounts, invoice and state, then the totals, never a 0 for an unknown", () => {
    const book = reportBook(financesReport(t, "da", withPlan(paymentPlan), finances, "2026-12"));
    expect(book.sheets.map((s) => s.name)).toEqual(["Omkostninger efter type", "Måned for måned", "Betalingsplan"]);
    const rows = book.sheets[2]?.rows ?? [];
    const at = rows.findIndex((r) => r.look === "header");
    expect(rows[at - 1]?.cells).toEqual([{ kind: "text", text: "Betalingsplan (Faktureringsskema)" }]);
    expect(rows[at]?.cells.map((c) => (c?.kind === "text" ? c.text : null))).toEqual([
      "Række",
      "Art",
      "Ekskl. moms",
      "Inkl. moms",
      "Fakturadato",
      "Fakturanr.",
      "Faktureret ekskl. moms",
      "Status",
      "Note",
    ]);
    expect(rows[at + 1]?.cells).toEqual([
      { kind: "text", text: "Betaling ved underskrift" },
      { kind: "text", text: "Rate" },
      { kind: "amount", amount: "100000" },
      { kind: "amount", amount: "125000" },
      { kind: "date", date: "2026-03-02" },
      { kind: "text", text: "1043" },
      { kind: "amount", amount: "100000" },
      { kind: "text", text: "Faktureret" },
      null,
    ]);
    expect(rows[at + 2]?.cells).toEqual([
      { kind: "text", text: "Betaling ved levering" },
      { kind: "text", text: "Rate" },
      null,
      { kind: "amount", amount: "250000" },
      null,
      null,
      null,
      { kind: "text", text: "Ikke faktureret" },
      { kind: "text", text: t.payments.error },
    ]);
    expect(rows[at + 3]?.cells[1]).toEqual({ kind: "text", text: "Tillæg" });
    const totals = rows.filter((r) => r.look === "strong").map((r) => [r.cells[0], r.cells[2], r.cells[8]]);
    expect(totals).toEqual([
      [{ kind: "text", text: "Aftalt i alt (kontrakt + tillæg)" }, null, { kind: "text", text: t.payments.error }],
      [{ kind: "text", text: "Faktureret" }, { kind: "amount", amount: "100000" }, null],
      [{ kind: "text", text: "Mangler at fakturere" }, null, { kind: "text", text: t.payments.error }],
      [{ kind: "text", text: "Kontraktsum" }, { kind: "amount", amount: "500000" }, null],
    ]);
    const notes = rows.filter((r) => r.look === "note").map((r) => (r.cells[0]?.kind === "text" ? r.cells[0].text : ""));
    expect(notes).toContain("Indekseres IKKE jf. kontrakt");
    expect(notes).toContain(t.payments.withheldOne);
    expect(notes).toContain("Fra arket Faktureringsskema i 036.xlsx.");
    // In CSV too, under its title.
    expect(reportCsv(financesReport(t, "da", withPlan(paymentPlan), finances, "2026-12"), "da")).toContain(
      "Betalingsplan (Faktureringsskema)",
    );
  });

  it("says why where the sheet can't be read, and has no table without a payment plan", () => {
    const broken = { ...paymentPlan, problem: { code: "missing-columns", params: { columns: "Nr." } } };
    const sheet = reportBook(financesReport(t, "da", withPlan(broken), finances, "2026-12")).sheets[2];
    expect(JSON.stringify(sheet?.rows)).toContain("Betalingsplanen (arket Faktureringsskema) kan ikke læses: kolonnen Nr. mangler.");
    expect(JSON.stringify(sheet?.rows)).not.toContain("Betaling ved underskrift");
    expect(reportBook(financesReport(t, "da", withPlan(null), finances, "2026-12")).sheets).toHaveLength(2);
    expect(reportBook(financesReport(t, "da", withPlan(undefined), finances, "2026-12")).sheets).toHaveLength(2);
  });

  it("counts nothing invoiced as 0 kr. invoiced, and carries it from a sheet too large for its lines", () => {
    const none = { ...paymentPlan, invoiced: blank };
    const report = financesReport(t, "da", withPlan(none), { ...finances, leftOut: true, groups: [], months: [] }, "2026-12");
    const book = reportBook(report);
    expect(book.sheets.map((s) => s.name)).toEqual(["Betalingsplan"]);
    const invoiced = book.sheets[0]?.rows.find(
      (r) => r.look === "strong" && r.cells[0]?.kind === "text" && r.cells[0].text === "Faktureret",
    );
    expect(invoiced?.cells[2]).toEqual({ kind: "amount", amount: "0" });
  });

  it("says why an invoiced row has no invoiced amount, says a held-back label so, and names the sheets not read", () => {
    const odd = {
      ...paymentPlan,
      items: [
        {
          kind: "milestone",
          label: "",
          cell: "A10",
          inclVat: v("125000"),
          exclVat: v("100000"),
          invoice: { date: "2026-03-02", number: "1043", amount: blank },
        },
      ],
      also: ["Faktureringsskema (gammel)"],
    };
    const rows = reportBook(financesReport(t, "da", withPlan(odd), finances, "2026-12")).sheets[2]?.rows ?? [];
    const at = rows.findIndex((r) => r.look === "header");
    expect(rows[at + 1]?.cells).toEqual([
      { kind: "text", text: t.payments.heldBack },
      { kind: "text", text: "Rate" },
      { kind: "amount", amount: "100000" },
      { kind: "amount", amount: "125000" },
      { kind: "date", date: "2026-03-02" },
      { kind: "text", text: "1043" },
      null,
      { kind: "text", text: "Faktureret" },
      { kind: "text", text: t.payments.blank },
    ]);
    expect(JSON.stringify(rows)).toContain("Faktureringsskema (gammel)");
  });

  it("says a held-back sheet name so, and names the cell of a total that holds text", () => {
    const held = { ...paymentPlan, sheet: "", unreadable: ["C21"] };
    const rows = JSON.stringify(reportBook(financesReport(t, "da", withPlan(held), finances, "2026-12")).sheets[2]?.rows ?? []);
    expect(rows).toContain(`Fra arket ${t.payments.heldBack} i 036.xlsx.`);
    expect(rows).toContain("Kan ikke læses som tal: celle C21.");
  });

  // DESK-075: e-conomic's invoiced and the difference under the totals, with the source named.
  const economicRows = (u: DesktopUi, lang: "da" | "en", plan: unknown, economic: EconomicInvoiced) => {
    const rows = reportBook(financesReport(u, lang, withPlan(plan), finances, "2026-12", economic)).sheets[2]?.rows ?? [];
    const r = u.payments.reconcile;
    return rows
      .filter((x) => x.cells[0]?.kind === "text" && [r.exportEconomic, r.exportDifference].includes(x.cells[0].text))
      .map((x) => [x.cells[0], x.cells[2], x.cells[8]])
      .map((cells) => cells.map((c) => (c?.kind === "text" ? { ...c, text: c.text.replace(/\u00a0/g, " ") } : c)));
  };
  const cardAt = (amount: string, newerThanRead: string | null = null): EconomicInvoiced => ({
    state: "known",
    amount,
    from: "card",
    readAt: "2026-12-15T10:50:00Z",
    invoicesReadable: true,
    newerThanRead,
  });
  const card = cardAt("75000");

  it("sets e-conomic's invoiced beside the sheet's, where and when it was read, and the difference", () => {
    expect(economicRows(t, "da", paymentPlan, card)).toEqual([
      [
        { kind: "text", text: "Faktureret i e-conomic" },
        { kind: "amount", amount: "75000" },
        { kind: "text", text: "Fra e-conomic: ekskl. moms, projektkortet, hentet 2026-12-15 11:50." },
      ],
      [
        { kind: "text", text: "Forskel (arket − e-conomic)" },
        { kind: "amount", amount: "25000" },
        { kind: "text", text: `Arket siger 25.000,00 kr. mere faktureret end e-conomic. ${t.payments.reconcile.sheetHigherHint}` },
      ],
    ]);
    const invoices: EconomicInvoiced = { state: "known", amount: "100000.004", from: "invoices", readAt: "2026-12-15T10:56:00Z" };
    expect(economicRows(t, "da", paymentPlan, invoices)).toEqual([
      [
        { kind: "text", text: "Faktureret i e-conomic" },
        // To the øre, as compared: never 100.000,004 beside a difference of 0.
        { kind: "amount", amount: "100000" },
        { kind: "text", text: "Fra e-conomic: netto ekskl. moms, fakturaer − kreditnotaer, hentet 2026-12-15 11:56." },
      ],
      [
        { kind: "text", text: "Forskel (arket − e-conomic)" },
        { kind: "amount", amount: "0" },
        { kind: "text", text: "Stemmer med e-conomic." },
      ],
    ]);
    const en = desktopUi("en");
    expect(economicRows(en, "en", paymentPlan, cardAt("125000"))[1]).toEqual([
      { kind: "text", text: "Difference (sheet − e-conomic)" },
      { kind: "amount", amount: "-25000" },
      { kind: "text", text: `e-conomic says DKK 25,000.00 more invoiced than the sheet. ${en.payments.reconcile.economicHigherHint}` },
    ]);
  });

  it("says the card was read after the invoices, where it was, and uses the card's", () => {
    const rows = economicRows(t, "da", paymentPlan, cardAt("100000", "2026-12-15T09:00:00Z"));
    expect(rows[0]).toEqual([
      { kind: "text", text: "Faktureret i e-conomic" },
      { kind: "amount", amount: "100000" },
      {
        kind: "text",
        text: "Fra e-conomic: ekskl. moms, projektkortet, hentet 2026-12-15 11:50. Projektkortet er hentet efter fakturaerne i Tal fra e-conomic (hentet 2026-12-15 10:00).",
      },
    ]);
  });

  it("says why it isn't compared, with empty cells, never 0", () => {
    expect(economicRows(t, "da", paymentPlan, { state: "missing", why: "not-paired" })).toEqual([
      [
        { kind: "text", text: "Faktureret i e-conomic" },
        null,
        { kind: "text", text: "Projektet er ikke parret med et projekt i e-conomic." },
      ],
      [
        { kind: "text", text: "Forskel (arket − e-conomic)" },
        null,
        { kind: "text", text: "Ikke sammenlignet med e-conomic. Projektet er ikke parret med et projekt i e-conomic." },
      ],
    ]);
    const unknown = { ...paymentPlan, invoiced: { state: "error" } };
    expect(economicRows(t, "da", unknown, card)).toEqual([
      [
        { kind: "text", text: "Faktureret i e-conomic" },
        { kind: "amount", amount: "75000" },
        { kind: "text", text: "Fra e-conomic: ekskl. moms, projektkortet, hentet 2026-12-15 11:50." },
      ],
      [
        { kind: "text", text: "Forskel (arket − e-conomic)" },
        null,
        { kind: "text", text: "Ikke sammenlignet med e-conomic. Arkets fakturerede i alt kan ikke læses." },
      ],
    ]);
    // Without e-conomic's figure given at all, nothing is said of it.
    expect(JSON.stringify(reportBook(financesReport(t, "da", withPlan(paymentPlan), finances, "2026-12")).sheets[2]?.rows)).not.toContain(
      "e-conomic",
    );
    // In CSV too.
    expect(reportCsv(financesReport(t, "da", withPlan(paymentPlan), finances, "2026-12", card), "da")).toContain("Faktureret i e-conomic");
  });

  it("names its sheet as Excel takes it, in both languages", () => {
    for (const lang of ["da", "en"] as const) {
      const u = desktopUi(lang);
      const names = reportBook(financesReport(u, lang, withPlan(paymentPlan), finances, "2026-12")).sheets.map((s) => s.name);
      expect(names.at(-1)).toMatch(/^[\p{L}\p{N} ,.()&-]{1,31}$/u);
    }
  });
});

describe("the payment plans' exports (module 5c)", () => {
  const t = desktopUi("da");
  const co = "0c1e41aa-0000-4000-8000-000000000101";
  const plan = {
    format: 1 as const,
    currency: "DKK" as const,
    contract: { kind: "stated" as const, amount: "1000" },
    vatPercent: "25",
    termsDays: 8,
    milestones: [
      { id: "a", name: "Ved ordre", phase: "solgt", due: "2027-01-15", amount: "200", changeOrder: null, invoice: "1042" },
      { id: "b", name: "Resten", phase: null, due: null, amount: "800.01", changeOrder: null, invoice: null },
      { id: "c", name: "Aftaleseddel AS-1", phase: null, due: null, amount: "120", changeOrder: co, invoice: null },
    ],
    note: "Garanti før opstart.\nIngen indeksregulering.",
  };

  it("says what the plan invoices, each instalment excl. and incl. VAT as invoiced, and the totals", () => {
    const report = paymentPlanReport(t, "da", plan, "048 Eksempelvej 7", "1000", new Map([[co, "AS-1"]]));
    // Spaces as the formats write them, non-breaking or not, read as spaces.
    expect(report.heading.map((x) => x.replace(/\s/gu, " "))).toEqual([
      "048 Eksempelvej 7",
      "Kontraktsum ekskl. moms: 1.000,00 kr.",
      "Moms: 25,00 %",
      "Dage netto: 8",
      "Noter: Garanti før opstart. / Ingen indeksregulering.",
    ]);
    const csv = reportCsv(report, "da");
    const lines = csv.split("\r\n").map((l) => l.replace(/\u00a0/gu, " "));
    expect(lines).toContain('"Ved ordre";"Solgt";"15. januar 2027";"20,00 %";200;50;250;;"1042"');
    // VAT rounded half up per instalment: 800,01 × 25 % = 200,0025.
    expect(lines).toContain('"Resten";;;"80,00 %";800,01;200;1000,01;;');
    // A change order's instalment is no share of the contract.
    expect(lines).toContain('"Aftaleseddel AS-1";;;;120;30;150;"AS-1";');
    expect(lines).toContain('"I alt";;;;1120,01;280;1400,01;;');
    expect(reportBook(report).sheets).toHaveLength(1);
  });

  it("says a contract sum it doesn't know as such, not 0", () => {
    const report = paymentPlanReport(t, "da", plan, "048", null, new Map());
    expect(report.heading[1]).toBe("Kontraktsum: Ukendt");
    expect(reportCsv(report, "da")).toContain('"Resten";;;;800,01;');
  });

  it("lists the plans with their figures and next instalment", () => {
    const csv = reportCsv(
      paymentPlansReport(t, [
        {
          number: "048",
          name: "Eksempelvej 7",
          currency: "DKK",
          contract: "1000",
          planned: "1120.01",
          invoiced: "200",
          toInvoice: "920.01",
          next: "Resten",
        },
        { number: null, name: "", currency: "DKK", contract: null, planned: "0", invoiced: "0", toInvoice: "0", next: "Alt er faktureret" },
      ]),
      "da",
    );
    expect(csv).toContain('"048";"Eksempelvej 7";"DKK";1000;1120,01;200;920,01;"Resten"');
    expect(csv).toContain(';"";"DKK";"Ukendt";0;0;0;"Alt er faktureret"');
  });
});
