import { type InOutMonth, parseDecimal } from "@omnie/finance";
import { desktopDa, desktopEn, formatMoney, formatMonthSpan } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { inOutSays, spanBounds, sumInOut } from "./in-out-span.ts";

const d = parseDecimal;
const month = (
  m: string,
  f: Partial<Record<"invoiced" | "planned" | "overdue" | "approved" | "waiting" | "held", string>> = {},
): InOutMonth => ({
  month: m,
  invoiced: d(f.invoiced ?? "0"),
  planned: d(f.planned ?? "0"),
  overdue: d(f.overdue ?? "0"),
  approved: d(f.approved ?? "0"),
  waiting: d(f.waiting ?? "0"),
  held: d(f.held ?? "0"),
});
const months = [
  month("2026-09", { invoiced: "120000.1", approved: "40000" }),
  month("2026-10", { invoiced: "0.2", planned: "300000", overdue: "50000.5", waiting: "12500.25" }),
  month("2026-11", { approved: "9000" }),
  month("2026-12", { planned: "450000" }),
];
const krDa = (a: string) => formatMoney("da", a, "DKK");
const krEn = (a: string) => formatMoney("en", a, "DKK");

describe("a span of Ind og ud's months", () => {
  it("runs either way from where it began", () => {
    expect(spanBounds({ anchor: 3, end: 1 })).toEqual({ lo: 1, hi: 3 });
    expect(spanBounds({ anchor: 1, end: 3 })).toEqual({ lo: 1, hi: 3 });
  });

  it("adds each series up exactly, a float's tenths included", () => {
    const sum = sumInOut(months, 0, 1);
    expect(sum?.invoiced.toFixed()).toBe("120000.3");
    expect(sum?.in.toFixed()).toBe("420000.3");
    expect(sum?.out.toFixed()).toBe("52500.25");
    expect(sum?.overdue.toFixed()).toBe("50000.5");
    expect([sum?.from, sum?.to, sum?.count]).toEqual(["2026-09", "2026-10", 2]);
  });

  it("keeps to the chart's months, and is none where it holds none", () => {
    expect(sumInOut(months, -2, 9)?.count).toBe(4);
    expect(sumInOut([], 0, 3)).toBeNull();
  });

  it("says the span, what comes in and what goes out, with what of it is overdue", () => {
    const all = sumInOut(months, 0, 3);
    if (!all) throw new Error("no sum");
    const period = formatMonthSpan("da", "2026-09", "2026-12");
    expect(inOutSays(desktopDa, "da", all)).toBe(
      `${period.charAt(0).toUpperCase()}${period.slice(1)}: ${krDa("870000.3")} ind, heraf ${krDa("50000.5")} forfalden, og ${krDa("61500.25")} ud`,
    );
    const quiet = sumInOut(months, 2, 3);
    if (!quiet) throw new Error("no sum");
    expect(inOutSays(desktopEn, "en", quiet)).toBe(
      `${formatMonthSpan("en", "2026-11", "2026-12")}: ${krEn("450000")} in and ${krEn("9000")} out`,
    );
  });

  // The audit of 2026-12-21 (charts 2): a held invoice was said as going out, to decide.
  it("says what is held apart from what goes out", () => {
    const sum = sumInOut([...months, month("2027-01", { waiting: "336000", held: "90000" })], 3, 4);
    if (!sum) throw new Error("no sum");
    expect([sum.out.toFixed(), sum.held.toFixed()]).toEqual(["336000", "90000"]);
    const period = formatMonthSpan("da", "2026-12", "2027-01");
    expect(inOutSays(desktopDa, "da", sum)).toBe(
      `${period.charAt(0).toUpperCase()}${period.slice(1)}: ${krDa("450000")} ind og ${krDa("336000")} ud; ${krDa("90000")} holdt`,
    );
    expect(inOutSays(desktopEn, "en", sum)).toBe(
      `${formatMonthSpan("en", "2026-12", "2027-01")}: ${krEn("450000")} in and ${krEn("336000")} out; ${krEn("90000")} held`,
    );
  });

  it("says no instalments rather than nothing in, where the plans don't reach the months", () => {
    const none = sumInOut(months, 2, 2);
    if (!none) throw new Error("no sum");
    expect(inOutSays(desktopDa, "da", none)).toBe(`November 2026: ingen rater, og ${krDa("9000")} ud`);
    expect(inOutSays(desktopEn, "en", none)).toBe(`November 2026: no instalments, and ${krEn("9000")} out`);
  });
});
