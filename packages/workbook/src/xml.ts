// The little of XML that a workbook's parts need: an element by its name whatever prefix it has, its attributes and its
// text. Parts are read by looking for what is wanted, not as a whole tree, so a sheet of a hundred thousand cells stays fast,
// and nothing outside the text is ever fetched: a DOCTYPE or an entity of a file's own is not understood, so not followed.

const NAMED: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export const unescaped = (text: string): string =>
  text.includes("&")
    ? text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (all, hex?: string, decimal?: string, name?: string) => {
        if (name) return NAMED[name.toLowerCase()] ?? all;
        const point = hex ? Number.parseInt(hex, 16) : Number(decimal);
        return point <= 0x10ffff ? String.fromCodePoint(point) : "�";
      })
    : text;

/** Text as an element or an attribute may hold it: the five signs escaped, and what XML can't hold left out. */
export const escaped = (text: string): string =>
  text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what XML can't hold
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
    .replace(/[&<>"]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;"));

const patterns = new Map<string, RegExp>();
const patternOf = (id: string, make: () => RegExp): RegExp => {
  const known = patterns.get(id);
  if (known) {
    known.lastIndex = 0;
    return known;
  }
  const made = make();
  patterns.set(id, made);
  return made;
};

/** An attribute's value; null where the element hasn't got it. `name` may be a prefix's ("r:id"). */
export function attribute(attributes: string, name: string): string | null {
  const found = patternOf(`@${name}`, () => new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)).exec(attributes);
  return found ? unescaped(found[1] ?? found[2] ?? "") : null;
}
export const numberAttribute = (attributes: string, name: string): number | null => {
  const n = Number(attribute(attributes, name) ?? Number.NaN);
  return Number.isFinite(n) ? n : null;
};
export const isOn = (value: string | null): boolean => value === "1" || value === "true";

export interface Element {
  readonly attributes: string;
  readonly inside: string;
}

/** Every element of this name, in order. Not for one that holds its own kind. */
export function* elements(xml: string, name: string): Iterable<Element> {
  const pattern = new RegExp(patternOf(name, () => elementPattern(name)).source, "g");
  for (const m of xml.matchAll(pattern)) yield { attributes: m[1] ?? "", inside: m[2] ?? "" };
}
export const elementPattern = (name: string): RegExp =>
  new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, "g");
/** The first of them; null where there is none. */
export function element(xml: string, name: string): Element | null {
  for (const e of elements(xml, name)) return e;
  return null;
}

/** The text of a string or a comment: its runs joined, how it is read aloud (rPh) left out, _x000D_ and its like undone. */
export function textIn(xml: string): string {
  let text = "";
  for (const t of elements(xml.includes("rPh") ? xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "") : xml, "t"))
    text += unescaped(t.inside);
  return text.includes("_x") ? text.replace(/_x([0-9A-F]{4})_/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))) : text;
}
