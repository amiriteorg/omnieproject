import { describe, expect, it } from "vitest";
import { type Chart, chartXml, type MadeChart, readChart, remade } from "./chart.ts";
import { WorkbookFile } from "./file.ts";
import { makeWorkbook } from "./make.ts";
import { Package } from "./package.ts";
import type { Shape } from "./shape.ts";
import { platformCompression } from "./streams.ts";

// Invented numbers only.
const bytes = await makeWorkbook(
  [
    {
      name: "Måneder & år",
      cells: {
        A1: ["Måned"],
        B1: ["Omkostninger"],
        C1: ["Faktureret"],
        A2: ["Jan"],
        B2: [10],
        C2: [12],
        A3: ["Feb"],
        B3: [20],
        C3: [18],
      },
    },
    { name: "Ark2", cells: { A1: ["Tom"] } },
  ],
  platformCompression,
);
const said = (formula: string) => ({ text: null, formula });
const S = "'Måneder & år'!";
const made: MadeChart = {
  kind: "column",
  stack: "none",
  title: { text: "Omkostninger & <salg>", formula: null },
  series: (["B", "C"] as const).map((c, i) => ({
    name: said(`${S}$${c}$1`),
    labels: `${S}$A$2:$A$3`,
    counted: false,
    values: `${S}$${c}$2:$${c}$3`,
    color: ["#3b68d4", "#f47230"][i] ?? "",
  })),
};
const spot = { at: { row: 0, column: 4, down: 5, across: 10 }, width: 480, height: 288 };
const open = () => WorkbookFile.open(bytes, platformCompression);
const add: Shape = { kind: "add-chart", sheet: 0, chart: made, ...spot };
/** Done, saved and opened again: what the file itself says. */
const after = async (file: WorkbookFile, ...ops: readonly Shape[]) => {
  let now = file;
  for (const op of ops) now = (await now.shaped(op)).file;
  const saved = await now.save();
  const pack = Package.open(saved, platformCompression);
  return { file: await WorkbookFile.open(saved, platformCompression), names: pack.names(), part: (n: string) => pack.text(n) };
};
const only = (file: WorkbookFile, sheet = 0): Chart => {
  const [c] = file.sheets[sheet]?.charts ?? [];
  if (!c) throw new Error("no chart");
  return c;
};

describe("a chart put on a sheet", () => {
  it("is in the file as Excel has one, and is read back the same", async () => {
    const { file, part } = await after(await open(), add);
    const c = only(file);
    expect([c.drawn, c.own, c.from, c.size, c.to]).toEqual([true, true, spot.at, { width: 480, height: 288 }, null]);
    expect(remade(c)).toEqual(made);
    expect(await part("[Content_Types].xml")).toMatch(/PartName="\/xl\/charts\/chart1\.xml" ContentType="[^"]*drawingml\.chart\+xml"/);
    expect(await part("xl/worksheets/sheet1.xml")).toMatch(/<\/sheetData>.*<drawing [^>]*r:id="rId1"\/>.*<\/worksheet>$/s);
    expect(file.sheets[1]?.charts).toEqual([]);
  });

  it("goes with its cells when a row is put in, and with its sheet's name", async () => {
    const { file } = await after(
      await open(),
      add,
      { kind: "insert", sheet: 0, axis: "row", at: 0, count: 2 },
      { kind: "rename-sheet", sheet: 0, name: "Tal" },
    );
    const c = only(file);
    expect([c.from.row, c.series[1]?.name.formula, c.series[1]?.values, c.own]).toEqual([2, "Tal!$C$3", "Tal!$C$4:$C$5", true]);
  });

  it("is moved, made another size, another kind, and taken off with all that is its own", async () => {
    const { file, names } = await after(
      await open(),
      add,
      add,
      { kind: "place-chart", sheet: 0, nth: 0, at: { row: 7, column: 1, down: 0, across: 3 }, width: 300, height: 200 },
      { kind: "set-chart", sheet: 0, nth: 0, chart: { ...made, kind: "line" } },
      { kind: "remove-chart", sheet: 0, nth: 1 },
    );
    expect(file.sheets[0]?.charts).toHaveLength(1);
    const c = only(file);
    expect([c.from, c.size, c.series[0]?.kind]).toEqual([{ row: 7, column: 1, down: 0, across: 3 }, { width: 300, height: 200 }, "line"]);
    expect(names.filter((n) => /charts\//.test(n))).toEqual(["xl/charts/chart1.xml"]);
  });

  it("has a copy of its own on a copied sheet", async () => {
    const { file } = await after(await open(), add, { kind: "copy-sheet", sheet: 0, name: "Kopi" });
    expect([only(file, 0).series[0]?.values, only(file, 1).series[0]?.values]).toEqual([`${S}$B$2:$B$3`, "Kopi!$B$2:$B$3"]);
  });
});

describe("a chart as it is written", () => {
  it.each(["column", "bar", "line", "area", "pie", "doughnut", "scatter"] as const)("a %s comes back as Omnie's own", (kind) => {
    const stacks = kind === "column" || kind === "bar" || kind === "area" ? (["none", "stacked", "full"] as const) : (["none"] as const);
    for (const stack of stacks)
      for (const title of [null, made.title, said(`${S}$A$1`)]) {
        const chart = { ...made, kind, stack, title };
        const read = readChart(chartXml(chart));
        expect([remade(read), read.own, read.drawn]).toEqual([chart, true, true]);
      }
  });
});

describe("a chart from another program", () => {
  const ser = (n: number, more: string) =>
    `<c:ser><c:idx val="${n}"/><c:order val="${n}"/>${more}<c:cat><c:strRef><c:f>Ark1!$B$1:$D$1</c:f><c:strCache><c:ptCount val="3"/></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>Ark1!$B$${n}:$D$${n}</c:f></c:numRef></c:val></c:ser>`;
  const chart = (plot: string, more = "") =>
    `<c:chartSpace><c:chart>${more}<c:plotArea><c:layout/>${plot}</c:plotArea><c:plotVisOnly val="0"/></c:chart></c:chartSpace>`;
  const axis = (id: number, side: string) => `<c:valAx><c:axId val="${id}"/><c:crossAx val="1"/><c:crosses val="${side}"/></c:valAx>`;

  it("has two kinds in one, one of them read on the right, and the file's own colours", () => {
    const red =
      '<c:tx><c:strRef><c:f>Ark1!$A$2</c:f></c:strRef></c:tx><c:spPr><a:solidFill><a:srgbClr val="C00000"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr>';
    const accent =
      '<c:tx><c:v>Løbende</c:v></c:tx><c:spPr><a:ln w="1"><a:solidFill><a:schemeClr val="accent2"/></a:solidFill></a:ln></c:spPr>';
    const read = readChart(
      chart(
        `<c:barChart><c:barDir val="bar"/><c:grouping val="percentStacked"/>${ser(2, red)}<c:axId val="1"/><c:axId val="2"/></c:barChart>` +
          `<c:lineChart><c:grouping val="standard"/>${ser(3, accent)}<c:axId val="3"/><c:axId val="4"/></c:lineChart>` +
          axis(2, "autoZero") +
          axis(4, "max"),
      ),
    );
    expect(read.series.map((s) => [s.kind, s.stack, s.name.formula ?? s.name.text, s.color, s.second])).toEqual([
      ["bar", "full", "Ark1!$A$2", "#c00000", false],
      ["line", "none", "Løbende", 1, true],
    ]);
    expect([read.own, read.drawn, read.seenOnly, read.title]).toEqual([false, true, false, null]);
  });

  it("is titled by its one series, unless the file says it has no title", () => {
    const one = `<c:pieChart>${ser(2, "")}</c:pieChart>`;
    const words = "<c:title><c:tx><c:rich><a:p><a:r><a:t>Hvor </a:t></a:r><a:r><a:t>pengene er</a:t></a:r></a:p></c:rich></c:tx></c:title>";
    expect(readChart(chart(one)).title).toBe("series");
    expect(readChart(chart(one, '<c:autoTitleDeleted val="1"/>')).title).toBeNull();
    expect(readChart(chart(one, words)).title).toEqual({ text: "Hvor pengene er", formula: null });
  });

  it("is said to be of a kind Omnie doesn't draw", () => {
    expect(readChart(chart(`<c:radarChart>${ser(2, "")}</c:radarChart>`)).drawn).toBe(false);
  });
});
