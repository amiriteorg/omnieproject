import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { marginBridge, workInProgress } from "./bridge.ts";
import { amountString, money } from "./money.ts";

const m = (a: string) => money(a);

describe("margin bridge", () => {
  it("walks the reference fixture from sold DB to forecast DB (plan §2.3)", () => {
    const b = marginBridge({
      soldRevenue: m("5000000"),
      soldCost: m("3750000"),
      approvedRevenue: m("5500000"),
      forecastRevenue: m("5500000"),
      approvedBudgetCost: m("4130000"),
      lastApprovedEac: m("4250000"),
      eac: m("4300000"),
    });
    expect(amountString(b.start)).toBe("1250000");
    expect(b.steps.map((s) => [s.step, amountString(s.amount)])).toEqual([
      ["scope-revenue", "500000"],
      ["forecast-assumptions", "0"],
      ["budget-revisions", "-380000"],
      ["execution", "-120000"],
      ["estimate-change", "-50000"],
    ]);
    expect(amountString(b.end)).toBe("1200000");
  });

  it("keeps the gap between the sale and the signed contract apart from approved changes", () => {
    const b = marginBridge({
      soldRevenue: m("950"),
      soldCost: m("600"),
      contractRevenue: m("1000"),
      approvedRevenue: m("1100"),
      forecastRevenue: m("1100"),
      approvedBudgetCost: m("650"),
      lastApprovedEac: null,
      eac: m("700"),
    });
    expect(b.steps.slice(0, 2).map((s) => [s.step, amountString(s.amount)])).toEqual([
      ["contract", "50"],
      ["scope-revenue", "100"],
    ]);
    expect(amountString(b.end)).toBe("400");
  });

  it("leaves out the estimate change when no forecast is approved yet", () => {
    const b = marginBridge({
      soldRevenue: m("100"),
      soldCost: m("60"),
      approvedRevenue: m("100"),
      forecastRevenue: m("100"),
      approvedBudgetCost: m("60"),
      lastApprovedEac: null,
      eac: m("70"),
    });
    expect(b.steps.map((s) => s.step)).not.toContain("estimate-change");
    expect(amountString(b.end)).toBe("30");
  });

  it("always reconciles: start plus steps is the end", () => {
    const amount = fc.integer({ min: -10_000_000_00, max: 10_000_000_00 }).map((c) => (c / 100).toFixed(2));
    fc.assert(
      fc.property(amount, amount, amount, amount, amount, fc.option(amount), amount, (sr, sc, ar, fr, bc, le, eac) => {
        const b = marginBridge({
          soldRevenue: m(sr),
          soldCost: m(sc),
          approvedRevenue: m(ar),
          forecastRevenue: m(fr),
          approvedBudgetCost: m(bc),
          lastApprovedEac: le === null ? null : m(le),
          eac: m(eac),
        });
        const total = b.steps.reduce((s, x) => s.plus(x.amount.amount), b.start.amount);
        expect(total.equals(b.end.amount)).toBe(true);
      }),
    );
  });
});

describe("work in progress", () => {
  it("recognizes revenue by cost progress and shows invoicing ahead or behind", () => {
    const w = workInProgress(m("1000000"), m("300000"), m("600000"), m("400000"));
    if (!w.known) throw new Error("expected known");
    expect(amountString(w.value.recognizedRevenue)).toBe("500000");
    expect(amountString(w.value.overUnderInvoiced)).toBe("-100000");
  });

  it("recognizes nothing while nothing is booked, even before there is an estimate", () => {
    const w = workInProgress(m("1000"), m("0"), m("0"), m("200"));
    if (!w.known) throw new Error("expected known");
    expect(amountString(w.value.recognizedRevenue)).toBe("0");
    expect(amountString(w.value.overUnderInvoiced)).toBe("200");
  });

  it("is undefined when cost is booked against an estimate at completion of zero", () => {
    expect(workInProgress(m("1"), m("5"), m("0"), m("0"))).toEqual({ known: false, reason: "zero-estimate" });
  });
});
