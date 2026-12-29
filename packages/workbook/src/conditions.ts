import type { Book } from "./book.ts";
import { copied } from "./formula.ts";
import type { MarkName } from "./marks.ts";
import type { Block } from "./parts.ts";
import type { Restyle, Styles } from "./styles.ts";
import { compare, isError, type Value } from "./value.ts";
import { attribute, type Element, element, elements, isOn, numberAttribute, unescaped } from "./xml.ts";

// Looks that hang on what a cell holds (Excel's conditional formatting): red below zero, a bar behind a share, a colour for
// where a figure lies between the lowest and the highest. Read, and drawn as the figures change; never written, as the file
// keeps its own (marks.ts puts new ones in). A kind Omnie doesn't know is left out, not guessed at.

/** A bar behind a figure. */
export interface Bar {
  /** How much of the cell it fills, 0 to 1. */
  readonly share: number;
  readonly color: string;
  /** Excel's older bars fade out; its newer may be one colour throughout. */
  readonly fades: boolean;
}
/** A sign beside a figure for where it lies among the others. */
export interface Icon {
  /** What Excel calls the set: "3TrafficLights1", "5Arrows". */
  readonly set: string;
  /** Which of its signs, 0 the lowest, and how many it has. */
  readonly nth: number;
  readonly of: number;
  /** The sign stands alone, without its figure. */
  readonly alone: boolean;
}
export interface Given {
  readonly change: Restyle;
  readonly bar: Bar | null;
  readonly icon: Icon | null;
}
interface Bound {
  readonly type: string;
  readonly value: string;
  /** Only what lies over it is past it, not what is just as large. */
  readonly over: boolean;
}
interface Rule {
  readonly on: readonly Block[];
  readonly kind: string;
  readonly about: string;
  readonly formulas: readonly string[];
  readonly change: Restyle;
  readonly priority: number;
  readonly stops: boolean;
  readonly bounds: readonly Bound[];
  readonly colors: readonly string[];
  readonly fades: boolean;
  /** Its set of signs, where it has one. */
  readonly signs: { readonly set: string; readonly reverse: boolean; readonly alone: boolean } | null;
  /** The figures it looks at, in order, until one of them changes. */
  sorted: readonly number[] | null;
  readonly known: Map<number, boolean>;
}
const NONE: Given = { change: {}, bar: null, icon: null };

const holds = (b: Block, row: number, column: number) =>
  row >= b.fromRow && row <= b.toRow && column >= b.fromColumn && column <= b.toColumn;

/** The figure this share of the way up them, between two where it falls between them, as Excel reckons it. */
const percentile = (all: readonly number[], share: number): number => {
  const at = (Math.max(0, all.length - 1) * share) / 100;
  const [low = 0, high = low] = [all[Math.floor(at)], all[Math.ceil(at)]];
  return low + (high - low) * (at - Math.floor(at));
};

export class Conditions {
  private readonly rules: Rule[] = [];
  private readonly book: Book;
  private readonly sheet: number;

  constructor(xml: string, sheet: number, book: Book, styles: Styles, blockOf: (range: string) => Block | null) {
    this.book = book;
    this.sheet = sheet;
    if (!xml.includes("conditionalFormatting")) return;
    // What Excel has added since 2007 is said again further down, by the rule's ID: here only whether a bar fades.
    const plain = new Set<string>();
    for (const m of xml.matchAll(/<x14:cfRule\b([^>]*)>\s*<x14:dataBar\b([^>]*)>/g))
      if (attribute(m[2] ?? "", "gradient") === "0") plain.add(attribute(m[1] ?? "", "id") ?? "");
    for (const f of elements(
      xml.replace(/<x14:conditionalFormattings>[\s\S]*?<\/x14:conditionalFormattings>/g, ""),
      "conditionalFormatting",
    )) {
      const on = (attribute(f.attributes, "sqref") ?? "").split(/\s+/).flatMap((r) => blockOf(r) ?? []);
      if (on.length > 0) for (const r of elements(f.inside, "cfRule")) this.add(on, r, styles, plain);
    }
    this.rules.sort((a, b) => a.priority - b.priority);
  }
  private add(on: readonly Block[], r: Element, styles: Styles, plain: ReadonlySet<string>): void {
    const kind = attribute(r.attributes, "type") ?? "";
    const drawn = element(r.inside, kind === "dataBar" || kind === "iconSet" ? kind : "colorScale");
    this.rules.push({
      on,
      kind,
      about: r.attributes,
      formulas: [...elements(r.inside, "formula")].map((f) => unescaped(f.inside)),
      change: styles.given(numberAttribute(r.attributes, "dxfId")),
      priority: numberAttribute(r.attributes, "priority") ?? 0,
      stops: isOn(attribute(r.attributes, "stopIfTrue")),
      bounds: [...elements(drawn?.inside ?? "", "cfvo")].map((v) => ({
        type: attribute(v.attributes, "type") ?? "",
        value: attribute(v.attributes, "val") ?? "",
        over: attribute(v.attributes, "gte") === "0",
      })),
      colors: [...elements(drawn?.inside ?? "", "color")].flatMap((c) => styles.color(c.attributes) ?? "#000000"),
      fades: !plain.has(/<x14:id>([^<]*)</.exec(r.inside)?.[1] ?? "-"),
      signs:
        kind === "iconSet" && drawn
          ? {
              set: attribute(drawn.attributes, "iconSet") ?? "3TrafficLights1",
              reverse: isOn(attribute(drawn.attributes, "reverse")),
              alone: attribute(drawn.attributes, "showValue") === "0",
            }
          : null,
      sorted: null,
      known: new Map(),
    });
  }

  /** The cells with a sign beside their figure, which takes room. */
  get signed(): readonly Block[] {
    return this.rules.flatMap((r) => (r.signs && !r.signs.alone ? r.on : []));
  }
  /** Which marks hold for all of these cells. */
  marks(on: readonly Block[]): readonly MarkName[] {
    const all = (r: Rule) =>
      on.every((b) =>
        r.on.some((x) => x.fromRow <= b.fromRow && x.toRow >= b.toRow && x.fromColumn <= b.fromColumn && x.toColumn >= b.toColumn),
      );
    const named = (r: Rule): MarkName | null => {
      switch (r.kind) {
        case "dataBar":
          return "bars";
        case "colorScale":
          return "shades";
        case "iconSet":
          return r.signs?.reverse ? "low-good" : "high-good";
        case "duplicateValues":
          return "same";
        case "top10":
          return isOn(attribute(r.about, "bottom")) ? "smallest" : "largest";
        case "cellIs":
          return attribute(r.about, "operator") === "lessThan" && r.formulas[0] === "0" ? "below-zero" : null;
        default:
          return null;
      }
    };
    return [...new Set(this.rules.filter(all).flatMap((r) => named(r) ?? []))];
  }

  /** A figure has changed: what was worked out from them no longer stands. */
  changed(): void {
    for (const r of this.rules) {
      r.sorted = null;
      r.known.clear();
    }
  }
  /** What a cell looks like for what it holds. */
  at(row: number, column: number, value: Value): Given {
    let given: Given = NONE;
    for (const r of this.rules) {
      if (!r.on.some((b) => holds(b, row, column))) continue;
      if (r.kind === "dataBar" || r.kind === "colorScale") {
        if (typeof value !== "number") continue;
        if (r.kind === "dataBar") given = given.bar ? given : { ...given, bar: this.bar(r, value) };
        else given = { ...given, change: { fill: this.shade(r, value), ...given.change } };
        continue;
      }
      if (r.signs) {
        if (typeof value === "number" && given.icon === null) given = { ...given, icon: this.sign(r, r.signs, value) };
        continue;
      }
      if (!this.fits(r, row, column, value)) continue;
      // The first rule that fits says most.
      given = { ...given, change: { ...r.change, ...given.change } };
      if (r.stops) break;
    }
    return given;
  }

  private figures(r: Rule): readonly number[] {
    if (r.sorted) return r.sorted;
    const found: number[] = [];
    for (const c of this.book.cells(this.sheet))
      if (typeof c.value === "number" && r.on.some((b) => holds(b, c.row, c.column))) found.push(c.value);
    r.sorted = found.sort((a, b) => a - b);
    return r.sorted;
  }
  /** Where a bar or a scale begins, turns or ends. */
  private bound(r: Rule, b: Bound | undefined, last: boolean): number {
    const all = this.figures(r);
    const [low, high] = [all[0] ?? 0, all.at(-1) ?? 0];
    const n = Number(b?.value);
    switch (b?.type) {
      case "num":
        return Number.isFinite(n) ? n : 0;
      case "percent":
        return low + ((high - low) * n) / 100;
      case "percentile":
        return percentile(all, n);
      case "formula": {
        const [first] = r.on;
        const v = first ? this.book.ask(this.sheet, first.fromRow, first.fromColumn, b.value) : null;
        return typeof v === "number" ? v : 0;
      }
      default:
        return last ? high : low;
    }
  }
  private bar(r: Rule, value: number): Bar {
    // A bar of the lowest to the highest starts at zero where none is below it, so its length is the figure's.
    const least = r.bounds[0]?.type === "min" ? Math.min(0, this.bound(r, r.bounds[0], false)) : this.bound(r, r.bounds[0], false);
    const most = this.bound(r, r.bounds[1], true);
    const share = most > least ? Math.max(0, Math.min(1, (value - least) / (most - least))) : 0;
    return { share, color: r.colors[0] ?? "#d9d9d9", fades: r.fades };
  }
  /** The last of its steps the figure reaches; the first is where all begin. */
  private sign(r: Rule, signs: NonNullable<Rule["signs"]>, value: number): Icon | null {
    const of = r.bounds.length;
    if (of < 2) return null;
    let nth = 0;
    for (let i = 1; i < of; i += 1) {
      const least = this.bound(r, r.bounds[i], false);
      if (r.bounds[i]?.over ? value > least : value >= least) nth = i;
    }
    return { set: signs.set, nth: signs.reverse ? of - 1 - nth : nth, of, alone: signs.alone };
  }
  private shade(r: Rule, value: number): string {
    const points = r.bounds.map((b, i) => this.bound(r, b, i === r.bounds.length - 1));
    let i = 0;
    while (i < points.length - 2 && value > (points[i + 1] ?? 0)) i += 1;
    const [low = 0, high = 0] = [points[i], points[i + 1]];
    const part = high > low ? Math.max(0, Math.min(1, (value - low) / (high - low))) : value > low ? 1 : 0;
    const [from = "#ffffff", to = "#ffffff"] = [r.colors[i], r.colors[i + 1]];
    return `#${[1, 3, 5]
      .map((at) => {
        const [a, b] = [from, to].map((c) => Number.parseInt(c.slice(at, at + 2), 16)) as [number, number];
        return Math.round(a + (b - a) * part)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")}`;
  }

  private fits(r: Rule, row: number, column: number, value: Value): boolean {
    const key = row * 16_384 + column;
    const known = r.known.get(key);
    if (known !== undefined) return known;
    const fits = this.asked(r, row, column, value);
    r.known.set(key, fits);
    return fits;
  }
  /** A rule's formula as this cell has it: written for the first cell it is on, and moved along with the others. */
  private said(r: Rule, nth: number, row: number, column: number): Value {
    const formula = r.formulas[nth];
    if (formula === undefined) return null;
    const n = Number(formula);
    if (formula.trim() !== "" && Number.isFinite(n)) return n;
    const top = Math.min(...r.on.map((b) => b.fromRow));
    const left = Math.min(...r.on.map((b) => b.fromColumn));
    return this.book.ask(this.sheet, row, column, copied(formula, row - top, column - left));
  }
  private asked(r: Rule, row: number, column: number, value: Value): boolean {
    switch (r.kind) {
      case "cellIs": {
        // An empty cell is neither below nor above anything here, though Excel counts it as 0 against "equal to 0".
        if (value === null || isError(value)) return false;
        const by = (nth: number) => {
          const v = this.said(r, nth, row, column);
          return v === null || isError(v) || typeof v !== typeof value ? null : compare(value, v);
        };
        const first = by(0);
        const second = r.formulas.length > 1 ? by(1) : null;
        const between = first !== null && second !== null && ((first >= 0 && second <= 0) || (first <= 0 && second >= 0));
        switch (attribute(r.about, "operator")) {
          case "lessThan":
            return first !== null && first < 0;
          case "lessThanOrEqual":
            return first !== null && first <= 0;
          case "greaterThan":
            return first !== null && first > 0;
          case "greaterThanOrEqual":
            return first !== null && first >= 0;
          case "equal":
            return first === 0;
          case "notEqual":
            return first !== 0;
          case "between":
            return between;
          case "notBetween":
            return !between;
          default:
            return false;
        }
      }
      case "duplicateValues":
      case "uniqueValues": {
        if (value === null || value === "") return false;
        let same = 0;
        for (const c of this.book.cells(this.sheet))
          if (c.value !== null && typeof c.value === typeof value && r.on.some((b) => holds(b, c.row, c.column)))
            if (compare(c.value, value) === 0) same += 1;
        return r.kind === "duplicateValues" ? same > 1 : same === 1;
      }
      case "top10": {
        if (typeof value !== "number") return false;
        const all = this.figures(r);
        const rank = numberAttribute(r.about, "rank") ?? 10;
        const many = Math.max(1, isOn(attribute(r.about, "percent")) ? Math.floor((all.length * rank) / 100) : rank);
        return isOn(attribute(r.about, "bottom"))
          ? value <= (all[Math.min(many, all.length) - 1] ?? 0)
          : value >= (all[Math.max(0, all.length - many)] ?? 0);
      }
      case "aboveAverage": {
        if (typeof value !== "number") return false;
        const all = this.figures(r);
        const mean = all.reduce((sum, n) => sum + n, 0) / Math.max(1, all.length);
        if (isOn(attribute(r.about, "equalAverage")) && value === mean) return true;
        return attribute(r.about, "aboveAverage") === "0" ? value < mean : value > mean;
      }
      default: {
        // Every other kind that says how a cell looks has its question as a formula too: text it holds, a date, an error.
        const v = r.formulas.length > 0 ? this.said(r, 0, row, column) : null;
        return v === true || (typeof v === "number" && v !== 0);
      }
    }
  }
}
