import type { EntriesJson } from "@omnie/contracts";
import { describe, expect, it } from "vitest";
import { filterEntries, largestFirst, monthsOf, totalOf } from "./entries.ts";

type Entry = EntriesJson["items"][number];
const e = (
  entryNumber: number,
  date: string,
  amount: string,
  text: string,
  costTypeNumber: string | null = "2",
  categoryId: string | null = "c2",
): Entry => ({
  entryNumber,
  date,
  accountNumber: 2002,
  costTypeNumber,
  categoryId,
  text,
  amount: { amount, currency: "DKK", vat: "excl" },
});

const items = [
  e(1, "2026-02-28", "120274.83", "2 -Stål"),
  e(2, "2026-03-31", "-0.1", "Kreditnota", null, null),
  e(3, "2026-03-31", "0.2", "Affald", "7", "c7"),
];
const names = new Map([
  ["c2", "Stål"],
  ["c7", "Affald"],
]);

describe("entries", () => {
  it("narrows by text (text, number, cost type, category) and by month", () => {
    expect(filterEntries(items, { text: "stål", month: "", names }).map((x) => x.entryNumber)).toEqual([1]);
    expect(filterEntries(items, { text: " 7 ", month: "", names }).map((x) => x.entryNumber)).toEqual([3]);
    expect(filterEntries(items, { text: "", month: "2026-03", names }).map((x) => x.entryNumber)).toEqual([2, 3]);
    expect(filterEntries(items, { text: "affald", month: "2026-02", names })).toEqual([]);
  });

  it("sums exactly, orders by size either way, and lists months newest first", () => {
    expect(totalOf([items[1] as Entry, items[2] as Entry])).toBe("0.1");
    expect(totalOf([])).toBe("0");
    expect(largestFirst(items).map((x) => x.entryNumber)).toEqual([1, 3, 2]);
    expect(monthsOf(items)).toEqual(["2026-03", "2026-02"]);
  });
});
