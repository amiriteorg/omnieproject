import { type MadeSheet, makeWorkbook, platformCompression, serialOf } from "@omnie/workbook";
import { describe, expect, it } from "vitest";
import { asKind, chartFrom, type Plot, plotOf, type Suggested, slicesOf } from "./chart.ts";
import { type Block, Desk } from "./desk.ts";
import { filterable, filterBy } from "./filter.ts";

// Invented lists only.
const spot = (name: string) => {
  const [, letter = "A", row = "1"] = /^([A-Z])(\d+)$/.exec(name) ?? [];
  return { row: Number(row) - 1, column: letter.charCodeAt(0) - 65 };
};
const block = (a: string, b = a): Block => ({
  fromRow: spot(a).row,
  fromColumn: spot(a).column,
  toRow: spot(b).row,
  toColumn: spot(b).column,
});
const list = (
  name: string,
  rows: readonly (readonly (string | number | null)[])[],
  looks: Record<number, "share" | "date"> = {},
): MadeSheet => ({
  name,
  cells: Object.fromEntries(
    rows.flatMap((r, i) =>
      r.flatMap((v, c) => {
        const at = `${String.fromCharCode(65 + c)}${i + 1}`;
        const look = i === 0 ? "head" : looks[c];
        return v === null ? [] : [[at, look ? ([v, look] as const) : ([v] as const)]];
      }),
    ),
  ),
});
const sheets: readonly MadeSheet[] = [
  {
    ...list(
      "Poster",
      [
        ["Post", "Antal", "Kost", "Salg", "DG"],
        ["Stillads", 2, 1000, 1500, 0.33],
        ["Tagpap", 3, 4000, 5000, 0.2],
        ["Render", 1, 500, 700, 0.28],
      ],
      { 4: "share" },
    ),
  },
  list("Måneder", [["Dato", "Omk"], ...Array.from({ length: 14 }, (_, i) => [serialOf(2027, 1, 1) + i * 31, 100 + i] as const)], {
    0: "date",
  }),
  list("På tværs", [
    ["Post", "Jan", "Feb", "Mar", "Apr"],
    ["Løn", 10, 20, 30, 40],
    ["Materialer", 5, 6, 7, 8],
  ]),
  list("Ord", [
    ["Navn", "By"],
    ["Ida", "Prøveby"],
    ["Per", "Testby"],
  ]),
  list("Årene", [
    ["År", "Omsætning"],
    [2024, 100],
    [2025, 120],
    [2026, 90],
  ]),
];
const bytes = await makeWorkbook(sheets, platformCompression);
const open = () => Desk.open(bytes);
const from = (desk: Desk, sheet: number, at: string, chosen = block(at)): Suggested => {
  const made = chartFrom(desk, sheet, spot(at), chosen);
  if (!made) throw new Error("no chart");
  return made;
};
const put = async (desk: Desk, sheet: number, s: Suggested): Promise<void> => {
  await desk.shape({
    kind: "add-chart",
    sheet,
    chart: s.chart,
    at: { row: s.row, column: s.column, down: 0, across: 0 },
    width: s.width,
    height: s.height,
  });
};
const plot = (desk: Desk, sheet: number): Plot => {
  const [chart] = desk.sheets[sheet]?.charts ?? [];
  const p = chart && plotOf(desk, sheet, chart);
  if (!p) throw new Error("nothing drawn");
  return p;
};
const values = (s: Suggested) => s.chart.series.map((x) => x.values);

describe("the chart a list makes", () => {
  it("shows the column one stands in, named by its head, the list's names along it", async () => {
    const s = from(await open(), 0, "D3");
    expect([s.chart.kind, s.chart.title?.formula, values(s), s.chart.series[0]?.labels]).toEqual([
      "column",
      "Poster!$D$1",
      ["Poster!$D$2:$D$4"],
      "Poster!$A$2:$A$4",
    ]);
    expect([s.row, s.column]).toEqual([0, 6]);
  });

  it("from a name, shows the columns that can be read against one axis: no counts beside amounts, no shares", async () => {
    expect(values(from(await open(), 0, "A2"))).toEqual(["Poster!$C$2:$C$4", "Poster!$D$2:$D$4"]);
  });

  it("shows just the cells chosen, whatever they are", async () => {
    const s = from(await open(), 0, "B2", block("B2", "C3"));
    expect([values(s), s.chart.series[0]?.labels]).toEqual([["Poster!$B$2:$B$3", "Poster!$C$2:$C$3"], "Poster!$A$2:$A$3"]);
  });

  it("draws many dates as a line, and years as what stands along it", async () => {
    const desk = await open();
    const dates = from(desk, 1, "B2");
    expect([dates.chart.kind, dates.chart.series[0]?.counted]).toEqual(["line", true]);
    const years = from(desk, 4, "A2");
    expect([years.chart.kind, values(years), years.chart.series[0]?.labels]).toEqual(["column", ["Årene!$B$2:$B$4"], "Årene!$A$2:$A$4"]);
  });

  it("reads months across the heads: a row is a series", async () => {
    const desk = await open();
    const one = from(desk, 2, "C3");
    expect([values(one), one.chart.series[0]?.labels, one.chart.title?.formula]).toEqual([
      ["'På tværs'!$B$3:$E$3"],
      "'På tværs'!$B$1:$E$1",
      "'På tværs'!$A$3",
    ]);
    expect(values(from(desk, 2, "B2", block("B2", "E3")))).toHaveLength(2);
  });

  it("makes none of words alone", async () => {
    expect(chartFrom(await open(), 3, spot("A2"), block("A2"))).toBeNull();
  });
});

describe("what a chart shows", () => {
  it("is what the cells say now, and only the rows in sight", async () => {
    const desk = await open();
    await put(desk, 0, from(desk, 0, "D2"));
    expect([plot(desk, 0).title, plot(desk, 0).labels, plot(desk, 0).series[0]?.values]).toEqual([
      "Salg",
      ["Stillads", "Tagpap", "Render"],
      [1500, 5000, 700],
    ]);
    desk.change([{ sheet: 0, ...spot("D2"), content: { value: 9000 } }]);
    expect(plot(desk, 0).series[0]?.values).toEqual([9000, 5000, 700]);
    const f = filterable(desk, 0, spot("A2"));
    if (!f) throw new Error("no list");
    filterBy(desk, f, new Set(["Tagpap", "Render"]));
    expect([plot(desk, 0).labels, plot(desk, 0).series[0]?.values]).toEqual([
      ["Tagpap", "Render"],
      [5000, 700],
    ]);
  });

  it("is kept in the browser and in the saved file, and undone in one step", async () => {
    const desk = await open();
    await put(desk, 0, from(desk, 0, "D2"));
    const again = await Desk.open(bytes, desk.kept());
    const saved = await Desk.open(await desk.save());
    expect([plot(again, 0).title, plot(saved, 0).title]).toEqual(["Salg", "Salg"]);
    desk.undo();
    expect(desk.sheets[0]?.charts).toEqual([]);
  });

  it("is nothing where its cells are gone", async () => {
    const desk = await open();
    await put(desk, 0, from(desk, 0, "D2"));
    await desk.shape({ kind: "remove", sheet: 0, axis: "column", at: 3, count: 1 });
    const [chart] = desk.sheets[0]?.charts ?? [];
    expect(chart && plotOf(desk, 0, chart)).toBeNull();
  });

  it("puts the smallest parts of a circle together, and says how many", () => {
    const p: Plot = {
      title: "",
      labels: ["a", "b", "c", "d", "e", "f", "g", "h"],
      series: [
        {
          name: "",
          kind: "doughnut",
          stack: "none",
          second: false,
          color: ["#000000", "#ffffff"],
          values: [1, 20, 30, 10, 15, -4, 5, 4],
          says: [],
          across: null,
          percent: false,
        },
      ],
    };
    const slices = slicesOf(p, (n) => `${n} andre`, String);
    expect(slices.map((s) => [s.label, s.value])).toEqual([
      ["c", 30],
      ["b", 20],
      ["e", 15],
      ["d", 10],
      ["g", 5],
      ["2 andre", 5],
    ]);
    expect(slices.reduce((sum, s) => sum + s.share, 0)).toBeCloseTo(1);
  });

  it("is stacked only where bars or areas are", async () => {
    const { chart } = from(await open(), 0, "A2");
    expect([asKind(chart, "column", "stacked").stack, asKind(chart, "line", "stacked").stack]).toEqual(["stacked", "none"]);
  });
});
