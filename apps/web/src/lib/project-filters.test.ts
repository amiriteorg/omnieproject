import { describe, expect, it } from "vitest";
import {
  applyFilter,
  facetCounts,
  filterOf,
  flagsOf,
  type Row,
  searchOf,
  sortRows,
  totalsOf,
  validateProjectSearch,
} from "./project-filters.ts";

const M = (amount: string) => ({ amount, currency: "DKK" as const, vat: "excl" as const });
const P = (value: string) => ({ known: true as const, value });

function row(
  n: string,
  o: {
    phase?: Row["phase"];
    variance?: string | null;
    sales?: string | null;
    status?: Row["figures"]["forecastStatus"];
    issues?: string[];
  } = {},
): Row {
  const variance = o.variance === undefined ? "0" : o.variance;
  return {
    id: `p${n}`,
    number: n,
    name: `Projekt ${n}`,
    description: n === "802" ? "28 altaner" : "",
    currency: "DKK",
    phase: o.phase === undefined ? "udfoerelse" : o.phase,
    activity: { first: "2026-01", last: "2026-11" },
    issues: (o.issues ?? []).map((code) => ({ code, severity: "warning" as const, params: {}, cell: null, file: null })),
    figures: {
      sold: { revenue: M("100"), cost: M("60"), db: M("40"), dg: P("40"), fromBudget: o.sales === undefined || o.sales === null },
      budget: { revenue: M("100"), cost: M("60"), db: M("40"), dg: P("40") },
      approvedRevenue: M(`${n}000`),
      pendingRevenue: M("0"),
      regulatedRevenue: M("0"),
      booked: { known: true, value: M("10") },
      invoiced: { known: true, value: M("10") },
      eac: { known: true, value: M("60") },
      forecast:
        variance === null
          ? { known: false, reason: "source-unavailable" }
          : { known: true, value: { revenue: M("100"), db: M("40"), dg: P("40") } },
      variance:
        variance === null
          ? { known: false, reason: "source-unavailable" }
          : { known: true, value: { db: M(variance), cost: M("0"), dgPoints: P("0") } },
      salesVariance:
        o.sales === undefined || o.sales === null
          ? { known: true, value: { revenue: M("0"), cost: M("0"), db: M("0"), dgPoints: P("0") } }
          : { known: true, value: { revenue: M("0"), cost: M("0"), db: M(o.sales), dgPoints: P("0") } },
      costProgress: P("50"),
      uninvoiced: { known: true, value: { amount: M("0"), overbilled: false } },
      wip: { known: true, value: { recognizedRevenue: M("0"), overUnderInvoiced: M("0") } },
      forecastStatus: o.status ?? "auto",
      source: { status: "available", retrievedAt: "2026-11-26T10:00:00.000Z" },
    },
  } as Row;
}

const rows = [
  row("801", { variance: "-1200", sales: "-500", issues: ["category-overrun"] }),
  row("802", { variance: "300", status: "approved" }),
  row("803", { phase: "afsluttet", variance: "-1", sales: "20" }),
  row("804", { phase: "solgt", variance: "0" }),
  row("805", { phase: null, variance: null }),
];

describe("project filters", () => {
  it("flags what needs a look", () => {
    expect([...flagsOf(rows[0] as Row)].sort()).toEqual([
      "below-budget",
      "below-sale",
      "forecast-open",
      "overrun",
      "warnings",
      "with-sales",
    ]);
    expect([...flagsOf(rows[1] as Row)]).toEqual([]);
    // Finished: no open forecast to chase. A sales stand-in is never "below the sale".
    expect([...flagsOf(rows[2] as Row)].sort()).toEqual(["below-budget", "with-sales"]);
    expect([...flagsOf(rows[4] as Row)].sort()).toEqual(["forecast-open", "unknown"]);
  });

  it("narrows by text, phase and every chosen flag", () => {
    const f = (s: Record<string, string>) => applyFilter(rows, filterOf(validateProjectSearch(s))).map((r) => r.number);
    expect(f({})).toEqual(["801", "802", "803", "804", "805"]);
    expect(f({ q: "altaner" })).toEqual(["802"]);
    expect(f({ q: "80" })).toHaveLength(5);
    expect(f({ phase: "finished,notStarted" })).toEqual(["803", "804"]);
    expect(f({ flags: "below-budget" })).toEqual(["801", "803"]);
    expect(f({ flags: "below-budget,overrun" })).toEqual(["801"]);
    expect(f({ phase: "active", flags: "below-budget" })).toEqual(["801"]);
  });

  it("counts what each choice would show alongside the others", () => {
    const counts = facetCounts(rows, filterOf(validateProjectSearch({ flags: "below-budget" })));
    expect(counts.phases).toEqual({ active: 1, finished: 1, notStarted: 0 });
    expect(counts.flags["below-budget"]).toBe(2);
    expect(counts.flags.overrun).toBe(1);
    expect(counts.flags.unknown).toBe(0);
  });

  it("keeps only what it understands from a link, and writes back the shortest URL", () => {
    expect(validateProjectSearch({ q: " ", phase: "active,bogus,active", flags: "nope", base: "x", sort: "db", dir: "up" })).toEqual({
      phase: "active",
      sort: "db",
    });
    const f = filterOf({ sort: "db" });
    expect(f.sort).toEqual({ key: "db", dir: -1 });
    expect(searchOf(f)).toEqual({ sort: "db" });
    expect(searchOf(filterOf({}))).toEqual({});
    expect(searchOf({ ...filterOf({}), sort: { key: "number", dir: -1 } })).toEqual({ dir: "desc" });
  });

  it("sorts unknown figures last in either direction", () => {
    const by = (dir: 1 | -1) => sortRows(rows, { key: "variance", dir }).map((r) => r.number);
    expect(by(-1)).toEqual(["802", "804", "803", "801", "805"]);
    expect(by(1)).toEqual(["801", "803", "804", "802", "805"]);
  });
});

describe("totals and edges", () => {
  it("totals the rows shown exactly, and against the sale only over projects with a sales calculation", () => {
    const shown = [
      row("801", { variance: "-1200.10", sales: "-500.05" }),
      row("802", { variance: "300.20" }),
      row("803", { variance: "0.1", sales: "20" }),
    ];
    expect(totalsOf(shown, "budget")).toMatchObject({ revenue: "2406000", db: "120", variance: { amount: "-899.8", projects: 3 } });
    expect(totalsOf(shown, "sales").variance).toEqual({ amount: "-480.05", projects: 2 });
    expect(totalsOf([row("802")], "sales").variance).toEqual({ amount: null, projects: 0 });
    // One unknown figure makes the total unknown, never a partial sum.
    expect(totalsOf([...shown, row("805", { variance: null })], "budget")).toMatchObject({ db: null, variance: { amount: null } });
  });

  it("counts a project as under budget only when the screens would show it below zero", () => {
    expect(flagsOf(row("801", { variance: "-0.4" })).has("below-budget")).toBe(false);
    expect(flagsOf(row("801", { variance: "-0.5" })).has("below-budget")).toBe(true);
  });

  it("writes the same URL for the same choices in any order, and reads a number typed as the search", () => {
    expect(validateProjectSearch({ flags: "warnings,overrun", phase: "finished,active" })).toEqual({
      flags: "overrun,warnings",
      phase: "active,finished",
    });
    expect(searchOf({ ...filterOf({}), flags: ["warnings", "overrun"] })).toEqual({ flags: "overrun,warnings" });
    expect(validateProjectSearch({ q: 811 })).toEqual({ q: "811" });
    expect(validateProjectSearch({ q: Number.NaN })).toEqual({});
  });
});
