import { type ProjectStade, parseDecimal } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import type { EconomicInvoice, Plan } from "./ipc.ts";
import {
  addMonth,
  addPart,
  economicInvoiced,
  hasBegun,
  invoicedShare,
  knownInvoiced,
  monthToAdd,
  newStade,
  removePart,
  type StadeProject,
  type StadeRow,
  sheetInvoiced,
  stadeFlaws,
  stadeMonthFor,
  stadeRows,
  whereTheMoneyIs,
} from "./stade-record.ts";

// Invented figures only: a project sold for 1,000,000, measured in two parts.

const known = (amount: string) => ({ state: "known", amount, source: "budgetark" }) as const;

function stade(): ProjectStade {
  return {
    format: 1,
    currency: "DKK",
    parts: [
      { id: "a", name: "Opgang A", value: "400000" },
      { id: "b", name: "Opgang B", value: "600000" },
    ],
    months: [
      { month: "2026-09", percents: { a: "25", b: "0" }, note: "" },
      { month: "2026-10", percents: { a: "60", b: "20" }, note: "" },
      { month: "2026-11", percents: { a: "100", b: "50" }, note: "A er færdig." },
    ],
    note: "",
  };
}

const invoice = (number: string, date: string, netAmount: string): EconomicInvoice => ({
  number,
  date,
  dueDate: null,
  netAmount,
  grossAmount: netAmount,
  remainder: "0",
});

describe("a stade begun and added to (module 6)", () => {
  it("begins as the whole project, worth its approved revenue", () => {
    const s = newStade({ number: "048", name: "Testvej", revenue: known("1250000.5") }, "Hele projektet");
    expect(s.parts).toEqual([{ id: "whole", name: "Hele projektet", value: "1250000.5" }]);
    expect(newStade(undefined, "Whole project").parts[0]?.value).toBe("0");
  });

  it("is made for this month from the 20th, and before that for the month just ended", () => {
    expect([stadeMonthFor("2026-12-19"), stadeMonthFor("2026-12-20"), stadeMonthFor("2027-01-05")]).toEqual([
      "2026-11",
      "2026-12",
      "2026-12",
    ]);
  });

  // A full case, 2027-01-02: a job won that day was told "Stadet for december 2026 mangler".
  it("asks nothing of a project not begun until its first month is ending, and begins it with that month", () => {
    const won = { number: "837", name: "Testvej" };
    const empty = newStade(won, "Hele projektet");
    const missing = (project: StadeProject, today: string) =>
      stadeFlaws(empty, [], project, today).flatMap((f) => (f.kind === "month-missing" ? [f.month] : []));
    expect(missing(won, "2027-01-02")).toEqual([]);
    expect(missing(won, "2027-01-20")).toEqual(["2027-01"]);
    expect(monthToAdd(empty, "2027-01-02", hasBegun(won))).toBe("2027-01");
    const spent = { ...won, costToDate: known("1200") };
    expect(missing(spent, "2027-01-02")).toEqual(["2026-12"]);
    expect([hasBegun(spent), hasBegun({ ...won, costToDate: known("0") }), hasBegun(undefined)]).toEqual([true, false, true]);
    // In e-conomic with its costs not read: it can't be told, so it is asked for.
    expect(hasBegun({ ...won, economic: { connectionId: "c" } })).toBe(true);
  });

  it("adds the next month with last month's completion, never a month not yet ended", () => {
    const s = stade();
    expect(monthToAdd(s, "2026-12-03")).toBe("2026-12");
    const december = addMonth(s, "2026-12");
    expect(december.months.at(-1)).toEqual({ month: "2026-12", percents: { a: "100", b: "50" }, note: "" });
    expect(monthToAdd(december, "2026-12-28")).toBeNull();
    // A month skipped, added afterwards in its place.
    const skipped = { ...s, months: s.months.filter((m) => m.month !== "2026-10") };
    expect(addMonth(skipped, "2026-10").months.map((m) => m.month)).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(addMonth(s, "2026-10")).toBe(s);
  });

  it("takes a part out with its completion in every month, but keeps one", () => {
    const s = removePart(stade(), "b");
    expect(s.parts.map((p) => p.id)).toEqual(["a"]);
    expect(s.months.map((m) => Object.keys(m.percents))).toEqual([["a"], ["a"], ["a"]]);
    expect(removePart(s, "a")).toBe(s);
  });
});

describe("what was invoiced by a month's end", () => {
  it("is e-conomic's invoices dated by then, credit notes taking away", () => {
    const invoices = [invoice("1", "2026-09-30", "100000"), invoice("2", "2026-10-15", "300000"), invoice("3", "2026-11-02", "-50000")];
    expect(economicInvoiced(invoices, "2026-09").amount.toFixed()).toBe("100000");
    expect(economicInvoiced(invoices, "2026-11").amount.toFixed()).toBe("350000");
  });

  it("or the Budgetark's running revenue at the month, never a guess", () => {
    const plan = {
      finances: {
        months: [
          {
            month: "2026-10",
            label: "okt",
            figures: {},
            running: { cost: { state: "blank" }, revenue: { state: "amount", amount: "250000" } },
          },
          { month: "2026-11", label: "nov", figures: {}, running: { cost: { state: "blank" }, revenue: { state: "error" } } },
        ],
      },
    } as unknown as Plan;
    expect(sheetInvoiced(plan, "2026-10")?.amount.toFixed()).toBe("250000");
    expect(sheetInvoiced(plan, "2026-11")).toBeNull();
    expect(sheetInvoiced(plan, "2026-12")).toBeNull();
    expect(sheetInvoiced(null, "2026-10")).toBeNull();
  });

  it("past the sheet's last month, its last month's, said to be from then; not where it left months out", () => {
    const month = (m: string, amount: string) => ({
      month: m,
      label: m,
      figures: {},
      running: { cost: { state: "blank" }, revenue: { state: "amount", amount } },
    });
    const plan = (moreMonths: number) =>
      ({ finances: { months: [month("2026-09", "100000"), month("2026-10", "250000")], moreMonths } }) as unknown as Plan;
    const past = sheetInvoiced(plan(0), "2026-12");
    expect([past?.amount.toFixed(), past?.source, past?.asOf]).toEqual(["250000", "sheet", "2026-10"]);
    expect(sheetInvoiced(plan(0), "2026-10")?.asOf).toBeUndefined();
    expect(sheetInvoiced(plan(2), "2026-12")).toBeNull();
    // Before the sheet's first month is not past its last: not known.
    expect(sheetInvoiced(plan(0), "2026-08")).toBeNull();
  });
});

describe("what is known invoiced without e-conomic", () => {
  const marks = [
    { due: "2026-10-01", amount: "400" },
    { due: "2026-11-15", amount: "250.50" },
    { due: null, amount: "100" },
  ];
  const by = (month: string) => {
    const it = knownInvoiced({ plan: null, marks }, month);
    return it && [it.amount.toFixed(), it.source];
  };

  it("is the payment plan's marked instalments, each from the month it was planned for", () => {
    expect(by("2026-09")).toEqual(["100", "plan"]);
    expect(by("2026-10")).toEqual(["500", "plan"]);
    expect(by("2026-11")).toEqual(["750.5", "plan"]);
  });

  it("is not known for a project with neither a Budgetark nor a payment plan", () => {
    expect(knownInvoiced({ plan: null }, "2026-10")).toBeNull();
    expect(knownInvoiced(null, "2026-10")).toBeNull();
  });
});

describe("a stade's months beside what was invoiced", () => {
  const invoices = [invoice("1", "2026-09-30", "150000"), invoice("2", "2026-10-31", "100000"), invoice("3", "2026-11-20", "300000")];
  const rows = stadeRows(stade(), (m) => (m === "2026-09" ? null : economicInvoiced(invoices, m)));

  it("says each month's work done, and under or over where what was invoiced is known", () => {
    expect(rows.map((r) => [r.month, r.percent?.toFixed(), r.earned.toFixed(), r.billing?.state, r.billing?.difference.toFixed()])).toEqual(
      [
        ["2026-09", "10", "100000", undefined, undefined],
        // 240,000 + 120,000 earned, 250,000 invoiced.
        ["2026-10", "36", "360000", "under", "-110000"],
        ["2026-11", "70", "700000", "under", "-150000"],
      ],
    );
  });

  it("finds what to look at, each with what it needs to be fixed", () => {
    const project = {
      number: "048",
      name: "Testvej",
      revenue: known("1100000"),
      costBudget: known("800000"),
      costToDate: known("720000"),
    };
    const fell = { ...stade(), months: [...stade().months.slice(0, 2), { month: "2026-12", percents: { a: "55", b: "50" }, note: "" }] };
    const flaws = stadeFlaws(
      fell,
      stadeRows(fell, () => null),
      project,
      "2026-12-21",
    );
    // And cost 90 % of budget against 52 % done.
    expect(flaws.map((f) => f.kind)).toEqual(["value-differs", "gap", "fell", "cost-ahead"]);
    expect(flaws[0]).toMatchObject({ kind: "value-differs" });
    expect(flaws[0]?.kind === "value-differs" && flaws[0].difference.toFixed()).toBe("100000");
    expect(flaws[2]).toEqual({ kind: "fell", month: "2026-12", part: "a", from: "60", to: "55" });

    // The newest month due, with cost 90 % of budget against 70 % done, and invoiced 150,000 behind.
    const now = stadeFlaws(stade(), rows, project, "2026-12-03");
    expect(now.map((f) => f.kind)).toEqual(["value-differs", "cost-ahead", "under-invoiced"]);
    expect(now[1]).toMatchObject({ month: "2026-11" });
    expect(now[1]?.kind === "cost-ahead" && [now[1].cost.toFixed(), now[1].completion.toFixed()]).toEqual(["90", "70"]);
    expect(now[2]?.kind === "under-invoiced" && now[2].amount.toFixed()).toBe("150000");

    // A month due and not there: the one to add.
    expect(stadeFlaws(stade(), rows, undefined, "2026-12-22").map((f) => f.kind)).toContain("month-missing");
    expect(stadeFlaws(stade(), rows, undefined, "2026-12-22").find((f) => f.kind === "month-missing")).toEqual({
      kind: "month-missing",
      month: "2026-12",
    });
  });

  it("says invoiced ahead of the work, from 1 % of its value, as the stade may be set too low", () => {
    // The audit of 2026-12-20: a project 81.332 ahead said "Intet at se på".
    const by = (total: string) => stadeRows(stade(), () => ({ amount: parseDecimal(total), source: "economic" as const }));
    const over = stadeFlaws(stade(), by("760000"), undefined, "2026-12-03").find((f) => f.kind === "over-invoiced");
    expect(over?.kind === "over-invoiced" && [over.month, over.amount.toFixed()]).toEqual(["2026-11", "60000"]);
    // 5.000 ahead is half a per cent of the 1.000.000: not said.
    expect(stadeFlaws(stade(), by("705000"), undefined, "2026-12-03").map((f) => f.kind)).not.toContain("over-invoiced");
    expect(stadeFlaws(stade(), by("710000"), undefined, "2026-12-03").map((f) => f.kind)).toContain("over-invoiced");
  });

  it("says a part without a name, and parts worth nothing", () => {
    const s = addPart({ ...stade(), parts: [{ id: "a", name: "A", value: "0" }] }, { id: "x", name: " ", value: "0" });
    expect(stadeFlaws(s, [], undefined, "2026-12-25").map((f) => f.kind)).toEqual(["part-name", "no-value", "month-missing"]);
  });
});

describe("where the money is", () => {
  it("sums under and over by month over the projects with a stade then, leaving out what isn't known", () => {
    const one = stadeRows(stade(), (m) => ({ amount: parseDecimal(m === "2026-11" ? "800000" : "100000"), source: "sheet" }));
    const two = stadeRows({ ...stade(), months: [{ month: "2026-11", percents: { a: "50" }, note: "" }] }, () => ({
      amount: parseDecimal("150000"),
      source: "sheet",
    }));
    const three = stadeRows({ ...stade(), months: [{ month: "2026-08", percents: { a: "10" }, note: "" }] }, () => null);
    const months = whereTheMoneyIs([{ rows: one }, { rows: two }, { rows: three }]);
    expect(months.map((m) => [m.month, m.under.toFixed(), m.over.toFixed(), m.counted, m.unknown])).toEqual([
      ["2026-08", "0", "0", 0, 1],
      ["2026-09", "0", "0", 1, 0],
      ["2026-10", "260000", "0", 1, 0],
      // 700,000 earned, 800,000 invoiced: 100,000 over; the other 200,000 earned, 150,000 invoiced: 50,000 under.
      ["2026-11", "50000", "100000", 2, 0],
    ]);
    expect(whereTheMoneyIs([{ rows: one }], 2).map((m) => m.month)).toEqual(["2026-10", "2026-11"]);
    expect(whereTheMoneyIs([])).toEqual([]);
    // On Nøgletal's shared span (the audit of 2026-12-20, Charts 8): its months exactly, those without a stade empty.
    const laid = whereTheMoneyIs([{ rows: one }], 24, { from: "2026-07", to: "2026-12" });
    expect(laid.map((m) => [m.month, m.counted])).toEqual([
      ["2026-07", 0],
      ["2026-08", 0],
      ["2026-09", 1],
      ["2026-10", 1],
      ["2026-11", 1],
      ["2026-12", 0],
    ]);
    expect(whereTheMoneyIs([], 24, { from: "2026-07", to: "2026-12" })).toEqual([]);
  });

  // The audit of 2026-12-20, Money 8: a month only some projects have reached is said as part of the picture.
  it("counts the projects still to reach a month: begun before it, not done, their newest month earlier", () => {
    const invoiced = () => ({ amount: parseDecimal("100000"), source: "sheet" as const });
    // To November, half done; to December; and one done (100 %) in October, two months in.
    const behind = stadeRows(stade(), invoiced);
    const ahead = stadeRows(
      { ...stade(), months: [...stade().months, { month: "2026-12", percents: { a: "100", b: "70" }, note: "" }] },
      invoiced,
    );
    const done = stadeRows(
      {
        ...stade(),
        months: [
          { month: "2026-09", percents: { a: "25", b: "0" }, note: "" },
          { month: "2026-10", percents: { a: "100", b: "100" }, note: "" },
        ],
      },
      invoiced,
    );
    const months = whereTheMoneyIs([{ rows: behind }, { rows: ahead }, { rows: done }]);
    expect(months.map((m) => [m.month, m.counted, m.behind])).toEqual([
      ["2026-09", 3, 0],
      ["2026-10", 3, 0],
      // The one done in October isn't expected in November.
      ["2026-11", 2, 0],
      // December: one has it, one is still to reach it, the done one isn't counted either way.
      ["2026-12", 1, 1],
    ]);
  });
});

describe("what is invoiced of the project, beside the work done", () => {
  const row = (percent: string | null, earned: string, difference: string | null) =>
    ({
      month: "2026-11",
      percent: percent === null ? null : parseDecimal(percent),
      earned: parseDecimal(earned),
      invoiced: null,
      billing: difference === null ? null : { state: "under", difference: parseDecimal(difference) },
      note: "",
    }) as StadeRow;
  it("is to the work done as its amount is", () => {
    expect(invoicedShare(row("74", "740000", "-296000"))).toBe(44.4);
    expect(invoicedShare(row("50", "500000", "81000"))).toBe(58.1);
    expect(invoicedShare(row("100", "1000", "0"))).toBe(100);
  });
  it("isn't said where either isn't known", () => {
    for (const r of [row(null, "1", "0"), row("50", "0", "0"), row("50", "10", null), null, undefined]) expect(invoicedShare(r)).toBeNull();
  });
});
