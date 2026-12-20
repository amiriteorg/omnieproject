import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  CALCULATION_ENGINE,
  type Calculation,
  type CalculationFigures,
  type CalculationGroup,
  type CalculationLine,
  calculate,
  Exact,
  type OfferText,
  offerTotals,
  type PriceRule,
  readCalculation,
  storedFigures,
} from "./calculation.ts";
import { Dec } from "./decimal.ts";
import type { Figure } from "./figure.ts";

// Invented figures only.
const BUDGET = [
  { number: "1", name: "Stål" },
  { number: "2", name: "Montage" },
  { number: "3", name: "Byggeplads" },
  { number: "12", name: "Tillæg" },
];

const item = (id: string, quantity: string, unitCost: string, budgetLine: string | null = "1"): CalculationLine => ({
  id,
  kind: "item",
  text: id,
  quantity,
  unit: "stk",
  unitCost,
  budgetLine,
});

/** Type A, four of them, with a 15 % surcharge; and the site, shared, once. Cost 70 123. */
function example(pricing: PriceRule): Calculation {
  return {
    format: 1,
    currency: "DKK",
    pricing,
    budgetLines: BUDGET,
    groups: [
      {
        id: "a",
        name: "Type A",
        count: "4",
        lines: [
          item("a1", "7.1", "1550"),
          item("a2", "1", "2500", "2"),
          { id: "a3", kind: "percent", text: "Tillæg", percent: "15", budgetLine: "12" },
        ],
      },
      { id: "site", name: "Byggeplads", count: "1", lines: [item("s1", "1", "8000", "3")] },
    ],
  };
}

const value = (f: Figure<Dec>): string => {
  if (!f.known) throw new Error(`unknown: ${f.reason}`);
  return f.value.toFixed();
};

describe("a calculation's figures", () => {
  it("builds the cost from lines, surcharges and counts, and prices each unit by the markup", () => {
    const f = calculate(example({ rule: "markup", factor: "1.6", roundTo: "1" }));
    // A unit of Type A: 7.1 × 1550 + 2500 = 13 505, and 15 % of it, 2 025.75: 15 530.75. Four: 62 123. The site: 8 000.
    expect(f.groups.map((g) => [g.id, g.unitCost.toFixed(), g.cost.toFixed()])).toEqual([
      ["a", "15530.75", "62123"],
      ["site", "8000", "8000"],
    ]);
    expect(f.cost.toFixed()).toBe("70123");
    // 15 530.75 × 1.6 = 24 849.2, rounded to 24 849; the site 12 800.
    expect(f.groups.map((g) => value(g.unitPrice))).toEqual(["24849", "12800"]);
    expect(value(f.price)).toBe("112196");
    expect(value(f.target)).toBe("112196.8");
    expect(value(f.rounding)).toBe("-0.8");
    expect(value(f.margin)).toBe("42073");
    expect(value(f.ratio).slice(0, 10)).toBe("37.4995543");
    expect(f.engine).toBe(CALCULATION_ENGINE);
  });

  it("a markup of 1.6 is a DG of 37.5 %: the same prices either way", () => {
    const markup = calculate(example({ rule: "markup", factor: "1.6", roundTo: "1" }));
    const margin = calculate(example({ rule: "margin", percent: "37.5", roundTo: "1" }));
    expect(margin.groups.map((g) => value(g.unitPrice))).toEqual(markup.groups.map((g) => value(g.unitPrice)));
    expect(value(margin.target)).toBe(value(markup.target));
  });

  it("change the DG, and the price to charge follows", () => {
    const f = calculate(example({ rule: "margin", percent: "40", roundTo: "100" }));
    // 15 530.75 / 0.6 = 25 884.58…, to the nearest 100: 25 900; 8 000 / 0.6 = 13 333.33…: 13 300.
    expect(f.groups.map((g) => value(g.unitPrice))).toEqual(["25900", "13300"]);
    expect(value(f.price)).toBe("116900");
    expect(value(f.margin)).toBe("46777");
  });

  it("rounds a price exactly on the half up, where a reciprocal would have tipped it down", () => {
    // 5.445 at a DG of 1 % is 5.445 / 0.99 = 5.5 exactly: 6. Multiplying by 1 / 0.99 instead gives 5.4999… and 5.
    const c: Calculation = {
      ...example({ rule: "margin", percent: "1", roundTo: "1" }),
      groups: [{ id: "g", name: "G", count: "1", lines: [item("x", "1", "5.445")] }],
    };
    expect(value(calculate(c).price)).toBe("6");
  });

  it("shares a fixed price over the groups by their cost, and says what rounding left", () => {
    const f = calculate(example({ rule: "fixed", amount: "100000", roundTo: "1" }));
    // 15 530.75 × 100 000 / 70 123 = 22 147.87…: 22 148; 8 000 × 100 000 / 70 123 = 11 408.52…: 11 409.
    expect(f.groups.map((g) => value(g.unitPrice))).toEqual(["22148", "11409"]);
    expect(value(f.price)).toBe("100001");
    expect(value(f.rounding)).toBe("1");
  });

  it("a fixed price over nothing has no unit prices, and says so instead of 0", () => {
    const c: Calculation = { ...example({ rule: "fixed", amount: "1000", roundTo: "1" }), groups: [] };
    const f = calculate(c);
    expect(f.cost.toFixed()).toBe("0");
    expect(value(f.target)).toBe("1000");
    expect(f.price).toEqual({ known: false, reason: "zero-estimate" });
    expect(f.rounding.known).toBe(false);
    expect(f.markup.known).toBe(false);
    const zero = calculate({ ...c, groups: [{ id: "g", name: "G", count: "1", lines: [item("x", "0", "10")] }] });
    expect(zero.groups[0]?.unitPrice).toEqual({ known: false, reason: "zero-estimate" });
    expect(zero.price).toEqual({ known: false, reason: "zero-estimate" });
    expect(zero.ratio.known).toBe(false);
  });

  it("puts the cost on the budget lines and shares the price over them to the øre", () => {
    const f = calculate(example({ rule: "markup", factor: "1.6", roundTo: "1" }));
    expect(f.budget.map((b) => [b.number, b.cost.toFixed()])).toEqual([
      ["1", "44020"],
      ["2", "10000"],
      ["3", "8000"],
      ["12", "8103"],
    ]);
    expect(f.undistributed.toFixed()).toBe("0");
    const prices = f.budget.map((b) => value(b.price));
    expect(prices.reduce((a, b) => a.plus(b), new Dec(0)).toFixed()).toBe("112196");
    for (const p of prices) expect(p).toMatch(/^\d+(\.\d{1,2})?$/);
  });

  it("cost on no budget line, or on one the calculation doesn't have, is the difference to clear", () => {
    const c = example({ rule: "markup", factor: "1.6", roundTo: "1" });
    const moved: Calculation = {
      ...c,
      groups: [
        { ...(c.groups[0] as CalculationGroup), lines: [item("a1", "7.1", "1550", null), item("a2", "1", "2500", "99")] },
        c.groups[1] as CalculationGroup,
      ],
    };
    const f = calculate(moved);
    // 11 005 × 4 + 2 500 × 4 = 54 020 on no line the calculation has.
    expect(f.undistributed.toFixed()).toBe("54020");
    expect(f.budget.every((b) => !b.price.known)).toBe(true);
  });

  it("keeps figures as decimal strings, null where unknown, never more than 12 decimals", () => {
    const stored = storedFigures(calculate(example({ rule: "fixed", amount: "100000", roundTo: "1" })));
    expect(stored.ratio).toMatch(/^\d+\.\d{1,12}$/);
    expect(stored.markup).toMatch(/^\d+\.\d{1,12}$/);
    expect(stored.cost).toBe("70123");
    const none = storedFigures(calculate({ ...example({ rule: "fixed", amount: "1", roundTo: "1" }), groups: [] }));
    expect(none.price).toBeNull();
    expect(none.ratio).toBeNull();
    expect(none.cost).toBe("0");
  });
});

describe("reading a calculation", () => {
  const body = () => JSON.parse(JSON.stringify(example({ rule: "markup", factor: "1.6", roundTo: "1" })));

  it("takes a well-formed body, and ignores any figures it carries", () => {
    const read = readCalculation({ ...body(), figures: { price: "1" } });
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.calculation).toEqual(example({ rule: "markup", factor: "1.6", roundTo: "1" }));
  });

  it("says each field it can't read by its path, and guesses at none", () => {
    const b = body();
    b.groups[0].lines[0].quantity = "1,5";
    b.groups[0].lines[1].unitCost = 2500;
    b.groups[0].lines[2].percent = "1e3";
    b.groups[1].count = "1.5";
    b.groups[1].lines[0].id = "a1";
    b.pricing = { rule: "margin", percent: "100", roundTo: "1" };
    b.extra = true;
    const read = readCalculation(b);
    expect(read.ok).toBe(false);
    if (!read.ok)
      expect(read.problems).toEqual(
        expect.arrayContaining([
          { path: "groups.0.lines.0.quantity", problem: "not-a-number" },
          { path: "groups.0.lines.1.unitCost", problem: "not-a-number" },
          { path: "groups.0.lines.2.percent", problem: "not-a-number" },
          { path: "groups.1.count", problem: "not-a-number" },
          { path: "groups.1.lines.0.id", problem: "duplicate" },
          { path: "pricing.percent", problem: "out-of-range" },
          { path: "extra", problem: "unknown" },
        ]),
      );
  });

  it("refuses unknown keys at every level, so nothing sent is dropped unsaid", () => {
    const b = body();
    b.groups[0].lines[0].colour = "red";
    b.pricing.percent = "10";
    const read = readCalculation(b);
    expect(read.ok ? [] : read.problems).toEqual(
      expect.arrayContaining([
        { path: "groups.0.lines.0.colour", problem: "unknown" },
        { path: "pricing.percent", problem: "unknown" },
      ]),
    );
  });

  it("refuses another format, a currency it doesn't know, and more lines than the bounds", () => {
    expect(readCalculation({ ...body(), format: 2 }).ok).toBe(false);
    expect(readCalculation({ ...body(), currency: "XYZ" }).ok).toBe(false);
    const many = body();
    many.groups = Array.from({ length: 11 }, (_, g) => ({
      id: `g${g}`,
      name: "G",
      count: "1",
      lines: Array.from({ length: 200 }, (_, l) => ({ ...item(`l${g}-${l}`, "1", "1"), id: `l${g}-${l}` })),
    }));
    const read = readCalculation(many);
    expect(read.ok ? [] : read.problems).toContainEqual({ path: "groups", problem: "too-many" });
    expect(readCalculation(null).ok).toBe(false);
    expect(readCalculation([]).ok).toBe(false);
  });
});

describe("the offer's words (module 2)", () => {
  const body = () => JSON.parse(JSON.stringify(example({ rule: "margin", percent: "25", roundTo: "100" })));
  const OFFER: OfferText = {
    title: "Altaner, Testvej 12",
    intro: "Tak for henvendelsen.\nPriserne er faste.",
    validDays: 30,
    vatPercent: "25",
    payment: "30 % ved ordre, resten ved aflevering.",
    terms: "Tilbuddet er givet efter AB 18.",
  };

  it("are kept with the calculation, paragraphs and each type's description included", () => {
    const b = body();
    b.offer = OFFER;
    b.groups[0].description = "Galvaniseret stål.\nGlasværn.";
    const read = readCalculation(b);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.calculation.offer).toEqual(OFFER);
    expect(read.calculation.groups[0]?.description).toBe("Galvaniseret stål.\nGlasværn.");
    // A group with nothing to say has no description, so a body without one reads back as it was.
    expect(read.calculation.groups[1]).not.toHaveProperty("description");
    b.groups[0].description = "  ";
    const blank = readCalculation(b);
    expect(blank.ok && blank.calculation.groups[0]).not.toHaveProperty("description");
  });

  it("are optional: a calculation without them reads as before", () => {
    const read = readCalculation(body());
    expect(read.ok && read.calculation).not.toHaveProperty("offer");
  });

  it("are read as strictly as the figures: by path, nothing guessed", () => {
    const b = body();
    b.offer = { ...OFFER, validDays: 0, vatPercent: "101", intro: "a\tb", colour: "red" };
    b.groups[0].description = "x".repeat(1001);
    const read = readCalculation(b);
    expect(read.ok ? [] : read.problems).toEqual(
      expect.arrayContaining([
        { path: "offer.validDays", problem: "out-of-range" },
        { path: "offer.vatPercent", problem: "out-of-range" },
        { path: "offer.intro", problem: "not-text" },
        { path: "offer.colour", problem: "unknown" },
        { path: "groups.0.description", problem: "too-long" },
      ]),
    );
    for (const validDays of [1.5, "30", 366, undefined]) {
      const c = body();
      c.offer = { ...OFFER, validDays };
      expect(readCalculation(c).ok, String(validDays)).toBe(false);
    }
    const title = body();
    title.offer = { ...OFFER, title: "a\nb" };
    expect(readCalculation(title).ok).toBe(false);
    const missing = body();
    missing.offer = { title: "" };
    expect(missing.offer && readCalculation(missing).ok).toBe(false);
    expect(readCalculation({ ...body(), offer: "tilbud" }).ok).toBe(false);
  });

  it("say what a unit of a type is where it isn't a piece: any trade's unit, one line, trimmed", () => {
    const b = body();
    b.groups[0].unit = " m² ";
    b.groups[1].unit = "";
    const read = readCalculation(b);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.calculation.groups[0]?.unit).toBe("m²");
    // No unit is a piece: absent, so a body without one reads back as it was.
    expect(read.calculation.groups[1]).not.toHaveProperty("unit");
    expect(read.calculation.groups[0]?.count).toBe(b.groups[0].count);
    for (const [unit, problem] of [
      ["x".repeat(21), "too-long"],
      ["m\nm", "not-text"],
      [2, "not-text"],
    ] as const) {
      const c = body();
      c.groups[0].unit = unit;
      const refused = readCalculation(c);
      expect(refused.ok ? [] : refused.problems, String(unit)).toEqual([{ path: "groups.0.unit", problem }]);
    }
  });

  it("put VAT on the price to the øre, half up", () => {
    const t = offerTotals(new Exact("730900"), "25");
    expect([t.price, t.vat, t.total].map((d) => d.toFixed())).toEqual(["730900", "182725", "913625"]);
    // 0.02 × 25 % is 0.005: half up to 0.01.
    expect(offerTotals(new Exact("0.02"), "25").vat.toFixed()).toBe("0.01");
    expect(offerTotals(new Exact("1234.57"), "0").total.toFixed()).toBe("1234.57");
    expect(offerTotals(new Exact("99.99"), "12.5").vat.toFixed()).toBe("12.5");
  });
});

// Random calculations within the bounds: the sums always add up, exactly.
const digits = (whole: number, fraction: number, negative = false) =>
  fc
    .tuple(fc.bigInt({ min: negative ? -(10n ** BigInt(whole + fraction) - 1n) : 0n, max: 10n ** BigInt(whole + fraction) - 1n }))
    .map(([n]) => new Dec(n.toString()).div(new Dec(10).pow(fraction)).toFixed());
const lineArb: fc.Arbitrary<CalculationLine> = fc.oneof(
  fc.record({
    id: fc.constant("x"),
    kind: fc.constant("item" as const),
    text: fc.constant("x"),
    quantity: digits(7, 4),
    unit: fc.constant("stk"),
    unitCost: digits(10, 4, true),
    budgetLine: fc.constantFrom("1", "2", "3", "12", null),
  }),
  fc.record({
    id: fc.constant("x"),
    kind: fc.constant("percent" as const),
    text: fc.constant("x"),
    percent: digits(4, 2, true),
    budgetLine: fc.constantFrom("1", "12"),
  }),
);
const groupArb: fc.Arbitrary<CalculationGroup> = fc.record({
  id: fc.constant("x"),
  name: fc.constant("G"),
  count: fc.integer({ min: 0, max: 999_999 }).map(String),
  lines: fc.array(lineArb, { maxLength: 8 }),
});
const ruleArb: fc.Arbitrary<PriceRule> = fc.oneof(
  fc.record({
    rule: fc.constant("markup" as const),
    factor: digits(3, 6).filter((f) => f !== "0"),
    roundTo: fc.constantFrom("0.01", "1", "100"),
  }),
  fc.record({
    rule: fc.constant("margin" as const),
    percent: fc.integer({ min: -900, max: 99 }).map(String),
    roundTo: fc.constantFrom("0.01", "1", "1000"),
  }),
  fc.record({ rule: fc.constant("fixed" as const), amount: digits(15, 2), roundTo: fc.constantFrom("0.01", "1", "10") }),
) as fc.Arbitrary<PriceRule>;
const calculationArb: fc.Arbitrary<Calculation> = fc
  .record({ pricing: ruleArb, groups: fc.array(groupArb, { maxLength: 6 }) })
  .map(({ pricing, groups }) => {
    let n = 0;
    const unique = groups.map((g) => ({ ...g, id: `g${n++}`, lines: g.lines.map((l) => ({ ...l, id: `l${n++}` })) }));
    return { format: 1, currency: "DKK", pricing, budgetLines: BUDGET, groups: unique } as Calculation;
  });

const total = (xs: readonly Dec[]) => xs.reduce((a, b) => a.plus(b), new Exact(0));

describe("for any calculation within the bounds", () => {
  it("is read back as written, and its figures are exact", () => {
    fc.assert(
      fc.property(calculationArb, (c) => {
        const read = readCalculation(JSON.parse(JSON.stringify(c)));
        const f: CalculationFigures = calculate(c);
        // Read back as written, or refused as too large for an Omnie amount, never rounded to fit.
        if (read.ok) expect(read.calculation).toEqual(c);
        else {
          expect(read.problems).toEqual([{ path: "groups", problem: "out-of-range" }]);
          const known = (x: Figure<Dec>) => (x.known ? [x.value] : []);
          const figures = [
            f.cost,
            f.undistributed,
            ...known(f.target),
            ...known(f.price),
            ...known(f.margin),
            ...f.groups.flatMap((g) => [g.unitCost, g.cost, ...known(g.price)]),
            ...f.budget.map((b) => b.cost),
          ];
          expect(figures.some((d) => d.abs().gte("1e18"))).toBe(true);
        }
        // The groups' costs, and the budget lines' with what is on none, are the cost to the last digit.
        expect(total(f.groups.map((g) => g.cost)).eq(f.cost)).toBe(true);
        expect(
          total(f.budget.map((b) => b.cost))
            .plus(f.undistributed)
            .eq(f.cost),
        ).toBe(true);
        // Every unit price is a whole number of the rounding step, and the price is the unit prices × counts.
        f.groups.forEach((g, i) => {
          if (!g.unitPrice.known) return;
          expect(g.unitPrice.value.mod(c.pricing.roundTo).isZero()).toBe(true);
          expect(g.unitPrice.value.times(c.groups[i]?.count ?? "0").eq(g.price.known ? g.price.value : -1)).toBe(true);
        });
        if (f.price.known) expect(total(f.groups.map((g) => (g.price.known ? g.price.value : new Dec(0)))).eq(f.price.value)).toBe(true);
        // Where the price is shared over the budget lines, the shares add up to it, in whole øre.
        if (f.budget.every((b) => b.price.known) && f.price.known && f.budget.length > 0) {
          expect(total(f.budget.map((b) => (b.price.known ? b.price.value : new Dec(0)))).eq(f.price.value)).toBe(true);
          for (const b of f.budget) if (b.price.known) expect(b.price.value.decimalPlaces()).toBeLessThanOrEqual(2);
        }
        // What is stored reads as Omnie's decimals.
        const stored = storedFigures(f);
        for (const v of [stored.cost, stored.price, stored.margin, stored.ratio, stored.undistributed]) {
          if (v !== null) expect(v).toMatch(/^-?\d{1,30}(\.\d{1,12})?$/);
        }
      }),
      { numRuns: 300 },
    );
  });
});
