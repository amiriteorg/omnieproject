import { type InOutMonth, parseDecimal } from "@omnie/finance";
import { desktopDa, desktopEn, formatMonthSpan } from "@omnie/localization";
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
/** With plain spaces, as the expectations are written. */
const flat = (s: string) => s.replaceAll("\u00a0", " ");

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
    // Short, in the unit of the largest (the owner's decision 17 of 2026-12-21); the exact sums are the ones above.
    expect(flat(inOutSays(desktopDa, "da", all))).toBe(
      flat(`${period.charAt(0).toUpperCase()}${period.slice(1)}: 870 t kr. ind, heraf 50 t kr. forfalden, og 62 t kr. ud`),
    );
    const quiet = sumInOut(months, 2, 3);
    if (!quiet) throw new Error("no sum");
    expect(flat(inOutSays(desktopEn, "en", quiet))).toBe(flat(`${formatMonthSpan("en", "2026-11", "2026-12")}: 450k in and 9k out`));
  });

  // The audit of 2026-12-21 (charts 2): a held invoice was said as going out, to decide.
  it("says what is held apart from what goes out", () => {
    const sum = sumInOut([...months, month("2027-01", { waiting: "336000", held: "90000" })], 3, 4);
    if (!sum) throw new Error("no sum");
    expect([sum.out.toFixed(), sum.held.toFixed()]).toEqual(["336000", "90000"]);
    const period = formatMonthSpan("da", "2026-12", "2027-01");
    expect(flat(inOutSays(desktopDa, "da", sum))).toBe(
      flat(`${period.charAt(0).toUpperCase()}${period.slice(1)}: 450 t kr. ind og 336 t kr. ud; 90 t kr. holdt`),
    );
    expect(flat(inOutSays(desktopEn, "en", sum))).toBe(
      flat(`${formatMonthSpan("en", "2026-12", "2027-01")}: 450k in and 336k out; 90k held`),
    );
  });

  it("says no instalments rather than nothing in, where the plans don't reach the months", () => {
    const none = sumInOut(months, 2, 2);
    if (!none) throw new Error("no sum");
    // Under 10.000 kroner, whole kroner.
    expect(flat(inOutSays(desktopDa, "da", none))).toBe("November 2026: ingen rater, og 9.000 kr. ud");
    expect(flat(inOutSays(desktopEn, "en", none))).toBe("November 2026: no instalments, and DKK 9,000 out");
  });
});
