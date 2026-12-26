import { describe, expect, it } from "vitest";
import type { ProjectRow } from "./ipc.ts";
import { sheetApart } from "./sheet-apart.ts";

const row = (sheet: string | null, amount: string | null, source: "economic" | "budgetark" = "economic") =>
  ({
    plan: { costToDate: sheet },
    costToDate: amount === null ? { state: "missing", reason: "not-read" } : { state: "known", amount, source },
  }) as unknown as Pick<ProjectRow, "plan" | "costToDate">;

describe("how far a Budgetark is from e-conomic", () => {
  it("is behind where e-conomic has booked more, and ahead where it has booked less", () => {
    const behind = sheetApart(row("1546507.00", "1570827.00"));
    expect([behind?.by.toFixed(2), behind?.behind]).toEqual(["24320.00", true]);
    const ahead = sheetApart(row("100000", "90000.50"));
    expect([ahead?.by.toFixed(2), ahead?.behind]).toEqual(["9999.50", false]);
  });
  it("is nothing where they agree to the krone", () => {
    expect(sheetApart(row("1000.00", "1000.99"))).toBeNull();
    expect(sheetApart(row("1000.00", "1001.00"))?.by.toFixed(0)).toBe("1");
  });
  it("is nothing where either isn't known, or the figure is the sheet's own", () => {
    expect(sheetApart(row(null, "10"))).toBeNull();
    expect(sheetApart(row("10", null))).toBeNull();
    expect(sheetApart(row("10", "500", "budgetark"))).toBeNull();
    expect(sheetApart({ ...row("10", "500"), plan: null })).toBeNull();
  });
});
