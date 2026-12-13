import { describe, expect, it } from "vitest";
import { costRowId, expectedLoss, forecast, overruns } from "./forecast.ts";
import type { CostFigures, CostGroup, CostLine, Figure, Finances, PaymentItem, Plan, SheetValue } from "./ipc.ts";

// Invented lines only.

const a = (amount: string): SheetValue => ({ state: "amount", amount });
const blank: SheetValue = { state: "blank" };
const error: SheetValue = { state: "error" };
const cents = (v: SheetValue) => (v.state === "amount" ? Math.round(Number(v.amount) * 100) : 0);
const fromCents = (c: number): SheetValue => a(String(c / 100));

/** A line as plans.rs gives it: "Tilbage" is the budget less what is spent, blank where both are, and an error where
 * either is one. */
function figures(budget: SheetValue, toDate: SheetValue): CostFigures {
  const left =
    budget.state === "error" || toDate.state === "error"
      ? error
      : budget.state === "blank" && toDate.state === "blank"
        ? blank
        : fromCents(cents(budget) - cents(toDate));
  return { budget, toDate, left };
}

function line(name: string, budget: SheetValue, toDate: SheetValue, number: string | null = null): CostLine {
  return { number, name, labour: false, figures: figures(budget, toDate) };
}

function group(...lines: CostLine[]): CostGroup {
  return { kind: "sheet", label: null, lines, total: figures(blank, blank) };
}

/** A plan whose total row is its lines' sum, unless `more` says otherwise. */
function plan(revenue: string | null, groups: CostGroup[], more: Partial<Finances> = {}, original: string | null = null): Plan {
  const lines = groups.flatMap((g) => g.lines);
  const sum = (pick: (l: CostLine) => SheetValue) => fromCents(lines.reduce((n, l) => n + cents(pick(l)), 0));
  const total = figures(
    sum((l) => l.figures.budget),
    sum((l) => l.figures.toDate),
  );
  return {
    number: "1",
    name: "Projekt 1",
    file: "1.xlsx",
    revenue,
    costBudgetProject: original,
    unsigned: { count: 0, revenue: null },
    costToDate: null,
    needsAttention: false,
    problems: [],
    moreProblems: 0,
    finances: {
      groups,
      total,
      moreLines: 0,
      beforeStart: { cost: blank, revenue: blank },
      months: [],
      moreMonths: 0,
      leftOut: false,
      monthProblem: false,
      unlabelledFigures: false,
      ...more,
    },
  };
}

const economic = (amount: string): Figure => ({ state: "known", amount, source: "economic" });

describe("expectedLoss", () => {
  // A blank total row: nothing to compare the lines with, so amounts finer than the test's cents can be used.
  const ending = (revenue: string | null, budget: SheetValue) =>
    plan(revenue, [group(line("A", budget, blank))], { total: figures(blank, blank) });

  it("is the loss, as a positive amount, where the forecast ends below nothing", () => {
    expect(expectedLoss(ending("100", a("150.5")))).toBe("50.5");
  });

  it("is nothing for a result of nothing or more", () => {
    expect(expectedLoss(ending("100", a("100")))).toBeNull();
    expect(expectedLoss(ending("100", a("40")))).toBeNull();
  });

  it("is nothing for a loss under half an øre, which would read 0,00, and half an øre is one (0,01)", () => {
    expect(expectedLoss(ending("100", a("100.001")))).toBeNull();
    expect(expectedLoss(ending("100", a("100.004999999999")))).toBeNull();
    expect(expectedLoss(ending("100", a("100.005")))).toBe("0.005");
  });

  it("is nothing where the forecast can't be worked out", () => {
    expect(expectedLoss(null)).toBeNull();
    expect(expectedLoss(ending(null, a("150")))).toBeNull();
    expect(expectedLoss(plan("100", [group(line("A", a("150"), error))]))).toBeNull();
  });

  it("follows what e-conomic has booked, as the page does", () => {
    expect(expectedLoss(ending("100", a("90")), economic("130"))).toBe("30");
  });
});

describe("forecast", () => {
  it("ends each line at its budget, or where it stands if that is more", () => {
    const f = forecast(plan("1000", [group(line("Glas", a("300"), a("350")), line("Stål", a("200"), a("50")))]));
    // Glas 350 (over), Stål 200 (its budget): 550.
    expect(f.cost).toEqual({ state: "known", amount: "550", source: "calculated" });
    expect(f.result).toEqual({ state: "known", amount: "450", source: "calculated" });
    expect(f.ratio).toBe("45.0");
  });

  it("takes a blank cell for nothing booked, across blocks", () => {
    const f = forecast(plan("100", [group(line("A", a("40"), blank)), group(line("B", blank, a("10.5")))]));
    expect(f.cost.state === "known" && f.cost.amount).toBe("50.5");
  });

  it("is missing, not 0, where a line can't be read", () => {
    const f = forecast(plan("100", [group(line("A", a("40"), error))]));
    expect(f.cost).toEqual({ state: "missing", reason: "incomplete" });
    expect(f.result).toEqual({ state: "missing", reason: "incomplete" });
  });

  it("is missing where not every line was read", () => {
    expect(forecast(plan("100", [group(line("A", a("1"), a("1")))], { moreLines: 3 })).cost.state).toBe("missing");
    expect(forecast(plan("100", [group(line("A", a("1"), a("1")))], { leftOut: true })).cost.state).toBe("missing");
    expect(forecast(plan("100", [])).cost.state).toBe("missing");
  });

  it("is missing where the sheet's total row can't be read, or the lines don't come to it", () => {
    const lines = [group(line("A", a("40"), a("10")))];
    expect(forecast(plan("100", lines, { total: figures(error, a("10")) })).cost.state).toBe("missing");
    expect(forecast(plan("100", lines, { total: figures(a("90"), a("10")) })).cost).toEqual({ state: "missing", reason: "incomplete" });
    expect(forecast(plan("100", lines, { total: figures(a("40"), a("11")) })).cost.state).toBe("missing");
    // A blank total row says nothing to compare with.
    expect(forecast(plan("100", lines, { total: figures(blank, blank) })).cost.state).toBe("known");
  });

  it("never ends below what e-conomic has booked to date, and says when that sets it", () => {
    const p = plan("1000", [group(line("A", a("300"), a("100")))]);
    const raised = forecast(p, economic("450.5"));
    expect(raised.cost.state === "known" && raised.cost.amount).toBe("450.5");
    expect(raised.raisedTo).toBe("450.5");
    expect(raised.result.state === "known" && raised.result.amount).toBe("549.5");
    // Below the lines' sum, or from the sheet itself, it changes nothing.
    expect(forecast(p, economic("250")).raisedTo).toBeNull();
    expect(forecast(p, { state: "known", amount: "999", source: "budgetark" }).raisedTo).toBeNull();
  });

  it("says how far the revised budget is from the original cost budget", () => {
    const p = (original: string | null) => plan("1000", [group(line("A", a("900"), a("0")))], {}, original);
    expect(forecast(p("800")).regulated).toBe("100");
    expect(forecast(p("950")).regulated).toBe("-50");
    expect(forecast(p("900")).regulated).toBeNull();
    expect(forecast(p(null)).regulated).toBeNull();
  });

  // FIN-004: the revenue is the approved one as the import gives it, the contract and every signed change, whether
  // invoiced or booked yet or not. Unsigned changes, and the Betalingsplan's change orders, which carry no signature,
  // are never added to it.
  it("takes the approved revenue as it is, adding neither unsigned changes nor the Betalingsplan's change orders", () => {
    const base = plan("1000", [group(line("A", a("400"), a("100")))]);
    const unbookedChange: PaymentItem = {
      kind: "change-order",
      label: "Tillægsaftale nr. 1",
      cell: "A16",
      inclVat: a("250"),
      exclVat: a("200"),
      invoice: null,
    };
    const withBoth: Plan = {
      ...base,
      unsigned: { count: 2, revenue: "300" },
      paymentPlan: {
        sheet: "Faktureringsskema",
        problem: null,
        contract: null,
        items: [unbookedChange],
        moreItems: 0,
        total: a("200"),
        invoiced: a("0"),
        notInvoiced: a("200"),
        invoicedWithoutAmount: 0,
        stated: { total: null, invoiced: null, notInvoiced: null },
        notes: [],
        moreNotes: 0,
        withheld: 0,
        leftOut: false,
      },
    };
    const f = forecast(withBoth, economic("50"));
    expect(f.result).toEqual({ state: "known", amount: "600", source: "calculated" });
    expect(f.result).toEqual(forecast(base, economic("50")).result);
  });

  it("gives the cost but no result where the revenue isn't known", () => {
    const f = forecast(plan(null, [group(line("A", a("40"), a("10")))]));
    expect(f.cost.state).toBe("known");
    expect(f.result).toEqual({ state: "missing", reason: "incomplete" });
    expect(f.ratio).toBeNull();
  });

  it("says a loss as a negative result, and its ratio with it", () => {
    const f = forecast(plan("100", [group(line("A", a("90"), a("120.25")))]));
    expect(f.result.state === "known" && f.result.amount).toBe("-20.25");
    expect(f.ratio).toBe("-20.3");
  });

  it("has no ratio where nothing, or less than nothing, is sold", () => {
    expect(forecast(plan("0", [group(line("A", a("1"), a("1")))])).ratio).toBeNull();
    expect(forecast(plan("-5", [group(line("A", a("1"), a("1")))])).ratio).toBeNull();
  });

  it("is too large beyond 18 whole digits, as the reading process holds", () => {
    const f = forecast(plan("1", [group(line("A", a("900000000000000000"), blank), line("B", a("900000000000000000"), blank))]));
    expect(f.cost).toEqual({ state: "missing", reason: "overflow" });
  });

  it("has nothing without a Budgetark", () => {
    expect(forecast(null).cost).toEqual({ state: "missing", reason: "no-budgetark" });
  });
});

describe("overruns", () => {
  const p = plan("1000", [
    group(line("Glas", a("100"), a("117.3"), "10"), line("Stål", a("200"), a("150"))),
    group(line("Montage", a("50"), a("90")), line("Kran", blank, a("5")), line("Fejl", a("10"), error)),
  ]);

  it("names the lines past their budget, the furthest first, with where they are in the table", () => {
    const { top, count } = overruns(p);
    expect(count).toBe(3);
    expect(top.map((o) => [o.name, o.over, o.used, o.group, o.line])).toEqual([
      ["Montage", "40", "180.0", 1, 0],
      ["Glas", "17.3", "117.3", 0, 0],
      // No budget at all, spent all the same: over, with no share to say.
      ["Kran", "5", null, 1, 1],
    ]);
    expect(top[1]?.number).toBe("10");
  });

  it("keeps the sheet's order where two are as far past", () => {
    const tie = plan("1", [group(line("Først", a("10"), a("15")), line("Så", a("20"), a("25")))]);
    expect(overruns(tie).top.map((o) => o.name)).toEqual(["Først", "Så"]);
  });

  it("counts the lines that can't be read, and whether every line was read", () => {
    expect(overruns(p).unknown).toBe(1);
    expect(overruns(p).complete).toBe(true);
    expect(overruns(plan("1", [group(line("A", a("1"), a("1")))], { moreLines: 2 })).complete).toBe(false);
  });

  it("keeps to as many as asked, and counts them all", () => {
    const { top, count } = overruns(p, 1);
    expect(top.map((o) => o.name)).toEqual(["Montage"]);
    expect(count).toBe(3);
  });

  it("has none without a Budgetark", () => {
    expect(overruns(null)).toEqual({ top: [], count: 0, unknown: 0, complete: false });
  });

  it("gives each line's row an id", () => {
    expect(costRowId(1, 0)).toBe("cost-line-1-0");
  });
});
