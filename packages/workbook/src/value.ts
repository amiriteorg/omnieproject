// What a cell holds, and how Excel turns one kind of value into another. Numbers are JavaScript doubles, as Excel's are:
// this package's measure is to give the answer Excel gives, last bits included. Omnie's own money (packages/finance) stays
// exact decimals; a workbook's figure read into a record goes through its parser first.

export const ERROR_CODES = ["#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#N/A", "#NUM!", "#NULL!", "#SPILL!", "#CALC!"] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** An error as a cell's value. One object per code, so two of the same are the same. */
export class CellError {
  readonly code: string;
  private constructor(code: string) {
    this.code = code;
  }
  private static readonly made = new Map<string, CellError>();
  static of(code: ErrorCode | (string & {})): CellError {
    const known = CellError.made.get(code);
    if (known) return known;
    const made = new CellError(code);
    CellError.made.set(code, made);
    return made;
  }
  toString(): string {
    return this.code;
  }
}

export type Value = number | string | boolean | CellError | null;

export const isError = (v: unknown): v is CellError => v instanceof CellError;

/** A double as Excel shows and compares it: 15 significant digits, so 0.1 + 0.2 is 0.3. */
export function clean(n: number): number {
  const x = Number(n.toPrecision(15));
  return Number.isFinite(x) ? x : n;
}

// ── Dates: days since 30 December 1899, as Excel counts from March 1900 on ───────────────────────────────────────────

const EPOCH = Date.UTC(1899, 11, 30);
const DAY = 86_400_000;

export const dateOf = (serial: number): Date => new Date(EPOCH + Math.round(serial * DAY));

/** The serial of a date; a month or a day outside its range rolls over, as DATE()'s do. */
export function serialOf(year: number, monthIndex: number, day: number): number {
  const at = new Date(Date.UTC(2000, 0, 1));
  at.setUTCFullYear(year, monthIndex, day);
  return Math.round((at.getTime() - EPOCH) / DAY);
}

// ── Text read as a number, the Danish way ───────────────────────────────────────────────────────────────────────────

const THOUSANDS = /^[-+]?\d{1,3}(\.\d{3})+(,\d+)?$/;
const COMMA = /^[-+]?\d*,\d+$/;
const PLAIN = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

/** "1.250,50", "12 %", "kr. 90", "24-12-2026" and "2026-12-24" as numbers; null where the text isn't one. */
export function numberIn(text: string): number | null {
  let t = text.trim();
  const percent = t.endsWith("%");
  if (percent) t = t.slice(0, -1);
  t = t
    .replace(/^kr\.?\s*|\s*kr\.?$/gi, "")
    .replace(/[\s ]/g, "")
    .replace("−", "-");
  if (t === "") return null;
  if (THOUSANDS.test(t)) t = t.replaceAll(".", "").replace(",", ".");
  else if (COMMA.test(t)) t = t.replace(",", ".");
  else {
    const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/.exec(t);
    if (dmy) return dated(yearOf(Number(dmy[3])), Number(dmy[2]), Number(dmy[1]));
    const iso = /^(\d{4})-(\d\d)-(\d\d)$/.exec(t);
    if (iso) return dated(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  if (!PLAIN.test(t)) return null;
  return percent ? Number(t) / 100 : Number(t);
}

const yearOf = (y: number) => (y < 100 ? 2000 + y : y);
/** A real date only: 31-02 isn't one, and stays text. */
function dated(year: number, month: number, day: number): number | null {
  const serial = serialOf(year, month - 1, day);
  const back = dateOf(serial);
  return back.getUTCMonth() === month - 1 && back.getUTCDate() === day ? serial : null;
}

// ── One kind into another ───────────────────────────────────────────────────────────────────────────────────────────

export function toNumber(v: Value): number | CellError {
  if (v === null) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (isError(v)) return v;
  return numberIn(v) ?? CellError.of("#VALUE!");
}

/** As text in a formula ("Type " & 1,5): a number in the Danish way, without a thousands separator. */
export function toText(v: Value): string | CellError {
  if (v === null) return "";
  if (typeof v === "number") return String(clean(v)).replace(".", ",");
  if (typeof v === "boolean") return v ? "SAND" : "FALSK";
  return v;
}

export function toBoolean(v: Value): boolean | CellError {
  if (v === null) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (isError(v)) return v;
  if (/^(true|sand)$/i.test(v)) return true;
  if (/^(false|falsk)$/i.test(v)) return false;
  return CellError.of("#VALUE!");
}

/** Numbers before text before SAND and FALSK, as Excel orders them. */
export const rank = (v: Value): number => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);

/** Which comes first: below 0, 0 or above 0. An empty cell counts as the other side's empty: 0, "" or FALSK. */
export function compare(a: Value, b: Value): number {
  const empty = (other: Value): Value => (typeof other === "string" ? "" : typeof other === "boolean" ? false : 0);
  const x = a ?? empty(b);
  const y = b ?? empty(a);
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  if (typeof x === "string" && typeof y === "string") {
    const [p, q] = [x.toLowerCase(), y.toLowerCase()];
    return p === q ? 0 : p.localeCompare(q, "da");
  }
  const difference = Number(x) - Number(y);
  return Math.abs(difference) <= 1e-15 * Math.max(Math.abs(Number(x)), Math.abs(Number(y))) ? 0 : difference;
}

/** Whether two answers are the same: errors by their code, an empty text as an empty cell, and numbers to nine digits, as a
 * sum's last bits hang on the order it is added in. */
export function same(a: Value, b: Value): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  return (a === null || a === "") && (b === null || b === "");
}
