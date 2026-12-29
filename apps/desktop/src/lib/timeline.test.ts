import { describe, expect, it } from "vitest";
import type { Finances, PlanMonth, ProjectRow, SheetValue } from "./ipc.ts";
import { CROWDED_MONTHS, LABEL_ROOM, monthAt, monthIndex, monthLabels, spaced, timelineOf, underWay, YEAR_ROOM } from "./timeline.ts";

const blank: SheetValue = { state: "blank" };
const amount = (a: string): SheetValue => ({ state: "amount", amount: a });
const missing = { state: "missing", reason: "incomplete" } as const;
const at = (m: string): number => monthIndex(m) ?? Number.NaN;

/** The test's row, which it has just made: a missing one fails the test here. */
function rowOf<T>(rows: readonly T[], i: number): T {
  const row = rows[i];
  if (row === undefined) throw new Error(`no row ${i}`);
  return row;
}

function month(m: string | null, cost: SheetValue = blank, revenue: SheetValue = blank): PlanMonth {
  return { month: m, label: m ?? "Kolonne Q", figures: { cost, revenue }, running: { cost, revenue } };
}

function project(number: string, months: PlanMonth[] | null): ProjectRow {
  const finances: Finances = {
    groups: [],
    total: { budget: blank, toDate: blank, left: blank },
    moreLines: 0,
    beforeStart: { cost: blank, revenue: blank },
    months: months ?? [],
    moreMonths: 0,
    leftOut: false,
    monthProblem: false,
    unlabelledFigures: false,
  };
  return {
    key: `plan:${number}`,
    number,
    name: `Prøvevej ${number}`,
    plan:
      months === null
        ? null
        : {
            number,
            name: `Prøvevej ${number}`,
            file: `${number}.xlsx`,
            costToDate: null,
            needsAttention: false,
            problems: [],
            moreProblems: 0,
            finances,
          },
    economic: null,
    revenue: missing,
    costBudget: missing,
    costToDate: missing,
    invoiced: missing,
    leftToInvoice: missing,
    budgetLeft: missing,
    status: "not-in-economic",
  } as ProjectRow;
}

describe("a project budgeted in Omnie alone", () => {
  const own = (number: string, more: Partial<ProjectRow>): ProjectRow => ({ ...project(number, null), ...more });

  it("is laid out by its payment plan, with the invoiced months marked", () => {
    const row = own("9", {
      instalmentMonths: ["2026-10", "2026-12", "2027-02"],
      marks: [
        { due: "2026-10-15", amount: "100" },
        { due: null, amount: "50" },
      ],
    });
    const t = timelineOf([row, project("7", null)], "2026-12");
    expect(t.rows).toHaveLength(1);
    expect(rowOf(t.rows, 0)).toMatchObject({
      from: at("2026-10"),
      to: at("2027-02"),
      columns: 3,
      lastRecorded: at("2026-10"),
      fromPlan: true,
    });
    expect(underWay(rowOf(t.rows, 0), "2026-11")).toBe(true);
    // The one with neither is still the one that is counted out.
    expect(t.withoutSheet).toBe(1);
  });

  it("has no place where no instalment has a date", () => {
    expect(timelineOf([own("9", { marks: [{ due: null, amount: "50" }] })], "2026-12").rows).toEqual([]);
  });
});

describe("months", () => {
  it("count across years and back", () => {
    expect(at("2026-12") + 1).toBe(monthIndex("2027-01"));
    expect(monthAt(at("2026-03"))).toBe("2026-03");
    expect(monthIndex("2026-13")).toBeNull();
    expect(monthIndex("mar-26")).toBeNull();
    // Years below 1000 and before year 0 still read as months, never "-1-00".
    expect(monthAt(-1)).toBe("-001-12");
    expect(monthAt(at("0999-01"))).toBe("0999-01");
  });
});

describe("timelineOf", () => {
  const a = project("12", [month("2026-03", amount("10")), month("2026-04"), month("2026-05", blank, amount("5")), month("2026-06")]);
  const b = project("4", [month("2026-01", amount("1")), month("2026-02")]);
  const undated = project("7", [month(null, amount("1"))]);
  const noSheet = project("9", null);

  it("lays the projects out by their sheets' months, earliest first", () => {
    const t = timelineOf([a, b, undated, noSheet], "2026-12");
    expect(t.rows.map((r) => r.row.number)).toEqual(["4", "12"]);
    const row = rowOf(t.rows, 1);
    expect([monthAt(row.from), monthAt(row.to)]).toEqual(["2026-03", "2026-06"]);
    // Months recording a cost or an invoice, and the last of them.
    expect([...row.recorded].map(monthAt)).toEqual(["2026-03", "2026-05"]);
    expect(row.lastRecorded === null ? null : monthAt(row.lastRecorded)).toBe("2026-05");
  });

  it("counts, rather than places, a sheet whose months carry no year, and projects without a sheet", () => {
    const t = timelineOf([a, undated, noSheet], "2026-12");
    expect(t.undated.map((r) => r.number)).toEqual(["7"]);
    expect(t.withoutSheet).toBe(1);
  });

  it("spans every project's months and this month", () => {
    const t = timelineOf([a, b], "2026-12");
    expect([monthAt(t.from), monthAt(t.to)]).toEqual(["2026-01", "2026-12"]);
    const none = timelineOf([], "2026-12");
    expect([monthAt(none.from), monthAt(none.to)]).toEqual(["2026-12", "2026-12"]);
  });

  it("has no last recorded month for a sheet that records nothing yet", () => {
    const t = timelineOf([project("1", [month("2027-01"), month("2027-02")])], "2026-12");
    expect(t.rows[0]?.lastRecorded).toBeNull();
    expect(t.rows[0]?.recorded.size).toBe(0);
  });

  it("orders projects that start together by number, as numbers", () => {
    const t = timelineOf([project("10", [month("2026-01")]), project("9", [month("2026-01")])], "2026-12");
    expect(t.rows.map((r) => r.row.number)).toEqual(["9", "10"]);
  });
});

describe("what counts", () => {
  // A sheet with a SUM formula in every month column writes 0 where nothing is booked yet (the review of #28).
  it("a month of zeros records nothing", () => {
    const t = timelineOf(
      [project("1", [month("2026-01", amount("10")), month("2026-02", amount("0"), amount("0.00")), month("2026-03", amount("0"))])],
      "2026-12",
    );
    const row = rowOf(t.rows, 0);
    expect([...row.recorded].map(monthAt)).toEqual(["2026-01"]);
    expect(row.lastRecorded === null ? null : monthAt(row.lastRecorded)).toBe("2026-01");
  });

  it("a cell that can't be read records something", () => {
    const t = timelineOf([project("1", [month("2026-01", { state: "error" })])], "2026-12");
    expect(rowOf(t.rows, 0).recorded.size).toBe(1);
  });

  it("tells a sheet without month columns from one whose months lack a year", () => {
    const full = project("3", [month("2026-01")]);
    const leftOut: ProjectRow = full.plan ? { ...full, plan: { ...full.plan, finances: { ...full.plan.finances, leftOut: true } } } : full;
    const t = timelineOf([project("1", []), project("2", [month(null)]), leftOut], "2026-12");
    expect(t.withoutMonths.map((r) => r.number)).toEqual(["1"]);
    const misordered = project("7", [month("2026-02"), month("2026-01")]);
    const flagged: ProjectRow = misordered.plan
      ? { ...misordered, plan: { ...misordered.plan, finances: { ...misordered.plan.finances, monthProblem: true } } }
      : misordered;
    expect(timelineOf([flagged], "2026-12").misordered.map((r) => r.number)).toEqual(["7"]);
    expect(timelineOf([flagged], "2026-12").rows).toHaveLength(0);
    expect(t.leftOut.map((r) => r.number)).toEqual(["3"]);
    expect(t.undated.map((r) => r.number)).toEqual(["2"]);
  });

  it("counts the sheet's own month columns, which can skip a month", () => {
    const row = rowOf(timelineOf([project("1", [month("2026-01"), month("2026-03")])], "2026-12").rows, 0);
    expect([row.columns, row.to - row.from + 1]).toEqual([2, 3]);
  });
});

describe("underWay", () => {
  it("is this month within the sheet's months", () => {
    const t = timelineOf([project("1", [month("2026-11"), month("2027-02")])], "2026-12");
    const row = rowOf(t.rows, 0);
    expect(underWay(row, "2026-12")).toBe(true);
    expect(underWay(row, "2027-03")).toBe(false);
    expect(underWay(row, "2026-10")).toBe(false);
  });

  it("isn't a closed project, whatever its months", () => {
    const closed = { ...project("1", [month("2026-11"), month("2027-02")]), status: "closed" } as ProjectRow;
    expect(underWay(rowOf(timelineOf([closed], "2026-12").rows, 0), "2026-12")).toBe(false);
  });
});

describe("monthLabels", () => {
  it("name each month, the year under the first and each January, and mark this month", () => {
    const labels = monthLabels(at("2026-11"), at("2027-02"), "2026-12", "da");
    expect(labels.map((l) => l.short)).toEqual(["nov", "dec", "jan", "feb"]);
    expect(labels.map((l) => l.year)).toEqual(["2026", null, "2027", null]);
    expect(labels.filter((l) => l.current).map((l) => monthAt(l.index))).toEqual(["2026-12"]);
  });

  it("when crowded, keep every third month, each January and this month", () => {
    const labels = monthLabels(at("2026-02"), at("2026-02") + CROWDED_MONTHS + 5, "2026-06", "en");
    const shown = labels.filter((l) => l.short !== "").map((l) => monthAt(l.index));
    expect(shown).toContain("2026-06"); // this month
    expect(shown).toContain("2027-01"); // January
    expect(shown).not.toContain("2026-03");
    // Where every column has the room, all of them are named.
    const every = monthLabels(at("2026-02"), at("2026-02") + CROWDED_MONTHS + 5, "2026-06", "en", true);
    expect(every.every((l) => l.short !== "")).toBe(true);
  });
});

// The QA run of 2026-12-09 found "Dec Jan" running together at 900px, and "Se…" cut.
describe("spaced", () => {
  const labels = monthLabels(at("2026-09"), at("2027-03"), "2026-12", "en");

  it("leaves an axis alone where every column has the room", () => {
    expect(spaced(labels, YEAR_ROOM)).toEqual(labels);
  });

  it("keeps labels apart where columns are narrow and anchors a suppressed January's year on the next kept month", () => {
    const thin = spaced(labels, LABEL_ROOM / 2);
    const shown = thin.map((l) => l.short);
    // September is "Sep" in every runtime, with the other months' three letters (ICU writes "Sept" in British English).
    const name = (i: number) => labels[i]?.short ?? "?";
    expect(shown).toEqual([name(0), "", "", name(3), "", name(5), ""]);
    expect(name(0)).toBe("Sep");
    expect(name(3)).toBe("Dec");
    // No two names closer than two columns, this month always named, and 2027 anchors under Feb (never orphaned).
    const at2 = shown.flatMap((s, i) => (s ? [i] : []));
    expect(at2.every((i, k) => k === 0 || i - (at2[k - 1] ?? 0) >= 2)).toBe(true);
    expect(thin.map((l) => l.year)).toEqual(["2026", null, null, null, null, "2027", null]);
  });

  it("never names two years closer than a label needs, preferring January's year over a December stub (even after Before start)", () => {
    const tight = monthLabels(at("2026-12"), at("2027-02"), "2027-02", "da");
    expect(tight.map((l) => l.year)).toEqual(["2026", "2027", null]);
    // At 17px (yearGap = 3), 2026 at col 0 and 2027 anchored on feb (col 2) are only 34px apart, so 2027 wins alone.
    expect(spaced(tight, LABEL_ROOM / 2).map((l) => l.year)).toEqual([null, null, "2027"]);
    // At 22px (yearGap = 2, 44px apart), both 2026 (dec) and 2027 (anchored on feb) fit cleanly.
    expect(spaced(tight, YEAR_ROOM / 2).map((l) => l.year)).toEqual(["2026", null, "2027"]);
    // At 36px (>= LABEL_ROOM, < YEAR_ROOM), all 12 months fit, and 2027 wins over the adjacent 2026 December stub.
    const full = monthLabels(at("2026-12"), at("2027-11"), "2027-06", "da");
    expect(
      spaced(full, 36)
        .slice(0, 2)
        .map((l) => l.year),
    ).toEqual([null, "2027"]);
    const thinned = spaced(full, LABEL_ROOM / 2);
    expect(thinned[0]?.year).toBeNull();
    expect(thinned[1]?.year).toBe("2027");
    expect(thinned[1]?.short).toBe("jan");
    // With a leading "Before start" column (year: null), Dec 2026 is at index 1; Jan 2027 at index 2 still wins.
    const withBefore = [{ short: "Før", year: null, current: false }, ...full];
    const thinnedBefore = spaced(withBefore, LABEL_ROOM / 2);
    expect(thinnedBefore[1]?.year).toBeNull();
    expect(thinnedBefore[2]?.year).toBe("2027");
  });
});
