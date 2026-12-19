// What the TypeScript Budgetark parser and finder say, written for the Rust port to replay (ADR-0008 decision 5).
//
//   bun scripts/budgetark-cases.ts                 writes crates/omnie-files/tests/budgetark-cases.json
//   bun scripts/budgetark-cases.ts --check         fails if the file isn't what the parser says today (CI runs this)
//   bun scripts/budgetark-cases.ts --dump <name>   prints one case's result as canonical JSON, to compare with Rust's
//
// The sheets are the synthetic ones, the example project and variants of them, all generated here: never client
// files. Each distinct row is written once and sheets list their rows, so the variants cost little. A result is
// written in full when it is short; otherwise as the FNV-1a hash and UTF-8 length of its canonical JSON (keys sorted,
// JSON.stringify's escaping), which crates/omnie-files/tests/budgetark_cases.rs computes the same way.
import { readFileSync, writeFileSync } from "node:fs";
import {
  BudgetarkLayoutError,
  type CellValue,
  EXAMPLE_PROJECT,
  excelAmount,
  findBudgetark,
  headerKey,
  type ParseOptions,
  parseBudgetark,
  plainDecimal,
  readMonthHeader,
  roundDecimal,
  type Sheet,
  SYNTHETIC_PROJECTS,
  type SyntheticProjectSpec,
  sumAmounts,
  syntheticSheet,
  UNSIGNED_MARKS,
  UNSIGNED_STATUS_MARKS,
  type Workbook,
  XlsxError,
  XlsxLimitError,
} from "../packages/budgetark/src/index.ts";

const OUT = "crates/omnie-files/tests/budgetark-cases.json";
// Results whose canonical JSON is at most this long are written in full.
const FULL = 600;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const sortKeys = (v: Json): Json => {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v !== null && typeof v === "object") {
    const out: { [key: string]: Json } = {};
    for (const k of Object.keys(v).sort()) out[k] = sortKeys(v[k] as Json);
    return out;
  }
  return v;
};
const canonical = (v: unknown): string => JSON.stringify(sortKeys(JSON.parse(JSON.stringify(v)) as Json));

const encoder = new TextEncoder();
const fnv1a = (text: string): string => {
  let h = 0xcbf29ce484222325n;
  for (const b of encoder.encode(text)) {
    h ^= BigInt(b);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, "0");
};

// Cells as [kind, value]: n number, s string, e error, b boolean.
const compactCell = (v: CellValue | undefined): Json => {
  if (!v) return null;
  if (v.kind === "boolean") return ["b", v.value];
  return [v.kind === "number" ? "n" : v.kind === "string" ? "s" : "e", v.text];
};

const rowTable: string[] = [];
const rowIndex = new Map<string, number>();
const internRow = (row: readonly (CellValue | undefined)[] | undefined): number => {
  const key = JSON.stringify(Array.from(row ?? [], compactCell));
  let i = rowIndex.get(key);
  if (i === undefined) {
    i = rowTable.length;
    rowTable.push(key);
    rowIndex.set(key, i);
  }
  return i;
};
const sheetTable: string[] = [];
const sheetIndex = new Map<string, number>();
const internSheet = (sheet: Sheet): number => {
  const key = JSON.stringify({
    name: sheet.name,
    hidden: sheet.hidden === true,
    date1904: sheet.date1904 === true,
    rows: Array.from(sheet.rows, internRow),
  });
  let i = sheetIndex.get(key);
  if (i === undefined) {
    i = sheetTable.length;
    sheetTable.push(key);
    sheetIndex.set(key, i);
  }
  return i;
};

const cases: string[] = [];
const results = new Map<string, string>();
const record = (name: string, entry: Record<string, Json>, result: unknown) => {
  if (results.has(name)) throw new Error(`two cases named ${name}`);
  const text = canonical(result);
  results.set(name, text);
  const outcome: Record<string, Json> =
    text.length <= FULL ? { expected: JSON.parse(text) as Json } : { hash: fnv1a(text), length: encoder.encode(text).length };
  cases.push(JSON.stringify({ name, ...entry, ...outcome }));
};

const optionsJson = (options: ParseOptions): Json => ({
  ...(options.startYear !== undefined ? { startYear: options.startYear } : {}),
  ...(options.fallbackTitle !== undefined ? { fallbackTitle: options.fallbackTitle } : {}),
});

// A parse case: the project, or the layout problem that stops it.
const parseCase = (name: string, sheet: Sheet, options: ParseOptions = {}) => {
  let result: unknown;
  try {
    result = { project: parseBudgetark(sheet, options) };
  } catch (err) {
    if (!(err instanceof BudgetarkLayoutError)) throw err;
    result = { problem: err.problem };
  }
  record(name, { kind: "parse", sheet: internSheet(sheet), options: optionsJson(options) }, result);
};

// A workbook in memory for the finder: each sheet is read, or fails as a broken sheet or as the workbook's limit.
interface Entry {
  readonly name: string;
  readonly hidden: boolean;
  readonly sheet?: Sheet;
  readonly fail?: "error" | "limit";
}
const findCase = async (name: string, entries: readonly Entry[], date1904 = false, options: ParseOptions = {}) => {
  const workbook: Workbook = {
    sheets: entries.map((e) => ({ name: e.name, hidden: e.hidden })),
    date1904,
    async read(index) {
      const e = entries[index];
      if (!e) throw new XlsxError("no such sheet");
      if (e.fail === "limit") throw new XlsxLimitError("archive inflates beyond its limit");
      if (e.fail === "error" || !e.sheet) throw new XlsxError("corrupt entry");
      return { name: e.name, hidden: e.hidden, date1904, rows: e.sheet.rows };
    },
  };
  const result = await findBudgetark(workbook, options);
  record(
    name,
    {
      kind: "find",
      date1904,
      options: optionsJson(options),
      workbook: entries.map((e) => ({
        name: e.name,
        hidden: e.hidden,
        ...(e.sheet ? { sheet: internSheet(e.sheet) } : {}),
        ...(e.fail ? { fail: e.fail } : {}),
      })),
    },
    result,
  );
};

// Sheets and edits, as budgetark.test.ts makes them.
const spec = (i: number): SyntheticProjectSpec => {
  const s = SYNTHETIC_PROJECTS[i];
  if (!s) throw new Error(`no synthetic project ${i}`);
  return s;
};
const base = (i: number): Sheet => syntheticSheet(spec(i));
const str = (text: string): CellValue => ({ kind: "string", text });
const num = (text: string): CellValue => ({ kind: "number", text });
const error = (text: string): CellValue => ({ kind: "error", text });
const copy = (sheet: Sheet): (CellValue | undefined)[][] => sheet.rows.map((r) => Array.from(r));
const rowOf = (sheet: Sheet, label: string): number => {
  const r = sheet.rows.findIndex((row) => row[1]?.kind === "string" && row[1].text === label);
  if (r < 0) throw new Error(`no row ${label}`);
  return r;
};
const withCell = (sheet: Sheet, label: string, col: number, value: CellValue | undefined): Sheet => {
  const rows = copy(sheet);
  const row = rows[rowOf(sheet, label)];
  if (!row) throw new Error(label);
  row[col] = value;
  return { ...sheet, rows };
};
const withCells = (sheet: Sheet, edits: readonly [string, number, CellValue | undefined][]): Sheet =>
  edits.reduce((s, [label, col, value]) => withCell(s, label, col, value), sheet);
const withRowAfter = (sheet: Sheet, label: string, row: (CellValue | undefined)[]): Sheet => {
  const rows = copy(sheet);
  rows.splice(rowOf(sheet, label) + 1, 0, row);
  return { ...sheet, rows };
};
const withoutRow = (sheet: Sheet, label: string): Sheet => {
  const rows = copy(sheet);
  rows.splice(rowOf(sheet, label), 1);
  return { ...sheet, rows };
};
const withHeader = (sheet: Sheet, edit: (h: (CellValue | undefined)[]) => void): Sheet => {
  const rows = copy(sheet);
  const header = rows[1];
  if (!header) throw new Error("no header row");
  edit(header);
  return { ...sheet, rows };
};
const withoutColumn = (sheet: Sheet, c: number): Sheet => ({
  ...sheet,
  rows: sheet.rows.map((r) => Array.from(r).filter((_, i) => i !== c)),
});
const relabel = (sheet: Sheet, from: string, to: string): Sheet => withCell(sheet, from, 1, str(to));
const monthNames = ["Januar", "Februar", "Marts", "April", "Maj", "Juni", "Juli", "August", "September", "Oktober", "November", "December"];

// Every synthetic sheet and the example project, as they are.
for (const [i, p] of SYNTHETIC_PROJECTS.entries()) parseCase(`synthetic ${p.number}`, base(i));
parseCase(`example ${EXAMPLE_PROJECT.number}`, syntheticSheet(EXAMPLE_PROJECT));
parseCase("synthetic 801, through 2025-06", syntheticSheet(spec(0), "2025-06"));
parseCase("synthetic 805, nothing booked yet", syntheticSheet(spec(4), "2025-12"));

// Years in month headers.
{
  const sheet = base(2);
  const yearless = withHeader(sheet, (h) => {
    h.forEach((v, i) => {
      if (v?.kind === "string") h[i] = str(v.text.replace(/ \d{4}$/, ""));
    });
  });
  parseCase("803, no year in any month header", yearless);
  parseCase("803, no year in any month header, startYear 2025", yearless, { startYear: 2025 });
  parseCase("803, no year in any month header, startYear and a file name", yearless, { startYear: 2025, fallbackTitle: "803 - Other" });
  parseCase("801, startYear where the headers give the year", base(0), { startYear: 1999 });
}
{
  const sheet = base(9);
  const placeholder = withHeader(sheet, (h) => {
    for (let i = 10; i < h.length; i++) h[i] = i === 10 ? str("januar") : str("mdr");
  });
  parseCase("810, a new case's placeholder month header", placeholder);
}

// Totals, groups and cells.
const steel = (sheet: Sheet) => sheet.rows[rowOf(sheet, "2 -Stål")]?.[5];
parseCase("801, a total that doesn't add up", withCell(base(0), "2 -Stål", 5, num("1")));
{
  const sheet = base(0);
  const v = steel(sheet);
  parseCase(
    "801, a group total nothing adds up to",
    withCell(sheet, "2 -Stål", 5, num(String(Number(v?.kind === "number" ? v.text : 0) + 100))),
  );
}
parseCase("801, remarks below the totals", {
  ...base(0),
  rows: [...base(0).rows, [undefined, str("Ring til kunden på 12345678"), num("5")]],
});
parseCase("801, #REF! in a figure column", withCell(base(0), "3 - Døre & Vinduer", 5, error("#REF!")));
parseCase("801, a number typed as text", withCell(base(0), "2 -Stål", 3, str("1.500")));
parseCase("801, #DIV/0! in the hourly rate", withCell(base(0), "Timesats", 12, error("#DIV/0!")));
parseCase("801, a boolean in a figure column", withCell(base(0), "7 - Affald", 4, { kind: "boolean", value: true }));
{
  // 801 runs six months; columns 16 and 17 are "mdr".
  const sheet = withCells(base(0), [
    ["7 - Affald", 16, num("1250")],
    ["7 - Affald", 17, str("note")],
    ["4 - Stillads og platform", 17, error("#N/A")],
    ["Entreprisesum (Underskrevet)", 16, num("0")],
  ]);
  parseCase("801, figures, a note and an error in unlabelled month columns", sheet);
}
parseCase(
  "801, figure texts Excel can write",
  withCells(base(0), [
    ["3 - Døre & Vinduer", 3, num("2.5E3")],
    ["4 - Stillads og platform", 3, num("258144.09999999998")],
    ["5 - VVS", 3, num("-0.005")],
    ["16 - Elektrikker", 3, num("1E+401")],
    ["17 - Diverse underleverandører", 3, num("abc")],
    ["7 - Affald", 3, num(" 12 ")],
    ["6 - Diverse byggemarked (materialer)", 2, str(" – ")],
  ]),
);
parseCase(
  "801, amounts far beyond 64-bit",
  withCells(base(0), [
    ["2 -Stål", 5, num("1E+300")],
    ["3 - Døre & Vinduer", 5, num("-9.99999999999999E+299")],
  ]),
);

// Lines.
{
  const sheet = base(0);
  const r = sheet.rows[rowOf(sheet, "Montage altaner (Timeløn)")] ?? [];
  const second = Array.from(r, (v, i) => (i === 1 ? str("Værksted (Akkord)") : v));
  parseCase("801, two lines feeding in-house labour", withRowAfter(sheet, "Montage altaner (Timeløn)", second));
  const vvs = sheet.rows[rowOf(sheet, "5 - VVS")] ?? [];
  parseCase(
    "801, two lines with the same cost number",
    withRowAfter(
      sheet,
      "7 - Affald",
      Array.from(vvs, (v, i) => (i === 1 ? str("5 - VVS ekstra") : v)),
    ),
  );
}
parseCase(
  "801, a budget line without a number",
  withRowAfter(base(0), "23 - Bonus", [undefined, str("Buffer:"), undefined, num("325000"), num("-325000"), num("0")]),
);
parseCase("801, piecework", relabel(base(0), "Montage altaner (Timeløn)", "Montage altaner (Akkord)"));
parseCase("801, montage as a word only", relabel(base(0), "Montage altaner (Timeløn)", "Montageøl og kaffe"));
parseCase(
  "801, kinds of revenue change",
  withCells(
    relabel(
      relabel(base(0), "Tillægsaftale nr. 1 Miljøsanering", "TILLÆG nr. 1 tilvalg af glas"),
      "Aftaleseddel Nr. 01 Ekstra lysninger (Eksempelvej)",
      "Aftalle  seddel 1 lysninger",
    ),
    [["Aftaleseddel Nr. 02 SKAL VÆRE UNDERSKREVET.", 4, num("4800")]],
  ),
);
// The review of #56: a row starting "Indtægter i alt" above the real total is no total, nor a change order.
parseCase(
  "801, an earlier row starting Indtægter i alt",
  withRowAfter(base(0), "Entreprisesum (Underskrevet)", [undefined, str("Indtægter i alt ekskl. tillæg"), num("0"), num("1")]),
);
// The review of #57 (its probe E2b): a memo row starting "Indtægter i alt" among the costs is never the total.
{
  const sheet = base(0);
  const rows = copy(sheet);
  rows.splice(rowOf(sheet, "Omkostninger i alt"), 0, [undefined, str("Indtægter i alt inkl. moms"), num("0"), num("1")]);
  parseCase("801, a row starting Indtægter i alt among the costs", { ...sheet, rows });
}
// The second review of #57: a change order like a cost row under an earlier "Indtægter i alt" row doesn't stop the look
// for the total.
for (const label of [
  "Tillæg 1 ekstra akkordarbejde",
  "Montage af ekstra værn (tillæg 2)",
  "Tillæg 3 timeløn efter regning",
  "2 - Tillæg ekstra værn",
  "Tillæg total",
]) {
  const extra = withRowAfter(base(0), "Entreprisesum (Underskrevet)", [
    undefined,
    str("Indtægter i alt ekskl. tillæg"),
    num("0"),
    num("1"),
  ]);
  parseCase(
    `801, an earlier Indtægter i alt row, then ${label}`,
    withRowAfter(extra, "Indtægter i alt ekskl. tillæg", [undefined, str(label), num("0"), num("60")]),
  );
}
parseCase("801, the total row with words after it", relabel(base(0), "Indtægter i alt", "Indtægter i alt ekskl. moms"));
parseCase("801, an allonge", relabel(base(0), "Tillægsaftale nr. 1 Miljøsanering", "Allonge 1 (ikke underskrevet)"));
// Each way a sheet says a change order isn't signed (FIN-007), in lower case and in the sheet's capitals; "ikke godkendt" as a
// status. And labels none of them marks: signed and saying so, a mark inside another word, "ikke godkendt" naming the work.
for (const mark of [...UNSIGNED_MARKS, ...UNSIGNED_STATUS_MARKS.map((m) => `(${m})`)]) {
  for (const text of [mark, mark.toUpperCase()]) {
    parseCase(`801, unsigned: ${text}`, relabel(base(0), "Tillægsaftale nr. 1 Miljøsanering", `Tillægsaftale nr. 1 ${text}`));
  }
}
for (const label of [
  "Tillægsaftale nr. 1 – ikke godkendt.",
  "Tillægsaftale nr. 1 (ikke\u2011underskrevet)",
  "Tillægsaftale nr. 1 ikke under\u00adskrevet",
  "Tillægsaftale nr. 1 (godkendt og underskrevet)",
  "Tillægsaftale nr. 1 Strandvej underskrevet",
  "Tillægsaftale nr. 1 Rikke godkendt 3/4",
  "Tillægsaftale nr. 1 Udskiftning af ikke godkendt vindue",
  "Tillægsaftale nr. 1 (tidl. ikke godkendt, nu underskrevet)",
]) {
  parseCase(`801, the label ${label}`, relabel(base(0), "Tillægsaftale nr. 1 Miljøsanering", label));
}
parseCase("801, labels in capitals", relabel(relabel(base(0), "Indtægter", "INDTÆGTER"), "Omkostninger i alt", "OMKOSTNINGER I ALT"));

// Titles.
for (const [label, title] of [
  ["no number", "Sags nr."],
  ["Sags nr.", "Sags nr. 735 AB Eksempel"],
  ["Sagsnr.", "Sagsnr. 717 - EF Eksempel"],
  ["seven digits", "7012345 - x"],
  ["a line break after the dash", "701 -\nAB Eksempel"],
  ["a line break in the name", "701 AB\nEksempel"],
  ["numbers joined", "812+812.1 - EF Eksempelgade 21 Etape II"],
] as const) {
  parseCase(`801, title with ${label}`, relabel(base(0), "801 - AB Solsikkehaven", title));
}
parseCase("801, title from the file name", relabel(base(0), "801 - AB Solsikkehaven", "Sags nr."), {
  fallbackTitle: "812+812.1 - EF Eksempelgade 21 Etape II",
});
parseCase("801, a file name without a number", relabel(base(0), "801 - AB Solsikkehaven", "Sags nr."), { fallbackTitle: "Budget" });

// Layout.
parseCase("801, without Omkostninger i alt", withoutRow(base(0), "Omkostninger i alt"));
parseCase(
  "801, without Entreprisesum and Indtægter i alt",
  withoutRow(withoutRow(base(0), "Entreprisesum (Underskrevet)"), "Indtægter i alt"),
);
parseCase("801, header below row 30", { ...base(0), rows: [...Array.from({ length: 30 }, () => []), ...base(0).rows] });
parseCase("801, header in the first row", { ...base(0), rows: base(0).rows.slice(1) });
parseCase("801, labels in column A", withoutColumn(base(0), 0));
parseCase("801, without the sales column", withoutColumn(base(0), 2));
parseCase("801, without Revideret projekt", withoutColumn(base(0), 5));
parseCase("801, without Budget reg. and Revideret projekt", withoutColumn(withoutColumn(base(0), 5), 4));
parseCase("801, without Indt./udg. til dato", withoutColumn(base(0), 8));
parseCase("Ark1, not a Budgetark", { name: "Ark1", rows: [[str("Faktureringsskema")]] });
parseCase("an empty sheet", { name: "Tom", rows: [] });
parseCase(
  "801, headers as other versions write them",
  withHeader(base(0), (h) => {
    h[2] = str("budget  salg");
    h[3] = str("Projektbudget");
    h[4] = str("Budget reg");
    h[8] = str("Indt/udg til dato");
  }),
);
parseCase(
  "801, every other name for a column",
  withHeader(base(0), (h) => {
    h[2] = str("Salgsbudget");
    h[4] = str("Budget regulering");
    h[5] = str("Revideret budget");
    h[8] = str("Indtægter/udgifter til dato");
  }),
);
parseCase(
  "801, the short other names",
  withHeader(base(0), (h) => {
    h[4] = str("Regulering");
    h[5] = str("Revideret");
    h[8] = str("Til dato");
  }),
);

// Month headers.
{
  const sheet = base(2);
  parseCase(
    "803, a header inside the month run that isn't a month",
    withHeader(sheet, (h) => {
      h[12] = str("Q3");
    }),
  );
  parseCase(
    "803, an error and a boolean in the month run",
    withHeader(sheet, (h) => {
      h[11] = error("#REF!");
      h[13] = { kind: "boolean", value: false };
    }),
  );
  parseCase(
    "803, a year outside 1990–2100",
    withHeader(sheet, (h) => {
      h[12] = str("Oktober 1989");
    }),
  );
  const header = sheet.rows[1] ?? [];
  parseCase(
    "803, two months swapped",
    withHeader(sheet, (h) => {
      h[12] = header[13];
      h[13] = header[12];
    }),
  );
}
{
  const sheet = base(0);
  const n = parseBudgetark(sheet).months.length;
  const withMonths = (first: string, rest: number[]) =>
    withHeader(sheet, (h) => {
      const labels = [first, ...rest.map((i) => monthNames[i % 12] ?? "")].slice(0, n);
      for (let i = 0; i < n; i++) h[10 + i] = str(labels[i] ?? "");
    });
  const run = (from: number) => Array.from({ length: n }, (_, k) => from + k);
  parseCase("801, Maj then April", withMonths("Marts 2025", [4, 3, ...run(5)]));
  parseCase("801, April twice", withMonths("Marts 2025", [3, 3, ...run(4)]));
  parseCase("801, into a new year", withMonths("Oktober 2025", run(10)));
  parseCase("801, a month skipped", withMonths("Marts 2025", run(4)));
  parseCase(
    "801, a gap up to a header with its year",
    withHeader(sheet, (h) => {
      for (let i = 0; i < n; i++) h[10 + i] = str(["November 2025", "December", "Marts 2026"][i] ?? monthNames[(i + 1) % 12] ?? "");
    }),
  );
  parseCase(
    "801, a gap before the first year",
    withHeader(sheet, (h) => {
      for (let i = 0; i < n; i++) h[10 + i] = str(["November", "Februar 2026"][i] ?? monthNames[i % 12] ?? "");
    }),
  );
  const months = parseBudgetark(sheet).months.map((m) => m.month ?? "");
  const serial = (ym: string, offset: number) => {
    const [y = 0, m = 1] = ym.split("-").map(Number);
    return String(Date.UTC(y, m - 1, 1) / 86_400_000 + offset);
  };
  const short = ["jan.", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sept", "okt", "nov", "dec"];
  const forms = (ym: string, i: number, offset: number): CellValue => {
    const [y = "", m = ""] = ym.split("-");
    switch (i % 4) {
      case 0:
        return num(serial(ym, offset));
      case 1:
        return str(`${short[Number(m) - 1]} ${y.slice(2)}`);
      case 2:
        return str(`${y}-${m}`);
      default:
        return str(`${Number(m)}/${y}`);
    }
  };
  parseCase(
    "801, month headers as date cells, abbreviations and numbers",
    withHeader(sheet, (h) => {
      months.forEach((ym, i) => {
        h[10 + i] = forms(ym, i, 25569);
      });
    }),
  );
  parseCase("801, month headers as 1904 date cells", {
    ...withHeader(sheet, (h) => {
      months.forEach((ym, i) => {
        h[10 + i] = num(`${serial(ym, 24107)}.5`);
      });
    }),
    date1904: true,
  });
  parseCase("801, 1900 date cells read in a 1904 workbook", {
    ...withHeader(sheet, (h) => {
      months.forEach((ym, i) => {
        h[10 + i] = num(serial(ym, 25569));
      });
    }),
    date1904: true,
  });
}
{
  const sheet = base(0);
  const rows = copy(sheet);
  const h = rows[1] ?? [];
  h[4] = str("Reg.");
  h[h.length] = str("Regulering");
  parseCase("801, a notes column called Regulering", { ...sheet, rows });
  const left = copy(sheet);
  const lh = left[1] ?? [];
  lh[0] = num("46023");
  lh[1] = str("Juni");
  parseCase("801, month-like cells left of the figures", { ...sheet, rows: left });
  const notes = copy(sheet);
  const nh = notes[1] ?? [];
  const noteCol = nh.length;
  nh[noteCol] = str("Bemærkning");
  const st = notes[rowOf(sheet, "2 -Stål")] ?? [];
  st[noteCol] = str("aftalt med leverandøren");
  const fragt = notes[rowOf(sheet, "15 - Fragt på altan materialer:")] ?? [];
  fragt[4] = str("-");
  parseCase("801, a notes column and a dash", { ...sheet, rows: notes });
}

// Sales calculations.
{
  const sheet = base(8);
  const rows = sheet.rows.map((r) =>
    r[1]?.kind === "string" && r[1].text.startsWith("Entreprisesum") ? Array.from(r, (v, i) => (i === 2 ? undefined : v)) : r,
  );
  parseCase("809, a sales calculation without the contract", { ...sheet, rows });
  parseCase("801, a sales figure on a change only", withCell(base(0), "Tillægsaftale nr. 1 Miljøsanering", 2, num("38500")));
}

// The finder.
const forside = (i: number) => base(i);
const notBudgetark = (name: string): Sheet => ({ name, rows: [[str(name)], [str("Faktura"), str("Beløb")]] });
const missingColumns: Sheet = withoutColumn(base(0), 8);
const noTitle: Sheet = relabel(base(0), "801 - AB Solsikkehaven", "Sags nr.");
const missingRows: Sheet = withoutRow(base(0), "Omkostninger i alt");
await findCase("one sheet", [{ name: "Forside", hidden: false, sheet: forside(0) }]);
await findCase("the Budgetark after another sheet", [
  { name: "Faktura", hidden: false, sheet: notBudgetark("Faktura") },
  { name: "Forside", hidden: false, sheet: forside(1) },
]);
await findCase("two Budgetark sheets", [
  { name: "Forside", hidden: false, sheet: forside(0) },
  { name: "Kopi", hidden: false, sheet: forside(1) },
  { name: "Noter", hidden: false, sheet: notBudgetark("Noter") },
]);
await findCase("visible sheets first, then the hidden Budgetark", [
  { name: "Gammel", hidden: true, sheet: forside(2) },
  { name: "Faktura", hidden: false, sheet: notBudgetark("Faktura") },
]);
await findCase("a hidden Budgetark after a visible one", [
  { name: "Skjult", hidden: true, sheet: forside(2) },
  { name: "Forside", hidden: false, sheet: forside(3) },
]);
await findCase("a sheet that can't be read", [
  { name: "Ødelagt", hidden: false, fail: "error" },
  { name: "Forside", hidden: false, sheet: forside(0) },
]);
await findCase("past the workbook's limits", [
  { name: "S1", hidden: false, sheet: notBudgetark("S1") },
  { name: "S2", hidden: false, sheet: missingColumns },
  { name: "S3", hidden: false, fail: "limit" },
  { name: "S4", hidden: false, sheet: forside(0) },
  { name: "S5", hidden: true, sheet: forside(1) },
]);
await findCase("no Budgetark: the sheet that got furthest", [
  { name: "A", hidden: false, sheet: notBudgetark("A") },
  { name: "B", hidden: false, sheet: noTitle },
  { name: "C", hidden: false, sheet: missingColumns },
  { name: "D", hidden: true, sheet: missingRows },
  { name: "E", hidden: false, sheet: noTitle },
]);
await findCase("twenty sheets tried, not more", [
  ...Array.from({ length: 21 }, (_, i) => ({ name: `Ark${i + 1}`, hidden: false, sheet: notBudgetark(`Ark${i + 1}`) })),
  {
    name: "Forside",
    hidden: false,
    sheet: forside(0),
  },
]);
await findCase("no sheets", []);
await findCase("only broken sheets", [
  { name: "A", hidden: false, fail: "error" },
  { name: "B", hidden: true, fail: "error" },
]);
{
  const sheet = base(0);
  const months = parseBudgetark(sheet).months.map((m) => m.month ?? "");
  const dated = withHeader(sheet, (h) => {
    months.forEach((ym, i) => {
      const [y = 0, m = 1] = ym.split("-").map(Number);
      h[10 + i] = num(String(Date.UTC(y, m - 1, 1) / 86_400_000 + 24107));
    });
  });
  await findCase("a 1904 workbook with date cells as month headers", [{ name: "Forside", hidden: false, sheet: dated }], true);
}
await findCase(
  "the number from the file name",
  [
    { name: "Faktura", hidden: false, sheet: notBudgetark("Faktura") },
    { name: "Forside", hidden: false, sheet: noTitle },
  ],
  false,
  { fallbackTitle: "801 - AB Solsikkehaven", startYear: 2025 },
);

// Numbers, month headers and header keys on their own.
for (const text of [
  "0",
  "-0",
  "12",
  "12.30",
  "00012.500",
  "1.5E-2",
  "1.5e3",
  "-1.0000000009313226E-2",
  "258144.09999999998",
  "1.0049999999999999",
  "0.005",
  "-0.005",
  "-0.004",
  "999.995",
  "-999.995",
  "9.99999999999999999e2",
  "1e400",
  "1e+0400",
  "1e401",
  "1E-401",
  "1E-400",
  "-0.0000001",
  "123456789012345678901234567890.125",
  " 12 ",
  " 12 ",
  "+1",
  "1.",
  ".5",
  "1e",
  "1e+",
  "--1",
  "abc",
  "",
  "-",
  "١٢",
]) {
  record(`amount ${JSON.stringify(text)}`, { kind: "amount", text }, { plain: plainDecimal(text), amount: excelAmount(text) });
}
for (const [plain, places] of [
  ["12.3", 2],
  ["1.995", 2],
  ["-1.995", 2],
  ["0.5", 0],
  ["-0.5", 0],
  ["-0.4", 0],
  ["9.99", 1],
  ["99.95", 1],
  ["12", 0],
  ["0.125", 2],
] as const) {
  record(`round ${plain} to ${places}`, { kind: "round", plain, places }, roundDecimal(plain, places));
}
for (const values of [
  ["0.1", "0.2", null, "-0.3"],
  ["1620089", "-113367.2", "46400"],
  [],
  [null],
  ["-0.05"],
  ["0.5", "-0.55"],
  ["999999999999999999999999999999.99", "0.01"],
] as (string | null)[][]) {
  record(`sum ${JSON.stringify(values)}`, { kind: "sum", values }, sumAmounts(values));
}
const headerCells: [CellValue | undefined, boolean][] = [
  ...[
    "Januar",
    "jan. 26",
    "jan.26",
    "Jan-26",
    "Sept 2025",
    "sept.",
    "okt-25",
    "Oct '25",
    "Maj 2026",
    "maj.",
    "DEC",
    "juni '26",
    "juni -/ 26",
    "april 2026 26",
    "jan 202",
    "Jan 1989",
    "Jan 2101",
    "Jan 1990",
    "2026-03",
    "2026-1-5",
    "2026/12/31",
    "2026-123",
    "3/2026",
    "1.2026",
    "31.01.2026",
    "13/2026",
    "0/2026",
    "mdr",
    "MDR",
    " mdr ",
    "Q3",
    "Bemærkning",
    "November 2026 (foreløbig)",
    "maj (prognose)",
    "2026-03 (est.)",
    "31.01.2026 (Ææ)",
    "Jan-26(note)",
    "Januar  (foreløbig)",
    "Januar (2026)",
    "Januar (2026 x)",
    "(foreløbig)",
    " (foreløbig)",
    "Q3 (foreløbig)",
    "Bemærkning (intern)",
    "Jan (a) (b)",
    "Jan (a)b)",
    "Jan (a",
    "Jan a)",
    "Jan ()",
    "Jan (élan)",
    "Ææ",
    "   ",
    "",
  ].map((t): [CellValue, boolean] => [str(t), false]),
  ...["46023", "44561", "12", "20000", "80000", "80000.5", "19999.999", "4.6023E4", " 46023 ", "0x0000B3C7", "Infinity", ""].map(
    (t): [CellValue, boolean] => [num(t), false],
  ),
  [num("44561"), true],
  [num("46023.9"), true],
  [{ kind: "boolean", value: true }, false],
  [error("#REF!"), false],
  [undefined, false],
];
for (const [cell, date1904] of headerCells) {
  record(
    `month header ${JSON.stringify(cell ?? null)}${date1904 ? " (1904)" : ""}`,
    { kind: "monthHeader", cell: compactCell(cell), date1904 },
    readMonthHeader(cell, date1904),
  );
}
for (const text of [
  "Budget PROJEKT",
  "Indt./udg. til dato",
  "Indtægter/udgifter til dato",
  "Før opstart",
  "  Budget  reg. ",
  "Résumé ﬁ²",
  "ÆØÅ æøå",
  "İstanbul",
  "Ｂｕｄｇｅｔ",
]) {
  record(`header key ${JSON.stringify(text)}`, { kind: "headerKey", text }, headerKey(text));
}

// One row, sheet and case per line keeps the file small and its diffs readable.
const output = `{"version":1,"rows":[\n${rowTable.join(",\n")}\n],"sheets":[\n${sheetTable.join(",\n")}\n],"cases":[\n${cases.join(",\n")}\n]}\n`;

const [mode, arg] = process.argv.slice(2);
if (mode === "--dump") {
  const text = arg === undefined ? undefined : results.get(arg);
  if (text === undefined) {
    console.error(`No case named ${JSON.stringify(arg)}. Cases:\n${[...results.keys()].join("\n")}`);
    process.exit(1);
  }
  console.log(text);
} else if (mode === "--check") {
  let current = "";
  try {
    current = readFileSync(OUT, "utf8");
  } catch {}
  if (current !== output) {
    console.error(`${OUT} isn't what the TypeScript parser says today. Run: bun scripts/budgetark-cases.ts`);
    process.exit(1);
  }
  console.log(`${OUT}: ${cases.length} cases, current`);
} else {
  writeFileSync(OUT, output);
  console.log(`${OUT}: ${cases.length} cases, ${rowTable.length} rows, ${sheetTable.length} sheets, ${output.length} bytes written`);
}
