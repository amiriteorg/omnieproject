import { describe, expect, it } from "vitest";
import { toInvoice } from "./in-and-out.ts";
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
