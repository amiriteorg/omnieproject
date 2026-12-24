import { parseDecimal } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import { company, portfolio } from "./demo/portfolio.ts";
import { costEnds, forecast } from "./forecast.ts";
import type { Commitment, CostGroup, Plan, ProjectRow } from "./ipc.ts";
import { margins, portfolioNow } from "./key-figures.ts";
import { gathered, moneyFlow, perHundred } from "./money-flow.ts";

const NOW = new Date("2026-12-15T10:00:00+01:00");
const list = portfolio(company(NOW), new Map(), NOW);
const d = parseDecimal;
const sum = (values: Iterable<ReturnType<typeof d>>) => [...values].reduce((a, b) => a.plus(b), d("0"));

const amount = (a: string) => ({ state: "amount" as const, amount: a });
const base = list.projects.find((p) => p.plan) as ProjectRow & { plan: Plan };
/** A project sold for `revenue`, with a group of one line for each [label, budget, spent]. */
const job = (
  number: string,
  revenue: string,
  groups: readonly (readonly [string | null, string, string, CostGroup["kind"]?])[],
): ProjectRow => {
  const line = groups[0] && base.plan.finances.groups[0]?.lines[0];
  if (!line) throw new Error("the demo has a line");
  const total = (at: 1 | 2) => amount(sum(groups.map((g) => d(g[at]))).toFixed());
  const figures = (b: string, s: string) => ({ ...line.figures, budget: amount(b), toDate: amount(s) });
  return {
    ...base,
    key: number,
    number,
    name: `Job ${number}`,
    commitments: [],
    costToDate: { state: "missing", reason: "not-paired" } as unknown as ProjectRow["costToDate"],
    plan: {
      ...base.plan,
      revenue,
      costBudgetProject: total(1).amount,
      finances: {
        ...base.plan.finances,
        groups: groups.map(([label, b, s, kind = "sheet"]) => ({
          kind,
          label,
          lines: [{ ...line, number: null, name: label ?? kind, figures: figures(b, s) }],
          total: figures(b, s),
        })),
        total: { ...base.plan.finances.total, budget: total(1), toDate: total(2) },
      },
    },
  };
};
const flowOf = (projects: readonly ProjectRow[]) => moneyFlow(projects, margins(projects));

describe("costEnds", () => {
  it("adds up to the forecast's cost, project by project, with what is on no line apart", () => {
    let seen = 0;
    for (const p of list.projects) {
      const f = forecast(p.plan, p.costToDate, p.commitments);
      const ends = costEnds(p.plan, p.costToDate, p.commitments);
      if (f.cost.state !== "known") {
        expect(ends).toBeNull();
        continue;
      }
      seen += 1;
      expect(sum([...(ends?.groups ?? []), ends?.unplaced ?? "0"].map(d)).toFixed()).toBe(d(f.cost.amount).toFixed());
    }
    expect(seen).toBeGreaterThan(5);
  });

  it("counts an order on its line, and one without a line apart", () => {
    const p = job("1", "1000", [
      ["Glas", "300", "250"],
      ["Stål", "200", "0"],
    ]);
    const order = (amountOf: string, line: Commitment["line"]) => ({ ...({} as Commitment), id: amountOf, amount: amountOf, line });
    const on = costEnds(p.plan, undefined, [order("100", { number: null, name: "Glas" })]);
    expect(on).toEqual({ groups: ["350", "200"], unplaced: "0" });
    // On a line the sheet no longer has: on top, in full.
    const gone = costEnds(p.plan, undefined, [order("100", { number: null, name: "Tag" })]);
    expect(gone).toEqual({ groups: ["300", "200"], unplaced: "100" });
  });

  it("isn't known while the orders aren't", () => {
    expect(costEnds(base.plan, undefined, { unknown: "commitments-unread" } as never)).toBeNull();
    expect(costEnds(null)).toBeNull();
  });
});

describe("moneyFlow", () => {
  const m = margins(list.projects);
  const flow = moneyFlow(list.projects, m);

  it("is the page's own figures: the same projects, sale and expected DB", () => {
    const now = portfolioNow(list.projects, m);
    expect(flow.leftOut).toEqual([]);
    expect(flow.projects).toHaveLength(m.rows.length);
    expect(flow.sold.toFixed()).toBe(now.revenue.toFixed());
    expect(flow.db.toFixed()).toBe(now.expected.toFixed());
  });

  it("loses nothing: each project's costs and DB are its sale, and each kind's are its projects'", () => {
    for (const p of flow.projects) expect(sum(p.costs.values()).plus(p.db).toFixed()).toBe(p.sold.toFixed());
    for (const k of flow.kinds) expect(sum(flow.projects.map((p) => p.costs.get(k.key) ?? d("0"))).toFixed()).toBe(k.amount.toFixed());
    expect(sum(flow.kinds.map((k) => k.amount)).toFixed()).toBe(flow.cost.toFixed());
  });

  it("puts the largest first, and what isn't a kind of work last", () => {
    const got = flowOf([
      job("1", "1000", [
        [null, "300", "0", "other"],
        ["Tag", "100", "0"],
        ["Glas", "200", "0"],
      ]),
      job("2", "2000", [["GLAS ", "900", "0"]]),
    ]);
    expect(got.projects.map((p) => p.number)).toEqual(["2", "1"]);
    // One word, however each sheet writes it.
    expect(got.kinds.map((k) => [k.label, k.of, k.amount.toFixed()])).toEqual([
      ["Glas", "sheet", "1100"],
      ["Tag", "sheet", "100"],
      [null, "other", "300"],
    ]);
  });

  it("keeps a loss the project's own: below 0, and never off another's DB", () => {
    const got = flowOf([job("1", "1000", [["Glas", "1200", "0"]]), job("2", "1000", [["Glas", "700", "0"]])]);
    expect(got.projects.map((p) => p.db.toFixed()).sort()).toEqual(["-200", "300"]);
    expect(got.db.toFixed()).toBe("100");
  });

  it("leaves out a project with a kind below 0, and says which", () => {
    const got = flowOf([
      job("1", "1000", [
        ["Glas", "500", "0"],
        ["Rabat", "-100", "-100"],
      ]),
      job("2", "1000", [["Glas", "700", "0"]]),
    ]);
    expect(got.leftOut).toEqual(["1"]);
    expect(got.projects.map((p) => p.number)).toEqual(["2"]);
  });
});

describe("gathered", () => {
  const many = flowOf(
    Array.from({ length: 12 }, (_, i) =>
      job(
        String(i + 1),
        String(1000 + i),
        Array.from({ length: 9 }, (_, k) => [`Slags ${k}`, String(10 * (k + 1)), "0"] as const),
      ),
    ),
  );
  const few = gathered(many, 8, 6);

  it("takes the smallest together, and the sums stay as they were", () => {
    expect(few.projects).toHaveLength(8);
    expect(few.kinds).toHaveLength(6);
    expect(few.projects.at(-1)?.count).toBe(5);
    expect(few.kinds.at(-1)?.of).toBe("rest");
    for (const f of [few]) {
      expect(sum(f.projects.map((p) => p.sold)).toFixed()).toBe(many.sold.toFixed());
      expect(sum(f.projects.map((p) => p.db)).toFixed()).toBe(many.db.toFixed());
      expect(sum(f.kinds.map((k) => k.amount)).toFixed()).toBe(many.cost.toFixed());
      for (const p of f.projects) expect(sum(p.costs.values()).toFixed()).toBe(p.cost.toFixed());
    }
  });

  it("leaves what has room as it is", () => {
    expect(gathered(many, 12, 9)).toBe(many);
  });
});

describe("perHundred", () => {
  it("says whole kroner, and small ones to one decimal", () => {
    expect(perHundred(d("171"), d("1000"))?.toFixed()).toBe("17");
    expect(perHundred(d("9.44"), d("1000"))?.toFixed()).toBe("0.9");
    expect(perHundred(d("-45"), d("1000"))?.toFixed()).toBe("-4.5");
    expect(perHundred(d("1"), d("0"))).toBeNull();
  });
});
