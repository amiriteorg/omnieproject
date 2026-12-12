import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import {
  adjustedCount,
  adjustPortfolio,
  adjustRow,
  amountForInput,
  editable,
  minus,
  noteText,
  orphanEdits,
  otherProjectEdits,
  parseAmountInput,
  sheetFigure,
} from "./adjust.ts";
import { cashFlow } from "./cashflow.ts";
import { financesReport, portfolioReport, unplacedLine } from "./export.ts";
import { forecast, overruns } from "./forecast.ts";
import type { BudgetEdit, CostFigures, CostLine, Figure, Plan, Portfolio, ProjectRow, SheetValue } from "./ipc.ts";

// Invented lines and projects only.

const a = (amount: string): SheetValue => ({ state: "amount", amount });
const blank: SheetValue = { state: "blank" };
const error: SheetValue = { state: "error" };
const k = (amount: string, source: "budgetark" | "economic" | "calculated" | "omnie" = "calculated"): Figure => ({
  state: "known",
  amount,
  source,
});
const cf = (budget: SheetValue, toDate: SheetValue): CostFigures => ({ budget, toDate, left: minus(budget, toDate) });
const line = (number: string | null, name: string, budget: SheetValue, toDate: SheetValue): CostLine => ({
  number,
  name,
  labour: false,
  figures: cf(budget, toDate),
});

/** Glas and Stål under Altaner, Bonus on its own; totals as plans.rs adds them up. */
function plan(lines = [line("14", "Glas", a("200000"), a("235046.95")), line("2", "Stål", a("274803"), a("305523.15"))]): Plan {
  const bonus = line("23", "Bonus", a("19081"), blank);
  const sum = (ls: CostLine[]): CostFigures => {
    const add = (pick: (f: CostFigures) => SheetValue) =>
      ls.reduce<SheetValue>((s, l) => {
        const v = pick(l.figures);
        if (s.state === "error" || v.state === "error") return error;
        if (v.state === "blank") return s;
        return a(
          String(Math.round((Number(s.state === "amount" ? s.amount : "0") + Number(v.state === "amount" ? v.amount : "0")) * 100) / 100),
        );
      }, blank);
    return cf(
      add((f) => f.budget),
      add((f) => f.toDate),
    );
  };
  return {
    number: "036",
    name: "Strandvejen 12",
    file: "036.xlsx",
    revenue: "1000000",
    costBudgetProject: "493884",
    unsigned: { count: 0, revenue: null },
    costToDate: null,
    needsAttention: false,
    problems: [],
    moreProblems: 0,
    finances: {
      groups: [
        { kind: "sheet", label: "Altaner", lines, total: sum(lines) },
        { kind: "other", label: null, lines: [bonus], total: sum([bonus]) },
      ],
      total: sum([...lines, bonus]),
      moreLines: 0,
      beforeStart: { cost: blank, revenue: blank },
      months: [],
      moreMonths: 0,
      leftOut: false,
      monthProblem: false,
      unlabelledFigures: false,
    },
  };
}

function row(p: Plan | null = plan(), over: Partial<ProjectRow> = {}): ProjectRow {
  return {
    key: "plan:036",
    number: "036",
    name: "Strandvejen 12",
    plan: p,
    economic: {
      connectionId: "c",
      connectionName: "Eksempel",
      sourceProjectId: "36",
      number: "36",
      name: "Strandvejen 12",
      closed: false,
      byNumber: true,
    },
    revenue: k("1000000", "budgetark"),
    costBudget: k("493884", "budgetark"),
    costToDate: k("540570.1", "economic"),
    invoiced: k("400000", "economic"),
    leftToInvoice: k("600000"),
    budgetLeft: k("-46686.1"),
    status: "over-budget",
    ...over,
  };
}

function edit(name: string, amount: string, sheet: string | null, number: string | null = "14"): BudgetEdit {
  return {
    project: "036",
    projectName: "Strandvejen 12",
    file: "036.xlsx",
    line: { number, name },
    amount,
    note: "",
    sheet,
    at: "2026-12-09T16:40:12Z",
  };
}

describe("parseAmountInput", () => {
  it.each([
    ["1.234,50", "1234.5"],
    ["1234,50", "1234.5"],
    ["1234", "1234"],
    ["1.250.000", "1250000"],
    ["1 250 000,05", "1250000.05"],
    ["  250.000 kr. ", "250000"],
    ["0,1", "0.1"],
    ["0", "0"],
    ["007", "7"],
    ["999.999.999.999,99", "999999999999.99"],
  ])("reads Danish %s as %s", (typed, exact) => {
    expect(parseAmountInput(typed, "da")).toEqual({ ok: true, amount: exact });
  });

  it.each([
    ["1,234.50", "1234.5"],
    ["1234.5", "1234.5"],
    ["1,250,000", "1250000"],
    ["DKK 5", null],
  ])("reads English %s", (typed, exact) => {
    expect(parseAmountInput(typed, "en")).toEqual(exact === null ? { ok: false, problem: "not-a-number" } : { ok: true, amount: exact });
  });

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["kr.", "empty"],
    ["abc", "not-a-number"],
    ["1.5", "not-a-number"],
    ["12.34,5", "not-a-number"],
    ["1.2345", "not-a-number"],
    ["1234.50", "not-a-number"],
    ["1,2,3", "not-a-number"],
    ["1e5", "not-a-number"],
    ["1,", "not-a-number"],
    ["-5", "negative"],
    ["−1.000,00", "negative"],
    ["1,005", "decimals"],
    ["1.000.000.000.000", "too-large"],
  ])("says what is wrong with Danish %j: %s", (typed, problem) => {
    expect(parseAmountInput(typed, "da")).toEqual({ ok: false, problem });
  });

  it("gives back what amountForInput shows, in either language", () => {
    for (const amount of ["0", "7", "1234.5", "1234.05", "250000", "999999999999.99"]) {
      expect(parseAmountInput(amountForInput(amount, "da"), "da")).toEqual({ ok: true, amount });
      expect(parseAmountInput(amountForInput(amount, "en"), "en")).toEqual({ ok: true, amount });
    }
    expect(amountForInput("1234.5", "da")).toBe("1234,50");
    expect(amountForInput("250000", "en")).toBe("250000");
  });
});

describe("minus", () => {
  it("works as plans.rs does: blank is nothing, two blanks are blank, an error before a size", () => {
    expect(minus(a("10"), a("12.5"))).toEqual(a("-2.5"));
    expect(minus(a("10"), blank)).toEqual(a("10"));
    expect(minus(blank, a("3"))).toEqual(a("-3"));
    expect(minus(blank, blank)).toEqual(blank);
    expect(minus({ state: "too-large" }, error)).toEqual(error);
    expect(minus(a("1"), { state: "too-large" })).toEqual({ state: "too-large" });
  });

  it("is exact where floating point isn't", () => {
    expect(minus(a("0.3"), a("0.1"))).toEqual(a("0.2"));
    expect(minus(a("1000000000000000.01"), a("0.02"))).toEqual(a("999999999999999.99"));
  });
});

describe("adjustRow", () => {
  it("puts the edit in place of the line's budget, and moves its block, the sheet's total and the key figures with it", () => {
    const base = row();
    const r = adjustRow(base, [edit("Glas", "250000", "200000")]);
    const glas = r.plan?.finances.groups[0]?.lines[0];
    expect(glas?.figures).toEqual({ budget: a("250000"), toDate: a("235046.95"), left: a("14953.05"), sheetBudget: a("200000") });
    expect(glas?.edit).toEqual({ edit: edit("Glas", "250000", "200000"), changed: false });
    // Stål untouched, its sheet figure not repeated.
    expect(r.plan?.finances.groups[0]?.lines[1]?.figures.sheetBudget).toBeUndefined();
    expect(r.plan?.finances.groups[0]?.total).toEqual({
      budget: a("524803"),
      toDate: a("540570.1"),
      left: a("-15767.1"),
      sheetBudget: a("474803"),
    });
    // A block without an edit is as it was.
    expect(r.plan?.finances.groups[1]).toBe(base.plan?.finances.groups[1]);
    expect(r.plan?.finances.total.budget).toEqual(a("543884"));
    expect(r.plan?.finances.total.sheetBudget).toEqual(a("493884"));
    expect(r.costBudget).toEqual(k("543884", "omnie"));
    expect(r.budgetLeft).toEqual(k("3313.9"));
    expect(r.adjusted).toEqual({
      sheetCostBudget: k("493884", "budgetark"),
      sheetBudgetLeft: k("-46686.1"),
      sheetStatus: "over-budget",
      applied: 1,
      changed: 0,
      change: "50000",
      unplaced: [],
    });
  });

  it("no longer over budget, takes the next status in overview.rs's order; past it again, over budget", () => {
    expect(adjustRow(row(), [edit("Glas", "250000", "200000")]).status).toBe("on-track");
    expect(adjustRow(row(undefined, { economic: null }), [edit("Glas", "250000", "200000")]).status).toBe("not-in-economic");
    const flagged = plan();
    expect(adjustRow(row({ ...flagged, needsAttention: true }), [edit("Glas", "250000", "200000")]).status).toBe("needs-attention");
    // Lowered, an on-track project goes over.
    const ok = row(undefined, { costToDate: k("400000", "economic"), budgetLeft: k("93884"), status: "on-track" });
    const lowered = adjustRow(ok, [edit("Glas", "100000", "200000")]);
    expect(lowered.budgetLeft).toEqual(k("-6116"));
    expect(lowered.status).toBe("over-budget");
  });

  it("is exact to the øre, whatever is added up", () => {
    const r = adjustRow(row(), [edit("Glas", "200000.1", "200000"), edit("Stål", "274803.2", "274803", "2")]);
    expect(r.adjusted?.change).toBe("0.3");
    expect(r.costBudget).toEqual(k("493884.3", "omnie"));
    expect(r.plan?.finances.total.budget).toEqual(a("493884.3"));
    expect(r.budgetLeft).toEqual(k("-46685.8"));
  });

  it("an edit to the sheet's own figure is still an edit, and a blank line can be edited", () => {
    const same = adjustRow(row(), [edit("Glas", "200000", "200000")]);
    expect(same.adjusted?.change).toBe("0");
    expect(same.costBudget).toEqual(k("493884", "omnie"));
    const empty = plan([line("14", "Glas", blank, blank)]);
    const r = adjustRow(row(empty, { costBudget: k("19081", "budgetark"), costToDate: k("0", "economic") }), [edit("Glas", "5000", null)]);
    expect(r.plan?.finances.groups[0]?.total).toEqual({ budget: a("5000"), toDate: blank, left: a("5000"), sheetBudget: blank });
    expect(r.plan?.finances.groups[0]?.lines[0]?.edit?.changed).toBe(false);
    expect(r.costBudget).toEqual(k("24081", "omnie"));
  });

  it("says where the sheet's own figure has changed since, and still uses the edit until the person decides", () => {
    const r = adjustRow(row(), [edit("Glas", "250000", "190000")]);
    expect(r.plan?.finances.groups[0]?.lines[0]?.edit?.changed).toBe(true);
    expect(r.adjusted?.changed).toBe(1);
    expect(r.costBudget).toEqual(k("543884", "omnie"));
    // A blank then, a figure now, and the reverse.
    expect(adjustRow(row(), [edit("Glas", "1", null)]).adjusted?.changed).toBe(1);
    expect(adjustRow(row(plan([line("14", "Glas", blank, blank)])), [edit("Glas", "1", "5")]).adjusted?.changed).toBe(1);
  });

  it("keeps an edit whose line is gone, there twice or not a figure, and uses none of them", () => {
    const twice = plan([line("14", "Glas", a("1"), blank), line("14", "Glas", a("2"), blank)]);
    const unreadable = plan([line("14", "Glas", error, blank)]);
    const base = row();
    const gone = adjustRow(base, [edit("Glas", "1", "200000", "15")]);
    expect(gone.adjusted?.unplaced).toEqual([{ edit: edit("Glas", "1", "200000", "15"), why: "gone" }]);
    expect(gone.adjusted?.applied).toBe(0);
    expect(gone.adjusted?.change).toBeNull();
    expect(gone.costBudget).toEqual(k("493884", "budgetark"));
    expect(gone.plan).toBe(base.plan);
    expect(adjustRow(row(twice), [edit("Glas", "5", "1")]).adjusted?.unplaced[0]?.why).toBe("twice");
    expect(adjustRow(row(unreadable), [edit("Glas", "5", "1")]).adjusted?.unplaced[0]?.why).toBe("unreadable");
  });

  it("never calls a line gone that the sheet may hold but the Plan doesn't carry, and then keeps the sheet's own totals", () => {
    const p = plan();
    // So much text that its lines were left out: Glas may be there, but can't be shown.
    const leftOut = adjustRow(row({ ...p, finances: { ...p.finances, leftOut: true } }), [edit("Glas", "250000", "200000")]);
    expect(leftOut.adjusted?.unplaced).toEqual([{ edit: edit("Glas", "250000", "200000"), why: "not-shown" }]);
    expect(leftOut.costBudget).toEqual(k("493884", "budgetark"));
    // More lines than the 100 a Plan carries: one past them isn't gone either; those shown are still edited.
    const more = { ...p, finances: { ...p.finances, moreLines: 3 } };
    const past = adjustRow(row(more), [edit("Line 120", "5", "1", "120"), edit("Glas", "250000", "200000")]);
    expect(past.adjusted?.unplaced).toEqual([{ edit: edit("Line 120", "5", "1", "120"), why: "not-shown" }]);
    expect(past.adjusted?.applied).toBe(1);
    expect(past.plan?.finances.total.budget).toEqual(a("543884"));
    expect(past.costBudget).toEqual(k("543884", "omnie"));
  });

  it("never uses an edit made for another project of the number until it is kept, blank lines too, and says so", () => {
    const other = (p: Plan) => ({ ...p, name: "Østerbrogade 88" });
    const base = row(other(plan()));
    const r = adjustRow(base, [edit("Glas", "250000", "200000")]);
    expect(r.adjusted?.unplaced).toEqual([{ edit: edit("Glas", "250000", "200000"), why: "other-project", keep: "200000" }]);
    expect(r.adjusted?.applied).toBe(0);
    // Not in the line, its block, the total, the cost budget, what is left or the status.
    expect(r.plan).toBe(base.plan);
    expect(r.costBudget).toEqual(k("493884", "budgetark"));
    expect(r.budgetLeft).toEqual(k("-46686.1"));
    expect(r.status).toBe("over-budget");
    expect(forecast(r.plan, r.costToDate).adjusted).toBeNull();
    expect(otherProjectEdits(r)).toEqual([edit("Glas", "250000", "200000")]);
    // A line blank then and blank now: still not used, and it can be kept against the blank cell.
    const blankLine = adjustRow(row(other(plan([line("14", "Glas", blank, blank)]))), [edit("Glas", "5000", null)]);
    expect(blankLine.adjusted?.unplaced).toEqual([{ edit: edit("Glas", "5000", null), why: "other-project", keep: null }]);
    // An edit made without the name (none known) is never taken for this project's unasked either.
    expect(adjustRow(row(), [{ ...edit("Glas", "1", "200000"), projectName: "" }]).adjusted?.unplaced[0]?.why).toBe("other-project");
    // Kept for this project (its name now), it is used.
    expect(adjustRow(base, [{ ...edit("Glas", "250000", "200000"), projectName: "Østerbrogade 88" }]).costBudget).toEqual(
      k("543884", "omnie"),
    );
    expect(otherProjectEdits(row())).toEqual([]);
  });

  it("says another project's edit as that before anything else of its line, and offers to keep it only on a line it can", () => {
    const other = (p: Plan) => ({ ...p, name: "Østerbrogade 88" });
    const why = (p: Plan, e = edit("Glas", "1", "200000")) => adjustRow(row(other(p)), [e]).adjusted?.unplaced[0];
    // Its line gone, there twice, not a figure, or not shown: still another project's, and nothing to keep it on.
    // Each says why it can't be kept.
    expect(why(plan(), edit("Glas", "1", "200000", "15"))).toEqual({
      edit: edit("Glas", "1", "200000", "15"),
      why: "other-project",
      cannot: "gone",
    });
    expect(why(plan([line("14", "Glas", a("1"), blank), line("14", "Glas", a("2"), blank)]))).toEqual({
      edit: edit("Glas", "1", "200000"),
      why: "other-project",
      cannot: "twice",
    });
    expect(why(plan([line("14", "Glas", error, blank)]))).toEqual({
      edit: edit("Glas", "1", "200000"),
      why: "other-project",
      cannot: "unreadable",
    });
    const p = plan();
    expect(why({ ...p, finances: { ...p.finances, leftOut: true } })).toEqual({
      edit: edit("Glas", "1", "200000"),
      why: "other-project",
      cannot: "not-shown",
    });
    // And so the list and the key figure say it.
    expect(otherProjectEdits(adjustRow(row(other(plan())), [edit("Glas", "1", "200000", "15")]))).toHaveLength(1);
  });

  it("leaves a project without edits, or without a Budgetark, as it is", () => {
    const r = row();
    expect(adjustRow(r, [])).toBe(r);
    expect(adjustRow(r, [{ ...edit("Glas", "1", null), project: "038" }])).toBe(r);
    const none = row(null);
    expect(adjustRow(none, [edit("Glas", "1", null)])).toBe(none);
  });

  it("keeps a missing cost budget missing, and a sum past 18 digits is too large, never wrong", () => {
    const unknown = adjustRow(
      row(undefined, { costBudget: { state: "missing", reason: "sheet-error" }, budgetLeft: { state: "missing", reason: "incomplete" } }),
      [edit("Glas", "250000", "200000")],
    );
    expect(unknown.costBudget).toEqual({ state: "missing", reason: "sheet-error" });
    expect(unknown.budgetLeft).toEqual({ state: "missing", reason: "incomplete" });
    const huge = adjustRow(row(undefined, { costBudget: k("999999999999999999", "budgetark") }), [edit("Glas", "999999999999", "200000")]);
    expect(huge.costBudget).toEqual({ state: "missing", reason: "overflow" });
    expect(huge.budgetLeft).toEqual({ state: "missing", reason: "overflow" });
  });
});

describe("the forecast and what is built on it, with edits", () => {
  it("ends an edited line at the edit, and tells the sheet's regulation apart from Omnie's edits", () => {
    const before = forecast(row().plan, row().costToDate);
    const after = forecast(adjustRow(row(), [edit("Glas", "250000", "200000")]).plan, row().costToDate);
    // Glas ended at what it has spent (235.046,95); now at its edited budget, 250.000.
    expect(before.cost).toEqual(k("559651.1"));
    expect(after.cost).toEqual(k("574604.15"));
    expect(after.result).toEqual(k("425395.85"));
    // The sheet regulated nothing (its lines come to Budget PROJEKT); Omnie's edits add 50.000.
    expect(after.regulated).toBeNull();
    expect(after.adjusted).toBe("50000");
    expect(before.adjusted).toBeNull();
  });

  it("an edit that lifts a line past what it has spent takes it off the lines over budget", () => {
    expect(overruns(row().plan).count).toBe(2);
    expect(overruns(adjustRow(row(), [edit("Glas", "250000", "200000")]).plan).count).toBe(1);
  });

  it("Penge pr. uge spends the forecast with the edit", () => {
    const plan = {
      people: [{ id: "p1", name: "Ida", role: "" }],
      assignments: [{ id: "a1", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2026-12-14", weeks: 2 }],
    };
    const plain = row();
    const edited = adjustRow(plain, [edit("Glas", "250000", "200000")]);
    const out = (r: ProjectRow) => cashFlow([r], plan, "2026-12-14", "2026-12-14", 2).weeks.map((w) => w.outgoing);
    // 559.651,10 − 540.570,10 = 19.081 to spend; with the edit, 34.034,05, split to the øre.
    expect(out(plain)).toEqual(["9540.5", "9540.5"]);
    expect(out(edited)).toEqual(["17017.03", "17017.02"]);
  });
});

describe("adjustPortfolio", () => {
  const portfolio = (rows: ProjectRow[]): Portfolio => ({
    liveProblem: null,
    readProblem: null,
    organizationName: null,
    connections: [],
    retrievedAt: null,
    projects: rows,
    stale: [],
    unpaired: [],
    budgetFolder: null,
    files: { read: rows.length, problems: [] },
    pairedByNumber: 0,
    totals: {
      projects: rows.length,
      revenue: k("2000000"),
      revenueCounted: 2,
      invoiced: k("800000"),
      invoicedCounted: 2,
      costToDate: k("1081140.2"),
      costBudget: k("987768"),
      budgetLeft: k("-93372.2"),
      budgetCounted: 2,
    },
  });

  it("adds the list's cost budget and what is left of it up again, with the edits", () => {
    const other = { ...row(), key: "plan:038", number: "038", plan: { ...plan(), number: "038" } };
    const p = adjustPortfolio(portfolio([row(), other]), [edit("Glas", "250000", "200000")]);
    expect(p.projects[1]).toBe(other);
    expect(p.totals.costBudget).toEqual(k("1037768"));
    expect(p.totals.costToDate).toEqual(k("1081140.2"));
    expect(p.totals.budgetLeft).toEqual(k("-43372.2"));
    expect(p.totals.budgetCounted).toBe(2);
    expect(adjustedCount(p.projects)).toBe(1);
  });

  it("is the same portfolio where no edit applies, and keeps its totals where none is on a line", () => {
    const p = portfolio([row()]);
    expect(adjustPortfolio(p, [])).toBe(p);
    expect(adjustPortfolio(p, [{ ...edit("Glas", "1", null), project: "999" }])).toBe(p);
    const gone = adjustPortfolio(p, [edit("Glas", "1", null, "99")]);
    expect(gone.totals).toBe(p.totals);
    expect(gone.projects[0]?.adjusted?.unplaced).toHaveLength(1);
    expect(adjustedCount(gone.projects)).toBe(0);
  });
});

describe("orphanEdits", () => {
  const gone = { ...edit("Glas", "1", null), project: "031", projectName: "Gammel Kongevej 1", file: "031 - Gammel Kongevej 1.xlsx" };
  const gone2 = { ...gone, line: { number: "2", name: "Stål" } };
  const here = edit("Glas", "1", null);
  // A row from e-conomic alone has no Budgetark: its number doesn't count.
  const economicOnly = { ...row(null), key: "economic:c/31", number: "031" };
  const listed = (problems: Portfolio["files"]["problems"], budgetFolder: string | null = "/Budgetark") => ({
    projects: [row(), economicOnly],
    files: { read: 1, problems },
    budgetFolder,
  });

  it("lists, by project, the edits for projects no Budgetark in the list has now; nothing while the list isn't read", () => {
    expect(orphanEdits([here, gone, gone2], listed([]))).toEqual([
      { project: "031", projectName: "Gammel Kongevej 1", edits: [gone, gone2], certain: true, unreadable: null },
    ]);
    expect(orphanEdits([here], listed([]))).toEqual([]);
    expect(orphanEdits([gone], null)).toBeNull();
  });

  it("is certain only where every file's number is known, as plans.rs's `loaded`", () => {
    // A file that isn't a Budgetark, or one set aside for its number, says what it is.
    for (const code of ["not-a-budgetark", "duplicate-number"] as const) {
      expect(orphanEdits([gone], listed([{ file: "x.xlsx", code }]))?.[0]?.certain).toBe(true);
    }
    // Any other problem leaves a number unknown: no edit is said to be gone.
    for (const code of ["unreadable", "too-large", "encrypted", "took-too-long", "reader-not-started", "folder-unreadable"] as const) {
      expect(orphanEdits([gone], listed([{ file: "y.xlsx", code }]))?.[0]).toMatchObject({ certain: false, unreadable: null });
    }
    // Its own file among them is named, a reordering mark in its name or not.
    expect(orphanEdits([gone], listed([{ file: "031 - Gammel \u202eKongevej 1.xlsx", code: "unreadable" }]))?.[0]).toMatchObject({
      certain: false,
      unreadable: "031 - Gammel Kongevej 1.xlsx",
    });
    // A tab or line break in a file's name is a space, as budget_edits.rs keeps it.
    expect(orphanEdits([gone], listed([{ file: "031 -\tGammel Kongevej 1.xlsx", code: "too-large" }]))?.[0]).toMatchObject({
      unreadable: "031 - Gammel Kongevej 1.xlsx",
    });
    // Without a folder, nothing is known.
    expect(orphanEdits([gone], listed([], null))?.[0]?.certain).toBe(false);
  });
});

describe("which lines can be edited", () => {
  it("one whose own figure is an amount or blank, and whose number and name are the sheet's only", () => {
    const p = plan([
      line("14", "Glas", a("1"), blank),
      line("14", "Glas", a("2"), blank),
      line("2", "Stål", error, blank),
      line(null, "Ny", blank, blank),
    ]);
    const [one, two, bad, fresh] = p.finances.groups[0]?.lines ?? [];
    if (!one || !two || !bad || !fresh) throw new Error("the premise: four lines");
    expect(editable(p.finances.groups, one)).toBe(false);
    expect(editable(p.finances.groups, bad)).toBe(false);
    expect(editable(p.finances.groups, fresh)).toBe(true);
    expect(sheetFigure(fresh)).toBeNull();
    expect(sheetFigure(bad)).toBeUndefined();
    // An edited line's own figure is the sheet's, not the edit.
    const edited = adjustRow(row(), [edit("Glas", "250000", "200000")]).plan?.finances.groups[0]?.lines[0];
    expect(edited && sheetFigure(edited)).toBe("200000");
  });
});

describe("noteText", () => {
  it("keeps a note as budget_edits.rs takes it: one line, no marks that reorder text, trimmed, cut to its length", () => {
    expect(noteText("  Ekstra glas,\n aftalt  ", 200)).toBe("Ekstra glas, aftalt");
    expect(noteText("a\u202eb\u0000c", 200)).toBe("a b c");
    expect(noteText("æøå".repeat(100), 200)).toHaveLength(200);
    expect(noteText("x ".repeat(150), 200).endsWith(" ")).toBe(false);
  });
});

describe("what an export says of an edit not used", () => {
  const other = (p: Plan) =>
    adjustRow(row({ ...p, name: "Østerbrogade 88" }, { name: "Østerbrogade 88" }), [edit("Glas", "250000", "200000")]);

  it.each([
    [
      "da",
      "14 Glas: justeringen blev lavet for 036 Strandvejen 12, men nummeret hører nu til 036 Østerbrogade 88. Den bruges ikke, før du beholder den for 036 Østerbrogade 88.",
    ],
    [
      "en",
      "14 Glas: the adjustment was made for 036 Strandvejen 12, but the number now belongs to 036 Østerbrogade 88. It isn't used until you keep it for 036 Østerbrogade 88.",
    ],
  ] as const)("in %s, the list's export says another project's edit isn't used, as the project's export does", (lang, note) => {
    const t = desktopUi(lang);
    const r = other(plan());
    const listNotes = portfolioReport(t, [r], null, ["Kun de viste"], lang).tables[0]?.notes;
    expect(listNotes).toEqual(["Kun de viste", note]);
    expect(financesReport(t, lang, r, r.plan?.finances ?? plan().finances, "2026-12").tables[0]?.notes).toContain(note);
    // Without such an edit, nothing more is said.
    expect(portfolioReport(t, [row()], null, [], lang).tables[0]?.notes).toEqual([]);
  });

  it.each([
    [
      "da",
      "14 Glas: justeringen blev lavet for 036 Strandvejen 12, men nummeret hører nu til 036 Østerbrogade 88, og dets Budgetark har to linjer med det navn. Den bruges ikke.",
    ],
    [
      "en",
      "14 Glas: the adjustment was made for 036 Strandvejen 12, but the number now belongs to 036 Østerbrogade 88, and its Budgetark has two lines by that name. It isn't used.",
    ],
  ] as const)("in %s, one with nothing to keep it on says why, and never that it can be kept", (lang, note) => {
    const t = desktopUi(lang);
    const r = other(plan([line("14", "Glas", a("1"), blank), line("14", "Glas", a("2"), blank)]));
    const said = portfolioReport(t, [r], null, [], lang).tables[0]?.notes;
    expect(said).toEqual([note]);
    expect(financesReport(t, lang, r, r.plan?.finances ?? plan().finances, "2026-12").tables[0]?.notes).toContain(note);
    expect(said?.[0]).not.toMatch(/beholder|keep/);
  });

  it.each([
    ["gone", "linjen findes ikke i dets Budgetark", "the line isn't in its Budgetark"],
    ["unreadable", "cellen i dets Budgetark er ikke et tal", "its Budgetark's cell isn't a figure"],
    ["not-shown", "arket er for stort til at vise linjerne", "the sheet is too large to show its lines"],
  ] as const)("names why it can't be kept: %s", (cannot, da, en) => {
    const u = { edit: edit("Glas", "1", "200000"), why: "other-project", cannot } as const;
    expect(unplacedLine(desktopUi("da"), "da", u, "036 Østerbrogade 88")).toContain(`, og ${da}. Den bruges ikke.`);
    expect(unplacedLine(desktopUi("en"), "en", u, "036 Østerbrogade 88")).toContain(`, and ${en}. It isn't used.`);
  });
});
