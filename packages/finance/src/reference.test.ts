import { describe, expect, it } from "vitest";
import type { ChangeOrder } from "./contract.ts";
import type { Dec } from "./decimal.ts";
import { type Figure, known, unknown } from "./figure.ts";
import { amountString, type Money, money } from "./money.ts";
import { CALCULATION_VERSION, type ProjectInputs, projectSummary } from "./summary.ts";

// The synthetic reference fixture from plan §2.3 (DKK excluding VAT). Not client data, and not yet
// approved by finance (FIN-001): when finance signs off formulas, this test becomes the golden test.
const change = (id: string, status: ChangeOrder["status"], revenue: string): ChangeOrder => ({
  id,
  kind: "tillaeg",
  status,
  revenue: money(revenue),
  cost: money("0"),
});

const REFERENCE: ProjectInputs = {
  sold: { revenue: money("5000000"), cost: money("3750000") },
  changeOrders: [change("T1", "approved", "500000"), change("T2", "submitted", "200000"), change("T3", "rejected", "90000")],
  assumptions: [],
  booked: known(money("2100000")),
  netInvoiced: known(money("2000000")),
  incurredUnbooked: known(money("100000")),
  openCommitments: known(money("1300000")),
  uncommittedRemaining: known(money("800000")),
};

function value<T>(f: Figure<T>): T {
  if (!f.known) throw new Error(`expected a known figure, got ${f.reason}`);
  return f.value;
}

const s = (m: Money) => amountString(m);
const dp = (d: Dec, places: number) => d.toFixed(places);

describe("reference fixture (plan §2.3)", () => {
  const summary = projectSummary(REFERENCE);

  it("sold: DB 1,250,000 and DG 25 %", () => {
    expect(s(summary.sold.db)).toBe("1250000");
    expect(dp(value(summary.sold.dg), 10)).toBe("25.0000000000");
  });

  it("approved changes raise revenue to 5,500,000; pending ones are shown apart", () => {
    expect(s(summary.approved.revenue)).toBe("5500000");
    expect(s(summary.approved.pendingChangeRevenue)).toBe("200000");
  });

  it("EAC 4,300,000, forecast DB 1,200,000, DG 21.8181… %", () => {
    const f = value(summary.forecast);
    expect(s(f.eac)).toBe("4300000");
    expect(s(f.db)).toBe("1200000");
    expect(dp(value(f.dg), 20)).toBe("21.81818181818181818182");
  });

  it("DB deviation −50,000 and DG deviation −3.1818… percentage points against the sold baseline", () => {
    const v = value(summary.variance);
    expect(s(v.db)).toBe("-50000");
    expect(s(v.cost)).toBe("550000");
    expect(dp(value(v.dgPoints), 20)).toBe("-3.18181818181818181818");
  });

  it("cost progress is booked cost over EAC, and the uninvoiced contract is what is left to invoice", () => {
    expect(dp(value(summary.costProgress), 6)).toBe("48.837209");
    const u = value(summary.uninvoiced);
    expect(s(u.amount)).toBe("3500000");
    expect(u.overbilled).toBe(false);
  });

  it("records the calculation version", () => {
    expect(summary.calculationVersion).toBe(CALCULATION_VERSION);
  });

  it("keeps forecast figures unknown when the accounting source can't be read, never zero", () => {
    const offline = projectSummary({ ...REFERENCE, booked: unknown("source-unavailable"), netInvoiced: unknown("source-unavailable") });
    expect(offline.forecast).toEqual({ known: false, reason: "source-unavailable" });
    expect(offline.variance).toEqual({ known: false, reason: "source-unavailable" });
    expect(offline.costProgress).toEqual({ known: false, reason: "source-unavailable" });
    expect(offline.uninvoiced).toEqual({ known: false, reason: "source-unavailable" });
    // What doesn't depend on the source is still there.
    expect(s(offline.approved.revenue)).toBe("5500000");
  });

  it("keeps the forecast 'not entered yet' while a forecast input is missing, never computing it from zero", () => {
    const draft = projectSummary({ ...REFERENCE, uncommittedRemaining: unknown("not-provided") });
    expect(draft.forecast).toEqual({ known: false, reason: "not-provided" });
    expect(draft.variance).toEqual({ known: false, reason: "not-provided" });
    expect(draft.costProgress).toEqual({ known: false, reason: "not-provided" });
    // Invoicing depends only on the source, so it is still known.
    expect(s(value(draft.uninvoiced).amount)).toBe("3500000");
  });

  it("reports the source as the reason when both the source and an input are missing", () => {
    const both = projectSummary({ ...REFERENCE, booked: unknown("source-unavailable"), openCommitments: unknown("not-provided") });
    expect(both.forecast).toEqual({ known: false, reason: "source-unavailable" });
  });
});
