import { describe, expect, it } from "vitest";
import { type Bridge, bridge, costEnds, costRowId, expectedLoss, forecast, forecastOf, overruns, wholeKroner } from "./forecast.ts";
import type { Commitment, CostFigures, CostGroup, CostLine, Figure, Finances, PaymentItem, Plan, ProjectRow, SheetValue } from "./ipc.ts";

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

describe("forecast with commitments", () => {
  // Glas: budget 300, spent 250 (50 left); Stål: budget 200, spent 200. The lines come to 500 with nothing ordered.
  const job = () => plan("1000", [group(line("Glas", a("300"), a("250"), "14"), line("Stål", a("200"), a("200"), "2"))]);
  const ordered = (amount: string, on: { number: string | null; name: string } | null = null, id = "c1"): Commitment => ({
    id,
    description: "Bestilt, Eksempel Leverandør ApS",
    amount,
    line: on,
    month: null,
  });
  const glas = { number: "14", name: "Glas" };

  it("is the forecast it was where there are none", () => {
    const f = forecast(job(), economic("450"), []);
    expect(f).toEqual(forecast(job(), economic("450")));
    expect(f.cost.state === "known" && f.cost.amount).toBe("500");
    expect(f.committed).toBeNull();
  });

  it("leaves the forecast as it was for one on a line still under its budget with it", () => {
    // Glas: 250 spent + 40 ordered = 290, under its budget of 300.
    const f = forecast(job(), economic("450"), [ordered("40", glas)]);
    expect(f.cost).toEqual(forecast(job(), economic("450")).cost);
    expect(f.result).toEqual(forecast(job(), economic("450")).result);
    expect(f.committed).toBeNull();
    expect(expectedLoss(job(), economic("450"), [ordered("40", glas)])).toBeNull();
  });

  it("ends a line at where it stands plus what is ordered on it, where that passes its budget, and says by how much", () => {
    // Glas: 250 + 120.5 = 370.5 against 300: 70.5 more than without; Stål as it was.
    const f = forecast(job(), economic("450"), [ordered("100", glas), ordered("20.5", glas, "c2")]);
    expect(f.cost).toEqual({ state: "known", amount: "570.5", source: "calculated" });
    expect(f.result).toEqual({ state: "known", amount: "429.5", source: "calculated" });
    expect(f.committed).toBe("70.5");
  });

  it("pushes the job into a loss, which the list's line follows", () => {
    const big = [ordered("600.25", glas)];
    // Glas: 250 + 600.25 = 850.25; with Stål's 200, 1050.25 against a revenue of 1000.
    expect(forecast(job(), economic("450"), big).result).toEqual({ state: "known", amount: "-50.25", source: "calculated" });
    expect(expectedLoss(job(), economic("450"), big)).toBe("50.25");
    expect(expectedLoss(job(), economic("450"))).toBeNull();
  });

  it("raises the job's floor for one without a line: never below what e-conomic has booked plus every open commitment", () => {
    // Booked 480; the lines come to 500. 480 + 100 = 580: the floor sets it, 80 more than without.
    const f = forecast(job(), economic("480"), [ordered("100")]);
    expect(f.cost).toEqual({ state: "known", amount: "580", source: "calculated" });
    expect(f.committed).toBe("80");
    // Under the lines it changes nothing: 450 + 40 = 490 against 500.
    expect(forecast(job(), economic("450"), [ordered("40")]).committed).toBeNull();
    // Every open commitment counts in the floor, those on a line too: 480 + 40 on Glas + 100 without = 620.
    expect(forecast(job(), economic("480"), [ordered("40", glas), ordered("100", null, "c2")]).cost).toEqual({
      state: "known",
      amount: "620",
      source: "calculated",
    });
  });

  it("takes the sheet's own cost to date for the floor where e-conomic's isn't known, or is behind it", () => {
    // Not paired: the lines have spent 450; 450 + 100 = 550.
    expect(forecast(job(), { state: "known", amount: "450", source: "budgetark" }, [ordered("100")]).committed).toBe("50");
    expect(forecast(job(), { state: "missing", reason: "not-read" }, [ordered("100")]).committed).toBe("50");
    // e-conomic has booked less than the sheet says is spent: the sheet's 450, not e-conomic's 300.
    expect(forecast(job(), economic("300"), [ordered("100")]).committed).toBe("50");
  });

  // The review of #47: a commitment that names a line the sheet no longer has once (renamed, renumbered, gone, or there twice)
  // was counted as one without a line, so other lines' spare budget could take it up. It is added in full, on top, and said.
  it("adds the full amount of one whose line isn't in the sheet exactly once on top of the expected cost, and says so", () => {
    const stål = line("Stål", a("1000"), a("0"), "2");
    const on = [ordered("200", glas)];
    // Glas: budget 300, spent 300; Stål: budget 1000, nothing spent. On Glas: 300 + 200 = 500, and Stål 1000: 1500.
    const placed = forecast(plan("2000", [group(line("Glas", a("300"), a("300"), "14"), stål)]), undefined, on);
    expect(placed.cost).toEqual({ state: "known", amount: "1500", source: "calculated" });
    // The sheet renames line 14: the lines come to 1300, and the 200 ordered is added on top, not lost in Stål's spare budget.
    const renamed = forecast(plan("2000", [group(line("Glas og facader", a("300"), a("300"), "14"), stål)]), undefined, on);
    expect(renamed.cost).toEqual({ state: "known", amount: "1500", source: "calculated" });
    // A line there twice can't be told apart: the same.
    const diverse = { number: null, name: "Diverse" };
    const twice = plan("2000", [group(line("Diverse", a("150"), a("150")), line("Diverse", a("150"), a("150")), stål)]);
    const doubled = forecast(twice, undefined, [ordered("250", diverse)]);
    expect(doubled.cost).toEqual({ state: "known", amount: "1550", source: "calculated" });
    // Said: how much is ordered on lines the sheet doesn't have once, which the expected cost includes.
    expect(placed.unplaced).toBeNull();
    expect(renamed.unplaced).toBe("200");
    expect(renamed.committed).toBe("200");
    expect(doubled.unplaced).toBe("250");
    // One without a line, chosen so, still only raises the floor: 300 spent + 200 is under the lines' 1300.
    expect(forecast(plan("2000", [group(line("Glas", a("300"), a("300"), "14"), stål)]), undefined, [ordered("200")]).committed).toBeNull();
  });

  // The second review of #47: a line numbered "" is the same as one without a number, as the panel offers it.
  it('finds a line numbered "" for a commitment on it without a number', () => {
    const p = plan("1000", [group(line("Glas", a("100"), a("100"), ""))]);
    const f = forecast(p, undefined, [ordered("50", { number: null, name: "Glas" })]);
    expect(f.cost).toEqual({ state: "known", amount: "150", source: "calculated" });
    expect(f.unplaced).toBeNull();
  });

  // The review of #47: while the commitments aren't known, the forecast isn't either (FIN-011), and says why.
  it("is missing, with why, while the commitments can't be read or aren't read yet", () => {
    for (const reason of ["commitments-unreadable", "commitments-not-read"] as const) {
      const f = forecast(job(), economic("450"), { unknown: reason });
      expect(f.cost).toEqual({ state: "missing", reason });
      expect(f.result).toEqual({ state: "missing", reason });
      expect(expectedLoss(job(), economic("450"), { unknown: reason })).toBeNull();
    }
    // A project without a Budgetark says that first.
    expect(forecast(null, undefined, { unknown: "commitments-unreadable" }).cost).toEqual({ state: "missing", reason: "no-budgetark" });
  });

  // The review of #47: what sets the expected cost, so the note under it says the rule that did.
  it("says what set the expected cost: the lines, e-conomic's booked cost, or the floor of the booked cost and the commitments", () => {
    expect(forecast(job(), economic("450")).setBy).toBe("lines");
    expect(forecast(job(), economic("450"), [ordered("600", glas)]).setBy).toBe("lines");
    expect(forecast(job(), economic("520")).setBy).toBe("economic");
    expect(forecast(job(), economic("480"), [ordered("100")]).setBy).toBe("floor");
  });

  it("counts a budget edit and a commitment on the same line together", () => {
    // Glas edited in Omnie from 300 to 400: 250 spent + 120 ordered = 370 is under it, so nothing more; 200 ordered passes it.
    const edited: CostLine = {
      ...line("Glas", a("400"), a("250"), "14"),
      figures: { ...figures(a("400"), a("250")), sheetBudget: a("300") },
    };
    const p = plan("1000", [group(edited, line("Stål", a("200"), a("200"), "2"))]);
    expect(forecast(p, economic("450"), [ordered("120", glas)]).cost).toEqual({ state: "known", amount: "600", source: "calculated" });
    const over = forecast(p, economic("450"), [ordered("200", glas)]);
    expect(over.cost).toEqual({ state: "known", amount: "650", source: "calculated" });
    expect(over.adjusted).toBe("100");
    expect(over.committed).toBe("50");
  });

  it("counts e-conomic's booked cost and a commitment together", () => {
    // Booked 700, past the lines' 500: e-conomic sets it without commitments; with 150 ordered on Glas, 700 + 150 = 850.
    const f = forecast(job(), economic("700"), [ordered("150", glas)]);
    expect(forecast(job(), economic("700")).raisedTo).toBe("700");
    expect(f.cost).toEqual({ state: "known", amount: "850", source: "calculated" });
    expect(f.committed).toBe("150");
  });

  it("is missing where the commitments take the sum beyond what can be held exactly", () => {
    const f = forecast(job(), economic("450"), [ordered("600000000000000000", glas), ordered("600000000000000000", null, "c2")]);
    expect(f.cost).toEqual({ state: "missing", reason: "overflow" });
    expect(f.result).toEqual({ state: "missing", reason: "overflow" });
  });

  it("is missing, never without it, where an amount isn't one", () => {
    for (const amount of ["", "1.234,50", "abc", "-5", "0"]) {
      const f = forecast(job(), economic("450"), [ordered(amount, glas)]);
      expect(f.cost).toEqual({ state: "missing", reason: "incomplete" });
      expect(f.result).toEqual({ state: "missing", reason: "incomplete" });
      expect(expectedLoss(job(), economic("450"), [ordered(amount, glas)])).toBeNull();
    }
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

describe("wholeKroner", () => {
  it("shows whole kroner that still add up, the lines to their type", () => {
    const line = (n: number, amount: string) => ({ amount, group: 0, line: n, number: null, name: `L${n}` });
    const exact: Bridge = {
      start: "1000.4",
      steps: [
        { kind: "type", amount: "-300.6", group: 0, lines: [line(0, "-150.3"), line(1, "-100.2")], more: { count: 2, amount: "-50.1" } },
        { kind: "economic", amount: "-0.4" },
        { kind: "committed", amount: "-99.7" },
      ],
      end: "599.7",
    };
    const shown = wholeKroner(exact);
    expect([shown.start, ...shown.steps.map((s) => s.amount), shown.end]).toEqual(["1000", "-300", "-1", "-99", "600"]);
    const type = shown.steps[0];
    if (type?.kind !== "type") throw new Error("no type");
    const parts = [...type.lines.map((l) => l.amount), type.more?.amount ?? "0"].map(Number);
    expect(parts.reduce((n, p) => n + p, 0)).toBe(Number(type.amount));
  });
});

describe("bridge", () => {
  // From the DB of the original budget to the expected one, step by step, by the forecast's own rule; the steps add up to
  // the expected DB exactly, or there is no bridge.
  const sum = (b: NonNullable<ReturnType<typeof bridge>>) => b.steps.reduce((n, s) => n + Number(s.amount), Number(b.start));

  it("is nothing where nothing moves the DB, or where either end isn't known", () => {
    const even = plan("1000", [group(line("Glas", a("300"), a("250"), "14"), line("Stål", a("200"), a("200"), "2"))], {}, "500");
    expect(bridge(even)).toBeNull();
    expect(bridge(plan("1000", [group(line("Glas", a("300"), a("350"), "14"))]))).toBeNull();
    expect(bridge(plan("1000", [group(line("Glas", a("300"), error, "14"))], {}, "300"))).toBeNull();
    expect(bridge(null)).toBeNull();
  });

  it("steps by cost type, the one that moves it most first, each with its lines furthest past their budget, the rest as one", () => {
    const job = plan(
      "1000",
      [
        group(line("Alu", a("100"), a("101")), line("Træ", a("50"), a("52.5")), line("Søm", a("10"), a("5"))),
        group(line("Glas", a("300"), a("350"), "14"), line("Stål", a("200"), a("260"), "2")),
      ],
      {},
      "660",
    );
    const b = bridge(job, undefined, [], 1);
    expect(b?.start).toBe("340");
    expect(b?.end).toBe("226.5");
    expect(b?.steps).toEqual([
      {
        kind: "type",
        amount: "-110",
        group: 1,
        lines: [{ amount: "-60", group: 1, line: 1, number: "2", name: "Stål" }],
        more: { count: 1, amount: "-50" },
      },
      {
        kind: "type",
        amount: "-3.5",
        group: 0,
        lines: [{ amount: "-2.5", group: 0, line: 1, number: null, name: "Træ" }],
        more: { count: 1, amount: "-1" },
      },
    ]);
    expect(b && sum(b)).toBe(226.5);
    // Each type's lines and the rest add up to the type's amount.
    for (const s of b?.steps ?? []) {
      if (s.kind !== "type") continue;
      expect(s.lines.reduce((n, l) => n + Number(l.amount), Number(s.more?.amount ?? 0))).toBe(Number(s.amount));
    }
  });

  it("says the sheet's regulation, Omnie's edits, e-conomic's booked cost and the commitments, each once, adding up", () => {
    // Original cost budget 450; Glas is edited in Omnie from the sheet's 300 to 320.
    const glas: CostLine = {
      number: "14",
      name: "Glas",
      labour: false,
      figures: { ...figures(a("320"), a("250")), sheetBudget: a("300") },
    };
    const job = plan("1000", [group(glas, line("Stål", a("200"), a("230"), "2"))], {}, "450");
    // The sheet's own lines come to 500 against 450 (regulated 50), Omnie's edit adds 20, Stål is 30 past its budget:
    // 550. e-conomic has booked 600, 50 more. Ordered on Stål 40, and the floor (600 booked + 40 ordered) is 640.
    const ordered: Commitment = { id: "c1", description: "Bestilt", amount: "40", line: { number: "2", name: "Stål" }, month: null };
    const b = bridge(job, economic("600"), [ordered]);
    expect(b?.steps.map((s) => [s.kind, s.amount])).toEqual([
      ["regulated", "-50"],
      ["adjusted", "-20"],
      ["type", "-30"],
      ["economic", "-50"],
      ["committed", "-40"],
    ]);
    expect(b?.start).toBe("550");
    expect(b?.end).toBe("360");
    expect(forecast(job, economic("600"), [ordered]).result).toEqual({ state: "known", amount: "360", source: "calculated" });
    expect(b && sum(b)).toBe(360);
  });
});

describe("a job budgeted in Omnie alone", () => {
  const known = (amount: string): Figure => ({ state: "known", amount, source: "calculated" });
  const job = (spent: Figure, orders: readonly string[] = [], budget: string | null = "780"): ProjectRow =>
    ({
      plan: null,
      budget: budget === null ? null : { revenue: known("1000"), cost: known(budget) },
      costToDate: spent,
      commitments: orders.map((amount, i) => ({ id: String(i), amount, month: null })),
    }) as unknown as ProjectRow;
  const missing: Figure = { state: "missing", reason: "incomplete" };

  it("ends at its budget, or at what is spent and on order where that is more", () => {
    expect(forecastOf(job(missing))).toMatchObject({ cost: { amount: "780" }, result: { amount: "220" }, setBy: "lines" });
    expect(Number(forecastOf(job(known("100"))).ratio)).toBe(22);
    expect(forecastOf(job(known("900")))).toMatchObject({ cost: { amount: "900" }, raisedTo: "900", setBy: "economic" });
    expect(forecastOf(job(known("700"), ["200"]))).toMatchObject({ cost: { amount: "900" }, committed: "120", setBy: "floor" });
  });

  it("isn't known with no budget at all", () => {
    expect(forecastOf(job(known("100"), [], null)).cost.state).toBe("missing");
  });
});

// The owner's decision of 2026-12-27 (audit F12: a closed project's Resultat still expected its unspent bonus to be spent).
describe("a job closed in e-conomic", () => {
  // Sold for 1.000 against a budget of 450: Glas 40 past its 200, Bonus of 250 with 100 spent.
  const job = plan("1000", [group(line("Glas", a("200"), a("240"), "1")), group(line("Bonus", a("250"), a("100"), "2"))], {}, "450");
  const order: Commitment = { id: "c1", description: "Bestilt", amount: "70", line: { number: "2", name: "Bonus" }, month: null };
  const sum = (b: Bridge) => b.steps.reduce((n, s) => n + Number(s.amount), Number(b.start));

  it("ends at what it cost, with nothing left to spend and nothing on order", () => {
    expect(forecast(job, economic("340"), [order])).toMatchObject({ cost: { amount: "490" } });
    expect(forecast(job, economic("340"), [order], true)).toMatchObject({
      cost: { amount: "340" },
      result: { amount: "660" },
      ratio: "66.0",
      setBy: "closed",
      raisedTo: null,
      committed: null,
      unplaced: null,
    });
    // Orders that can't be read are nothing to wait for.
    expect(forecast(job, economic("340"), { unknown: "commitments-unreadable" }, true).cost).toMatchObject({ amount: "340" });
    expect(forecast(job, economic("340"), { unknown: "commitments-unreadable" }).cost.state).toBe("missing");
  });

  it("ends at e-conomic's figure where the sheet says another", () => {
    expect(forecast(job, economic("360"), [], true).cost).toMatchObject({ amount: "360" });
    expect(forecast(job, economic("300"), [], true).cost).toMatchObject({ amount: "300" });
  });

  it("is as the plain rule says where what it cost isn't known, or it was closed before it was begun", () => {
    const missing: Figure = { state: "missing", reason: "not-read" };
    expect(forecast(job, missing, [], true)).toEqual(forecast(job, missing));
    expect(forecast(job, economic("0"), [], true)).toEqual(forecast(job, economic("0")));
    expect(forecast(job, undefined, [order], true)).toEqual(forecast(job, undefined, [order]));
  });

  it("is drawn from the budget to what it ended at, with what wasn't spent as a step up", () => {
    const b = bridge(job, economic("360"), [order], undefined, true);
    expect(b?.steps.map((s) => [s.kind, s.amount])).toEqual([
      ["type", "-40"],
      ["unspent", "150"],
      ["economic", "-20"],
    ]);
    expect([b?.start, b?.end, b && sum(b)]).toEqual(["550", "640", 640]);
    // The lines come to more than is booked: no step says that, so none are drawn.
    expect(bridge(job, economic("300"), [], undefined, true)).toBeNull();
  });

  it("has what each kind of cost came to, adding up to what it cost", () => {
    expect(costEnds(job, economic("360"), [order], true)).toEqual({ groups: ["240", "100"], unplaced: "20" });
    expect(costEnds(job, economic("300"), [], true)).toBeNull();
  });

  it("says a loss where it cost more than it was sold for", () => {
    expect(expectedLoss(job, economic("1100"), [], true)).toBe("100");
  });

  it("is the same for one budgeted in Omnie alone", () => {
    const known = (amount: string): Figure => ({ state: "known", amount, source: "calculated" });
    const own = (closed: boolean) =>
      ({
        plan: null,
        budget: { revenue: known("1000"), cost: known("780") },
        costToDate: economic("500"),
        commitments: [order],
        economic: { closed },
      }) as unknown as ProjectRow;
    expect(forecastOf(own(false))).toMatchObject({ cost: { amount: "780" } });
    expect(forecastOf(own(true))).toMatchObject({ cost: { amount: "500" }, result: { amount: "500" }, setBy: "closed", committed: null });
  });
});
