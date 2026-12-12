import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { approvedContractRevenue, type ChangeOrder, type ChangeOrderStatus } from "./contract.ts";
import { Dec, decimalString, parseDecimal } from "./decimal.ts";
import { known, unknown } from "./figure.ts";
import { estimateAtCompletion, forecast, remainingCommitment } from "./forecast.ts";
import { contributionMargin, contributionRatio } from "./margin.ts";
import { add, amountString, DKK_EXCL, isNegative, type Money, money, roundToMinorUnit, subtract, sum } from "./money.ts";
import { portfolioMargin } from "./portfolio.ts";

// Canonical decimal strings: zero, everyday amounts in øre, and amounts at the limits money() accepts
// (18 integer and 12 fraction digits).
const scaled = (digits: bigint, scale: bigint) =>
  fc
    .bigInt({ min: -(10n ** digits - 1n), max: 10n ** digits - 1n })
    .map((n) => decimalString(new Dec(n.toString()).div((10n ** scale).toString())));
const amountArb = () => fc.oneof(fc.constant("0"), scaled(15n, 2n), scaled(30n, 12n));
const moneyArb = () => amountArb().map((a) => money(a));
const nonNegativeMoneyArb = amountArb().map((a) => money(a.replace(/^-/, "")));
const positiveMoneyArb = amountArb()
  .filter((a) => a !== "0")
  .map((a) => money(a.replace(/^-/, "")));
const statusArb = fc.constantFrom<ChangeOrderStatus>("draft", "submitted", "approved", "rejected", "disputed", "withdrawn");
const changeArb = fc.record({
  id: fc.uuid(),
  kind: fc.constantFrom("tillaeg" as const, "tilvalg" as const, "aftaleseddel" as const),
  status: statusArb,
  revenue: moneyArb(),
  cost: moneyArb(),
}) as fc.Arbitrary<ChangeOrder>;

const eq = (a: Money, b: Money) => expect(amountString(a)).toBe(amountString(b));

describe("properties", () => {
  it("decimal strings round-trip exactly", () => {
    fc.assert(
      fc.property(amountArb(), (a) => {
        expect(decimalString(parseDecimal(a))).toBe(a);
      }),
    );
  });

  it("addition is exact: (a + b) − b = a, and order doesn't matter", () => {
    fc.assert(
      fc.property(fc.array(moneyArb(), { maxLength: 30 }), moneyArb(), (items, b) => {
        for (const a of items) eq(subtract(add(a, b), b), a);
        eq(sum(items, DKK_EXCL), sum([...items].reverse(), DKK_EXCL));
      }),
    );
  });

  it("rounding to øre is idempotent and moves an amount by at most half an øre", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 18n), max: 10n ** 18n }), (raw) => {
        const m = money(decimalString(new Dec(raw.toString()).div(100000)));
        const r = roundToMinorUnit(m);
        eq(roundToMinorUnit(r), r);
        expect(r.amount.minus(m.amount).abs().lte("0.005")).toBe(true);
      }),
    );
  });

  it("only approved changes reach contract value (FIN-007)", () => {
    fc.assert(
      fc.property(moneyArb(), fc.array(changeArb, { maxLength: 20 }), (original, changes) => {
        const approved = changes.filter((c) => c.status === "approved");
        eq(
          approvedContractRevenue(original, changes),
          add(
            original,
            sum(
              approved.map((c) => c.revenue),
              DKK_EXCL,
            ),
          ),
        );
        eq(approvedContractRevenue(original, changes), approvedContractRevenue(original, approved));
      }),
    );
  });

  it("forecast DB + EAC equals forecast revenue, and EAC is the sum of its four parts", () => {
    fc.assert(
      fc.property(
        moneyArb(),
        moneyArb(),
        nonNegativeMoneyArb,
        nonNegativeMoneyArb,
        nonNegativeMoneyArb,
        (revenue, booked, unbooked, open, rest) => {
          const costs = { booked, incurredUnbooked: unbooked, openCommitments: open, uncommittedRemaining: rest };
          const f = forecast(revenue, costs);
          eq(add(f.db, f.eac), revenue);
          eq(estimateAtCompletion(costs), sum([booked, unbooked, open, rest], DKK_EXCL));
        },
      ),
    );
  });

  it("DG is undefined exactly when revenue is zero or negative", () => {
    fc.assert(
      fc.property(moneyArb(), moneyArb(), (revenue, cost) => {
        const dg = contributionRatio(contributionMargin(revenue, cost), revenue);
        expect(dg.known).toBe(!revenue.amount.isZero() && !isNegative(revenue));
      }),
    );
  });

  it("a commitment splits into remaining and overrun without losing anything (FIN-005)", () => {
    fc.assert(
      fc.property(nonNegativeMoneyArb, nonNegativeMoneyArb, (commitment, fulfilled) => {
        const { remaining, overrun } = remainingCommitment(commitment, fulfilled);
        eq(subtract(remaining, overrun), subtract(commitment, fulfilled));
        expect(isNegative(remaining) || isNegative(overrun)).toBe(false);
        expect(remaining.amount.isZero() || overrun.amount.isZero()).toBe(true);
      }),
    );
  });

  it("portfolio DG is revenue-weighted and lies between the projects' DGs (FIN-010)", () => {
    const projectArb = fc
      .tuple(positiveMoneyArb, moneyArb())
      .map(([revenue, cost]) => ({ revenue, db: contributionMargin(revenue, cost) }));
    fc.assert(
      fc.property(fc.array(projectArb, { minLength: 1, maxLength: 25 }), (projects) => {
        const result = portfolioMargin(
          projects.map((p, i) => ({ projectId: `P${i}`, revenue: known(p.revenue), db: known(p.db) })),
          DKK_EXCL,
        );
        if (!result.dg.known || !result.revenue.known || !result.db.known) throw new Error("expected known totals");
        // DG × revenue / 100 reproduces total DB to well within an øre.
        const back = result.dg.value.times(result.revenue.value.amount).div(100);
        expect(back.minus(result.db.value.amount).abs().lte("0.000001")).toBe(true);
        const dgs = projects.map((p) => p.db.amount.div(p.revenue.amount).times(100));
        const min = Dec.min(...dgs);
        const max = Dec.max(...dgs);
        // Relative to the DGs' size: 34 significant digits leave errors around 1e-33 of the value.
        const tolerance = Dec.max(min.abs(), max.abs(), 1).times("1e-30");
        expect(result.dg.value.gte(min.minus(tolerance)) && result.dg.value.lte(max.plus(tolerance))).toBe(true);
      }),
    );
  });

  it("an unknown project makes portfolio totals unknown and is listed, never counted as zero (FIN-011)", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(positiveMoneyArb, fc.boolean(), fc.boolean()), { minLength: 1, maxLength: 15 }), (rows) => {
        const projects = rows.map(([revenue, revenueKnown, dbKnown], i) => ({
          projectId: `P${i}`,
          revenue: revenueKnown ? known(revenue) : unknown<Money>("source-unavailable"),
          db: dbKnown ? known(money("0")) : unknown<Money>("not-provided"),
        }));
        const result = portfolioMargin(projects, DKK_EXCL);
        const expectedMissing = rows.flatMap(([, revenueKnown, dbKnown], i) => (revenueKnown && dbKnown ? [] : [`P${i}`]));
        expect(result.missing).toEqual(expectedMissing);
        expect(result.dg.known).toBe(expectedMissing.length === 0);
      }),
    );
  });
});
