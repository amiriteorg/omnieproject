import { describe, expect, it } from "vitest";
import {
  changeOrderFigures,
  changeOrderProblem,
  changeOrderTotals,
  type ProjectChangeOrder,
  readChangeOrder,
  sameNumber,
  storedChangeOrderFigures,
} from "./change-order.ts";

// Invented figures only. The plan's reference fixture (MASTER_PLAN §2.3): approved changes take the revenue from 5,000,000
// to 5,500,000; this change order is that 500,000, at a cost of 449,999.50 on three budget lines.

function extra(): ProjectChangeOrder {
  return {
    format: 1,
    currency: "DKK",
    number: "AS-3",
    state: "submitted",
    description: "Ekstra altan i opgang 4, som tegning A-12 rev. C.\nInklusive stillads.",
    revenue: "500000",
    lines: [
      { number: "1", name: "Montage", cost: "200000" },
      { number: "2", name: "Stål", cost: "150000" },
      { number: "4", name: "Stillads", cost: "99999.50" },
    ],
  };
}

const body = (o: ProjectChangeOrder = extra()) => JSON.parse(JSON.stringify(o));
const problems = (raw: unknown) => {
  const read = readChangeOrder(raw);
  return read.ok ? [] : read.problems.map((p) => `${p.path} ${p.problem}`);
};

describe("a change order, read (module 4)", () => {
  it("is read whole, and its cost, DB and DG worked out to the øre", () => {
    const read = readChangeOrder(body());
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.order).toEqual(extra());
    expect(read.figures.cost.toFixed()).toBe("449999.5");
    expect(read.figures.margin.toFixed()).toBe("50000.5");
    expect(read.figures.ratio.known && read.figures.ratio.value.toFixed(6)).toBe("10.000100");
    expect(storedChangeOrderFigures(read.figures)).toEqual({
      engine: "omnie-change-order-1",
      cost: "449999.5",
      margin: "50000.5",
      ratio: "10.0001",
    });
  });

  it("figures it carries are worked out again, never taken from the client", () => {
    const read = readChangeOrder({ ...body(), figures: { cost: "1", margin: "499999", ratio: "99.9998" } });
    expect(read.ok && storedChangeOrderFigures(read.figures).cost).toBe("449999.5");
  });

  it("a deduction: below 0 on both sides, its own DG", () => {
    const less = { ...extra(), number: "4", revenue: "-60000", lines: [{ number: "2", name: "Stål", cost: "-45000" }] };
    const f = changeOrderFigures(less);
    expect([f.cost.toFixed(), f.margin.toFixed(), f.ratio.known && f.ratio.value.toFixed()]).toEqual(["-45000", "-15000", "25"]);
    expect(readChangeOrder(body(less)).ok).toBe(true);
  });

  it("a change to the price alone has no lines; a revenue of 0 has no DG", () => {
    const price = changeOrderFigures({ ...extra(), revenue: "25000", lines: [] });
    expect([price.cost.toFixed(), price.ratio.known && price.ratio.value.toFixed()]).toEqual(["0", "100"]);
    const free = changeOrderFigures({ ...extra(), revenue: "0" });
    expect(free.ratio).toEqual({ known: false, reason: "zero-revenue" });
    expect(storedChangeOrderFigures(free).ratio).toBeNull();
  });

  it("a description may be left out; the number is trimmed", () => {
    const { description: _, ...rest } = body();
    const read = readChangeOrder({ ...rest, number: "  AS-3 " });
    expect(read.ok && [read.order.description, read.order.number]).toEqual(["", "AS-3"]);
  });

  it("refuses what isn't a change order, field by field", () => {
    expect(problems(null)).toEqual([" unknown"]);
    expect(problems({ ...body(), format: 2, currency: "XYZ", extra: true })).toEqual([
      "extra unknown",
      "format unknown",
      "currency unknown",
    ]);
    expect(problems({ ...body(), number: undefined })).toEqual(["number missing"]);
    expect(problems({ ...body(), state: undefined })).toEqual(["state missing"]);
    expect(problems({ ...body(), state: "approved" })).toEqual(["state unknown"]);
    expect(problems({ ...body(), number: "   " })).toEqual(["number missing"]);
    expect(problems({ ...body(), number: "AS\n3" })).toEqual(["number not-text"]);
    expect(problems({ ...body(), number: "x".repeat(21) })).toEqual(["number too-long"]);
    expect(problems({ ...body(), description: "x".repeat(4001) })).toEqual(["description too-long"]);
    expect(problems({ ...body(), revenue: "5e5" })).toEqual(["revenue not-a-number"]);
    expect(problems({ ...body(), revenue: "0.001" })).toEqual(["revenue not-a-number"]);
  });

  it("refuses a line twice, one without a number, an unknown field, and more lines than it may have", () => {
    const line = { number: "1", name: "Montage", cost: "1" };
    expect(problems({ ...body(), lines: [line, { ...line }] })).toEqual(["lines.1.number duplicate"]);
    expect(problems({ ...body(), lines: [{ name: "Montage", cost: "1" }] })).toEqual(["lines.0.number missing"]);
    expect(problems({ ...body(), lines: [{ ...line, unit: "stk" }] })).toEqual(["lines.0.unit unknown"]);
    expect(problems({ ...body(), lines: [{ ...line, cost: "1,5" }] })).toEqual(["lines.0.cost not-a-number"]);
    const many = Array.from({ length: 201 }, (_, i) => ({ number: String(i + 1), name: "Linje", cost: "1" }));
    expect(problems({ ...body(), lines: many })).toEqual(["lines too-many"]);
  });
});

describe("a change order beside the project's others", () => {
  const others = [
    { id: "a", number: "AS-1" },
    { id: "b", number: "AS-2" },
  ];

  it("its number is the project's one: another with it is refused, however it is written", () => {
    expect(changeOrderProblem({ ...extra(), number: "AS-2" }, null, others)).toBe("number-taken");
    expect(changeOrderProblem({ ...extra(), number: "as-2" }, null, others)).toBe("number-taken");
    expect(changeOrderProblem({ ...extra(), number: "AS-3" }, null, others)).toBeNull();
    expect(sameNumber("Æ-1", "æ-1")).toBe(true);
    expect(sameNumber("AS-1", "AS-10")).toBe(false);
  });

  it("saved again under its own number, it is not its own rival", () => {
    expect(changeOrderProblem({ ...extra(), number: "AS-2" }, "b", others)).toBeNull();
    expect(changeOrderProblem({ ...extra(), number: "AS-2" }, "a", others)).toBe("number-taken");
  });

  it("one rejected or withdrawn is kept as it is, but can't be signed until it is reopened", () => {
    for (const state of ["rejected", "withdrawn"] as const) {
      expect(changeOrderProblem({ ...extra(), state }, "c", others)).toBeNull();
      expect(changeOrderProblem({ ...extra(), state }, "c", others, true)).toBe("closed");
    }
    for (const state of ["draft", "submitted", "disputed"] as const) {
      expect(changeOrderProblem({ ...extra(), state }, "c", others, true)).toBeNull();
    }
  });

  it("only signed change orders are sold (FIN-007); those with the customer are beside it; the rest in neither", () => {
    const less = { ...extra(), number: "4", revenue: "-60000", lines: [{ number: "2", name: "Stål", cost: "-45000" }] };
    const totals = changeOrderTotals([
      { record: "approved", order: extra() },
      // Signed, whatever its state said when it was.
      { record: "approved", order: { ...less, state: "draft" } },
      { record: "draft", order: { ...extra(), number: "5", revenue: "200000", lines: [] } },
      { record: "draft", order: { ...extra(), number: "6", state: "disputed", revenue: "-1000", lines: [] } },
      { record: "draft", order: { ...extra(), number: "7", state: "draft", revenue: "1000000" } },
      { record: "draft", order: { ...extra(), number: "8", state: "rejected", revenue: "1000000" } },
      { record: "draft", order: { ...extra(), number: "9", state: "withdrawn", revenue: "1000000" } },
    ]);
    const shown = (t: typeof totals.signed) => [t.count, t.revenue.toFixed(), t.cost.toFixed(), t.margin.toFixed()];
    expect(shown(totals.signed)).toEqual([2, "440000", "404999.5", "35000.5"]);
    expect(shown(totals.pending)).toEqual([2, "199000", "0", "199000"]);
    expect(shown(changeOrderTotals([]).signed)).toEqual([0, "0", "0", "0"]);
  });
});
