import { describe, expect, it } from "vitest";
import { inAndOut, toInvoice } from "./in-and-out.ts";
import type { PaymentMilestone } from "./payment-plan.ts";

const row = (id: string, due: string | null, amount: string, invoice: string | null = null): PaymentMilestone => ({
  id,
  name: id,
  phase: null,
  due,
  amount,
  changeOrder: null,
  invoice,
});

describe("toInvoice", () => {
  it("adds up the rows due in the next 30 days and those overdue, invoiced rows left out", () => {
    const got = toInvoice(
      [
        {
          milestones: [
            row("a", "2026-12-01", "1000"),
            row("b", "2026-11-20", "500"),
            row("c", "2026-12-20", "2000"),
            row("d", "2027-02-01", "9000"),
            row("e", "2026-12-02", "700", "F-1"),
          ],
        },
      ],
      "2026-12-15",
    );
    expect([got.soon.toFixed(), got.soonCount, got.overdue.toFixed(), got.overdueCount, got.oldest, got.undatedCount]).toEqual([
      "2000",
      1,
      "1500",
      2,
      "2026-11-20",
      0,
    ]);
  });

  // Nøgletal showed 0,00 to invoice while no instalment had a date (the audit of 2026-12-21, charts 4).
  it("counts the rows not invoiced that have no date, so the sums can say they aren't known", () => {
    const got = toInvoice([{ milestones: [row("a", null, "1000"), row("b", null, "500", "F-2"), row("c", null, "300")] }], "2026-12-15");
    expect([got.soonCount, got.overdueCount, got.undatedCount]).toEqual([0, 0, 2]);
  });
});

describe("inAndOut", () => {
  it("keeps instalments without a date out of the months, counted, and says what of them is invoiced", () => {
    const got = inAndOut(
      [{ milestones: [row("a", null, "1000", "F-1"), row("b", null, "250.5"), row("c", "2026-12-01", "70")] }],
      [],
      "2026-12-15",
    );
    expect([got.undated.toFixed(), got.undatedCount, got.undatedInvoiced.toFixed()]).toEqual(["1250.5", 2, "1000"]);
    expect(got.months.map((m) => [m.month, m.planned.toFixed(), m.invoiced.toFixed()])).toEqual([["2026-12", "70", "0"]]);
  });

  it("takes nothing off twice for the credit note of a part turned down", () => {
    const bill = (date: string, amount: string, approved: string) => ({
      head: { state: "approved" as const },
      body: { date, amount, approved, hold: "" },
    });
    const got = inAndOut([], [{ bills: [bill("2026-12-20", "-25510", "-25510"), bill("2026-11-03", "195000", "169490")] }], "2026-12-15");
    expect(got.months.map((m) => [m.month, m.approved.toFixed()])).toEqual([
      ["2026-11", "169490"],
      ["2026-12", "0"],
    ]);
  });

  // The audit of 2026-12-21 (charts 2): KF-118's 90.000 held was counted as to decide.
  it("keeps a held invoice apart from those approved and those still to decide", () => {
    const bill = (state: "draft" | "approved", amount: string, hold = "", approved: string | null = null) => ({
      head: { state },
      body: { date: "2026-12-03", amount, approved, hold },
    });
    const got = inAndOut(
      [],
      [{ bills: [bill("approved", "512000", "", "500000"), bill("draft", "336000"), bill("draft", "90000", "Mangler dokumentation")] }],
      "2026-12-15",
    );
    const december = got.months.find((m) => m.month === "2026-12");
    expect([december?.approved.toFixed(), december?.waiting.toFixed(), december?.held.toFixed()]).toEqual(["500000", "336000", "90000"]);
  });
});
