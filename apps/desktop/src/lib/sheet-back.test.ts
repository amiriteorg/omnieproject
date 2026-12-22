import { type Calculation, calculate, type ProjectBudget, type ProjectPaymentPlan, type ProjectStade } from "@omnie/finance";
import { type DesktopUi, desktopUi } from "@omnie/localization";
import { cellName, type MadeCell, makeWorkbook, platformCompression, serialOf } from "@omnie/workbook";
import { describe, expect, it } from "vitest";
import { type BudgetFile, budgetBook, budgetFromSheet } from "./budget-file.ts";
import { calculationBook } from "./calculation-file.ts";
import type { Book, BookCell } from "./export.ts";
import { type HoursFile, hoursBook, hoursFromSheet } from "./hours-file.ts";
import type { Sheet } from "./my-hours.ts";
import { type PlanFile, paymentPlanBook, paymentPlanFromSheet } from "./payment-plan-file.ts";
import { readDay, readMonth, type SheetRead, SheetReader, sheetProblemText, sheetRead, sheetRows } from "./sheet-back.ts";
import { changedSince, stamped, writtenOver } from "./sheet-check.ts";
import { type StadeFile, stadeBook, stadeFromSheet } from "./stade-file.ts";
import { Desk } from "./workbooks/desk.ts";

// Each record worked in as a spreadsheet and read back: made as its workbook, opened as Regneark opens it, changed there,
// saved and read. Invented figures only. (That Rust writes the same books is e2e/sheet-back-checks.mjs's.)

const t = desktopUi("da");
const WHEN = "22.12.2026 10.00";

const madeCell = (c: Exclude<BookCell, null>): MadeCell => {
  if (c.kind === "text") return c.text === "" ? null : c.text;
  if (c.kind === "count") return c.count;
  if (c.kind === "amount") return Number(c.amount);
  if (c.kind === "number") return Number(c.number);
  if (c.kind === "percent") return Number(c.percent) / 100;
  if (c.kind === "formula") return { formula: c.formula };
  const [y, m, d] = c.date.split("-").map(Number) as [number, number, number];
  return serialOf(y, m - 1, d);
};
const bytesOf = (book: Book): Promise<Uint8Array> =>
  makeWorkbook(
    book.sheets.map((s) => ({
      name: s.name,
      cells: Object.fromEntries(
        s.rows.flatMap((r, i) => r.cells.flatMap((c, j) => (c === null ? [] : [[cellName(i, j), [madeCell(c)] as const]]))),
      ),
    })),
    platformCompression,
  );
const deskOf = async (book: Book) => Desk.open(await bytesOf(book));
/** What Omnie worked out beside each formula is what the sheet works out itself. */
const agrees = (book: Book, desk: Desk) => {
  let formulas = 0;
  for (const [i, r] of (book.sheets[0]?.rows ?? []).entries())
    for (const [j, c] of r.cells.entries()) {
      if (c?.kind !== "formula") continue;
      formulas += 1;
      const value = desk.cell({ sheet: 0, row: i, column: j })?.value ?? null;
      if (c.amount === undefined) expect([cellName(i, j), value]).toEqual([cellName(i, j), ""]);
      else expect(Math.abs(Number(value) - Number(c.amount)), `${cellName(i, j)} ${String(value)} ${c.amount}`).toBeLessThan(0.005001);
    }
  return formulas;
};
const place = (name: string) => {
  const [, letters = "", row = ""] = /^([A-Z]+)(\d+)$/.exec(name) ?? [];
  return { sheet: 0, row: Number(row) - 1, column: [...letters].reduce((a, l) => a * 26 + l.charCodeAt(0) - 64, 0) - 1 };
};
/** Typed in a cell, as a person types it. */
const type = (desk: Desk, typed: Readonly<Record<string, string>>) => {
  for (const [name, text] of Object.entries(typed)) {
    const at = place(name);
    const read = desk.understand(text, at);
    if ("problem" in read) throw new Error(`${name}: ${read.problem}`);
    desk.change([{ ...at, ...read }]);
  }
};
const back = async <T>(desk: Desk, mark: string, read: (rows: NonNullable<Awaited<ReturnType<typeof sheetRows>>>) => SheetRead<T>) => {
  const rows = await sheetRows(await desk.save(), mark);
  if (rows === null) throw new Error("no sheet");
  return read(rows);
};
const value = <T>(read: SheetRead<T>): T => {
  if (!read.ok) throw new Error(JSON.stringify(read));
  return read.value;
};
const problems = (read: SheetRead<unknown>) => (!read.ok && read.reason === "problems" ? read.problems : read);

const CALC = "0b9e41aa-0000-4000-8000-000000000001";
const FIRST = "0b9e41aa-0000-4000-8000-000000000002";
const ORDER = "0b9e41aa-0000-4000-8000-000000000003";
const OTHER = "0b9e41aa-0000-4000-8000-000000000004";

describe("a budget back from its sheet", () => {
  const budget: ProjectBudget = {
    format: 1,
    currency: "DKK",
    stage: "original",
    basis: { kind: "calculation", id: CALC, version: 3 },
    revenue: "5000000",
    lines: [
      { number: "1", name: "Montage", cost: "1250000.00" },
      { number: "2.1", name: "Stål", cost: "1800000.5" },
      { number: "12", name: "Glas", cost: "699999.5" },
    ],
    reason: "Første linje\nanden linje",
  };
  const file: BudgetFile = {
    title: "048: Oprindeligt budget",
    madeFrom: "En kalkulation.",
    stage: "Oprindeligt budget",
    beforeStage: null,
    budget,
    before: null,
    when: WHEN,
  };
  const read = (desk: Desk, f = file, lang: "da" | "en" = "da", ui: DesktopUi = t) =>
    back(desk, "omnie-budget:1", (rows) => budgetFromSheet(ui, lang, rows, f));

  it("unchanged is the budget itself, its line breaks and decimals too", async () => {
    const book = budgetBook(t, file);
    const desk = await deskOf(book);
    expect(agrees(book, desk)).toBeGreaterThan(3);
    expect(value(await read(desk))).toBe(budget);
    // In a file read with Omnie in the other language, the columns stand where they were.
    expect(value(await read(desk, file, "en", desktopUi("en")))).toBe(budget);
  });
  it("takes a revenue, a cost worked out by a formula, a line put in and one taken out, and a new reason", async () => {
    const desk = await deskOf(budgetBook(t, file));
    type(desk, { D6: "5.250.000,50", D12: "=1000000/3", C19: "Ny begrundelse" });
    await desk.shape({ kind: "insert", sheet: 0, axis: "row", at: 13, count: 1 });
    type(desk, { B14: "3", C14: "Stillads", D14: "42.500" });
    await desk.shape({ kind: "remove", sheet: 0, axis: "row", at: 14, count: 1 });
    expect(value(await read(desk))).toEqual({
      ...budget,
      revenue: "5250000.5",
      lines: [
        { number: "1", name: "Montage", cost: "333333.33" },
        { number: "2.1", name: "Stål", cost: "1800000.5" },
        { number: "3", name: "Stillads", cost: "42500" },
      ],
      reason: "Ny begrundelse",
    });
  });
  it("reads the columns where they now are, and says when one is gone", async () => {
    const desk = await deskOf(budgetBook(t, file));
    await desk.shape({ kind: "insert", sheet: 0, axis: "column", at: 2, count: 1 });
    type(desk, { E12: "7" });
    expect(value(await read(desk)).lines[0]).toEqual({ number: "1", name: "Montage", cost: "7" });
    await desk.shape({ kind: "remove", sheet: 0, axis: "column", at: 4, count: 1 });
    expect(problems(await read(desk))).toContainEqual({ cell: "D11", problem: "no-column" });
  });
  it("changes nothing where a cell can't be read, and says which; nor where the sheet is another's", async () => {
    const desk = await deskOf(budgetBook(t, file));
    type(desk, { D12: "mange penge", B13: "1" });
    const got = await read(desk);
    expect(problems(got)).toEqual([{ cell: "D12", problem: "not-a-number" }]);
    if (!got.ok) expect(sheetProblemText(t, "b.xlsx", got)).toBe("Regnearket blev ikke læst: D12: ikke et tal. Intet er ændret.");
    type(desk, { D12: "5" });
    expect(problems(await read(desk))).toEqual([{ cell: "B13", problem: "duplicate" }]);
    const other = { ...file, budget: { ...budget, basis: { ...budget.basis, id: FIRST } } };
    expect(await read(desk, other)).toEqual({ ok: false, reason: "other" });
    expect(await sheetRows(await desk.save(), "omnie-stade:1")).toBe(null);
  });
  it("a revision is read from its own column, not the one it revises", async () => {
    const revision: ProjectBudget = {
      ...budget,
      stage: "revision",
      basis: { kind: "budget", id: FIRST, version: 1 },
      lines: [{ number: "1", name: "Montage", cost: "1450000" }],
      reason: "",
    };
    const f: BudgetFile = { ...file, stage: "Revision 1", beforeStage: "Oprindeligt budget", budget: revision, before: budget };
    const desk = await deskOf(budgetBook(t, f));
    expect(value(await read(desk, f))).toBe(revision);
    type(desk, { E12: "1.500.000" });
    expect(value(await read(desk, f))).toEqual({ ...revision, lines: [{ number: "1", name: "Montage", cost: "1500000" }] });
  });
});

describe("a payment plan back from its sheet", () => {
  const plan: ProjectPaymentPlan = {
    format: 1,
    currency: "DKK",
    contract: { kind: "stated", amount: "1000000" },
    vatPercent: "25",
    termsDays: 8,
    milestones: [
      {
        id: "a",
        name: "Opstart",
        phase: "opstart",
        due: "2027-01-15",
        amount: "300000",
        changeOrder: null,
        invoice: "1043",
        paid: "2027-01-29",
      },
      { id: "b", name: "Udførelse", phase: "udfoerelse", due: null, amount: "600000", changeOrder: null, invoice: null },
      { id: "c", name: "Ekstra tag", phase: null, due: null, amount: "-1250.55", changeOrder: ORDER, invoice: null },
    ],
    note: "",
  };
  const file: PlanFile = {
    title: "048: betalingsplan",
    project: "048",
    plan,
    contract: "1000000",
    orders: new Map([
      [ORDER, "AS-1"],
      [OTHER, "AS-2"],
    ]),
    when: WHEN,
  };
  const read = (desk: Desk) => back(desk, "omnie-payment-plan:1", (rows) => paymentPlanFromSheet(t, "da", rows, file));

  it("unchanged is the plan itself; its shares, VAT, totals and what is missing are the sheet's own sums", async () => {
    const book = paymentPlanBook(t, "da", file);
    const desk = await deskOf(book);
    expect(agrees(book, desk)).toBe(3 * 3 + 3 + 1 + 3);
    // 100.000 short: a change order's instalment isn't the contract's.
    expect(desk.cell(place("F8"))?.value).toBe(100000);
    expect(value(await read(desk))).toBe(plan);
  });
  it("takes dates, phases, numbers and a new instalment, and follows what is missing", async () => {
    const desk = await deskOf(paymentPlanBook(t, "da", file));
    type(desk, { D12: "1-3-2027", C12: "Aflevering", J12: "1050", K11: "", I13: "as-2" });
    await desk.shape({ kind: "insert", sheet: 0, axis: "row", at: 12, count: 1 });
    type(desk, { B13: "Rest", F13: "100.000" });
    expect(desk.cell(place("F8"))?.value).toBe(0);
    const next = value(await read(desk));
    const { paid: _, ...first } = plan.milestones[0] as (typeof plan.milestones)[0];
    expect(next.milestones[0]).toEqual(first);
    expect(next.milestones[1]).toEqual({ ...plan.milestones[1], due: "2027-03-01", phase: "aflevering", invoice: "1050" });
    expect(next.milestones[2]).toMatchObject({ name: "Rest", amount: "100000", phase: null, due: null, changeOrder: null, invoice: null });
    expect(next.milestones[3]).toEqual({ ...plan.milestones[2], changeOrder: OTHER });
  });
  it("says a phase, a date, a change order it doesn't know, each by its cell", async () => {
    const desk = await deskOf(paymentPlanBook(t, "da", file));
    type(desk, { C11: "Pause", D12: "efter jul", I12: "AS-9", F6: "125" });
    expect(problems(await read(desk))).toEqual([
      { cell: "C11", problem: "not-a-phase" },
      { cell: "I12", problem: "not-a-change-order" },
      { cell: "D12", problem: "not-a-date" },
    ]);
    type(desk, { C11: "", D12: "", I12: "" });
    expect(problems(await read(desk))).toEqual([{ cell: "F6", problem: "out-of-range" }]);
  });

  it("works out an instalment written in the empty last row, and is empty there until then", async () => {
    const book = paymentPlanBook(t, "da", file);
    const end = (book.sheets[0]?.rows.findIndex((r) => r.cells[0]?.kind === "text" && r.cells[0].text === "end") ?? -1) + 1;
    const desk = await deskOf(book);
    const said = (c: string) => desk.cell(place(`${c}${end}`))?.value ?? null;
    const total = Number(desk.cell(place(`H${end + 1}`))?.value);
    expect(["E", "G", "H"].map(said)).toEqual(["", "", ""]);
    type(desk, { [`B${end}`]: "Rate, ny", [`F${end}`]: "100000" });
    expect(["G", "H"].map(said)).toEqual([25000, 125000]);
    expect(Number(desk.cell(place(`H${end + 1}`))?.value) - total).toBeCloseTo(125000, 2);
  });

  it("knows whether the plan was changed since, and which of its own figures were written over", async () => {
    const made = stamped(paymentPlanBook(t, "da", file), "da");
    const desk = await deskOf(made);
    const at = async () => {
      const sheet = await sheetRead(await desk.save(), "omnie-payment-plan:1");
      if (!sheet) throw new Error("no sheet");
      return sheet;
    };
    const now = (f: PlanFile) => paymentPlanBook(t, "da", f);
    expect([changedSince(await at(), now({ ...file, when: "senere" }), "da"), writtenOver(await at(), now(file))]).toEqual([false, []]);
    const [first] = file.plan.milestones;
    if (!first) throw new Error("no instalment");
    const later = { ...file, plan: { ...file.plan, milestones: [{ ...first, name: "Omdøbt" }, ...file.plan.milestones.slice(1)] } };
    expect([changedSince(await at(), now(later), "da"), changedSince(await at(), now(later), "en")]).toEqual([true, false]);
    type(desk, { E11: "40", B11: "Ny tekst" });
    expect(writtenOver(await at(), now(file))).toEqual(["E11"]);
    // Read as before it held the word of what it was made from.
    expect(value(paymentPlanFromSheet(t, "da", (await at()).rows, file)).milestones[0]?.name).toBe("Ny tekst");
    // A column put in before it: its share is found by its head.
    await desk.shape({ kind: "insert", sheet: 0, axis: "column", at: 2, count: 1 });
    expect(writtenOver(await at(), now(file))).toEqual(["F11"]);
  });
});

describe("a stade back from its sheet", () => {
  const stade: ProjectStade = {
    format: 1,
    currency: "DKK",
    parts: [
      { id: "whole", name: "Hele projektet", value: "900000" },
      { id: "extra", name: "Aftaleseddel 1", value: "100000.33" },
    ],
    months: [
      { month: "2026-10", percents: { whole: "20" }, note: "" },
      { month: "2026-11", percents: { extra: "50", whole: "33.33" }, note: "Regn i uge 47" },
    ],
    note: "",
  };
  const file: StadeFile = {
    title: "048: stade",
    project: "048",
    stade,
    invoiced: (m) => (m === "2026-10" ? "150000" : null),
    today: "2026-12-22",
    when: WHEN,
  };
  const read = (desk: Desk, f = file) => back(desk, "omnie-stade:1", (rows) => stadeFromSheet(t, "da", rows, f));

  it("unchanged is the stade itself; the work done and the whole's percent are the sheet's own sums", async () => {
    const book = stadeBook(t, "da", file);
    const desk = await deskOf(book);
    expect(agrees(book, desk)).toBe(1 + 2 + 2 + 1);
    expect(value(await read(desk))).toBe(stade);
  });
  it("takes a month as a column, however it is written, and a part as a row", async () => {
    const desk = await deskOf(stadeBook(t, "da", file));
    type(desk, { F5: "december 2026", F6: "45,5", F7: "100", F13: "Taget er lukket" });
    await desk.shape({ kind: "insert", sheet: 0, axis: "row", at: 6, count: 1 });
    type(desk, { B7: "Altan", C7: "50.000", F7: "10" });
    const next = value(await read(desk));
    expect(next.parts.map((p) => [p.name, p.value])).toEqual([
      ["Hele projektet", "900000"],
      ["Altan", "50000"],
      ["Aftaleseddel 1", "100000.33"],
    ]);
    const added = next.parts[1]?.id ?? "";
    expect(next.months.slice(0, 2)).toEqual(stade.months);
    expect(next.months[2]).toEqual({ month: "2026-12", percents: { whole: "45.5", [added]: "10", extra: "100" }, note: "Taget er lukket" });
  });
  it("refuses more than 100 %, a month twice, one not here yet, and figures under no month", async () => {
    const desk = await deskOf(stadeBook(t, "da", file));
    type(desk, { D6: "120", F5: "2026-10", G5: "2027-02", H6: "5" });
    expect(problems(await read(desk))).toEqual([
      { cell: "D6", problem: "out-of-range" },
      { cell: "F5", problem: "duplicate" },
      { cell: "G5", problem: "ahead" },
      { cell: "H5", problem: "missing" },
    ]);
  });
  it("says a percent typed with its sign, never half a percent", async () => {
    // The audit of 2026-12-22: 55 % typed in the sheet came back as 0,55 %.
    const desk = await deskOf(stadeBook(t, "da", file));
    type(desk, { D6: "55 %" });
    const got = await read(desk);
    expect(problems(got)).toEqual([{ cell: "D6", problem: "share" }]);
    if (!got.ok) expect(sheetProblemText(t, "b.xlsx", got)).toContain("D6: skriv 55 for 55 %");
  });
  it("keeps the months a sheet has no room for", async () => {
    const months = Array.from({ length: 70 }, (_, i) => ({
      month: `${2020 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`,
      percents: { whole: String(i), extra: "1" },
      note: "",
    }));
    const long = { ...file, stade: { ...stade, months } };
    const desk = await deskOf(stadeBook(t, "da", long));
    expect(value(await read(desk, long))).toBe(long.stade);
    await desk.shape({ kind: "remove", sheet: 0, axis: "row", at: 6, count: 1 });
    const next = value(await read(desk, long));
    expect(next.months.length).toBe(70);
    expect(next.months.every((m) => !("extra" in m.percents))).toBe(true);
  });
});

describe("a month's hours back from its sheet", () => {
  const sheet: Sheet = {
    format: 1,
    person: "u1",
    name: "Kim Prøve",
    month: "2026-12",
    days: [
      { date: "2026-12-01", lines: [{ project: "048", hours: "7.5", note: "Montage" }] },
      {
        date: "2026-12-02",
        lines: [
          { project: "051", hours: "4", note: "" },
          { project: "048", hours: "3.50", note: "" },
          { project: "048", hours: "1", note: "Oprydning" },
        ],
      },
    ],
    note: "",
  };
  const file: HoursFile = {
    title: "Kim Prøve: december 2026",
    sheet,
    projects: [
      { project: "048", name: "Prøvevej 1" },
      { project: "051", name: "Eksempelgade 2" },
    ],
    closed: (d) => (d === "2026-12-01" ? "locked" : d > "2026-12-22" ? "ahead" : null),
    when: WHEN,
  };
  const read = (desk: Desk) => back(desk, "omnie-hours:1", (rows) => hoursFromSheet(t, "da", rows, file));

  it("unchanged is the month itself; each day's and project's total the sheet's own sums", async () => {
    const book = hoursBook(t, "da", file);
    const desk = await deskOf(book);
    expect(agrees(book, desk)).toBe(31 + 1 + 2);
    expect(desk.cell(place("D7"))?.value).toBe(8.5);
    expect(value(await read(desk))).toBe(sheet);
  });
  it("takes hours in either project, keeping the notes of the lines there", async () => {
    const desk = await deskOf(hoursBook(t, "da", file));
    type(desk, { E7: "5,25", E8: "7,5" });
    const next = value(await read(desk));
    expect(next.days[0]).toBe(sheet.days[0]);
    expect(next.days[1]?.lines).toEqual([
      { project: "051", hours: "4", note: "" },
      { project: "048", hours: "5.25", note: "Oprydning" },
    ]);
    expect(next.days[2]).toEqual({ date: "2026-12-03", lines: [{ project: "048", hours: "7.5", note: "" }] });
  });
  it("finds a project moved, or headed by its number alone", async () => {
    const desk = await deskOf(hoursBook(t, "da", file));
    await desk.shape({ kind: "insert", sheet: 0, axis: "column", at: 4, count: 1 });
    type(desk, { E5: "051", F5: "048 Prøvevej 1", G5: "", F8: "2" });
    const read051 = await read(desk);
    // The column that had 051 has no head now, and has hours.
    expect(problems(read051)).toEqual([{ cell: "G5", problem: "missing" }]);
    type(desk, { G7: "", E7: "4" });
    expect(value(await read(desk)).days[2]).toEqual({ date: "2026-12-03", lines: [{ project: "048", hours: "2", note: "" }] });
  });
  it("refuses a day approved or to come, hours not to the quarter, a day over 24, and a project they aren't on", async () => {
    const desk = await deskOf(hoursBook(t, "da", file));
    type(desk, { E6: "8", E29: "7", E8: "0,3125", E9: "20", F9: "5", G5: "099" });
    expect(problems(await read(desk))).toEqual([
      { cell: "G5", problem: "not-on" },
      { cell: "C6", problem: "locked" },
      { cell: "E8", problem: "quarters" },
      { cell: "D9", problem: "out-of-range" },
      { cell: "C29", problem: "ahead" },
    ]);
  });
});

describe("what a person writes", () => {
  it("a day", () => {
    const said = ["22-12-2026", "22.12.26", "2026-12-22", "22/12/2026", serialOf(2026, 11, 22), "31-02-2026", "snart", 5, null];
    expect(said.map(readDay)).toEqual([...Array(5).fill("2026-12-22"), null, null, null, null]);
  });
  it("a month, in either language", () => {
    const said = [
      "december 2026",
      "dec. 2026",
      "Dec 26",
      "12-2026",
      "2026-12",
      "1.12.2026",
      serialOf(2026, 11, 1),
      "Okt 2026",
      "maj 2026",
      "May 2026",
    ];
    expect(said.map(readMonth)).toEqual([...Array(7).fill("2026-12"), "2026-10", "2026-05", "2026-05"]);
    expect([readMonth("efterår 2026"), readMonth("13-2026"), readMonth(null)]).toEqual([null, null, null]);
  });
  it("a number, as Excel shows it and rounded half up", () => {
    const numbers = [0.1 + 0.2, 1.005, 2.675, -0.004, 1234567.895, 1e-9, 7];
    const reader = new SheetReader([numbers], "da");
    const limits = { whole: 15, decimals: 2, negative: true };
    expect(numbers.map((_, c) => reader.number(1, c, limits))).toEqual(["0.3", "1.01", "2.68", "0", "1234567.9", "0", "7"]);
    expect(new SheetReader([[1e30]], "da").number(1, 0, limits)).toBe("0");
  });
});

describe("a calculation's sheet", () => {
  it("counts a line, and a surcharge, written in a type's empty last row", async () => {
    const calculation: Calculation = {
      format: 1,
      currency: "DKK",
      pricing: { rule: "margin", percent: "20", roundTo: "1" },
      budgetLines: [],
      groups: [
        {
          id: "a",
          name: "Type A",
          count: "3",
          lines: [{ id: "a1", kind: "item", text: "Stål", quantity: "2", unit: "stk", unitCost: "100", budgetLine: null }],
        },
      ],
    };
    const book = calculationBook(t.calculation, "Prøve", calculation, calculate(calculation), WHEN);
    const desk = await deskOf(book);
    const cost = () => [desk.cell(place("G10"))?.value, desk.cell(place("H10"))?.value];
    expect([...cost(), desk.cell(place("G12"))?.value]).toEqual([200, 600, ""]);
    type(desk, { B12: "Glas", C12: "4", D12: "m", E12: "25" });
    expect(cost()).toEqual([300, 900]);
    desk.undo();
    type(desk, { C12: "10", D12: "%", E12: "" });
    expect(cost()).toEqual([220, 660]);
  });
});
