import { parseDecimal } from "@omnie/finance";
import { desktopDa, desktopEn } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { newMilestone } from "./payment-plan-record.ts";
import { overdueSum, plansSay } from "./plans-say.ts";

const d = parseDecimal;
const plain = (s: string | null) => s?.replaceAll(" ", " ") ?? null;

describe("what the payment plans come to", () => {
  it("adds up what is dated before today and has no invoice", () => {
    const rows = [
      newMilestone({ due: "2026-12-01", amount: "100.10" }),
      newMilestone({ due: "2026-12-02", amount: "50.05" }),
      newMilestone({ due: "2026-12-01", amount: "900", invoice: "1044" }),
      // Due today is not overdue yet, and one without a date never is.
      newMilestone({ due: "2026-12-22", amount: "7" }),
      newMilestone({ due: null, amount: "7" }),
    ];
    expect(overdueSum(rows, "2026-12-22").toFixed()).toBe("150.15");
  });

  it("says how many plans it is of, where projects without one have more to invoice", () => {
    expect(plain(plansSay(desktopDa, "da", d("184000"), d("0"), "DKK", 4))).toBe("184 t kr. mangler at blive faktureret (4 planer)");
    expect(plain(plansSay(desktopEn, "en", d("184000"), d("0"), "DKK", 1))).toBe("DKK 184k left to invoice (1 plan)");
  });

  it("says what is left, and how much of it is overdue", () => {
    expect(plain(plansSay(desktopDa, "da", d("1996400"), d("380250"), "DKK"))).toBe(
      "2,0 mio. kr. mangler at blive faktureret, heraf 0,4 mio. kr. forfaldent",
    );
    expect(plain(plansSay(desktopEn, "en", d("184000"), d("0"), "DKK"))).toBe("DKK 184k left to invoice");
    expect(plansSay(desktopDa, "da", d("0"), d("0"), "DKK")).toBe("Alt i planerne er faktureret");
  });

  it("never calls more than all of it a part, and says nothing it can't say in kroner", () => {
    expect(plain(plansSay(desktopDa, "da", d("100000"), d("150000"), "DKK"))).toBe("100 t kr. mangler at blive faktureret");
    expect(plansSay(desktopDa, "da", d("-500"), d("0"), "DKK")).toBeNull();
    expect(plansSay(desktopDa, "da", d("500"), d("0"), "EUR")).toBeNull();
  });
});
