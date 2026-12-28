import { parseDecimal } from "@omnie/finance";
import { desktopDa, desktopEn } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { headlineMoney } from "./finances.ts";
import type { Figure, ProjectRow, Status } from "./ipc.ts";
import { type Filter, inFilter, projectsSays, projectsSaysText } from "./projects-says.ts";

const known = (amount: string): Figure => ({ state: "known", amount, source: "budgetark" });
const missing: Figure = { state: "missing", reason: "not-read" };

let n = 0;
function row(status: Status, overrides: Partial<ProjectRow> = {}): ProjectRow {
  n += 1;
  return {
    key: `plan:${n}`,
    number: String(n),
    name: `Prøvevej ${n}`,
    plan: null,
    economic: null,
    revenue: missing,
    costBudget: missing,
    costToDate: missing,
    invoiced: missing,
    leftToInvoice: missing,
    budgetLeft: missing,
    status,
    ...overrides,
  } as ProjectRow;
}
const over = (left: string) => row("over-budget", { budgetLeft: known(left) });
const onTrack = (left: Figure = missing) => row("on-track", { budgetLeft: left });
const signing = (count: number, revenue: string | null) =>
  row("on-track", { revenue: known("1000000"), plan: { unsigned: { count, revenue, changes: [] } } as unknown as ProjectRow["plan"] });

const da = (filter: Filter, rows: readonly ProjectRow[]) => {
  const says = projectsSays(filter, rows);
  return says === null ? null : projectsSaysText(desktopDa, "da", says);
};
const en = (filter: Filter, rows: readonly ProjectRow[]) => {
  const says = projectsSays(filter, rows);
  return says === null ? null : projectsSaysText(desktopEn, "en", says);
};
// Short, as every page's answer is; the exact amounts are in the figures under it.
const krDa = (amount: string) => headlineMoney("da", parseDecimal(amount));
const krEn = (amount: string) => headlineMoney("en", parseDecimal(amount));

// The e2e suite's seven projects, as Projekter shows them: two over budget, one needing attention, one on track, three
// missing data.
const seven = [
  over("-90450.5"),
  over("-80000"),
  row("needs-attention", { budgetLeft: known("590000") }),
  onTrack(known("10000")),
  row("economic-not-read"),
  row("no-budgetark"),
  row("no-budgetark"),
];

describe("the status filter", () => {
  it("holds every project in Alle, a status in its own tab, and the three incomplete ones in Mangler data", () => {
    const rows = [...seven, row("not-in-economic"), row("closed")];
    const held = (f: Filter) => rows.filter((r) => inFilter(f, r)).map((r) => r.status);
    expect(held("all")).toHaveLength(9);
    expect(held("over-budget")).toEqual(["over-budget", "over-budget"]);
    expect(held("needs-attention")).toEqual(["needs-attention"]);
    expect(held("on-track")).toEqual(["on-track"]);
    expect(held("missing-data")).toEqual(["economic-not-read", "no-budgetark", "no-budgetark", "not-in-economic"]);
    expect(held("unsigned")).toEqual([]);
  });

  it("holds in Til underskrift only a project whose Solgt is its Budgetark's and leaves unsigned changes out", () => {
    const own = signing(2, "1000");
    const fromEconomic = row("on-track", {
      revenue: { state: "known", amount: "1000000", source: "economic" },
      plan: { unsigned: { count: 2, revenue: "1000", changes: [] } } as unknown as ProjectRow["plan"],
    });
    expect(inFilter("unsigned", own)).toBe(true);
    expect(inFilter("unsigned", fromEconomic)).toBe(false);
    expect(inFilter("unsigned", signing(0, null))).toBe(false);
  });
});

describe("the sentence", () => {
  it("leads Alle with the money over budget, in short, and what else needs action", () => {
    expect(projectsSays("all", seven)).toEqual({ kind: "over", count: 2, by: "170450.5", attention: 1 });
    expect(da("all", seven)).toBe(`${krDa("170450.5")} over budget · 1 kræver handling`);
    expect(da("all", seven)?.replaceAll("\u00a0", " ")).toBe("170 t kr. over budget · 1 kræver handling");
    expect(en("all", seven)).toBe(`${krEn("170450.5")} over budget · 1 needs attention`);
  });

  it("says the Over budget tab's projects alone, and one in the singular", () => {
    expect(da("over-budget", seven)).toBe(`${krDa("170450.5")} over budget`);
    expect(da("over-budget", [over("-90450.5")])).toBe(`${krDa("90450.5")} over budget`);
    expect(en("over-budget", [over("-90450.5")])).toBe(`${krEn("90450.5")} over budget`);
    expect(da("all", [over("-1"), row("needs-attention"), row("needs-attention")])).toBe(`${krDa("1")} over budget · 2 kræver handling`);
    expect(en("all", [over("-1"), row("needs-attention"), row("needs-attention")])).toBe(`${krEn("1")} over budget · 2 need attention`);
  });

  it("adds amounts a float can't, and says the count alone where one isn't known, never a sum short of it", () => {
    expect(projectsSays("all", [over("-0.1"), over("-0.2")])).toMatchObject({ by: "0.3" });
    expect(projectsSays("all", [over("-9007199254740993"), over("-1")])).toMatchObject({ by: "9007199254740994" });
    // Over budget with its budget left not known (it can't be from omnie-core, but a row is never trusted to be whole).
    const unknown = [over("-500"), row("over-budget")];
    expect(projectsSays("all", unknown)).toMatchObject({ by: null });
    expect(da("all", unknown)).toBe("2 over budget");
    expect(en("all", [row("over-budget")])).toBe("1 over budget");
  });

  it("says what needs attention where nothing is over budget", () => {
    expect(da("all", [row("needs-attention"), onTrack()])).toBe("1 kræver handling");
    expect(da("needs-attention", [row("needs-attention"), row("needs-attention")])).toBe("2 kræver handling");
    expect(en("needs-attention", [row("needs-attention"), row("needs-attention")])).toBe("2 need attention");
  });

  it("says every project on track, with the budget left where every one's is known", () => {
    const calm = [onTrack(known("400000")), onTrack(known("200000.25"))];
    expect(da("all", calm)).toBe(`Alle 2 projekter er på sporet, med ${krDa("600000.25")} tilbage af budgettet`);
    expect(en("all", calm)).toBe(`All 2 projects are on track, with ${krEn("600000.25")} of budget left`);
    expect(da("all", [onTrack(known("5"))])).toBe(`Projektet er på sporet, med ${krDa("5")} tilbage af budgettet`);
    expect(da("all", [onTrack(known("5")), onTrack()])).toBe("Alle 2 projekter er på sporet");
    // The På sporet tab holds only those on track: it says how many, not "all".
    expect(da("on-track", seven)).toBe(`1 projekt er på sporet, med ${krDa("10000")} tilbage af budgettet`);
    expect(en("on-track", [onTrack(), onTrack()])).toBe("2 projects are on track");
  });

  it("never says Alle is on track while some projects are missing data", () => {
    const mixed = [onTrack(), onTrack(), row("no-budgetark")];
    expect(da("all", mixed)).toBe("2 projekter er på sporet; 1 mangler data");
    expect(en("all", [onTrack(), row("no-budgetark"), row("economic-not-read")])).toBe("1 project is on track; 2 missing data");
  });

  it("says what is missing, the most common first", () => {
    expect(projectsSays("missing-data", seven)).toEqual({
      kind: "missing",
      reasons: [
        { reason: "no-budgetark", count: 2 },
        { reason: "economic-not-read", count: 1 },
      ],
    });
    expect(da("missing-data", seven)).toBe("Mangler data: 2 uden Budgetark, 1 ikke læst fra e-conomic");
    expect(en("missing-data", seven)).toBe("Missing data: 2 without a Budgetark, 1 not read from e-conomic");
    // Alle with nothing on track and something missing says the same.
    expect(da("all", [row("not-in-economic"), row("closed")])).toBe("Mangler data: 1 ikke i e-conomic");
  });

  it("says the unsigned changes and their sum, in short, or their count where a sum isn't known", () => {
    expect(da("unsigned", [signing(2, "34000.5"), signing(1, "1000")])).toBe(`${krDa("35000.5")} uden underskrift`);
    expect(en("unsigned", [signing(1, "1000")])).toBe(`${krEn("1000")} unsigned`);
    expect(da("unsigned", [signing(2, "34000.5"), signing(1, null)])).toBe("3 uden underskrift");
    expect(en("unsigned", [signing(1, null)])).toBe("1 unsigned");
  });

  it("says nothing where the filter holds nothing, and no more than it can of closed projects", () => {
    expect(projectsSays("over-budget", [onTrack()])).toBeNull();
    expect(projectsSays("all", [])).toBeNull();
    expect(da("all", [row("closed")])).toBe("Ingen over budget");
    expect(en("all", [row("closed")])).toBe("None over budget");
  });
});

describe("a firm with no e-conomic", () => {
  it("is told what its budgets are sold for, once nothing needs anyone", () => {
    const budgets = [row("budget-only", { revenue: known("1000000") }), row("budget-only", { revenue: known("500000") })];
    expect(projectsSays("all", budgets)).toEqual({ kind: "sold", count: 2, amount: "1500000" });
    expect(da("all", budgets)).toBe(`${krDa("1500000")} solgt`);
    expect(en("all", budgets)).toBe(`${krEn("1500000")} sold`);
  });

  it("does not add up a price that isn't known", () => {
    expect(projectsSays("all", [row("budget-only", { revenue: known("1000000") }), row("budget-only")])).toEqual({
      kind: "sold",
      count: 2,
      amount: null,
    });
  });

  it("says over budget before what is sold", () => {
    expect(projectsSays("all", [row("budget-only", { revenue: known("1000000") }), over("-80000")])?.kind).toBe("over");
  });
});
