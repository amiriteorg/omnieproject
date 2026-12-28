import { cellName, copied } from "./formula.ts";
import { type Block, blockOf } from "./parts.ts";
import { attribute, elementPattern, escaped, unescaped } from "./xml.ts";

// Marks that help a person read figures: a bar behind each, a shade from low to high, a light, red below zero, the largest,
// the same twice. Written into the sheet as Excel's own rules (conditional formatting), so they follow the figures here and in
// Excel, and are taken off again there as here.

export type MarkName = "bars" | "shades" | "high-good" | "low-good" | "below-zero" | "largest" | "smallest" | "same";
export const MARKS: readonly MarkName[] = ["bars", "shades", "high-good", "low-good", "below-zero", "largest", "smallest", "same"];
/** What a mark is put on, or, with none, what all marks are taken off. */
export interface Marking {
  readonly kind: "mark";
  readonly sheet: number;
  readonly on: readonly Block[];
  readonly mark: MarkName | null;
  /** The mark is taken off, not put on. */
  readonly off?: boolean;
  /** Whether some of the figures are below zero: a shade then turns at zero. */
  readonly below: boolean;
}

/** Of these a figure has one: a new one takes the old one's place. */
const DRAWN = /\stype="(?:dataBar|colorScale|iconSet)"/;
const isDrawn = (mark: MarkName) => mark === "bars" || mark === "shades" || mark === "high-good" || mark === "low-good";

const rgb = (hex: string) => `rgb="FF${hex}"`;
/** What the rules that only change a cell's look change (a dxf). */
const LOOKS: Partial<Record<MarkName, (p: string) => string>> = {
  "below-zero": (p) => `<${p}dxf><${p}font><${p}color ${rgb("C42F1A")}/></${p}font></${p}dxf>`,
  largest: (p) => filled(p, "FCE8BD"),
  smallest: (p) => filled(p, "D9E4F7"),
  same: (p) => filled(p, "FBDCD5"),
};
const filled = (p: string, hex: string) =>
  `<${p}dxf><${p}font><${p}b/></${p}font><${p}fill><${p}patternFill><${p}bgColor ${rgb(hex)}/></${p}patternFill></${p}fill></${p}dxf>`;

const rangeOf = (b: Block) =>
  b.fromRow === b.toRow && b.fromColumn === b.toColumn
    ? cellName(b.fromRow, b.fromColumn)
    : `${cellName(b.fromRow, b.fromColumn)}:${cellName(b.toRow, b.toColumn)}`;

function ruleOf(op: Marking, mark: MarkName, p: string, look: number | null): string {
  const rule = (type: string, more: string, inside = "") =>
    `<${p}cfRule type="${type}"${look === null ? "" : ` dxfId="${look}"`} priority="1"${more}${inside === "" ? "/>" : `>${inside}</${p}cfRule>`}`;
  const at = (type: string, value?: string) => `<${p}cfvo type="${type}"${value === undefined ? "" : ` val="${value}"`}/>`;
  const color = (hex: string) => `<${p}color ${rgb(hex)}/>`;
  switch (mark) {
    case "bars":
      // From zero, so a figure twice another has twice its bar; Excel starts at the smallest unless it is told.
      return rule("dataBar", "", `<${p}dataBar>${op.below ? at("min") : at("num", "0")}${at("max")}${color("A9C1F2")}</${p}dataBar>`);
    case "shades":
      // Darkest from the largest tenth on, so one very large figure doesn't leave the others white.
      return rule(
        "colorScale",
        "",
        op.below
          ? `<${p}colorScale>${at("min")}${at("num", "0")}${at("max")}${color("F0A48F")}${color("FFFFFF")}${color("8FB0EE")}</${p}colorScale>`
          : `<${p}colorScale>${at("min")}${at("percentile", "90")}${color("FFFFFF")}${color("8FB0EE")}</${p}colorScale>`,
      );
    case "high-good":
    case "low-good":
      // A third of them each: by how far they lie apart, one very large figure would leave all the others red.
      return rule(
        "iconSet",
        "",
        `<${p}iconSet iconSet="3TrafficLights1"${mark === "low-good" ? ' reverse="1"' : ""}>${at("percentile", "0")}${at("percentile", "33")}${at("percentile", "67")}</${p}iconSet>`,
      );
    case "below-zero":
      return rule("cellIs", ' operator="lessThan"', `<${p}formula>0</${p}formula>`);
    case "largest":
      return rule("top10", ' rank="3"');
    case "smallest":
      return rule("top10", ' bottom="1" rank="3"');
    case "same":
      return rule("duplicateValues", "");
  }
}

/** What is left of a block with another cut out of it: over it, under it, and on each side. */
function without(b: Block, cut: Block): readonly Block[] {
  if (cut.toRow < b.fromRow || cut.fromRow > b.toRow || cut.toColumn < b.fromColumn || cut.fromColumn > b.toColumn) return [b];
  const [top, foot] = [Math.max(b.fromRow, cut.fromRow), Math.min(b.toRow, cut.toRow)];
  return [
    { ...b, toRow: top - 1 },
    { ...b, fromRow: foot + 1 },
    { ...b, fromRow: top, toRow: foot, toColumn: cut.fromColumn - 1 },
    { ...b, fromRow: top, toRow: foot, fromColumn: cut.toColumn + 1 },
  ].filter((x) => x.fromRow <= x.toRow && x.fromColumn <= x.toColumn);
}

const RULE = elementPattern("cfRule");

/** The rules of a sheet with those `picks` names off these cells; what they say of other cells stays, its questions moved along
 * where its first cell is another. */
function off(xml: string, on: readonly Block[], picks: (attributes: string) => boolean): string {
  if (!xml.includes("conditionalFormatting")) return xml;
  return xml.replace(new RegExp(elementPattern("conditionalFormatting").source, "g"), (whole, given: string | undefined) => {
    const inner = /<((?:\w+:)?sqref)>([^<]*)<\/\1>/.exec(whole);
    const was = attribute(given ?? "", "sqref") ?? inner?.[2] ?? "";
    const blocks = was.split(/\s+/).flatMap((r) => blockOf(r) ?? []);
    const left = on.reduce<readonly Block[]>((all, cut) => all.flatMap((b) => without(b, cut)), blocks);
    if (left.length === blocks.length && left.every((b, i) => b === blocks[i])) return whole;
    const rules = [...whole.matchAll(RULE)].map((m) => ({ xml: m[0], picked: picks(m[1] ?? "") }));
    if (!rules.some((r) => r.picked)) return whole;
    const corner = (all: readonly Block[]) => [Math.min(...all.map((b) => b.fromRow)), Math.min(...all.map((b) => b.fromColumn))] as const;
    const said = (keep: boolean, range: string, by: readonly [number, number]) => {
      let out = whole;
      for (const r of rules)
        if (r.picked !== keep) out = out.replace(r.xml, "");
        else if (by[0] !== 0 || by[1] !== 0)
          out = out.replace(r.xml, () =>
            r.xml.replace(
              /(<((?:\w+:)?(?:f|formula))>)([^<]+)(<\/\2>)/g,
              (_, open: string, _name, f: string, end: string) => open + escaped(copied(unescaped(f), by[0], by[1])) + end,
            ),
          );
      return inner
        ? out.replace(inner[0], `<${inner[1]}>${range}</${inner[1]}>`)
        : out.replace(/(\ssqref=)(?:"[^"]*"|'[^']*')/, `$1"${range}"`);
    };
    // The others on the same cells stay whole; the picked ones have what is left.
    const others = rules.some((r) => !r.picked) ? said(false, was, [0, 0]) : "";
    if (left.length === 0) return others;
    const [a, b] = [corner(blocks), corner(left)];
    return others + said(true, left.map(rangeOf).join(" "), [b[0] - a[0], b[1] - a[1]]);
  });
}

/** Elements that only hold rules, gone where they hold none: Excel calls a file with an empty one damaged. */
const swept = (xml: string): string => {
  let out = xml.replace(/<((?:\w+:)?conditionalFormattings)(?:\s[^>]*)?>\s*<\/\1>/g, "");
  for (const name of ["ext", "extLst"]) out = out.replace(new RegExp(`<((?:\\w+:)?${name})(?:\\s[^>]*)?>\\s*</\\1>`, "g"), "");
  return out;
};

/** Where a new rule goes: after the ones there are, else in its place among what follows the cells. */
function placeIn(xml: string): number {
  const body = xml.search(/<\/(?:\w+:)?sheetData>|<(?:\w+:)?sheetData\s*\/>/);
  let from = body;
  for (const m of xml.matchAll(/<\/(?:(?!x14:)\w+:)?conditionalFormatting>|<\/(?:\w+:)?(?:customSheetViews|mergeCells|phoneticPr)>/g))
    if (m.index > from) from = m.index;
  const later = xml
    .slice(from)
    .search(
      /<(?:\w+:)?(?:dataValidations|hyperlinks|printOptions|pageMargins|pageSetup|headerFooter|rowBreaks|colBreaks|customProperties|cellWatches|ignoredErrors|smartTags|drawing|legacyDrawing|legacyDrawingHF|drawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)[\s>/]|<\/(?:\w+:)?worksheet>/,
    );
  return later < 0 ? xml.length : from + later;
}

/** A sheet with the mark on, or with every mark off these cells. `look` is the number of what it changes of a cell's look. */
export function marked(xml: string, op: Marking, look: number | null): string {
  const p = /<(\w+:)?sheetData/.exec(xml)?.[1] ?? "";
  const { mark } = op;
  if (mark === null) return swept(off(xml, op.on, () => true));
  const type = /\stype="[^"]*"/.exec(ruleOf(op, mark, "", null))?.[0] ?? "";
  // The same question over again takes its own place too: the largest and the smallest are one kind, told apart by which.
  const again = (about: string) =>
    isDrawn(mark)
      ? DRAWN.test(about)
      : about.includes(type) && (type !== ' type="top10"' || /\sbottom="1"/.test(about) === (mark === "smallest"));
  const clear = swept(off(xml, op.on, again));
  if (op.off) return clear;
  // It comes first: whatever another rule says of the same cell, this is what was asked for last.
  const later = clear.replace(
    /(<(?:\w+:)?cfRule\b[^>]*?\spriority=")(\d+)(")/g,
    (_, a: string, n: string, b: string) => a + (Number(n) + 1) + b,
  );
  const at = placeIn(later);
  const said = `<${p}conditionalFormatting sqref="${op.on.map(rangeOf).join(" ")}">${ruleOf(op, mark, p, look)}</${p}conditionalFormatting>`;
  return later.slice(0, at) + said + later.slice(at);
}

/** The list of styles with what a mark changes of a cell's look in it, and its number there; null where it changes none. */
export function withLook(styles: string, mark: MarkName | null): { readonly xml: string; readonly look: number | null } {
  const p = /<(\w+:)?styleSheet/.exec(styles)?.[1] ?? "";
  const made = mark === null ? undefined : LOOKS[mark]?.(p);
  if (made === undefined) return { xml: styles, look: null };
  const list = new RegExp(elementPattern("dxfs").source).exec(styles);
  const there = list ? [...(list[2] ?? "").matchAll(elementPattern("dxf"))].map((m) => m[0]) : [];
  const known = there.indexOf(made);
  if (known >= 0) return { xml: styles, look: known };
  const all = `<${p}dxfs count="${there.length + 1}">${list?.[2] ?? ""}${made}</${p}dxfs>`;
  if (list) return { xml: styles.slice(0, list.index) + all + styles.slice(list.index + list[0].length), look: there.length };
  const at = styles.search(/<(?:\w+:)?(?:tableStyles|colors|extLst)[\s>/]|<\/(?:\w+:)?styleSheet>/);
  return { xml: styles.slice(0, at) + all + styles.slice(at), look: 0 };
}
