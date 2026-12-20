import { describe, expect, it } from "vitest";
import { Dec } from "./decimal.ts";
import {
  billing,
  earnedOf,
  isMonth,
  nextMonth,
  type ProjectStade,
  readStade,
  STADE_LIMITS,
  stadeProblem,
  storedStadeFigures,
} from "./stade.ts";

// Invented figures only. The plan's reference fixture (MASTER_PLAN §2.3): sold for 5,000,000, measured in two parts, and a
// signed change order of 500,000 measured on its own from the month it was signed.

function stade(): ProjectStade {
  return {
    format: 1,
    currency: "DKK",
    parts: [
      { id: "a", name: "Opgang A", value: "2000000" },
      { id: "b", name: "Opgang B", value: "3000000" },
      { id: "co1", name: "Aftaleseddel AS-1", value: "500000" },
    ],
    months: [
      { month: "2026-09", percents: { a: "20", b: "0" }, note: "" },
      { month: "2026-10", percents: { a: "55.5", b: "10" }, note: "Stilladset er oppe på B." },
      { month: "2026-11", percents: { a: "80", b: "33.33", co1: "50" }, note: "" },
    ],
    note: "Målt af projektlederen på stedet ved månedens udgang.",
  };
}

const body = (s: ProjectStade = stade()) => JSON.parse(JSON.stringify(s));
const problems = (raw: unknown) => {
  const read = readStade(raw);
  return read.ok ? [] : read.problems.map((p) => `${p.path} ${p.problem}`);
};

describe("a stade, read (module 6)", () => {
  it("is read whole, each month's work done worth each part's value times its completion, to the øre", () => {
    const read = readStade(body());
    if (!read.ok) throw new Error(JSON.stringify(read.problems));
    expect(read.stade.parts.map((p) => p.name)).toEqual(["Opgang A", "Opgang B", "Aftaleseddel AS-1"]);
    expect(read.figures.value.toFixed()).toBe("5500000");
    const months = read.figures.months.map((m) => [m.month, m.earned.toFixed(2), m.percent?.toFixed(2)]);
    expect(months).toEqual([
      // 20 % of 2,000,000; the change order not yet a part of the month, so 0 of it.
      ["2026-09", "400000.00", "7.27"],
      ["2026-10", "1410000.00", "25.64"],
      // 1,600,000 + 33.33 % of 3,000,000 (999,900) + 250,000.
      ["2026-11", "2849900.00", "51.82"],
    ]);
    expect(storedStadeFigures(read.figures)).toEqual({
      engine: "omnie-stade-1",
      value: "5500000",
      months: [
        { month: "2026-09", earned: "400000", percent: "7.27" },
        { month: "2026-10", earned: "1410000", percent: "25.64" },
        { month: "2026-11", earned: "2849900", percent: "51.82" },
      ],
    });
  });

  it("works its figures out again, never taking a client's", () => {
    const read = readStade({ ...body(), figures: { engine: "omnie-stade-1", value: "1", months: [] } });
    expect(read.ok && read.figures.value.toFixed()).toBe("5500000");
  });

  it("rounds a part's share half up to the øre", () => {
    expect(earnedOf("1000.01", "50").toFixed(2)).toBe("500.01");
    expect(earnedOf("0.03", "50").toFixed(2)).toBe("0.02");
    expect(earnedOf("100", "33.33").toFixed(2)).toBe("33.33");
  });

  it("says no completion for parts worth nothing, rather than 0 %", () => {
    const read = readStade(
      body({
        ...stade(),
        parts: [{ id: "a", name: "Det hele", value: "0" }],
        months: [{ month: "2026-11", percents: { a: "40" }, note: "" }],
      }),
    );
    if (!read.ok) throw new Error(JSON.stringify(read.problems));
    expect(read.figures.months[0]?.percent).toBeNull();
    expect(read.figures.months[0]?.earned.isZero()).toBe(true);
  });

  it("takes a stade without months yet: the parts are set up first", () => {
    expect(problems(body({ ...stade(), months: [] }))).toEqual([]);
  });

  it("refuses what isn't a stade, field by field", () => {
    expect(problems(null)).toEqual([" unknown"]);
    expect(problems({ ...body(), format: 2, currency: "XXX", extra: 1 })).toEqual(["extra unknown", "format unknown", "currency unknown"]);
    expect(problems({ ...body(), parts: [], months: [] })).toEqual(["parts missing"]);
    const bad = { ...body(), months: [] };
    bad.parts[0].value = "-1";
    bad.parts[1].id = "a";
    bad.parts[2].name = "";
    bad.parts[2].value = "1e6";
    expect(problems(bad)).toEqual(["parts.0.value not-a-number", "parts.1.id duplicate", "parts.2.value not-a-number"]);
  });

  it("refuses a completion that isn't a percent of a part the stade has", () => {
    const bad = body();
    bad.months[0].percents = { a: "100.01", b: "-1", z: "5" };
    bad.months[1].percents = { a: 50 };
    bad.months[2].percents = undefined;
    expect(problems(bad)).toEqual([
      "months.0.percents.a out-of-range",
      "months.0.percents.b not-a-number",
      "months.0.percents.z unknown",
      "months.1.percents.a not-a-number",
      "months.2.percents missing",
    ]);
  });

  it("keeps one month once, oldest first, in the calendar", () => {
    const twice = body();
    twice.months[1].month = "2026-09";
    expect(problems(twice)).toEqual(["months.1.month duplicate"]);
    const backwards = body();
    backwards.months[2].month = "2026-08";
    expect(problems(backwards)).toEqual(["months.2.month out-of-range"]);
    const notAMonth = body();
    notAMonth.months[0].month = "2026-13";
    expect(problems(notAMonth)).toEqual(["months.0.month out-of-range"]);
    expect([isMonth("2026-12"), isMonth("1999-12"), isMonth("2100-01"), isMonth("2026-1"), isMonth("2026-00")]).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
  });

  it("holds as many parts and months as its limits say, and no more", () => {
    const parts = Array.from({ length: STADE_LIMITS.parts + 1 }, (_, i) => ({ id: `p${i}`, name: `Del ${i}`, value: "1" }));
    expect(problems(body({ ...stade(), parts, months: [] }))).toEqual(["parts too-many"]);
    const long = body();
    long.months[0].note = "x".repeat(STADE_LIMITS.note + 1);
    expect(problems(long)).toEqual(["months.0.note too-long"]);
  });
});

describe("a stade, checked against the organization's records", () => {
  it("is the project's one", () => {
    expect(stadeProblem(null, [])).toBeNull();
    expect(stadeProblem("s1", ["s1"])).toBeNull();
    expect(stadeProblem(null, ["s1"])).toBe("stade-exists");
    expect(stadeProblem("s2", ["s1", "s2"])).toBe("stade-exists");
  });
});

describe("where the money is", () => {
  it("says a project invoiced behind its work under, ahead of it over, and level even", () => {
    const under = billing(new Dec("2849900"), new Dec("2500000"));
    expect([under.state, under.difference.toFixed()]).toEqual(["under", "-349900"]);
    const over = billing(new Dec("1410000"), new Dec("1500000"));
    expect([over.state, over.difference.toFixed()]).toEqual(["over", "90000"]);
    expect(billing(new Dec("400000"), new Dec("400000")).state).toBe("even");
  });

  it("counts months on across a year", () => {
    expect([nextMonth("2026-11"), nextMonth("2026-12"), nextMonth("2027-09")]).toEqual(["2026-12", "2027-01", "2027-10"]);
  });
});
