import { describe, expect, it } from "vitest";
import { approvedBudgetCost, type ChangeOrder, forecastRevenue, pendingChangeRevenue } from "./contract.ts";
import { decimalString, InvalidDecimalError, parseDecimal } from "./decimal.ts";
import { known } from "./figure.ts";
import { remainingCommitment } from "./forecast.ts";
import { contributionRatio } from "./margin.ts";
import {
  add,
  amountString,
  compare,
  DKK_EXCL,
  IncompatibleMoneyError,
  InvalidUnitError,
  money,
  roundToMinorUnit,
  subtract,
  sum,
} from "./money.ts";
import { portfolioMargin } from "./portfolio.ts";
import { costProgress, uninvoicedContract } from "./progress.ts";

const DKK_INCL = { currency: "DKK", vat: "incl" } as const;
const EUR = { currency: "EUR", vat: "excl" } as const;

describe("decimals", () => {
  it("parses plain decimal strings exactly", () => {
    expect(decimalString(parseDecimal("0.1").plus(parseDecimal("0.2")))).toBe("0.3");
    expect(decimalString(parseDecimal("-50000.250"))).toBe("-50000.25");
    expect(decimalString(parseDecimal("-0"))).toBe("0");
  });

  it.each(["", "1e5", "1,5", " 1", "01", "+1", ".5", "1.", "NaN", "Infinity", "0x10"])("refuses %j", (input) => {
    expect(() => parseDecimal(input)).toThrow(InvalidDecimalError);
  });

  it.each([0.1 + 0.2, 123.45, 1e21, Number.NaN, null, undefined, {}])("refuses the non-string %j at run time", (input) => {
    expect(() => parseDecimal(input as unknown as string)).toThrow(InvalidDecimalError);
  });

  it("accepts at most 18 integer and 12 fraction digits, so sums stay exact", () => {
    expect(decimalString(parseDecimal("999999999999999999.999999999999"))).toBe("999999999999999999.999999999999");
    expect(() => parseDecimal("1000000000000000000")).toThrow(InvalidDecimalError);
    expect(() => parseDecimal("0.0000000000001")).toThrow(InvalidDecimalError);
  });
});

describe("money", () => {
  it("adds, subtracts and compares within one currency and VAT basis", () => {
    expect(amountString(add(money("1.10"), money("2.20")))).toBe("3.3");
    expect(amountString(subtract(money("1"), money("1.01")))).toBe("-0.01");
    expect(compare(money("2"), money("10"))).toBe(-1);
    expect(amountString(sum([], DKK_EXCL))).toBe("0");
  });

  it("refuses to mix currencies or VAT bases (FIN-006)", () => {
    expect(() => add(money("1"), money("1", EUR))).toThrow(IncompatibleMoneyError);
    expect(() => add(money("1"), money("1", DKK_INCL))).toThrow(IncompatibleMoneyError);
    expect(() => contributionRatio(money("1"), money("1", DKK_INCL))).toThrow(IncompatibleMoneyError);
  });

  it("refuses an unknown currency or a missing VAT basis at run time", () => {
    expect(() => money("1", { currency: "USD", vat: "excl" } as unknown as typeof DKK_EXCL)).toThrow(InvalidUnitError);
    expect(() => money("1", { currency: "DKK" } as unknown as typeof DKK_EXCL)).toThrow(InvalidUnitError);
    expect(() => money("1", null as unknown as typeof DKK_EXCL)).toThrow(InvalidUnitError);
  });

  it("rounds to the minor unit, half away from zero", () => {
    expect(amountString(roundToMinorUnit(money("2.345")))).toBe("2.35");
    expect(amountString(roundToMinorUnit(money("-2.345")))).toBe("-2.35");
    expect(amountString(roundToMinorUnit(money("2.344")))).toBe("2.34");
  });
});

describe("margins and progress", () => {
  it("leaves DG undefined for zero and negative revenue", () => {
    expect(contributionRatio(money("10"), money("0"))).toEqual({ known: false, reason: "zero-revenue" });
    expect(contributionRatio(money("10"), money("-5"))).toEqual({ known: false, reason: "negative-revenue" });
  });

  it("leaves cost progress undefined when the estimate is zero", () => {
    expect(costProgress(money("0"), money("0"))).toEqual({ known: false, reason: "zero-estimate" });
    expect(costProgress(money("100"), money("-900"))).toEqual({ known: false, reason: "negative-estimate" });
  });

  it("flags overbilling instead of hiding it", () => {
    const u = uninvoicedContract(money("100"), money("120"));
    expect(amountString(u.amount)).toBe("-20");
    expect(u.overbilled).toBe(true);
  });

  it("reports fulfilment beyond a commitment as an overrun", () => {
    const r = remainingCommitment(money("100"), money("130"));
    expect(amountString(r.remaining)).toBe("0");
    expect(amountString(r.overrun)).toBe("30");
  });
});

describe("change orders and assumptions", () => {
  const changes: ChangeOrder[] = [
    { id: "A1", kind: "aftaleseddel", status: "approved", revenue: money("1000"), cost: money("700") },
    { id: "A2", kind: "tilvalg", status: "disputed", revenue: money("400"), cost: money("300") },
    { id: "A3", kind: "tillaeg", status: "approved", revenue: money("-250"), cost: money("-200") },
    { id: "A4", kind: "tillaeg", status: "draft", revenue: money("999"), cost: money("1") },
  ];

  it("adds only approved change cost to the budget, including negative changes", () => {
    expect(amountString(approvedBudgetCost(money("10000"), changes))).toBe("10500");
  });

  it("shows submitted and disputed changes as pending", () => {
    expect(amountString(pendingChangeRevenue(changes, DKK_EXCL))).toBe("400");
  });

  it("adds only approved forecast assumptions to forecast revenue", () => {
    const revenue = forecastRevenue(money("5000"), [
      { id: "F1", status: "approved", revenue: money("300") },
      { id: "F2", status: "proposed", revenue: money("900") },
      { id: "F3", status: "rejected", revenue: money("50") },
    ]);
    expect(amountString(revenue)).toBe("5300");
  });
});

describe("portfolio edge cases", () => {
  it("leaves DG undefined for an empty portfolio and for negative total revenue", () => {
    const empty = portfolioMargin([], DKK_EXCL);
    expect(empty.revenue).toEqual({ known: true, value: expect.anything() });
    expect(empty.dg).toEqual({ known: false, reason: "zero-revenue" });
    const negative = portfolioMargin(
      [
        { projectId: "A", revenue: known(money("100")), db: known(money("10")) },
        { projectId: "B", revenue: known(money("-300")), db: known(money("-20")) },
      ],
      DKK_EXCL,
    );
    expect(negative.dg).toEqual({ known: false, reason: "negative-revenue" });
  });
});
