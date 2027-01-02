import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { adjustRow } from "./adjust.ts";
import { readPlacing } from "./cost-types.ts";
import { company, economicProject, portfolio } from "./demo/portfolio.ts";
import { kalkyleTable } from "./export.ts";
import type { BudgetEdit, CostLine, ProjectRow, SheetValue } from "./ipc.ts";
import { type Cells, type Kalkyle, kalkyle, LABOUR, ownFinances, placeTypes, revisedBy, STEPS, share, soldLead } from "./kalkyle.ts";
import { soldOffer } from "./sold.ts";
import { scaled } from "./sort.ts";

// The demo's invented company, and invented lines.
const NOW = new Date("2026-12-18T10:00:00+01:00");
const rows = portfolio(company(NOW), new Map(), NOW).projects;
const rowOf = (number: string): ProjectRow => {
  const row = rows.find((r) => r.number === number);
  if (!row) throw new Error(number);
  return row;
};
const made = (k: Kalkyle | null): Kalkyle => {
  if (!k) throw new Error("no kalkyle");
  return k;
};
const units = (v: SheetValue) => (v.state === "amount" ? (scaled(v.amount) ?? 0n) : 0n);
const cells = (c: Cells) => STEPS.map((s) => (c[s].state === "amount" ? (c[s] as { amount: string }).amount : c[s].state));
const amount = (a: string): SheetValue => ({ state: "amount", amount: a });
const lineNamed = (k: Kalkyle, name: string) => k.groups.flatMap((g) => g.lines).find((l) => l.source.name === name);

describe("a project's Kalkyle", () => {
  it("has the sheet's columns, and every project's adds up line by line, column by column", () => {
    for (const row of rows.filter((r) => r.plan)) {
      for (const booked of [null, row.economic ? economicProject(row, "2026-12-18", NOW) : null]) {
        const k = made(kalkyle({ row, booked }));
        for (const s of STEPS) {
          const lines = k.groups.flatMap((g) => g.lines).reduce((a, l) => a + units(l.cells[s]), 0n);
          const beside = s === "actual" ? (scaled(k.unplaced?.amount ?? "0") ?? 0n) : 0n;
          expect([row.number, s, lines + beside]).toEqual([row.number, s, units(k.cost[s])]);
          expect(units(k.db[s])).toBe(units(k.revenue[s]) - units(k.cost[s]));
        }
        // Projektkalkyle and the correction come to the revised one, everywhere.
        for (const c of [k.cost, k.revenue, ...k.groups.flatMap((g) => g.lines.map((l) => l.cells))]) {
          expect(units(c.project) + units(c.correction)).toBe(units(c.revised));
        }
        // Its totals are the page's key figures.
        expect(k.cost.revised).toEqual(amount(row.costBudget.state === "known" ? row.costBudget.amount : ""));
        expect(k.cost.actual).toEqual(amount(row.costToDate.state === "known" ? row.costToDate.amount : ""));
      }
    }
  });

  it("leads from the sale to the budget exactly, and only where the sheet has both", () => {
    // 036: sold at 1.840.000 for 1.520.000; the budget has a change order of 44.000 and costs 20.000 less.
    expect(soldLead(rowOf("036"))).toEqual({ start: "320000", changes: "44000", planned: "20000" });
    for (const row of rows.filter((r) => r.plan)) {
      const lead = soldLead(row);
      if (!lead || row.plan?.revenue == null || row.plan.costBudgetProject == null) continue;
      const sum = [lead.start, lead.changes, lead.planned].reduce((n, a) => n + (scaled(a) ?? 0n), 0n);
      expect(sum).toBe((scaled(row.plan.revenue) ?? 0n) - (scaled(row.plan.costBudgetProject) ?? 0n));
    }
    const row = rowOf("036");
    const plan = row.plan;
    if (!plan) throw new Error("no plan");
    expect(soldLead({ ...row, plan: null })).toBeNull();
    // A price that can't be read is never taken for nothing.
    const income = (plan.finances.income ?? []).map((l, i) =>
      i === 0 ? { ...l, steps: { ...l.steps, sold: { state: "error" } as const } } : l,
    );
    expect(soldLead({ ...row, plan: { ...plan, finances: { ...plan.finances, income } } })).toBeNull();
  });

  it("gives 036 as its Budgetark has it", () => {
    const k = made(kalkyle({ row: rowOf("036") }));
    expect(cells(k.cost).slice(0, 4)).toEqual(["1520000", "1500000", "20000", "1520000"]);
    expect(cells(lineNamed(k, "Glas")?.cells as Cells).slice(0, 4)).toEqual(["203160", "188160", "14000", "202160"]);
    expect([k.soldFrom, k.dg.sold, k.dg.project, k.dg.revised]).toEqual(["sheet", "17.4", "20.4", "19.3"]);
    // The unsigned change order is listed, and counted in nothing.
    expect(k.income.map((l) => l.signed)).toEqual([true, true, false]);
    expect(cells(k.revenue).slice(1, 4)).toEqual(["1884000", "0", "1884000"]);
  });

  it("puts e-conomic's cost types on the lines of their number, wages on the line for labour, and says what is on none", () => {
    const row = rowOf("036");
    const k = made(kalkyle({ row, booked: economicProject(row, "2026-12-18", NOW) }));
    expect([k.actualFrom, k.byType]).toEqual(["economic", true]);
    expect(lineNamed(k, "Montage altaner (Timeløn)")?.placed.map((t) => t.number)).toEqual(["1030"]);
    expect(lineNamed(k, "Glas")?.placed).toEqual([]);
    expect(k.unplaced?.types.map((t) => t.number)).toEqual(["1090"]);
    const moved = made(kalkyle({ row, booked: economicProject(row, "2026-12-18", NOW), placing: new Map([["1090", "8"]]) }));
    expect(moved.unplaced).toBeNull();
    expect(moved.cost.actual).toEqual(k.cost.actual);
  });

  it("shows the sheet's own Til dato where asked, or where e-conomic has none of the project", () => {
    const sheet = made(kalkyle({ row: rowOf("036"), actual: "sheet" }));
    expect([sheet.actualFrom, sheet.unplaced]).toEqual(["sheet", null]);
    expect(sheet.cost.actual).toEqual(rowOf("036").plan?.finances.total.toDate);
    expect(made(kalkyle({ row: rowOf("044") })).actualFrom).toBe("sheet");
  });

  it("takes an edit made in Omnie into the correction", () => {
    const edit: BudgetEdit = {
      project: "036",
      projectName: "Strandvejen 12",
      file: "",
      line: { number: "14", name: "Glas" },
      amount: "210000",
      note: "",
      sheet: "202160",
      at: "2026-12-18T09:00:00Z",
    };
    const k = made(kalkyle({ row: adjustRow(rowOf("036"), [edit]) }));
    expect(cells(lineNamed(k, "Glas")?.cells as Cells).slice(1, 4)).toEqual(["188160", "21840", "210000"]);
    expect(cells(k.cost).slice(1, 4)).toEqual(["1500000", "27840", "1527840"]);
  });

  it("falls back to what the project was sold on where Budget SALG is empty", () => {
    const row = rowOf("048");
    expect(made(kalkyle({ row })).soldFrom).toBeNull();
    const sold = { from: "calculation", revenue: amount("2540000"), cost: amount("2000000"), lines: new Map([["14", "300000"]]) } as const;
    const k = made(kalkyle({ row, sold }));
    expect([k.soldFrom, k.dg.sold]).toEqual(["calculation", "21.3"]);
    expect(lineNamed(k, "Glas")?.cells.sold).toEqual(amount("300000"));
    expect(lineNamed(k, "Stål")?.cells.sold).toEqual({ state: "blank" });
    // The sheet's own column stands where it has anything.
    expect(made(kalkyle({ row: rowOf("036"), sold })).soldFrom).toBe("sheet");
    expect(soldOffer(rowOf("036"))?.cost).toEqual(amount("1520000"));
    expect(soldOffer(row)).toBeNull();
  });

  it("makes no correction out of a Plan from before the columns were sent", () => {
    const row = rowOf("036");
    if (!row.plan) throw new Error();
    const { totalSteps: _, income: __, ...finances } = row.plan.finances;
    const groups = finances.groups.map((g) => ({ ...g, lines: g.lines.map(({ steps: ___, ...l }) => l) }));
    const k = made(kalkyle({ row: { ...row, plan: { ...row.plan, finances: { ...finances, groups } } } }));
    expect(lineNamed(k, "Glas")?.cells.correction).toEqual({ state: "blank" });
    expect(cells(k.cost).slice(1, 4)).toEqual(["1500000", "20000", "1520000"]);
    expect(k.revenue.revised).toEqual(amount("1884000"));
    // Nor a figure out of one without its revenue and budget in Budget PROJEKT.
    const { revenue: _r, costBudgetProject: _c, ...older } = row.plan;
    const bare = made(kalkyle({ row: { ...row, plan: { ...older, finances: { ...finances, groups } } as unknown as typeof row.plan } }));
    expect([bare.revenue.project.state, bare.cost.project.state, bare.cost.correction.state]).toEqual(["blank", "blank", "blank"]);
  });

  it("leaves a sum unknown where a line in it can't be read, never 0", () => {
    const row = rowOf("036");
    if (!row.plan) throw new Error();
    const f = row.plan.finances;
    const broken = (l: CostLine): CostLine => (l.name === "Glas" ? { ...l, steps: { ...l.steps, sold: { state: "error" } } } : l);
    const groups = f.groups.map((g) => ({ ...g, lines: g.lines.map(broken) }));
    const totalSteps = { ...f.totalSteps, sold: { state: "error" } as const };
    const k = made(kalkyle({ row: { ...row, plan: { ...row.plan, finances: { ...f, groups, totalSteps } } } }));
    expect([k.groups[0]?.cells.sold.state, k.cost.sold.state, k.db.sold.state, k.dg.sold]).toEqual(["error", "error", "error", null]);
  });

  it("sets out a project budgeted in Omnie alone, and none without a budget", () => {
    const row = rowOf("52");
    expect(kalkyle({ row })).toBeNull();
    const own = {
      original: { revenue: "240000", lines: [{ number: "2", name: "Stål", cost: "90000" }] },
      current: {
        revenue: "250000",
        lines: [
          { number: "2", name: "Stål", cost: "95000" },
          { number: "5", name: "VVS", cost: "4000" },
        ],
      },
    };
    const k = made(
      kalkyle({ row, own, booked: { lines: [{ number: "2", name: "Stål", amount: "100" }], total: "150", netInvoiced: null } }),
    );
    expect(cells(k.cost)).toEqual(["blank", "90000", "9000", "99000", "150"]);
    expect(cells(k.revenue).slice(1, 4)).toEqual(["240000", "10000", "250000"]);
    expect(k.unplaced?.amount).toBe("50");
  });
});

describe("where a cost type goes", () => {
  const line = (number: string | null, name: string, labour = false): CostLine => ({
    number,
    name,
    labour,
    figures: { budget: amount("1"), toDate: amount("0"), left: amount("1") },
  });
  const type = (number: string | null, name: string | null) => ({ number, name, amount: "10" });

  it("by its number, then wages to the one line for labour, and never to one of two", () => {
    const lines = [line("2", "Stål"), line(null, "Montage", true)];
    const [steel, wages, columns, none] = [type("02", "Stål"), type("1030", "Timeløn"), type("9", "Kolonner"), type(null, null)];
    const at = placeTypes(lines, [steel, wages, columns, none]);
    expect([steel, wages, columns, none].map((t) => at.get(t))).toEqual([0, 1, undefined, undefined]);
    expect(placeTypes([...lines, line(null, "Smed", true)], [wages]).size).toBe(0);
  });

  it("are counted on the wages of a job budgeted in Omnie, where its calculation took them from the firm's Budgetarks", () => {
    const step = {
      revenue: "900000",
      lines: [
        { number: "2", name: "Stål", cost: "100000" },
        { number: "L1", name: "Montage (Timeløn)", cost: "50000" },
      ],
    };
    const own = ownFinances({ original: step, current: step }).groups.flatMap((g) => g.lines);
    const wages = { number: "30", name: "Løn, montage", amount: "1000" };
    expect(placeTypes(own, [wages]).get(wages)).toBe(1);
  });

  it("where the person put it, while there is such a line", () => {
    const lines = [line("2", "Stål"), line("14", "Glas"), line(null, "Montage", true)];
    const t = type("2", "Stål");
    expect(placeTypes(lines, [t], new Map([["2", "14"]])).get(t)).toBe(1);
    expect(placeTypes(lines, [t], new Map([["2", LABOUR]])).get(t)).toBe(2);
    expect(placeTypes(lines, [t], new Map([["2", "99"]])).get(t)).toBe(0);
  });

  it("is remembered as pairs of numbers, and nothing else is read back", () => {
    expect([...readPlacing("1030>labour,1090>8,<b>>x,9")]).toEqual([
      ["1030", "labour"],
      ["1090", "8"],
    ]);
  });
});

describe("a cell typed over", () => {
  it("is the revised budget: the amount, or the project's with the correction", () => {
    expect(revisedBy("revised", "500", amount("400"))).toBe("500");
    expect(revisedBy("correction", "-150.5", amount("400"))).toBe("249.5");
    expect(revisedBy("correction", "25", { state: "blank" })).toBe("25");
    expect(revisedBy("correction", "-401", amount("400"))).toBeNull();
    expect(revisedBy("correction", "1", { state: "error" })).toBeNull();
  });

  it("measures what is realised in whole percent of the revised budget", () => {
    const of = (actual: SheetValue, revised: SheetValue) =>
      share({ sold: revised, project: revised, correction: revised, revised, actual });
    expect([of(amount("118"), amount("100")), of({ state: "blank" }, amount("3")), of(amount("1"), amount("0"))]).toEqual([118, 0, null]);
  });
});

describe("a Kalkyle as a spreadsheet", () => {
  const t = desktopUi("da");
  const exported = (row: ProjectRow, own = false) => {
    const k = made(kalkyle({ row, booked: row.economic ? economicProject(row, "2026-12-18", NOW) : null }));
    return { k, table: kalkyleTable(t, k, own) };
  };

  it("has the five columns in order, every line, and the page's own totals", () => {
    const { k, table } = exported(rowOf("036"));
    expect(table.header).toEqual([
      "Nr.",
      "Post",
      "Salgskalkyle",
      "Projektkalkyle",
      "Korrektion",
      "Revideret projektkalkyle",
      "Realiseret",
      "Rest",
      "Note",
    ]);
    const row = (name: string) => table.rows.find((r) => r.cells[1]?.kind === "text" && r.cells[1].text === name)?.cells;
    expect(row("Omkostninger i alt")?.slice(2, 6)).toEqual(
      ["1520000", "1500000", "20000", "1520000"].map((a) => ({ kind: "amount", amount: a })),
    );
    expect(row("Glas")?.slice(2, 6)).toEqual(["203160", "188160", "14000", "202160"].map((a) => ({ kind: "amount", amount: a })));
    expect(row("DG")?.slice(2, 6)).toEqual([
      { kind: "percent", percent: "17.4" },
      { kind: "percent", percent: "20.4" },
      null,
      { kind: "percent", percent: "19.3" },
    ]);
    // What is on no line is said, with the cost types it is; and the change order not signed says it isn't counted.
    expect(row("Ikke på en linje")?.[6]).toEqual({ kind: "amount", amount: k.unplaced?.amount });
    expect(table.rows.filter((r) => r.cells[8]?.kind === "text" && r.cells[8].text === t.kalkyle.unsigned)).toHaveLength(1);
    expect(table.rows.every((r) => r.cells.length === table.header.length)).toBe(true);
    expect(table.notes).toEqual([
      "Salgskalkyle: Excel",
      "Projektkalkyle: Excel",
      "Revideret projektkalkyle: Excel",
      "Realiseret: e-conomic",
    ]);
  });

  it("says a figure that can't be read, never 0", () => {
    const row = rowOf("036");
    const plan = row.plan as NonNullable<ProjectRow["plan"]>;
    const [first, ...rest] = plan.finances.groups;
    const [line, ...lines] = first?.lines ?? [];
    if (!first || !line) throw new Error("no line");
    const broken = { ...line, figures: { ...line.figures, budget: { state: "error" } as const } };
    const finances = { ...plan.finances, groups: [{ ...first, lines: [broken, ...lines] }, ...rest] };
    const { table } = exported({ ...row, plan: { ...plan, finances } });
    const cells = table.rows.find((r) => r.cells[1]?.kind === "text" && r.cells[1].text === line.name)?.cells;
    expect([cells?.[5], cells?.[8]]).toEqual([null, { kind: "text", text: t.finances.error }]);
  });
});
