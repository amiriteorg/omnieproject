import { clean, dateOf, isError, type Value } from "./value.ts";

// A value the way its cell says to show it ("#,##0.00", "0 %", "dd-mm-yyyy"), written the Danish way: 1.234,50 and a real
// minus. A format as the file holds it is always written the English way round, whatever language made it.

/** The formats a file names only by number (ECMA-376 18.8.30), the dates as Danish Excel shows them. */
export const BUILT_IN: Readonly<Record<number, string>> = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  14: "dd-mm-yyyy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm",
  19: "h:mm:ss",
  20: "hh:mm",
  21: "hh:mm:ss",
  22: "dd-mm-yyyy hh:mm",
  37: "#,##0;-#,##0",
  38: "#,##0;[Red]-#,##0",
  39: "#,##0.00;-#,##0.00",
  40: "#,##0.00;[Red]-#,##0.00",
  41: '#,##0;-#,##0;"-"',
  42: '#,##0" kr.";-#,##0" kr."',
  43: '#,##0.00;-#,##0.00;"-"',
  44: '#,##0.00" kr.";-#,##0.00" kr."',
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mm:ss.0",
  48: "##0.0E+0",
  49: "@",
};

const MONTHS = "januar februar marts april maj juni juli august september oktober november december".split(" ");
const DAYS = "søndag mandag tirsdag onsdag torsdag fredag lørdag".split(" ");
const MINUS = "−";

/** One sign of a format, or something it says as it is. */
type Piece =
  | { readonly kind: "said"; readonly text: string }
  | { readonly kind: "sign"; readonly sign: string }
  | { readonly kind: "elapsed"; readonly unit: string; readonly width: number };
interface Section {
  readonly pieces: readonly Piece[];
  /** "[>=100]", where the section has one. */
  readonly when: { readonly sign: string; readonly than: number } | null;
  /** "[Red]": the colour it writes in. */
  readonly color: string | null;
}
/** The eight colours a format may name. Red is most often a figure below zero: a red that reads on white. */
const COLORS: Readonly<Record<string, string>> = {
  red: "#c42f1a",
  black: "#000000",
  white: "#ffffff",
  blue: "#0000ff",
  green: "#00a000",
  cyan: "#00a0a0",
  magenta: "#c000c0",
  yellow: "#b59b00",
};

/** Its sections (above zero; below; zero; text), quotes and escapes kept whole. */
function sectionsOf(format: string): string[] {
  const parts = [""];
  let quoted = false;
  for (let i = 0; i < format.length; i++) {
    const c = format[i] ?? "";
    const last = parts.length - 1;
    if (c === "\\" && !quoted) {
      parts[last] += c + (format[++i] ?? "");
      continue;
    }
    if (c === '"') quoted = !quoted;
    if (c === ";" && !quoted) parts.push("");
    else parts[last] += c;
  }
  return parts;
}

function read(section: string): Section {
  const pieces: Piece[] = [];
  let when: Section["when"] = null;
  let color: string | null = null;
  for (let i = 0; i < section.length; i++) {
    const c = section[i] ?? "";
    if (c === '"') {
      const end = section.indexOf('"', i + 1);
      const to = end < 0 ? section.length : end;
      pieces.push({ kind: "said", text: section.slice(i + 1, to) });
      i = to;
    } else if (c === "\\") pieces.push({ kind: "said", text: section[++i] ?? "" });
    else if (c === "_" || c === "*")
      // A space as wide as a sign, or a sign that fills the cell: neither is anything to say.
      i += 1;
    else if (c === "[") {
      const end = section.indexOf("]", i);
      const inside = section.slice(i + 1, end < 0 ? undefined : end);
      i = end < 0 ? section.length : end;
      const money = /^\$([^-]*)/.exec(inside);
      const condition = /^(<>|<=|>=|<|>|=)\s*(-?[\d.]+)$/.exec(inside);
      if (money) pieces.push({ kind: "said", text: money[1] ?? "" });
      else if (condition) when = { sign: condition[1] ?? "=", than: Number(condition[2]) };
      else if (/^(h+|m+|s+)$/i.test(inside)) pieces.push({ kind: "elapsed", unit: inside.charAt(0).toLowerCase(), width: inside.length });
      else color = COLORS[inside.toLowerCase()] ?? color;
    } else pieces.push({ kind: "sign", sign: c });
  }
  return { pieces, when, color };
}

const cache = new Map<string, readonly Section[]>();
function sections(format: string): readonly Section[] {
  const known = cache.get(format);
  if (known) return known;
  const made = sectionsOf(format).map(read);
  if (cache.size > 2000) cache.clear();
  cache.set(format, made);
  return made;
}
const signs = (s: Section) => s.pieces.flatMap((p) => (p.kind === "sign" ? [p.sign] : [])).join("");

/** Whether a format shows a date or a time. */
export function isDateFormat(format: string): boolean {
  const [first] = sections(format);
  if (!first) return false;
  const all = signs(first);
  if (/^general$/i.test(all.trim())) return false;
  return (/[ymdhs]/i.test(all) || first.pieces.some((p) => p.kind === "elapsed")) && !/[#0?]/.test(all.replace(/\.0+/, ""));
}

/** As Excel shows a number with no format: ten figures, nine of them after the comma at most, no thousands separator. */
function general(n: number): string {
  if (n === 0) return "0";
  const size = Math.abs(n);
  if (size >= 1e15 || size < 1e-9) return n.toExponential(5).replace(".", ",");
  const digits = Math.max(0, Math.min(9, 9 - Math.floor(Math.log10(size))));
  return String(Number(n.toFixed(digits))).replace(".", ",");
}

/** `n`, not below zero, with the figures "#,##0.00" asks for. */
function figures(n: number, asked: string): string {
  const [whole = "", part = ""] = asked.split(".");
  const by = 10 ** part.length;
  const [int = "0", fraction = ""] = (Math.round(clean(n * by)) / by).toFixed(part.length).split(".");
  const least = (part.match(/0/g) ?? []).length;
  let kept = fraction;
  while (kept.length > least && kept.endsWith("0")) kept = kept.slice(0, -1);
  const zeros = (whole.match(/0/g) ?? []).length;
  let shown = int === "0" && zeros === 0 ? "" : int.padStart(zeros, "0");
  if (whole.includes(",")) shown = shown.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return kept === "" ? shown : `${shown},${kept}`;
}

/** The closest fraction with a denominator of one or two figures. */
function fraction(n: number, two: boolean): string {
  const whole = Math.floor(n);
  let best = { over: 0, under: 1, off: Number.POSITIVE_INFINITY };
  for (let under = 1; under <= (two ? 99 : 9); under++) {
    const over = Math.round((n - whole) * under);
    const off = Math.abs(n - whole - over / under);
    if (off < best.off - 1e-12) best = { over, under, off };
  }
  if (best.over === 0) return String(whole);
  if (best.over === best.under) return String(whole + 1);
  return `${whole > 0 ? `${whole} ` : ""}${best.over}/${best.under}`;
}

const HOLDS: Readonly<Record<string, (n: number, than: number) => boolean>> = {
  "<": (n, than) => n < than,
  ">": (n, than) => n > than,
  "<=": (n, than) => n <= than,
  ">=": (n, than) => n >= than,
  "=": (n, than) => n === than,
  "<>": (n, than) => n !== than,
};

/** The section a number is shown by, and whether its minus is still to be said (a section for below zero says its own). */
function chosen(n: number, all: readonly Section[]): { readonly section: Section; readonly minus: boolean } | null {
  const [first, second, third] = all;
  if (!first) return null;
  if (all.some((s) => s.when)) {
    const fits = all.find((s) => s.when && HOLDS[s.when.sign]?.(n, s.when.than)) ?? all.find((s) => !s.when) ?? first;
    return { section: fits, minus: n < 0 && !(fits.when && fits.when.than <= 0 && fits.when.sign.startsWith("<")) };
  }
  if (n < 0 && second && !signs(second).includes("@")) return { section: second, minus: false };
  if (n === 0 && third) return { section: third, minus: false };
  return { section: first, minus: n < 0 };
}

/** The colour a number's format writes it in ("[Red]"); null where it names none. */
export function colorOf(value: Value, format: string): string | null {
  return typeof value === "number" && format.includes("[") ? (chosen(value, sections(format))?.section.color ?? null) : null;
}

export function showNumber(n: number, format: string): string {
  const pick = chosen(n, sections(format));
  if (!pick) return general(n);
  const { section } = pick;
  const asked = signs(section);
  if (isDateFormat(format)) return n < 0 ? "########" : showDate(n, section);
  const minus = pick.minus ? MINUS : "";
  const size = Math.abs(n);
  const spoken = (number: string, isNumber: (sign: string) => boolean) => {
    let out = "";
    let said = false;
    for (const p of section.pieces) {
      if (p.kind === "said") out += p.text;
      else if (p.kind === "sign" && !isNumber(p.sign)) out += p.sign;
      else if (!said) {
        out += number;
        said = true;
      }
    }
    return out;
  };
  if (/general/i.test(asked)) return (minus + spoken(general(size), (s) => /[general]/i.test(s))).trim();
  if (asked.trim() === "@") return minus + general(size);
  const core = asked.replace(/[^#0?.,]/g, "");
  if (core === "") return (minus + spoken("", () => false)).trim();
  if (/E[+-]/i.test(asked)) {
    const digits = (/\.([#0?]*)E/i.exec(asked)?.[1] ?? "").length;
    return (
      minus +
      size
        .toExponential(digits)
        .replace(".", ",")
        .replace(/e([+-])(\d)$/, "E$10$2")
        .replace("e", "E")
    );
  }
  if (asked.includes("/")) return minus + fraction(size, /\?\?/.test(asked));
  const percents = asked.length - asked.replaceAll("%", "").length;
  let shown = size * 100 ** percents;
  let wanted = core;
  // A comma after the last figure means thousands: "#,##0," shows 1.500.000 as 1.500.
  while (wanted.endsWith(",")) {
    wanted = wanted.slice(0, -1);
    shown /= 1000;
  }
  const number = figures(shown, wanted);
  const nothing = !/[1-9]/.test(number);
  const out = spoken(number, (s) => "#0?.,".includes(s));
  return ((nothing ? "" : minus) + out).replaceAll("-", MINUS).trim();
}

function showDate(serial: number, section: Section): string {
  const d = dateOf(serial);
  const pad = (n: number, width: number) => String(n).padStart(width, "0");
  const { pieces } = section;
  const twelve = /am\/pm|a\/p/i.test(signs(section));
  let out = "";
  let before = "";
  for (let i = 0; i < pieces.length; ) {
    const p = pieces[i];
    if (!p) break;
    if (p.kind === "said") {
      out += p.text;
      i += 1;
      continue;
    }
    if (p.kind === "elapsed") {
      const seconds = Math.round(serial * 86_400);
      out += pad(p.unit === "h" ? Math.floor(seconds / 3600) : p.unit === "m" ? Math.floor(seconds / 60) : seconds, p.width);
      before = p.unit;
      i += 1;
      continue;
    }
    const letter = p.sign.toLowerCase();
    if (!"ymdhsa".includes(letter)) {
      out += p.sign;
      i += 1;
      continue;
    }
    let width = 0;
    const same = (at: number) => {
      const q = pieces[at];
      return q?.kind === "sign" && q.sign.toLowerCase() === letter;
    };
    while (same(i)) {
      width += 1;
      i += 1;
    }
    if (letter === "a") {
      while (pieces[i]?.kind === "sign" && /[/pm]/i.test((pieces[i] as { sign: string }).sign)) i += 1;
      out += d.getUTCHours() < 12 ? "AM" : "PM";
      continue;
    }
    if (letter === "m") {
      const next = pieces.slice(i).find((q) => q.kind === "sign" && /[ymdhs]/i.test(q.sign));
      // After hours or before seconds, m is minutes.
      if (before === "h" || (next?.kind === "sign" && next.sign.toLowerCase() === "s")) out += pad(d.getUTCMinutes(), Math.min(width, 2));
      else {
        const name = MONTHS[d.getUTCMonth()] ?? "";
        out += width <= 2 ? pad(d.getUTCMonth() + 1, width) : width === 3 ? name.slice(0, 3) : width === 5 ? name.slice(0, 1) : name;
      }
      before = "m";
      continue;
    }
    if (letter === "d") {
      const name = DAYS[d.getUTCDay()] ?? "";
      out += width <= 2 ? pad(d.getUTCDate(), width) : width === 3 ? name.slice(0, 3) : name;
    } else if (letter === "y") out += width <= 2 ? String(d.getUTCFullYear()).slice(-2) : String(d.getUTCFullYear());
    else if (letter === "h") out += pad(twelve ? d.getUTCHours() % 12 || 12 : d.getUTCHours(), Math.min(width, 2));
    else if (letter === "s") {
      out += pad(d.getUTCSeconds(), Math.min(width, 2));
      const dot = pieces[i];
      if (dot?.kind === "sign" && dot.sign === ".") {
        let places = 0;
        while (pieces[i + 1 + places]?.kind === "sign" && (pieces[i + 1 + places] as { sign: string }).sign === "0") places += 1;
        if (places > 0) {
          out += `,${pad(Math.floor(d.getUTCMilliseconds() / 10 ** Math.max(0, 3 - places)), Math.min(3, places))}`;
          i += 1 + places;
        }
      }
    }
    before = letter;
  }
  return out;
}

/** What a cell shows. */
export function show(value: Value, format = "General"): string {
  if (value === null) return "";
  if (isError(value)) return value.code;
  if (typeof value === "boolean") return value ? "SAND" : "FALSK";
  if (typeof value === "number") return showNumber(value, format);
  const all = sections(format);
  const own = all.length > 3 ? all[3] : all.length === 1 && all[0] && signs(all[0]).includes("@") ? all[0] : null;
  if (!own) return value;
  return own.pieces.map((p) => (p.kind === "said" ? p.text : p.kind === "sign" ? (p.sign === "@" ? value : p.sign) : "")).join("");
}

/** TEXT() is given its format as its author's Excel writes numbers: "0,00" and "#.##0" are the Danish way round. */
export const writtenFormat = (format: string): string =>
  /#\.##0|0,0{1,2}(?!0)/.test(format) && !/#,##0/.test(format) ? format.replace(/[.,]/g, (c) => (c === "." ? "," : ".")) : format;
