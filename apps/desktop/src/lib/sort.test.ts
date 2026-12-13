import { describe, expect, it } from "vitest";
import type { Figure, ProjectRow, Status } from "./ipc.ts";
import { BY_NUMBER, compareAmounts, DEFAULT_SORT, nextSort, parseSort, scaled, sortRows, used } from "./sort.ts";

const known = (amount: string): Figure => ({ state: "known", amount, source: "budgetark" });
const missing: Figure = { state: "missing", reason: "not-read" };

function row(number: string, overrides: Partial<ProjectRow> = {}): ProjectRow {
  return {
    key: `plan:${number}`,
    number,
    name: `Prøvevej ${number}`,
    plan: null,
    economic: null,
    revenue: missing,
    costBudget: missing,
    costToDate: missing,
    invoiced: missing,
    leftToInvoice: missing,
    budgetLeft: missing,
    status: "on-track" as Status,
    ...overrides,
  } as ProjectRow;
}
const numbers = (rows: readonly ProjectRow[]) => rows.map((r) => r.number);

describe("exact amounts", () => {
  it("compares amounts a float can't tell apart", () => {
    // 2^53 + 1 and 2^53 are the same double.
    expect(Number("9007199254740993") === Number("9007199254740992")).toBe(true);
    expect(compareAmounts("9007199254740993", "9007199254740992")).toBe(1);
    expect(compareAmounts("0.1", "0.10")).toBe(0);
    expect(compareAmounts("-5", "3")).toBe(-1);
    expect(compareAmounts("123456789012345678.000000000001", "123456789012345678")).toBe(1);
    expect(scaled("x")).toBeNull();
  });

  it("works out how much of a budget is used as an exact fraction", () => {
    expect(used(row("1", { costToDate: known("50"), costBudget: known("200") }))).toEqual([50n * 10n ** 12n, 200n * 10n ** 12n]);
    // Spending against no budget is all over it; nothing spent against nothing is nothing to sort by.
    expect(used(row("1", { costToDate: known("50"), costBudget: known("0") }))).toBe("past");
    expect(used(row("1", { costToDate: known("0"), costBudget: known("0") }))).toBeNull();
    expect(used(row("1", { costBudget: known("10") }))).toBeNull();
  });
});

describe("sortRows", () => {
  const a = row("2", { name: "Østerbro", costToDate: known("90"), costBudget: known("100"), revenue: known("500"), status: "on-track" });
  const b = row("10", { name: "Amager", costToDate: known("130"), costBudget: known("100"), revenue: known("900"), status: "over-budget" });
  const c = row("1", { name: "Brønshøj", costToDate: known("100.000000000001"), costBudget: known("100"), status: "needs-attention" });
  const d = row("3", { name: "Valby", status: "economic-not-read" });

  it("by number, as numbers", () => {
    expect(numbers(sortRows([b, a, d, c], BY_NUMBER))).toEqual(["1", "2", "3", "10"]);
  });

  it("by name, in Danish order (Ø after B)", () => {
    expect(numbers(sortRows([a, b, c, d], { key: "name", descending: false }))).toEqual(["10", "1", "3", "2"]);
  });

  it("by budget used, the most used first, exactly; without a budget last either way", () => {
    expect(numbers(sortRows([a, b, c, d], { key: "used", descending: true }))).toEqual(["10", "1", "2", "3"]);
    expect(numbers(sortRows([a, b, c, d], { key: "used", descending: false }))).toEqual(["2", "1", "10", "3"]);
  });

  // An over-budget project with a budget of nothing is the most used of all (the review of #30).
  it("by budget used, spending against no budget first", () => {
    const zero = row("5", { costToDate: known("50"), costBudget: known("0"), status: "over-budget" });
    expect(numbers(sortRows([a, b, c, d, zero], { key: "used", descending: true }))).toEqual(["5", "10", "1", "2", "3"]);
    // Ascending, it comes after every fraction, and still before missing figures.
    expect(numbers(sortRows([a, b, c, d, zero], { key: "used", descending: false }))).toEqual(["2", "1", "10", "5", "3"]);
  });

  it("orders two projects with the same number by their keys, whatever the input order", () => {
    const one = { ...row("47"), key: "economic:a/47" } as ProjectRow;
    const two = { ...row("47"), key: "economic:b/47" } as ProjectRow;
    expect(sortRows([two, one], BY_NUMBER).map((r) => r.key)).toEqual(["economic:a/47", "economic:b/47"]);
  });

  it("orders numbers the collator holds equal the same way whatever the input order", () => {
    const x = row("036");
    const y = row("36");
    expect(numbers(sortRows([x, y], BY_NUMBER))).toEqual(numbers(sortRows([y, x], BY_NUMBER)));
  });

  it("by revenue, missing last either way, ties by number", () => {
    const e = row("4", { revenue: known("500") });
    expect(numbers(sortRows([a, b, c, d, e], { key: "revenue", descending: true }))).toEqual(["10", "2", "4", "1", "3"]);
    expect(numbers(sortRows([a, b, c, d, e], { key: "revenue", descending: false }))).toEqual(["2", "4", "10", "1", "3"]);
  });

  it("opens by status, the worst first, by number within each", () => {
    const e = row("4", { status: "over-budget" });
    expect(DEFAULT_SORT).toEqual({ key: "status", descending: false });
    expect(numbers(sortRows([a, e, b, c, d], DEFAULT_SORT))).toEqual(["4", "10", "1", "3", "2"]);
  });

  it("by status, the worst first", () => {
    expect(numbers(sortRows([a, b, c, d], { key: "status", descending: false }))).toEqual(["10", "1", "3", "2"]);
  });

  it("leaves the rows it was given alone", () => {
    const rows = [b, a];
    sortRows(rows, BY_NUMBER);
    expect(numbers(rows)).toEqual(["10", "2"]);
  });
});

describe("choosing a sort", () => {
  it("turns the same column round, and starts another the way it reads best", () => {
    expect(nextSort(BY_NUMBER, "number")).toEqual({ key: "number", descending: true });
    expect(nextSort(DEFAULT_SORT, "status")).toEqual({ key: "status", descending: true });
    expect(nextSort(DEFAULT_SORT, "used")).toEqual({ key: "used", descending: true });
    expect(nextSort({ key: "used", descending: true }, "status")).toEqual({ key: "status", descending: false });
  });

  it("reads a stored sort, and anything else as the default", () => {
    expect(parseSort('{"key":"used","descending":true}')).toEqual({ key: "used", descending: true });
    for (const bad of [null, "", "{", '{"key":"toString","descending":true}', '{"key":"used","descending":"yes"}', "[]", "null"]) {
      expect(parseSort(bad)).toEqual(DEFAULT_SORT);
    }
  });
});
