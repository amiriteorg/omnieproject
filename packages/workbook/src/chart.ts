import { type Relation, relations, type Texts } from "./parts.ts";
import { attribute, element, elementPattern, elements, escaped, isOn, numberAttribute, textIn, unescaped } from "./xml.ts";

// A sheet's charts: read out of the file as what they show and where they stand, and new ones written as Excel writes them.
// A chart holds no numbers of its own here, only the cells it reads: what is drawn is what the cells say now.

export type ChartKind = "column" | "bar" | "line" | "area" | "pie" | "doughnut" | "scatter";
/** How several series stand: beside each other, on top of each other, or as shares of the whole. */
export type Stack = "none" | "stacked" | "full";

/** Words that stand in the chart itself, or the cells they are read from. */
export interface Said {
  readonly text: string | null;
  readonly formula: string | null;
}
export interface ChartSeries {
  readonly kind: ChartKind;
  readonly stack: Stack;
  readonly name: Said;
  /** The cells its labels are read from (a scatter's own x); null where it has none. */
  readonly labels: string | null;
  /** The labels are numbers or dates. */
  readonly counted: boolean;
  readonly values: string;
  /** "#rrggbb", or the theme's accent by its number from 0; null where the file leaves it to the program. */
  readonly color: string | number | null;
  /** It is read on an axis of its own, on the right. */
  readonly second: boolean;
}
/** Where it stands: from a cell and so many pixels into it, and its size, or the cell it reaches to. */
export interface ChartPlace {
  readonly row: number;
  readonly column: number;
  readonly down: number;
  readonly across: number;
}
export interface Chart {
  /** What the file calls it. */
  readonly called: string;
  /** Its words on top; "series": the one series' name, as Excel puts it there by itself. */
  readonly title: Said | "series" | null;
  readonly series: readonly ChartSeries[];
  readonly from: ChartPlace;
  readonly to: ChartPlace | null;
  readonly size: { readonly width: number; readonly height: number } | null;
  /** What hidden rows and columns hold is left out. */
  readonly seenOnly: boolean;
  /** Of a kind Omnie draws. */
  readonly drawn: boolean;
  /** Just as Omnie writes one: it can be written anew as another kind, and nothing of anybody's is lost. */
  readonly own: boolean;
}
/** A chart to write. All its series are of one kind. */
export interface MadeChart {
  readonly kind: ChartKind;
  readonly stack: Stack;
  readonly title: Said | null;
  readonly series: readonly {
    readonly name: Said;
    readonly labels: string | null;
    readonly counted: boolean;
    readonly values: string;
    readonly color: string;
  }[];
}

/** Excel's measure of a drawing, in a pixel. */
const EMU = 9525;
const KINDS: Readonly<Record<string, ChartKind>> = {
  barChart: "column",
  bar3DChart: "column",
  lineChart: "line",
  line3DChart: "line",
  areaChart: "area",
  area3DChart: "area",
  pieChart: "pie",
  pie3DChart: "pie",
  doughnutChart: "doughnut",
  scatterChart: "scatter",
};
const OTHERS = /<(?:\w+:)?(?:radar|bubble|stock|surface|surface3D|ofPie)Chart[\s>]/;
export const ANCHOR = /<((?:\w+:)?(?:twoCellAnchor|oneCellAnchor|absoluteAnchor))(?:\s[^>]*)?>[\s\S]*?<\/\1>/g;
/** The relation a drawing's anchor names its chart by; null where what it holds is no chart. */
export const chartIn = (anchor: string): string | null => /<(?:\w+:)?chart\s[^>]*?\w+:id="([^"]*)"/.exec(anchor)?.[1] ?? null;

// ── Read ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const inner = (xml: string, name: string): string => element(xml, name)?.inside ?? "";
const val = (xml: string, name: string): string | null => {
  const e = element(xml, name);
  return e && attribute(e.attributes, "val");
};
const formulaIn = (xml: string): string | null => {
  const f = element(xml, "f");
  return f && f.inside !== "" ? unescaped(f.inside) : null;
};
function said(xml: string): Said | null {
  const tx = element(xml, "tx");
  if (!tx) return null;
  const formula = formulaIn(tx.inside);
  // A text of its own is runs of it, or a plain value.
  const text = formula !== null ? null : textIn(tx.inside) || unescaped(inner(tx.inside, "v"));
  return { text, formula };
}
/** The colour its marks are filled with, or drawn in where they are only lines. */
function colorIn(series: string, lines: boolean): string | number | null {
  const look = inner(
    series.replace(/<(?:\w+:)?(?:marker|dPt|dLbls|errBars|trendline)[\s>][\s\S]*?<\/(?:\w+:)?(?:marker|dPt|dLbls|errBars|trendline)>/g, ""),
    "spPr",
  );
  const stroke = inner(look, "ln");
  const fill = inner(lines ? stroke : look.replace(new RegExp(elementPattern("ln").source, "g"), ""), "solidFill");
  return colorOf(fill);
}
function colorOf(fill: string): string | number | null {
  const own = element(fill, "srgbClr");
  if (own) return `#${(attribute(own.attributes, "val") ?? "").toLowerCase()}`;
  const accent = /^accent(\d)$/.exec(val(fill, "schemeClr") ?? "");
  return accent ? Number(accent[1]) - 1 : null;
}

interface Read extends Pick<Chart, "title" | "series" | "seenOnly" | "drawn" | "own"> {}
export function readChart(xml: string): Read {
  const plot = inner(xml, "plotArea");
  const series: (ChartSeries & { readonly order: number })[] = [];
  /** The upright axes, by what the file numbers them: one on the right is a second. */
  const axes = new Map([...elements(plot, "valAx")].map((a) => [val(a.inside, "axId"), val(a.inside, "crosses") === "max"] as const));
  const several = axes.size > 1;
  for (const [name, plain] of Object.entries(KINDS))
    for (const group of elements(plot, name)) {
      const own = group.inside;
      const kind = plain === "column" && val(own, "barDir") === "bar" ? "bar" : plain;
      const grouping = val(own.replace(new RegExp(elementPattern("ser").source, "g"), ""), "grouping");
      const stack = grouping === "stacked" ? "stacked" : grouping === "percentStacked" ? "full" : "none";
      const second =
        several && kind !== "scatter" && [...elements(own, "axId")].some((a) => axes.get(attribute(a.attributes, "val")) === true);
      for (const s of elements(own, "ser")) {
        const labels = inner(s.inside, kind === "scatter" ? "xVal" : "cat");
        const values = formulaIn(inner(s.inside, kind === "scatter" ? "yVal" : "val"));
        if (values === null) continue;
        series.push({
          kind,
          stack,
          name: said(s.inside) ?? { text: null, formula: null },
          labels: formulaIn(labels),
          counted: /<(?:\w+:)?numRef[\s>]/.test(labels),
          values,
          // A scatter's points have it, not the line between them.
          color:
            (kind === "scatter" ? colorOf(inner(inner(inner(s.inside, "marker"), "spPr"), "solidFill")) : null) ??
            colorIn(s.inside, kind === "line" || kind === "scatter"),
          second,
          order: Number(val(s.inside, "order") ?? series.length),
        });
      }
    }
  const head = inner(xml, "chart").replace(plot, "");
  const title = element(head, "title");
  const read: Omit<Read, "own"> = {
    title: title ? (said(title.inside) ?? "series") : series.length === 1 && !isOn(val(head, "autoTitleDeleted")) ? "series" : null,
    series: series.sort((a, b) => a.order - b.order).map(({ order: _, ...s }) => s),
    seenOnly: isOn(val(head, "plotVisOnly") ?? "1"),
    drawn: series.length > 0 && !OTHERS.test(plot),
  };
  const made = remade(read);
  return { ...read, own: made !== null && chartXml(made) === xml };
}
/** A chart as Omnie would write it; null for one it wouldn't. */
export function remade(c: Pick<Chart, "title" | "series">): MadeChart | null {
  const [first] = c.series;
  if (!first || c.title === "series" || c.series.some((s) => s.kind !== first.kind || typeof s.color !== "string")) return null;
  return {
    kind: first.kind,
    stack: first.stack,
    title: c.title,
    series: c.series.map(({ name, labels, counted, values, color }) => ({ name, labels, counted, values, color: String(color) })),
  };
}

/** The charts on a sheet, in the order the file has them. */
export async function chartsOn(texts: Texts, beside: ReadonlyMap<string, Relation>): Promise<Chart[]> {
  const drawing = [...beside.values()].find((r) => r.type === "drawing")?.part;
  if (drawing === undefined) return [];
  const xml = await texts.text(drawing);
  if (!xml.includes("chart")) return [];
  const parts = await relations(texts, drawing);
  const found: Chart[] = [];
  for (const [anchor] of xml.matchAll(ANCHOR)) {
    const id = chartIn(anchor);
    if (id === null) continue;
    const to = parts.get(id);
    const size = element(anchor, "ext");
    const at = element(anchor, "pos");
    const from = placeIn(inner(anchor, "from"));
    const read = to?.type === "chart" ? readChart(await texts.text(to.part)) : null;
    found.push({
      called: attribute(element(anchor, "cNvPr")?.attributes ?? "", "name") ?? "",
      ...(read ?? { title: null, series: [], seenOnly: true, drawn: false, own: false }),
      from: at ? { ...from, across: pixels(at.attributes, "x"), down: pixels(at.attributes, "y") } : from,
      to: element(anchor, "to") ? placeIn(inner(anchor, "to")) : null,
      size: size && !element(anchor, "to") ? { width: pixels(size.attributes, "cx"), height: pixels(size.attributes, "cy") } : null,
    });
  }
  return found;
}
const pixels = (attributes: string, name: string) => Math.round((numberAttribute(attributes, name) ?? 0) / EMU);
function placeIn(xml: string): ChartPlace {
  const n = (name: string) => Number(inner(xml, name)) || 0;
  return { row: n("row"), column: n("col"), down: Math.round(n("rowOff") / EMU), across: Math.round(n("colOff") / EMU) };
}

// ── Written ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const DRAWN = "http://schemas.openxmlformats.org/drawingml/2006";
const GREY = "8A8B92";
const words = (size: number, color: string, bold: boolean) =>
  `<a:defRPr sz="${size}" b="${bold ? 1 : 0}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:defRPr>`;
const small = `<c:txPr><a:bodyPr/><a:p><a:pPr>${words(900, "62616A", false)}</a:pPr></a:p></c:txPr>`;
const line = (color: string, width: number) =>
  `<a:ln w="${width}" cap="rnd"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:round/></a:ln>`;
const none = "<a:ln><a:noFill/></a:ln>";

/** A chart's own part. The words and figures it reads aren't put in it: Excel reads them as it opens the file. */
export function chartXml(c: MadeChart): string {
  const round = c.kind === "pie" || c.kind === "doughnut";
  const strokes = c.kind === "line" || c.kind === "scatter";
  const text = (s: Said) =>
    s.formula !== null
      ? `<c:tx><c:strRef><c:f>${escaped(s.formula)}</c:f></c:strRef></c:tx>`
      : s.text !== null
        ? `<c:tx><c:v>${escaped(s.text)}</c:v></c:tx>`
        : "";
  const reads = (tag: string, formula: string, numbers: boolean) => {
    const ref = numbers ? "numRef" : "strRef";
    return `<c:${tag}><c:${ref}><c:f>${escaped(formula)}</c:f></c:${ref}></c:${tag}>`;
  };
  const series = c.series
    .map((s, i) => {
      const color = s.color.slice(1).toUpperCase();
      const look = strokes
        ? c.kind === "scatter"
          ? '<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr>'
          : `<c:spPr>${line(color, 25400)}</c:spPr>`
        : `<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr>`;
      const marker = !strokes
        ? ""
        : c.kind === "line"
          ? '<c:marker><c:symbol val="none"/></c:marker>'
          : `<c:marker><c:symbol val="circle"/><c:size val="7"/><c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>${none}</c:spPr></c:marker>`;
      return (
        `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${text(s.name)}${look}${marker}` +
        (c.kind === "column" || c.kind === "bar" ? '<c:invertIfNegative val="0"/>' : "") +
        (s.labels === null ? "" : reads(c.kind === "scatter" ? "xVal" : "cat", s.labels, s.counted)) +
        reads(c.kind === "scatter" ? "yVal" : "val", s.values, true) +
        (strokes ? '<c:smooth val="0"/>' : "") +
        "</c:ser>"
      );
    })
    .join("");
  const grouping =
    c.stack === "none"
      ? c.kind === "column" || c.kind === "bar"
        ? "clustered"
        : "standard"
      : c.stack === "full"
        ? "percentStacked"
        : "stacked";
  const ids = '<c:axId val="50010"/><c:axId val="50020"/>';
  const plots: Readonly<Record<ChartKind, () => string>> = {
    column: () => bars("col"),
    bar: () => bars("bar"),
    line: () => `<c:lineChart><c:grouping val="${grouping}"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${ids}</c:lineChart>`,
    area: () => `<c:areaChart><c:grouping val="${grouping}"/><c:varyColors val="0"/>${series}${ids}</c:areaChart>`,
    pie: () => `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`,
    doughnut: () => `<c:doughnutChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/><c:holeSize val="62"/></c:doughnutChart>`,
    scatter: () => `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${series}${ids}</c:scatterChart>`,
  };
  const bars = (way: string) =>
    `<c:barChart><c:barDir val="${way}"/><c:grouping val="${grouping}"/><c:varyColors val="0"/>${series}<c:gapWidth val="60"/>` +
    `${c.stack === "none" ? "" : '<c:overlap val="100"/>'}${ids}</c:barChart>`;
  const flat = c.kind === "bar";
  const grid = `<c:majorGridlines><c:spPr>${line("E9E8EA", 9525)}</c:spPr></c:majorGridlines>`;
  const axis = (id: number, other: number, where: string, turned: boolean) =>
    `<c:axId val="${id}"/><c:scaling><c:orientation val="${turned ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="${where}"/>` +
    `${id === 50020 ? grid : ""}<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/>` +
    `<c:tickLblPos val="${id === 50020 ? "nextTo" : "low"}"/><c:spPr>${id === 50020 ? none : line(GREY, 9525)}</c:spPr>${small}<c:crossAx val="${other}"/>` +
    // A bar chart's first line is on top; its amounts stay under it all.
    `<c:crosses val="${id === 50020 && flat ? "max" : "autoZero"}"/>`;
  const upright = `<c:valAx>${axis(50020, 50010, flat ? "b" : "l", false)}</c:valAx>`;
  const axes = round
    ? ""
    : c.kind === "scatter"
      ? `<c:valAx>${axis(50010, 50020, "b", false)}</c:valAx>${upright}`
      : `<c:catAx>${axis(50010, 50020, flat ? "l" : "b", flat)}<c:auto val="0"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="1"/></c:catAx>${upright}`;
  const head = c.title
    ? `<c:title>${
        c.title.formula !== null
          ? text(c.title)
          : `<c:tx><c:rich><a:bodyPr/><a:p><a:pPr>${words(1200, "25272C", true)}</a:pPr><a:r><a:rPr sz="1200" b="1"/><a:t>${escaped(c.title.text ?? "")}</a:t></a:r></a:p></c:rich></c:tx>`
      }<c:overlay val="0"/>${c.title.formula !== null ? `<c:txPr><a:bodyPr/><a:p><a:pPr>${words(1200, "25272C", true)}</a:pPr></a:p></c:txPr>` : ""}</c:title><c:autoTitleDeleted val="0"/>`
    : '<c:autoTitleDeleted val="1"/>';
  const legend =
    round || c.series.length > 1 ? `<c:legend><c:legendPos val="${round ? "r" : "t"}"/><c:overlay val="0"/>${small}</c:legend>` : "";
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="${DRAWN}/chart" xmlns:a="${DRAWN}/main"><c:roundedCorners val="0"/>` +
    `<c:chart>${head}<c:plotArea><c:layout/>${plots[c.kind]()}${axes}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>` +
    `<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>${line("E9E8EA", 9525)}</c:spPr></c:chartSpace>`
  );
}

export interface ChartSpot {
  readonly at: ChartPlace;
  readonly width: number;
  readonly height: number;
}
/** Where a chart stands, as a drawing says it: from a cell, and as large as it is, so a row hidden doesn't squeeze it. */
const standing = (p: string, { at, width, height }: ChartSpot): string => {
  const n = (name: string, value: number) => `<${p}${name}>${Math.max(0, Math.round(value))}</${p}${name}>`;
  return (
    `<${p}from>${n("col", at.column)}${n("colOff", at.across * EMU)}${n("row", at.row)}${n("rowOff", at.down * EMU)}</${p}from>` +
    `<${p}ext cx="${Math.round(width) * EMU}" cy="${Math.round(height) * EMU}"/>`
  );
};
export const NO_DRAWING = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="${DRAWN}/spreadsheetDrawing" xmlns:a="${DRAWN}/main"></xdr:wsDr>`;
/** A drawing with one chart more, found by this relation. */
export function withAnchor(drawing: string, relation: string, spot: ChartSpot): string {
  const id = Math.max(1, ...[...elements(drawing, "cNvPr")].map((e) => numberAttribute(e.attributes, "id") ?? 0)) + 1;
  const count = [...drawing.matchAll(ANCHOR)].filter(([a]) => chartIn(a) !== null).length + 1;
  const p = "xdr:";
  const anchor =
    `<${p}oneCellAnchor xmlns:xdr="${DRAWN}/spreadsheetDrawing">${standing(p, spot)}` +
    `<${p}graphicFrame macro=""><${p}nvGraphicFramePr><${p}cNvPr id="${id}" name="Diagram ${count}"/><${p}cNvGraphicFramePr/></${p}nvGraphicFramePr>` +
    `<${p}xfrm><a:off xmlns:a="${DRAWN}/main" x="0" y="0"/><a:ext xmlns:a="${DRAWN}/main" cx="0" cy="0"/></${p}xfrm>` +
    `<a:graphic xmlns:a="${DRAWN}/main"><a:graphicData uri="${DRAWN}/chart"><c:chart xmlns:c="${DRAWN}/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${relation}"/></a:graphicData></a:graphic>` +
    `</${p}graphicFrame><${p}clientData/></${p}oneCellAnchor>`;
  const open = drawing.replace(/<((?:\w+:)?wsDr)(\s[^>]*?)?\/>/, "<$1$2></$1>");
  return open.replace(/<\/(?:\w+:)?wsDr>\s*$/, (end) => anchor + end);
}
/** An anchor moved, or made another size; what it holds is as it was. */
export function anchorAt(anchor: string, spot: ChartSpot): string {
  const [, p = ""] = /^<(\w+:)?/.exec(anchor) ?? [];
  const given = (/^<[^>]*>/.exec(anchor)?.[0] ?? "").replace(/^<(?:\w+:)?\w+|>$/g, "").replace(/\s+editAs="[^"]*"/, "");
  const inside = anchor
    .replace(/^<[^>]*>/, "")
    .replace(/<\/[^>]*>$/, "")
    .replace(/^\s*(?:<((?:\w+:)?(?:from|to))>[\s\S]*?<\/\1>\s*|<(?:\w+:)?(?:pos|ext)\s[^>]*\/>\s*)+/, "");
  return `<${p}oneCellAnchor${given}>${standing(p, spot)}${inside}</${p}oneCellAnchor>`;
}
