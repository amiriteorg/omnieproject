import { describe, expect, it } from "vitest";
import { hoursScale } from "./hours-scale.ts";
import type { HoursPlan, SheetValue } from "./ipc.ts";

const v = (amount: string): SheetValue => ({ state: "amount", amount }) as SheetValue;
const blank: SheetValue = { state: "blank" };
const plan = (budget: SheetValue | null, produced: SheetValue | null, consumed: SheetValue | null) =>
  ({ budget, produced, consumed }) as unknown as HoursPlan;

describe("hoursScale", () => {
  it("draws all three on the longest, and says how far the used are from the produced", () => {
    expect(hoursScale(plan(v("1240"), v("1153"), v("1349")))).toEqual({
      budget: 91.92,
      produced: 85.471,
      used: 100,
      text: { budget: "1240", produced: "1153", used: "1349", apart: "196" },
    });
    expect(hoursScale(plan(v("100"), v("50.25"), v("40")))?.text).toEqual({ budget: "100", produced: "50.3", used: "40", apart: "10.3" });
  });
  it("draws nothing where one isn't filled in, can't be read, or there is no budget", () => {
    const k = v("10");
    for (const none of [null, blank, { state: "error" } as unknown as SheetValue, v("-1")]) {
      expect(hoursScale(plan(none, k, k))).toBeNull();
      expect(hoursScale(plan(k, none, k))).toBeNull();
      expect(hoursScale(plan(k, k, none))).toBeNull();
    }
    expect(hoursScale(plan(v("0"), k, k))).toBeNull();
  });
});
