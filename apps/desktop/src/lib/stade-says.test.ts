import { parseDecimal } from "@omnie/finance";
import { desktopDa, desktopEn } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import type { StadeRow } from "./stade-record.ts";
import { stadeSays, stadeTotals } from "./stade-says.ts";

const d = parseDecimal;
/** A stade's newest month: what was done, and what was invoiced where it is known. */
const row = (earned: string, invoiced: string | null): StadeRow => {
  const e = d(earned);
  if (invoiced === null) return { month: "2026-11", percent: null, earned: e, invoiced: null, billing: null, note: "" };
  const i = d(invoiced);
  const difference = i.minus(e);
  return {
    month: "2026-11",
    percent: null,
    earned: e,
    invoiced: { amount: i, source: "sheet" },
    billing: { difference, state: difference.isZero() ? "even" : difference.isNegative() ? "under" : "over" },
    note: "",
  };
};
const plain = (s: string) => s.replaceAll(" ", " ");

describe("stadeTotals", () => {
  it("adds the newest months up exactly, under and over each over its own projects", () => {
    const totals = stadeTotals([row("1789800", "1700000"), row("1227668", "1309000"), row("0.1", "0"), row("0.2", "0")]);
    expect(totals?.counted).toBe(4);
    expect(totals?.earned.toFixed()).toBe("3017468.3");
    expect(totals?.invoiced.toFixed()).toBe("3009000");
    expect(totals?.under.toFixed()).toBe("89800.3");
    expect(totals?.over.toFixed()).toBe("81332");
    // Done less invoiced is under less over.
    expect(totals?.earned.minus(totals.invoiced).eq(totals.under.minus(totals.over))).toBe(true);
  });

  it("leaves out a stade whose invoicing isn't known, and one with no months yet", () => {
    const totals = stadeTotals([row("100", "60"), row("500", null), null]);
    expect(totals?.stades).toBe(3);
    expect(totals?.counted).toBe(1);
    expect(totals?.earned.toFixed()).toBe("100");
    expect(stadeTotals([row("500", null), null])).toBeNull();
  });
});

describe("stadeSays", () => {
  it("says what is still to invoice and what is invoiced ahead, over every project", () => {
    const stades = [row("1789800", "1700000"), row("1227668", "1309000")];
    expect(plain(stadeSays(desktopDa, "da", stadeTotals(stades), 2))).toBe(
      "2 projekter: 89.800,00 kr. mangler at blive faktureret, og 81.332,00 kr. er faktureret forud",
    );
    expect(plain(stadeSays(desktopEn, "en", stadeTotals(stades), 2))).toBe(
      "2 projects: DKK 89,800.00 still to invoice, and DKK 81,332.00 invoiced ahead",
    );
  });

  it("names a project chosen, and says it when only one side is there, or neither", () => {
    expect(plain(stadeSays(desktopDa, "da", stadeTotals([row("1789800", "1700000")]), 1, "036 Strandvejen 12"))).toBe(
      "036 Strandvejen 12: 89.800,00 kr. er udført og mangler at blive faktureret",
    );
    expect(plain(stadeSays(desktopDa, "da", stadeTotals([row("1227668", "1309000")]), 1))).toBe(
      "1 projekt: 81.332,00 kr. er faktureret forud for arbejdet",
    );
    expect(plain(stadeSays(desktopDa, "da", stadeTotals([row("1486000", "1486000")]), 1))).toBe("1 projekt: faktureringen følger arbejdet");
  });

  it("says how many are counted where some projects' invoicing isn't known, and when none is", () => {
    expect(plain(stadeSays(desktopDa, "da", stadeTotals([row("100", "60"), row("500", null)]), 2))).toBe(
      "1 af 2 projekter: 40,00 kr. er udført og mangler at blive faktureret",
    );
    expect(stadeSays(desktopDa, "da", stadeTotals([row("500", null)]), 1)).toBe("1 projekt: det fakturerede kendes ikke");
  });
});
