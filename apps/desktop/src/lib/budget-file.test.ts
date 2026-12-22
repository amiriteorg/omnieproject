import { type ProjectBudget, revisionOf } from "@omnie/finance";
import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import budgetCase from "./budget-case.json";
import { BUDGET_FILE_MARK, type BudgetFile, budgetBook } from "./budget-file.ts";
import type { Book, BookCell } from "./export.ts";

// Invented figures only: the plan's reference fixture (MASTER_PLAN §2.3), sold for 5,000,000 at a cost of 3,750,000, a
// DG of 25 %; revised to 5,500,000 at 4,300,000 with a line changed, one added and one removed.
const t = desktopUi("da");
const WHEN = "20.12.2026 10.00";
const CALC = "0b9e41aa-0000-4000-8000-000000000001";
const FIRST = "0b9e41aa-0000-4000-8000-000000000002";

const original: ProjectBudget = {
  format: 1,
  currency: "DKK",
  stage: "original",
  basis: { kind: "calculation", id: CALC, version: 3 },
  revenue: "5000000",
  lines: [
    { number: "1", name: "Montage", cost: "1250000" },
    { number: "2", name: "Stål", cost: "1800000.50" },
    { number: "12", name: "Glas", cost: "699999.50" },
  ],
  reason: "",
};
const revision: ProjectBudget = {
  ...revisionOf(original, { id: FIRST, version: 1 }),
  revenue: "5500000",
  lines: [
    { number: "1", name: "Montage", cost: "1450000" },
    { number: "2", name: "Stål, galvaniseret", cost: "2000000.50" },
    { number: "4", name: "Stillads", cost: "849999.50" },
  ],
  reason: "Tillæg 1: ekstra altan",
};

const fileOf = (budget: ProjectBudget, before: ProjectBudget | null): BudgetFile => ({
  title: before ? "048 Prøvevej 1: Revision 1" : "048 Prøvevej 1: Oprindeligt budget",
  madeFrom: before ? "En revision af Oprindeligt budget." : "Lavet ud fra kalkulationen “Prøvevej 1”, version 3.",
  stage: before ? "Revision 1" : "Oprindeligt budget",
  beforeStage: before ? "Oprindeligt budget" : null,
  budget,
  before,
  when: WHEN,
});

const rowsOf = (book: Book) => book.sheets[0]?.rows ?? [];
const row = (book: Book, key: string, nth = 0) =>
  rowsOf(book).filter((r) => r.cells[0]?.kind === "text" && r.cells[0].text === key)[nth]?.cells ?? [];
const cell = (book: Book, key: string, column: number, nth = 0): BookCell | undefined => row(book, key, nth)[column];

describe("a project budget as a workbook (module 3)", () => {
  it("is budget-case.json, which Rust writes and reads back with its formulas (omnie-wasm tests/export.rs)", () => {
    expect(budgetBook(t, fileOf(revision, original))).toEqual(budgetCase);
  });

  it("an original: the revenue and each cost yellow; cost, DB and DG formulas with Omnie's figures cached", () => {
    const book = budgetBook(t, fileOf(original, null));
    expect(cell(book, BUDGET_FILE_MARK, 1)).toEqual({ kind: "text", text: "048 Prøvevej 1: Oprindeligt budget" });
    expect(cell(book, "revenue", 3)).toEqual({ kind: "amount", amount: "5000000", input: true });
    // Lines from row 12, an empty end row (15) the sums reach, the total in 16.
    expect(cell(book, "line", 3, 1)).toEqual({ kind: "amount", amount: "1800000.50", input: true });
    expect(cell(book, "line", 1, 2)).toEqual({ kind: "text", text: "12", input: true });
    expect(cell(book, "total", 3)).toEqual({ kind: "formula", formula: "SUM(D12:D15)", amount: "3750000" });
    expect(cell(book, "cost", 3)).toEqual({ kind: "formula", formula: "D16", amount: "3750000" });
    expect(cell(book, "margin", 3)).toEqual({ kind: "formula", formula: "D6-D7", amount: "1250000" });
    expect(cell(book, "ratio", 3)).toEqual({ kind: "formula", formula: 'IF(D6>0,D8/D6*100,"")', amount: "25" });
    // No column for a budget it revises.
    expect(row(book, "line").length).toBe(4);
    expect(book.sheets[0]?.hiddenColumns).toEqual([0]);
    expect(rowsOf(book).at(-1)?.cells[2]).toEqual({ kind: "text", text: "", input: true });
  });

  it("a revision: beside the budget it revises, each line and total with its change; a line added or removed too", () => {
    const book = budgetBook(t, fileOf(revision, original));
    expect(cell(book, "revenue", 3)).toEqual({ kind: "amount", amount: "5000000" });
    expect(cell(book, "revenue", 4)).toEqual({ kind: "amount", amount: "5500000", input: true });
    expect(cell(book, "revenue", 5)).toEqual({ kind: "formula", formula: "E6-D6", amount: "500000" });
    expect(cell(book, "line", 5)).toEqual({ kind: "formula", formula: "E12-D12", amount: "200000" });
    // Added: nothing before it, its whole cost the change.
    expect(cell(book, "line", 3, 2)).toBeNull();
    expect(cell(book, "line", 5, 2)).toEqual({ kind: "formula", formula: "E14-D14", amount: "849999.5" });
    // Removed: said, its cost before, and all of it the change.
    expect(cell(book, "removed", 2)).toEqual({ kind: "text", text: "Glas (fjernet)" });
    expect(cell(book, "removed", 5)).toEqual({ kind: "formula", formula: "0-D15", amount: "-699999.5" });
    expect(cell(book, "total", 4)).toEqual({ kind: "formula", formula: "SUM(E12:E16)", amount: "4300000" });
    // DG 25 % then 21.818181818182 % (12 decimals, as Omnie keeps it); the change cached is theirs, to the last digit.
    expect(cell(book, "ratio", 4)).toEqual({ kind: "formula", formula: 'IF(E6>0,E8/E6*100,"")', amount: "21.818181818182" });
    expect(cell(book, "ratio", 5)).toEqual({
      kind: "formula",
      formula: 'IF(D9="","",IF(E9="","",E9-D9))',
      amount: "-3.181818181818",
    });
    // The lines are headed by the two steps, as the figures at the top are.
    expect(row(book, "head").slice(3)).toEqual([
      { kind: "text", text: "Oprindeligt budget" },
      { kind: "text", text: "Revision 1" },
      { kind: "text", text: "Ændring" },
    ]);
    expect(cell(book, "reason-text", 2)).toEqual({ kind: "text", text: "Tillæg 1: ekstra altan", input: true });
  });
});
