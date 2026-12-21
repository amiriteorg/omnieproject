import { desktopDa, desktopEn, formatMonth } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import type { Column } from "./finances.ts";
import type { SheetValue } from "./ipc.ts";
import { monthsPeriod, monthsSays, reachedBounds, sumMonths } from "./months-span.ts";

const amount = (a: string): SheetValue => ({ state: "amount", amount: a });
const blank: SheetValue = { state: "blank" };
const column = (month: string | null, cost: SheetValue, revenue: SheetValue, reached = true): Column => ({
  key: month ?? "before",
  name: month ? formatMonth("da", month) : desktopDa.finances.beforeStart,
  month,
  short: "",
  year: null,
  figures: { cost, revenue },
  running: { cost: blank, revenue: blank },
  reached,
  current: false,
});
// The invented Strandvejen 12's months (e2e/data.mjs), from Før opstart to February 2027; December 2026 is the last
// month that has come.
const columns: Column[] = [
  column(null, amount("30000"), blank),
  column("2026-03", amount("182400"), amount("368000")),
  column("2026-04", amount("246180.5"), amount("214666.67")),
  column("2026-05", amount("301900"), amount("0")),
  column("2026-06", amount("288300"), amount("253166.67")),
  column("2026-07", amount("140200"), amount("214666.67")),
  column("2026-08", amount("196420"), amount("149499.99")),
  column("2026-09", amount("121050"), blank),
  column("2026-10", amount("74000"), amount("-25000")),
  column("2026-11", amount("0"), amount("25000")),
  column("2026-12", blank, blank),
  column("2027-01", blank, blank, false),
  column("2027-02", blank, blank, false),
];
const plain = (s: string) => s.replaceAll(" ", " ");

describe("sumMonths", () => {
  it("adds a span's costs and invoicing to the øre, as the running totals have them", () => {
    const sum = sumMonths(columns, 2, 4);
    expect(sum?.count).toBe(3);
    // June's running totals less March's: 1.048.780,50 − 212.400 and 835.833,34 − 368.000.
    expect(sum?.cost.state === "amount" && sum.cost.amount.toFixed()).toBe("836380.5");
    expect(sum?.invoiced.state === "amount" && sum.invoiced.amount.toFixed()).toBe("467833.34");
  });

  it("adds exactly where floating point would not", () => {
    const sum = sumMonths([column("2026-01", amount("0.1"), amount("0.7")), column("2026-02", amount("0.2"), amount("0.1"))], 0, 1);
    expect(sum?.cost.state === "amount" && sum.cost.amount.toFixed()).toBe("0.3");
    expect(sum?.invoiced.state === "amount" && sum.invoiced.amount.toFixed()).toBe("0.8");
  });

  it("names the first month a series can't be added up in, and leaves the other series summed", () => {
    const unread = columns.map((c, i) =>
      i === 4
        ? { ...c, figures: { ...c.figures, cost: { state: "error" } as const } }
        : i === 5
          ? { ...c, figures: { ...c.figures, cost: { state: "too-large" } as const } }
          : c,
    );
    const sum = sumMonths(unread, 2, 6);
    expect(sum?.cost).toEqual({ state: "unknown", month: "juni 2026", why: "error" });
    // August's running total less March's: 1.200.000 − 368.000.
    expect(sum?.invoiced.state === "amount" && sum.invoiced.amount.toFixed()).toBe("832000");
    expect(sumMonths(unread, 5, 6)?.cost).toEqual({ state: "unknown", month: "juli 2026", why: "too-large" });
  });

  it("clamps to the chart, and says nothing for no months", () => {
    expect(sumMonths(columns, -3, 1)?.count).toBe(2);
    expect(sumMonths(columns, 11, 40)?.count).toBe(2);
    expect(sumMonths([], 0, 0)).toBeNull();
  });
});

describe("reachedBounds", () => {
  it("runs from the first column to the last month that has come", () => {
    expect(reachedBounds(columns)).toEqual({ lo: 0, hi: 10 });
    expect(reachedBounds(columns.map((c) => ({ ...c, reached: false })))).toBeNull();
  });
});

describe("monthsSays", () => {
  it("says everything up to the last month that has come, while no months are taken", () => {
    const sum = sumMonths(columns, 0, 10);
    expect(sum && plain(monthsSays(desktopDa, "da", sum, false))).toBe(
      "Til og med december 2026: 1.580.450,50 kr. i omkostninger og 1.200.000,00 kr. faktureret",
    );
    // In English the columns are named in English, as columnsOf names them.
    const en = sumMonths(
      columns.map((c) => ({ ...c, name: c.month ? formatMonth("en", c.month) : desktopEn.finances.beforeStart })),
      0,
      10,
    );
    expect(en && plain(monthsSays(desktopEn, "en", en, false))).toBe(
      "Through December 2026: DKK 1,580,450.50 in costs and DKK 1,200,000.00 invoiced",
    );
  });

  it("says a span taken by its months, the year once", () => {
    const sum = sumMonths(columns, 2, 4);
    expect(sum && plain(monthsSays(desktopDa, "da", sum, true))).toBe(
      "April–juni 2026: 836.380,50 kr. i omkostninger og 467.833,34 kr. faktureret",
    );
  });

  it("says why a series isn't added up: which month stops it, or that it is too large", () => {
    const unread = columns.map((c, i) =>
      i === 4 ? { ...c, figures: { cost: { state: "error" } as const, revenue: { state: "too-large" } as const } } : c,
    );
    const sum = sumMonths(unread, 0, 10);
    expect(sum && plain(monthsSays(desktopDa, "da", sum, false))).toBe(
      "Til og med december 2026: omkostningerne for juni 2026 kendes ikke og faktureringen er for stor til at regne præcist",
    );
  });

  it("says the invoicing isn't known at all where the sheet's two totals disagree", () => {
    const disagree = columns.map((c) => ({ ...c, figures: { ...c.figures, revenue: { state: "error" } as const } }));
    const sum = sumMonths(disagree, 1, 3);
    expect(sum && plain(monthsSays(desktopDa, "da", sum, true, true))).toBe(
      "Marts–maj 2026: 730.480,50 kr. i omkostninger og faktureringen kendes ikke",
    );
  });
});

describe("monthsSays, months with nothing in them", () => {
  it("says they record nothing, rather than 0,00 kr.", () => {
    const sum = sumMonths(columns, 11, 12);
    expect(sum?.recorded).toBe(false);
    expect(sum && monthsSays(desktopDa, "da", sum, true)).toBe("Januar–februar 2027: intet registreret");
    // A month of zeros records nothing either; one month with an amount in it is said in figures.
    expect(sumMonths(columns, 9, 10)?.recorded).toBe(true);
    expect(sumMonths([column("2026-05", amount("0"), amount("0"))], 0, 0)?.recorded).toBe(false);
  });
});

describe("monthsPeriod", () => {
  it("writes a column that is no calendar month by its name", () => {
    const sum = sumMonths(columns, 0, 3);
    expect(sum && monthsPeriod("da", sum)).toBe("Før opstart – maj 2026");
    const one = sumMonths(columns, 2, 2);
    expect(one && monthsPeriod("da", one)).toBe("april 2026");
  });
});
