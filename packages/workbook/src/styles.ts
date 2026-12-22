import { BUILT_IN } from "./format.ts";
import { attribute, element, elementPattern, elements, escaped, isOn, numberAttribute } from "./xml.ts";

// How cells look: read out of the file's list of styles with its theme, and new ones added to that list as a person changes
// them. What a file says and Omnie doesn't show (a gradient, a font's family) stays in the style a new one is made from.

export type Side = "left" | "right" | "top" | "bottom";
export const SIDES: readonly Side[] = ["left", "right", "top", "bottom"];
/** A line along a cell's side: how heavy, and its colour ("#rrggbb"), null for the text's own. */
export interface Edge {
  readonly weight: "thin" | "medium" | "thick" | "dotted" | "dashed" | "double";
  readonly color: string | null;
}
export interface Look {
  readonly format: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly struck: boolean;
  readonly font: string;
  /** In points. */
  readonly size: number;
  /** The text's colour as "#rrggbb"; null for the usual one. */
  readonly color: string | null;
  /** The colour behind it; null for none, white included. */
  readonly fill: string | null;
  readonly filled: boolean;
  readonly across: "left" | "center" | "right" | null;
  /** Where in the cell's height; Excel's usual is the foot. */
  readonly down: "top" | "center" | "bottom";
  readonly wraps: boolean;
  readonly indent: number;
  readonly edges: Readonly<Partial<Record<Side, Edge>>>;
}
/** What a person changes of a look; what isn't named stays. An edge of null is taken away. */
export interface Restyle {
  readonly format?: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly struck?: boolean;
  readonly font?: string;
  readonly size?: number;
  readonly color?: string | null;
  readonly fill?: string | null;
  readonly across?: Look["across"];
  readonly down?: Look["down"];
  readonly wraps?: boolean;
  readonly indent?: number;
  readonly edges?: Readonly<Partial<Record<Side, Edge | null>>>;
}

const PLAIN: Look = {
  format: "General",
  bold: false,
  italic: false,
  underline: false,
  struck: false,
  font: "Calibri",
  size: 11,
  color: null,
  fill: null,
  filled: false,
  across: null,
  down: "bottom",
  wraps: false,
  indent: 0,
  edges: {},
};

/** The colours a file names by number alone (ECMA-376 18.8.27); 0 to 7 are 8 to 15 again. */
const INDEXED =
  "000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 800000 008000 000080 808000 800080 008080 c0c0c0 808080 9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff 000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff 00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99 3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333".split(
    " ",
  );
/** Office's own theme, for a file without one. */
const OFFICE = ["ffffff", "000000", "e7e6e6", "44546a", "4472c4", "ed7d31", "a5a5a5", "ffc000", "5b9bd5", "70ad47", "0563c1", "954f72"];
/** The order a style counts the theme's colours in: light and dark change places with how the theme lists them. */
const THEME_ORDER = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];

export function themeColors(theme: string): readonly string[] {
  const scheme = element(theme, "clrScheme")?.inside ?? "";
  return THEME_ORDER.map((name, i) => {
    const inside = element(scheme, name)?.inside ?? "";
    const said = /<(?:\w+:)?srgbClr\b[^>]*\bval="([0-9a-fA-F]{6})"/.exec(inside)?.[1] ?? /\blastClr="([0-9a-fA-F]{6})"/.exec(inside)?.[1];
    return (said ?? OFFICE[i] ?? "000000").toLowerCase();
  });
}

/** `hex` lighter (above 0) or darker (below), as Excel's tint is: by its lightness alone. */
function tinted(hex: string, tint: number): string {
  if (tint === 0) return hex;
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  const was = (high + low) / 2;
  const light = tint < 0 ? was * (1 + tint) : was + (1 - was) * tint;
  const spread = high - low;
  const saturation = spread === 0 ? 0 : spread / (1 - Math.abs(2 * was - 1));
  const hue = spread === 0 ? 0 : high === r ? ((g - b) / spread + 6) % 6 : high === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  const chroma = (1 - Math.abs(2 * light - 1)) * saturation;
  const second = chroma * (1 - Math.abs((hue % 2) - 1));
  const base = light - chroma / 2;
  const parts = [
    [chroma, second, 0],
    [second, chroma, 0],
    [0, chroma, second],
    [0, second, chroma],
    [second, 0, chroma],
    [chroma, 0, second],
  ][Math.floor(hue) % 6] ?? [0, 0, 0];
  return parts
    .map((v) =>
      Math.round(Math.max(0, Math.min(1, v + base)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
}

/** An element's flag: there, and not said to be off. */
const flagged = (xml: string, name: string): boolean => {
  const e = new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*)?/>`).exec(xml);
  return e !== null && !["0", "false", "none"].includes(attribute(e[1] ?? "", "val") ?? "");
};
/** An element's whole text, by its name; "" where there is none. */
const whole = (xml: string, name: string): string => new RegExp(elementPattern(name).source).exec(xml)?.[0] ?? "";

const WEIGHTS: Readonly<Record<string, Edge["weight"]>> = {
  thin: "thin",
  hair: "dotted",
  dotted: "dotted",
  dashed: "dashed",
  dashDot: "dashed",
  dashDotDot: "dashed",
  medium: "medium",
  mediumDashed: "medium",
  mediumDashDot: "medium",
  mediumDashDotDot: "medium",
  slantDashDot: "medium",
  thick: "thick",
  double: "double",
};

/** What Excel wants a font's parts in. */
const FONT_ORDER = [
  "b",
  "i",
  "strike",
  "condense",
  "extend",
  "outline",
  "shadow",
  "u",
  "vertAlign",
  "sz",
  "color",
  "name",
  "family",
  "charset",
  "scheme",
];

export class Styles {
  /** Every look the file has, by the number a cell names it with, and those made since. */
  readonly looks: Look[] = [];
  /** How many of them were the file's own. */
  readonly own: number;
  private readonly xml: string;
  private readonly prefix: string;
  private readonly theme: readonly string[];
  private readonly formats = new Map<number, string>();
  private readonly fonts: string[];
  private readonly fills: string[];
  private readonly borders: string[];
  private readonly cells: string[];
  private readonly made = new Map<string, number>();

  constructor(xml: string, theme: string) {
    this.xml = xml;
    this.theme = themeColors(theme);
    this.prefix = /<(\w+:)?styleSheet/.exec(xml)?.[1] ?? "";
    for (const f of elements(this.inside("numFmts"), "numFmt"))
      this.formats.set(numberAttribute(f.attributes, "numFmtId") ?? 0, attribute(f.attributes, "formatCode") ?? "General");
    this.fonts = this.list("fonts", "font");
    this.fills = this.list("fills", "fill");
    this.borders = this.list("borders", "border");
    this.cells = this.list("cellXfs", "xf");
    for (const x of this.cells) this.looks.push(this.look(x));
    this.own = this.looks.length;
  }
  private inside(name: string): string {
    return element(this.xml, name)?.inside ?? "";
  }
  private list(name: string, each: string): string[] {
    return [...this.inside(name).matchAll(elementPattern(each))].map((m) => m[0]);
  }

  /** A colour element's colour; null where there is none, or it is the system's own. */
  color(attributes: string | null): string | null {
    if (attributes === null) return null;
    const rgb = attribute(attributes, "rgb");
    const theme = numberAttribute(attributes, "theme");
    const indexed = numberAttribute(attributes, "indexed");
    const hex = rgb
      ? rgb.slice(-6).toLowerCase()
      : theme !== null
        ? this.theme[theme]
        : indexed !== null
          ? (INDEXED[indexed < 8 ? indexed : indexed - 8] ?? null)
          : null;
    return hex && /^[0-9a-f]{6}$/.test(hex) ? `#${tinted(hex, numberAttribute(attributes, "tint") ?? 0)}` : null;
  }

  private look(xf: string): Look {
    const about = /^<(?:\w+:)?xf(\s[^>]*?)?\/?>/.exec(xf)?.[1] ?? "";
    const number = (name: string) => numberAttribute(about, name) ?? 0;
    const font = this.fonts[number("fontId")] ?? "";
    const fill = this.fills[number("fillId")] ?? "";
    const border = this.borders[number("borderId")] ?? "";
    const align = element(xf, "alignment")?.attributes ?? "";
    const across = attribute(align, "horizontal") ?? "";
    const down = attribute(align, "vertical");
    const id = number("numFmtId");
    const color = this.color(element(font, "color")?.attributes ?? null);
    const behind = /patternType="solid"/.test(fill) ? this.color(element(fill, "fgColor")?.attributes ?? null) : null;
    const edges: Partial<Record<Side, Edge>> = {};
    for (const side of SIDES) {
      const e = element(border, side);
      const weight = WEIGHTS[attribute(e?.attributes ?? "", "style") ?? ""];
      if (!e || !weight) continue;
      const line = this.color(element(e.inside, "color")?.attributes ?? null);
      edges[side] = { weight, color: line === "#000000" ? null : line };
    }
    return {
      format: this.formats.get(id) ?? BUILT_IN[id] ?? "General",
      bold: flagged(font, "b"),
      italic: flagged(font, "i"),
      underline: flagged(font, "u"),
      struck: flagged(font, "strike"),
      font: attribute(element(font, "name")?.attributes ?? "", "val") ?? PLAIN.font,
      size: numberAttribute(element(font, "sz")?.attributes ?? "", "val") ?? PLAIN.size,
      color: color === "#000000" ? null : color,
      fill: behind === "#ffffff" ? null : behind,
      filled: behind !== null && behind !== "#ffffff",
      across: across.startsWith("center") ? "center" : across === "right" || across === "left" ? across : null,
      down: down === "top" || down === "center" ? down : "bottom",
      wraps: isOn(attribute(align, "wrapText")),
      indent: numberAttribute(align, "indent") ?? 0,
      edges,
    };
  }

  /** What a rule changes of a cell's look (a dxf): only what it names. */
  given(nth: number | null): Restyle {
    const xml = nth === null ? undefined : this.list("dxfs", "dxf")[nth];
    if (xml === undefined) return {};
    const font = element(xml, "font")?.inside ?? "";
    const said = (name: string) => new RegExp(`<(?:\\w+:)?${name}[\\s/]`).test(font);
    const ink = this.color(element(font, "color")?.attributes ?? null);
    const pattern = element(element(xml, "fill")?.inside ?? "", "patternFill");
    // A rule's fill is named the other way round from a cell's: its colour is the background's.
    const fill = pattern
      ? this.color(element(pattern.inside, "bgColor")?.attributes ?? element(pattern.inside, "fgColor")?.attributes ?? null)
      : null;
    return {
      ...(said("b") ? { bold: flagged(font, "b") } : {}),
      ...(said("i") ? { italic: flagged(font, "i") } : {}),
      ...(said("strike") ? { struck: flagged(font, "strike") } : {}),
      ...(said("u") ? { underline: flagged(font, "u") } : {}),
      ...(ink ? { color: ink } : {}),
      ...(fill ? { fill } : {}),
    };
  }

  at(style: number): Look {
    return this.looks[style] ?? PLAIN;
  }
  get grown(): boolean {
    return this.looks.length > this.own;
  }

  /** The number of the look that is `style` with this changed: one there is, or a new one. */
  restyle(style: number, change: Restyle): number {
    const was = this.at(style);
    const edges: Partial<Record<Side, Edge>> = { ...was.edges };
    for (const side of SIDES) {
      const e = change.edges?.[side];
      if (e === null) delete edges[side];
      else if (e) edges[side] = e;
    }
    const fill = change.fill === undefined ? was.fill : change.fill;
    const { edges: _, ...rest } = change;
    const look: Look = { ...was, ...rest, fill, filled: fill !== null, edges };
    if (same(look, was)) return style;
    const key = `${style} ${JSON.stringify(look)}`;
    const known = this.made.get(key);
    if (known !== undefined) return known;
    // One the file has that is just this, whatever it is made from.
    const there = this.looks.findIndex((l, i) => same(l, look) && (i >= this.own || this.sameUnseen(i, style)));
    const number = there >= 0 ? there : this.add(style, was, look);
    this.made.set(key, number);
    return number;
  }
  /** Whether two of the file's styles are alike in what Omnie doesn't show (protection, a cell style): none is lost. */
  private sameUnseen(a: number, b: number): boolean {
    const rest = (n: number) => {
      const xf = this.cells[n] ?? "";
      return [attribute(/^<[^>]*>/.exec(xf)?.[0] ?? "", "xfId") ?? "0", whole(xf, "protection")].join("|");
    };
    return rest(a) === rest(b);
  }

  private add(from: number, was: Look, look: Look): number {
    const p = this.prefix;
    const xf = this.cells[from] ?? `<${p}xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`;
    const about = /^<(?:\w+:)?xf(\s[^>]*?)?\/?>/.exec(xf)?.[1] ?? "";
    const number = (name: string) => numberAttribute(about, name) ?? 0;
    const put = (list: string[], text: string): number => {
      const there = list.indexOf(text);
      return there >= 0 ? there : list.push(text) - 1;
    };
    const set = new Map<string, string>();
    if (look.format !== was.format) {
      set.set("numFmtId", String(this.formatNumber(look.format)));
      set.set("applyNumberFormat", "1");
    }
    if (["bold", "italic", "underline", "struck", "font", "size", "color"].some((k) => look[k as "bold"] !== was[k as "bold"])) {
      set.set("fontId", String(put(this.fonts, this.fontXml(this.fonts[number("fontId")] ?? "", was, look))));
      set.set("applyFont", "1");
    }
    if (look.fill !== was.fill) {
      const solid = (hex: string) =>
        `<${p}fill><${p}patternFill patternType="solid"><${p}fgColor rgb="FF${hex.slice(1).toUpperCase()}"/><${p}bgColor indexed="64"/></${p}patternFill></${p}fill>`;
      set.set("fillId", String(look.fill === null ? 0 : put(this.fills, solid(look.fill))));
      set.set("applyFill", "1");
    }
    if (JSON.stringify(look.edges) !== JSON.stringify(was.edges)) {
      set.set("borderId", String(put(this.borders, this.borderXml(this.borders[number("borderId")] ?? "", was, look))));
      set.set("applyBorder", "1");
    }
    const aligned = (["across", "down", "wraps", "indent"] as const).some((k) => look[k] !== was[k]);
    if (aligned) set.set("applyAlignment", "1");
    let attributes = about;
    for (const [name, value] of set) attributes = `${attributes.replace(new RegExp(`\\s+${name}="[^"]*"`), "")} ${name}="${value}"`;
    const alignment = aligned ? this.alignmentXml(whole(xf, "alignment"), look) : whole(xf, "alignment");
    const inside = alignment + whole(xf, "protection") + whole(xf, "extLst");
    this.cells.push(inside === "" ? `<${p}xf${attributes}/>` : `<${p}xf${attributes}>${inside}</${p}xf>`);
    return this.looks.push(look) - 1;
  }
  private formatNumber(format: string): number {
    if (format === "General") return 0;
    for (const [id, f] of this.formats) if (f === format) return id;
    const id = Math.max(163, ...this.formats.keys()) + 1;
    this.formats.set(id, format);
    return id;
  }
  private fontXml(from: string, was: Look, look: Look): string {
    const p = this.prefix;
    const parts = new Map<string, string>();
    for (const m of (element(from, "font")?.inside ?? "").matchAll(/<(?:\w+:)?(\w+)(?:\s[^>]*)?\/>/g)) parts.set(m[1] ?? "", m[0]);
    const flag = (name: string, on: boolean) => (on ? parts.set(name, `<${p}${name}/>`) : parts.delete(name));
    if (look.bold !== was.bold) flag("b", look.bold);
    if (look.italic !== was.italic) flag("i", look.italic);
    if (look.underline !== was.underline) flag("u", look.underline);
    if (look.struck !== was.struck) flag("strike", look.struck);
    if (look.size !== was.size) parts.set("sz", `<${p}sz val="${look.size}"/>`);
    if (look.color !== was.color)
      parts.set("color", look.color === null ? `<${p}color theme="1"/>` : `<${p}color rgb="FF${look.color.slice(1).toUpperCase()}"/>`);
    if (look.font !== was.font) {
      parts.set("name", `<${p}name val="${escaped(look.font)}"/>`);
      // They say it is the theme's font, which it no longer is.
      parts.delete("scheme");
      parts.delete("family");
    }
    return `<${p}font>${FONT_ORDER.flatMap((n) => parts.get(n) ?? []).join("")}</${p}font>`;
  }
  private borderXml(from: string, was: Look, look: Look): string {
    const p = this.prefix;
    const about = /^<(?:\w+:)?border(\s[^>]*?)?\/?>/.exec(from)?.[1] ?? "";
    const sides = SIDES.map((side) => {
      const e = look.edges[side];
      if (JSON.stringify(e) === JSON.stringify(was.edges[side])) return whole(from, side) || `<${p}${side}/>`;
      if (!e) return `<${p}${side}/>`;
      const color = e.color === null ? 'auto="1"' : `rgb="FF${e.color.slice(1).toUpperCase()}"`;
      return `<${p}${side} style="${e.weight}"><${p}color ${color}/></${p}${side}>`;
    });
    return `<${p}border${about}>${sides.join("")}${whole(from, "diagonal") || `<${p}diagonal/>`}</${p}border>`;
  }
  private alignmentXml(from: string, look: Look): string {
    let attributes = (element(from, "alignment")?.attributes ?? "").replace(/\s+(?:horizontal|vertical|wrapText|indent)="[^"]*"/g, "");
    if (look.across) attributes += ` horizontal="${look.across}"`;
    if (look.down !== "bottom") attributes += ` vertical="${look.down}"`;
    if (look.wraps) attributes += ' wrapText="1"';
    if (look.indent > 0) attributes += ` indent="${look.indent}"`;
    return attributes.trim() === "" ? "" : `<${this.prefix}alignment${attributes}/>`;
  }

  /** The list of styles with those made since; everything else in it as it came. */
  written(): string {
    if (!this.grown) return this.xml;
    const p = this.prefix;
    let out = this.xml;
    const replace = (name: string, all: readonly string[]) => {
      const text = `<${p}${name} count="${all.length}">${all.join("")}</${p}${name}>`;
      const found = new RegExp(elementPattern(name).source).exec(out);
      if (found) out = out.slice(0, found.index) + text + out.slice(found.index + found[0].length);
      // Only a file without number formats of its own lacks a list; it comes first.
      else out = out.replace(/(<(?:\w+:)?styleSheet[^>]*>)/, (start) => start + text);
    };
    if (this.formats.size > 0)
      replace(
        "numFmts",
        [...this.formats].map(([id, f]) => `<${p}numFmt numFmtId="${id}" formatCode="${escaped(f)}"/>`),
      );
    replace("fonts", this.fonts);
    replace("fills", this.fills);
    replace("borders", this.borders);
    replace("cellXfs", this.cells);
    return out;
  }
}

const same = (a: Look, b: Look): boolean => {
  const key = (l: Look) => JSON.stringify({ ...l, edges: SIDES.map((s) => l.edges[s] ?? null) });
  return key(a) === key(b);
};
