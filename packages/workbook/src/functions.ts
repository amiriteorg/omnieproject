import { showNumber, writtenFormat } from "./format.ts";
import {
  type Argument,
  ArrayGrid,
  booleanOf,
  build,
  each,
  Fault,
  type Grid,
  gridOf,
  isGrid,
  mapped,
  numberOf,
  numbers,
  single,
  textOf,
} from "./grid.ts";
import { CellError, clean, compare, dateOf, isError, numberIn, rank, serialOf, toBoolean, toNumber, toText, type Value } from "./value.ts";

// The functions a workbook's formulas call, by their English names. What a function does with an empty cell, a text in a
// cell or an error is Excel's way of it, and the public workbooks are its test (book.test.ts, corpus). The ones that must see
// the formula itself (IF, OFFSET, TODAY and their kin) are in book.ts.

export type WorkbookFunction = (...args: Argument[]) => Value | Grid;

const NA = CellError.of("#N/A");
const fail = (code: Parameters<typeof CellError.of>[0]): never => {
  throw new Fault(CellError.of(code));
};

// ── Adding up ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Added with the lost bits carried along (Kahan), so a long column ends where Excel's does. */
function sum(values: readonly number[]): number {
  let total = 0;
  let lost = 0;
  for (const v of values) {
    const next = v - lost;
    const sofar = total + next;
    lost = sofar - total - next;
    total = sofar;
  }
  return total;
}
const mean = (v: readonly number[]): number => (v.length > 0 ? sum(v) / v.length : fail("#DIV/0!"));
const variance = (v: readonly number[], whole: boolean): number => {
  const by = v.length - (whole ? 0 : 1);
  if (by <= 0) return fail("#DIV/0!");
  const m = mean(v);
  return sum(v.map((x) => (x - m) ** 2)) / by;
};
const sorted = (a: Argument) => numbers([a]).sort((x, y) => x - y);
const share = (v: readonly number[], part: number): number => {
  if (v.length === 0 || part < 0 || part > 1) return fail("#NUM!");
  const at = part * (v.length - 1);
  const low = Math.floor(at);
  const from = v[low] ?? 0;
  return from + (at - low) * ((v[low + 1] ?? from) - from);
};

// ── Rounding, on what Excel shows (15 digits), so 1.005 rounds up ──────────────────────────────────────────────────────

const rounded = (x: number, digits: number, how: (scaled: number) => number): number => {
  const by = 10 ** digits;
  return clean(how(clean(x * by)) / by);
};
const nearest = (y: number) => Math.sign(y) * Math.round(Math.abs(y));
const outward = (y: number) => Math.sign(y) * Math.ceil(Math.abs(y));
const step = (how: (y: number) => number): WorkbookFunction => {
  return (x, significance) => {
    const by = Math.abs(numberOf(significance, 1));
    return by === 0 ? 0 : clean(how(clean(numberOf(x) / by)) * by);
  };
};

// ── Criteria: ">100", "Stål*", 12 ──────────────────────────────────────────────────────────────────────────────────────

const wild = (text: string, flags = "i", whole = true): RegExp => {
  const body = text.replace(/~([*?~])|([*?])|([.+^${}()|[\]\\])/g, (_, escaped?: string, any?: string, special?: string) => {
    if (escaped) return `\\${escaped}`;
    if (any) return any === "*" ? "[\\s\\S]*" : "[\\s\\S]";
    return `\\${special ?? ""}`;
  });
  return new RegExp(whole ? `^${body}$` : body, flags);
};

type Test = (v: Value) => boolean;
const holds = (sign: string, order: number): boolean =>
  sign === "="
    ? order === 0
    : sign === "<>"
      ? order !== 0
      : sign === "<"
        ? order < 0
        : sign === ">"
          ? order > 0
          : sign === "<="
            ? order <= 0
            : order >= 0;

export function criterion(given: Argument): Test {
  const c = single(given) ?? 0;
  if (typeof c !== "string") return (v) => v !== null && rank(v) === rank(c) && compare(v, c) === 0;
  const [, written, text = ""] = /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(c) ?? [];
  const sign = written ?? "=";
  const equality = sign === "=" || sign === "<>";
  const n = numberIn(text);
  if (n !== null)
    return (v) => {
      const x = equality && typeof v === "string" ? numberIn(v) : v;
      if (sign === "<>") return x !== n;
      return typeof x === "number" && holds(sign, compare(x, n));
    };
  if (!equality) return (v) => typeof v === "string" && holds(sign, compare(v, text));
  if (text === "") return (v) => (v === null || v === "") === (sign === "=");
  const like = wild(text);
  return (v) => (typeof v === "string" && like.test(v)) === (sign === "=");
}

/** The numbers of `from` where every pair (an area, a criterion) holds; how many hold, where `from` is null. */
function matching(pairs: readonly Argument[], from: Grid | null): number[] {
  const tests: { grid: Grid; test: Test }[] = [];
  for (let i = 0; i < pairs.length; i += 2) tests.push({ grid: gridOf(pairs[i]).used(), test: criterion(pairs[i + 1]) });
  const rows = Math.max(...tests.map((t) => t.grid.rows));
  const columns = Math.max(...tests.map((t) => t.grid.columns));
  const found: number[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++) {
      if (!tests.every((t) => t.test(t.grid.at(r, c)))) continue;
      const v = from ? from.at(r, c) : 1;
      if (isError(v)) throw new Fault(v);
      if (typeof v === "number") found.push(v);
    }
  return found;
}

/** Where a criterion is a list ({"a","b"}), an answer for each. */
const listed = (pairs: readonly Argument[], answer: (pairs: readonly Argument[]) => Value): Value | Grid => {
  const at = pairs.findIndex((a, i) => i % 2 === 1 && a instanceof ArrayGrid && a.rows * a.columns > 1);
  if (at < 0) return answer(pairs);
  return mapped(pairs[at], (v) => answer(pairs.map((a, i) => (i === at ? v : a))));
};

/** `sums` from its first cell, as large as `tested`: SUMIF takes its size from what it tests. */
const alongside = (sums: Argument, tested: Argument): Grid => {
  const [from, like] = [gridOf(sums), gridOf(tested).used()];
  return { rows: like.rows, columns: like.columns, at: (r, c) => from.at(r, c), values: () => from.values(), used: () => from };
};

// ── Looking up ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const lineOf = (g: Grid) => {
  const down = g.rows >= g.columns;
  return { length: down ? g.rows : g.columns, at: (i: number) => (down ? g.at(i, 0) : g.at(0, i)), down };
};
type Line = Pick<ReturnType<typeof lineOf>, "length" | "at">;

/** 0: the same. 1: the last not above, in a rising list. -1: the last not below, in a falling one. -1 where none is. */
function find(wanted: Value, line: Line, mode: number): number {
  if (isError(wanted)) throw new Fault(wanted);
  if (mode === 0) {
    const test = criterion(typeof wanted === "string" ? `=${wanted}` : wanted);
    for (let i = 0; i < line.length; i++) if (test(line.at(i))) return i;
    return -1;
  }
  let best = -1;
  for (let i = 0; i < line.length; i++) {
    const v = line.at(i);
    if (v === null || rank(v) !== rank(wanted)) continue;
    const order = compare(v, wanted);
    if (mode > 0 ? order > 0 : order < 0) break;
    best = i;
  }
  return best;
}

/** XLOOKUP's and XMATCH's: the same, else (-1) the next below or (1) above, in any order; 2 takes * and ?. */
function findAny(wanted: Value, line: Line, mode: number): number {
  if (mode === 2) return find(wanted, line, 0);
  if (isError(wanted)) throw new Fault(wanted);
  let best = -1;
  for (let i = 0; i < line.length; i++) {
    const v = line.at(i);
    if (v === null || rank(v) !== rank(wanted)) continue;
    const order = compare(v, wanted);
    if (order === 0) return i;
    if (mode === 0 || Math.sign(order) !== Math.sign(mode)) continue;
    if (best < 0 || Math.sign(compare(line.at(best), v)) === Math.sign(mode)) best = i;
  }
  return best;
}

const part = (g: Grid, row: number, column: number, rows: number, columns: number): Value | Grid =>
  rows === 1 && columns === 1 ? g.at(row, column) : build(rows, columns, (r, c) => g.at(row + r, column + c));

const lookup =
  (down: boolean): WorkbookFunction =>
  (wanted, table, index, near) => {
    const whole = gridOf(table);
    const g = whole.used();
    const line: Line = down ? { length: g.rows, at: (i) => g.at(i, 0) } : { length: g.columns, at: (i) => g.at(0, i) };
    const at = find(single(wanted), line, booleanOf(near, true) ? 1 : 0);
    if (at < 0) return NA;
    const n = Math.trunc(numberOf(index));
    if (n < 1) return CellError.of("#VALUE!");
    if (n > (down ? whole.columns : whole.rows)) return CellError.of("#REF!");
    return down ? g.at(at, n - 1) : g.at(n - 1, at);
  };

// ── Dates ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const parts = (serial: number) => {
  const d = dateOf(Math.floor(serial));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate(), weekday: d.getUTCDay() };
};
const monthEnd = (year: number, month: number) => serialOf(year, month + 1, 0);
const isoWeek = (serial: number): number => {
  const day = Math.floor(serial);
  // The week a date is in is the year's week of its Thursday.
  const thursday = day - ((parts(day).weekday + 6) % 7) + 3;
  return Math.floor((thursday - serialOf(parts(thursday).year, 0, 1)) / 7) + 1;
};
const holidays = (a: Argument): Set<number> => new Set(a === undefined ? [] : numbers([a]).map(Math.floor));
const isWorkday = (serial: number, off: Set<number>) => {
  const { weekday } = parts(serial);
  return weekday !== 0 && weekday !== 6 && !off.has(serial);
};
const clock = (serial: number) => Math.round((((serial % 1) + 1) % 1) * 86_400) % 86_400;
const ofDate = (take: (p: ReturnType<typeof parts>) => number): WorkbookFunction => {
  return (a) =>
    mapped(a, (v) => {
      const n = toNumber(v);
      return isError(n) ? n : n < 0 ? CellError.of("#NUM!") : take(parts(n));
    });
};

// ── Loans ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const payment = (rate: number, periods: number, now: number, later: number, start: number): number =>
  rate === 0
    ? -(now + later) / periods
    : -(rate * (now * (1 + rate) ** periods + later)) / ((1 + rate * start) * ((1 + rate) ** periods - 1));

/** The rate at which `f` is 0, by halving from between -99 % and as high as it takes. */
function rateWhere(f: (rate: number) => number): number {
  let low = -0.99;
  let high = 1;
  let atLow = f(low);
  for (let i = 0; i < 60 && atLow * f(high) > 0; i++) high *= 1.6;
  if (!(atLow * f(high) <= 0)) return fail("#NUM!");
  for (let i = 0; i < 200; i++) {
    const middle = (low + high) / 2;
    const at = f(middle);
    if (atLow * at <= 0) high = middle;
    else {
      low = middle;
      atLow = at;
    }
  }
  return (low + high) / 2;
}

// ── The table ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const onNumber = (f: (n: number) => number): WorkbookFunction => {
  return (a) =>
    mapped(a, (v) => {
      const n = toNumber(v);
      if (isError(n)) return n;
      const answer = f(n);
      return Number.isFinite(answer) ? answer : CellError.of("#NUM!");
    });
};
const onText = (f: (text: string) => Value): WorkbookFunction => {
  return (a) =>
    mapped(a, (v) => {
      const t = toText(v);
      return isError(t) ? t : f(t);
    });
};
const asks = (f: (v: Value) => boolean): WorkbookFunction => {
  return (a) => mapped(a, f);
};
/** AND, OR and XOR: text in cells and empty cells are passed over; an error is the answer. */
const truths = (args: readonly Argument[]): boolean[] => {
  const found: boolean[] = [];
  for (const [v, fromCells] of each(args)) {
    if (v === null || (fromCells && typeof v === "string")) continue;
    const b = toBoolean(v);
    if (isError(b)) throw new Fault(b);
    found.push(b);
  }
  return found;
};

/** What SUBTOTAL's first argument asks for; it is worked out in book.ts, which sees the cells and not only their values. */
export const TOTALS: Readonly<Record<number, string>> = {
  1: "AVERAGE",
  2: "COUNT",
  3: "COUNTA",
  4: "MAX",
  5: "MIN",
  6: "PRODUCT",
  7: "STDEV",
  8: "STDEVP",
  9: "SUM",
  10: "VAR",
  11: "VARP",
};

const table: Record<string, WorkbookFunction> = {
  SUM: (...a) => sum(numbers(a)),
  AVERAGE: (...a) => mean(numbers(a)),
  COUNT: (...a) => {
    let n = 0;
    for (const [v, fromCells] of each(a)) if (typeof v === "number" || (!fromCells && v !== null && !isError(toNumber(v)))) n += 1;
    return n;
  },
  COUNTA: (...a) => {
    let n = 0;
    for (const [v] of each(a)) if (v !== null) n += 1;
    return n;
  },
  COUNTBLANK: (a) => {
    const g = gridOf(a);
    let filled = 0;
    for (const v of g.values()) if (v !== null && v !== "") filled += 1;
    return g.rows * g.columns - filled;
  },
  MIN: (...a) => numbers(a).reduce((x, y) => Math.min(x, y), Number.POSITIVE_INFINITY),
  MAX: (...a) => numbers(a).reduce((x, y) => Math.max(x, y), Number.NEGATIVE_INFINITY),
  PRODUCT: (...a) => {
    const v = numbers(a);
    return v.length > 0 ? v.reduce((x, y) => x * y, 1) : 0;
  },
  SUMSQ: (...a) => sum(numbers(a).map((x) => x * x)),
  MEDIAN: (...a) => {
    const v = numbers(a).sort((x, y) => x - y);
    return share(v, 0.5);
  },
  STDEV: (...a) => Math.sqrt(variance(numbers(a), false)),
  STDEVP: (...a) => Math.sqrt(variance(numbers(a), true)),
  VAR: (...a) => variance(numbers(a), false),
  VARP: (...a) => variance(numbers(a), true),
  LARGE: (a, k) => sorted(a).at(-Math.ceil(numberOf(k))) ?? fail("#NUM!"),
  SMALL: (a, k) => sorted(a)[Math.ceil(numberOf(k)) - 1] ?? fail("#NUM!"),
  RANK: (x, list, rising) => {
    const [n, all] = [numberOf(x), numbers([list])];
    if (!all.includes(n)) return NA;
    return 1 + all.filter((y) => (numberOf(rising) !== 0 ? y < n : y > n)).length;
  },
  PERCENTILE: (a, k) => share(sorted(a), numberOf(k)),
  QUARTILE: (a, k) => share(sorted(a), Math.trunc(numberOf(k)) / 4),
  SUMPRODUCT: (...a) => {
    const grids = a.map((x) => gridOf(x).used());
    const [first] = a.map(gridOf);
    if (!first || a.map(gridOf).some((g) => g.rows !== first.rows || g.columns !== first.columns)) return fail("#VALUE!");
    const products: number[] = [];
    const [rows, columns] = [Math.max(...grids.map((g) => g.rows)), Math.max(...grids.map((g) => g.columns))];
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < columns; c++) {
        let product = 1;
        for (const g of grids) {
          const v = g.at(r, c);
          if (isError(v)) throw new Fault(v);
          product *= typeof v === "number" ? v : 0;
        }
        products.push(product);
      }
    return sum(products);
  },
  SUMIF: (tested, c, sums) =>
    listed([tested, c], (p) => sum(matching(p, sums === undefined ? gridOf(tested).used() : alongside(sums, tested)))),
  SUMIFS: (sums, ...p) => listed(p, (q) => sum(matching(q, gridOf(sums)))),
  COUNTIF: (tested, c) => {
    // The empty cells past what the sheet uses count too, where the criterion is that a cell is empty.
    const g = gridOf(tested);
    return listed([tested, c], (p) => {
      const test = criterion(p[1]);
      const used = g.used();
      const beyond = test(null) ? g.rows * g.columns - used.rows * used.columns : 0;
      return matching(p, null).length + beyond;
    });
  },
  COUNTIFS: (...p) => listed(p, (q) => matching(q, null).length),
  AVERAGEIF: (tested, c, means) => mean(matching([tested, c], means === undefined ? gridOf(tested).used() : alongside(means, tested))),
  AVERAGEIFS: (means, ...p) => mean(matching(p, gridOf(means))),
  MAXIFS: (of, ...p) => matching(p, gridOf(of)).reduce((x, y) => Math.max(x, y), Number.NEGATIVE_INFINITY),
  MINIFS: (of, ...p) => matching(p, gridOf(of)).reduce((x, y) => Math.min(x, y), Number.POSITIVE_INFINITY),

  ROUND: (x, d) => rounded(numberOf(x), Math.trunc(numberOf(d)), nearest),
  ROUNDUP: (x, d) => rounded(numberOf(x), Math.trunc(numberOf(d)), outward),
  ROUNDDOWN: (x, d) => rounded(numberOf(x), Math.trunc(numberOf(d)), Math.trunc),
  TRUNC: (x, d) => rounded(numberOf(x), Math.trunc(numberOf(d)), Math.trunc),
  MROUND: step(nearest),
  CEILING: step(Math.ceil),
  FLOOR: step(Math.floor),
  EVEN: (x) => 2 * outward(numberOf(x) / 2),
  INT: onNumber((n) => Math.floor(clean(n))),
  ABS: onNumber(Math.abs),
  SIGN: onNumber(Math.sign),
  SQRT: onNumber(Math.sqrt),
  EXP: onNumber(Math.exp),
  LN: onNumber((n) => (n > 0 ? Math.log(n) : Number.NaN)),
  LOG10: onNumber((n) => (n > 0 ? Math.log10(n) : Number.NaN)),
  LOG: (x, base) => {
    const [n, b] = [numberOf(x), numberOf(base, 10)];
    return n > 0 && b > 0 && b !== 1 ? clean(Math.log(n) / Math.log(b)) : fail("#NUM!");
  },
  POWER: (x, y) => {
    const v = numberOf(x) ** numberOf(y);
    return Number.isFinite(v) ? v : fail("#NUM!");
  },
  MOD: (x, y) => {
    const [n, by] = [numberOf(x), numberOf(y)];
    return by === 0 ? fail("#DIV/0!") : clean(n - by * Math.floor(clean(n / by)));
  },
  PI: () => Math.PI,
  SIN: onNumber(Math.sin),
  COS: onNumber(Math.cos),
  TAN: onNumber(Math.tan),
  ASIN: onNumber(Math.asin),
  ACOS: onNumber(Math.acos),
  ATAN: onNumber(Math.atan),
  ATAN2: (x, y) => Math.atan2(numberOf(y), numberOf(x)),
  RADIANS: onNumber((n) => (n * Math.PI) / 180),
  DEGREES: onNumber((n) => (n * 180) / Math.PI),

  AND: (...a) => truths(a).every(Boolean),
  OR: (...a) => truths(a).some(Boolean),
  XOR: (...a) => truths(a).filter(Boolean).length % 2 === 1,
  NOT: (a) =>
    mapped(a, (v) => {
      const b = toBoolean(v);
      return isError(b) ? b : !b;
    }),
  TRUE: () => true,
  FALSE: () => false,

  VLOOKUP: lookup(true),
  HLOOKUP: lookup(false),
  MATCH: (wanted, list, mode) => {
    const at = find(single(wanted), lineOf(gridOf(list).used()), Math.sign(numberOf(mode, 1)));
    return at < 0 ? NA : at + 1;
  },
  XMATCH: (wanted, list, mode) => {
    const at = findAny(single(wanted), lineOf(gridOf(list).used()), numberOf(mode));
    return at < 0 ? NA : at + 1;
  },
  XLOOKUP: (wanted, list, answers, none, mode) => {
    const searched = gridOf(list);
    const from = gridOf(answers);
    const at = findAny(single(wanted), lineOf(searched.used()), numberOf(mode));
    if (at < 0) return none === undefined ? NA : single(none);
    return searched.rows >= searched.columns ? part(from, at, 0, 1, from.columns) : part(from, 0, at, from.rows, 1);
  },
  LOOKUP: (wanted, list, answers) => {
    const at = find(single(wanted), lineOf(gridOf(list).used()), 1);
    if (at < 0) return NA;
    const from = gridOf(answers ?? list);
    return from.rows >= from.columns ? from.at(at, from.columns - 1) : from.at(from.rows - 1, at);
  },
  INDEX: (of, row, column) => {
    const g = gridOf(of);
    let r = Math.trunc(numberOf(row));
    let c = Math.trunc(numberOf(column));
    if (column === undefined && g.rows === 1) [r, c] = [1, r];
    if (r < 0 || c < 0) return fail("#VALUE!");
    if (r > g.rows || c > g.columns) return fail("#REF!");
    return part(g, Math.max(0, r - 1), Math.max(0, c - 1), r > 0 ? 1 : g.rows, c > 0 || g.columns === 1 ? 1 : g.columns);
  },
  ROWS: (a) => gridOf(a).rows,
  COLUMNS: (a) => gridOf(a).columns,
  TRANSPOSE: (a) => {
    const g = gridOf(a).used();
    return build(g.columns, g.rows, (r, c) => g.at(c, r));
  },

  CONCAT: (...a) => [...each(a)].map(([v]) => textOf(v)).join(""),
  CONCATENATE: (...a) => a.map((x) => textOf(x)).join(""),
  TEXTJOIN: (between, skip, ...a) => {
    const all = [...each(a)].map(([v]) => textOf(v));
    return (booleanOf(skip) ? all.filter((t) => t !== "") : all).join(textOf(between));
  },
  LEFT: (t, n) => textOf(t).slice(0, Math.max(0, numberOf(n, 1))),
  RIGHT: (t, n) => {
    const count = Math.trunc(numberOf(n, 1));
    return count <= 0 ? "" : textOf(t).slice(-count);
  },
  MID: (t, from, n) => {
    const [start, count] = [Math.trunc(numberOf(from)), Math.trunc(numberOf(n))];
    return start < 1 || count < 0 ? fail("#VALUE!") : textOf(t).slice(start - 1, start - 1 + count);
  },
  LEN: onText((t) => t.length),
  TRIM: onText((t) => t.replace(/ +/g, " ").replace(/^ | $/g, "")),
  // biome-ignore lint/suspicious/noControlCharactersInRegex: taking control characters out is what CLEAN does
  CLEAN: onText((t) => t.replace(/[\u0000-\u001f]/g, "")),
  UPPER: onText((t) => t.toUpperCase()),
  LOWER: onText((t) => t.toLowerCase()),
  PROPER: onText((t) =>
    t.toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase()),
  ),
  SUBSTITUTE: (t, old, to, which) => {
    const [text, from, into] = [textOf(t), textOf(old), textOf(to)];
    if (from === "") return text;
    if (which === undefined) return text.replaceAll(from, () => into);
    let at = -1;
    for (let n = Math.trunc(numberOf(which)); n > 0; n--) {
      at = text.indexOf(from, at + 1);
      if (at < 0) return text;
    }
    return at < 0 ? fail("#VALUE!") : text.slice(0, at) + into + text.slice(at + from.length);
  },
  REPLACE: (t, from, n, into) => {
    const [text, start] = [textOf(t), Math.trunc(numberOf(from)) - 1];
    return text.slice(0, start) + textOf(into) + text.slice(start + Math.trunc(numberOf(n)));
  },
  FIND: (what, t, from) => {
    const at = textOf(t).indexOf(textOf(what), numberOf(from, 1) - 1);
    return at < 0 ? fail("#VALUE!") : at + 1;
  },
  SEARCH: (what, t, from) => {
    const start = Math.trunc(numberOf(from, 1)) - 1;
    const at = textOf(t)
      .slice(start)
      .search(wild(textOf(what), "i", false));
    return at < 0 ? fail("#VALUE!") : at + start + 1;
  },
  TEXT: (value, format) => {
    const v = single(value);
    if (isError(v) || typeof v === "boolean") return v;
    const n = typeof v === "string" ? numberIn(v) : (v ?? 0);
    return n === null ? v : showNumber(n, writtenFormat(textOf(format)));
  },
  VALUE: (a) => {
    const v = single(a);
    return typeof v === "number" ? v : (numberIn(textOf(v)) ?? fail("#VALUE!"));
  },
  NUMBERVALUE: (t, decimal, group) => {
    const text = textOf(t).replaceAll(textOf(group, "."), "").replace(textOf(decimal, ","), ".").trim();
    return text === "" ? 0 : Number.isFinite(Number(text)) ? Number(text) : fail("#VALUE!");
  },
  REPT: (t, n) => textOf(t).repeat(Math.min(32_767, Math.max(0, Math.trunc(numberOf(n))))),
  EXACT: (a, b) => textOf(a) === textOf(b),
  CHAR: (n) => String.fromCharCode(numberOf(n)),
  UNICHAR: (n) => String.fromCodePoint(numberOf(n)),
  CODE: (t) => textOf(t).charCodeAt(0) || fail("#VALUE!"),
  T: (a) => {
    const v = single(a);
    return typeof v === "string" ? v : "";
  },
  N: (a) => {
    const v = single(a);
    return typeof v === "number" || isError(v) ? v : v === true ? 1 : 0;
  },
  FIXED: (x, d) => {
    const digits = Math.max(0, Math.trunc(numberOf(d, 2)));
    return showNumber(rounded(numberOf(x), Math.trunc(numberOf(d, 2)), nearest), `#,##0${digits > 0 ? `.${"0".repeat(digits)}` : ""}`);
  },

  DATE: (y, m, d) => {
    const year = Math.trunc(numberOf(y));
    return serialOf(year < 1900 ? year + 1900 : year, Math.trunc(numberOf(m)) - 1, Math.trunc(numberOf(d)));
  },
  YEAR: ofDate((p) => p.year),
  MONTH: ofDate((p) => p.month + 1),
  DAY: ofDate((p) => p.day),
  HOUR: (x) => Math.floor(clock(numberOf(x)) / 3600),
  MINUTE: (x) => Math.floor(clock(numberOf(x)) / 60) % 60,
  SECOND: (x) => clock(numberOf(x)) % 60,
  TIME: (h, m, s) => ((numberOf(h) * 3600 + numberOf(m) * 60 + numberOf(s)) / 86_400) % 1,
  DATEVALUE: (t) => numberIn(textOf(t)) ?? fail("#VALUE!"),
  WEEKDAY: (x, type) => {
    const { weekday } = parts(numberOf(x));
    const kind = numberOf(type, 1);
    return kind === 2 ? ((weekday + 6) % 7) + 1 : kind === 3 ? (weekday + 6) % 7 : weekday + 1;
  },
  WEEKNUM: (x, type) => {
    const day = Math.floor(numberOf(x));
    const kind = numberOf(type, 1);
    if (kind === 21) return isoWeek(day);
    const first = serialOf(parts(day).year, 0, 1);
    const { weekday } = parts(first);
    return Math.floor((day - first + (kind === 2 ? (weekday + 6) % 7 : weekday)) / 7) + 1;
  },
  ISOWEEKNUM: (x) => isoWeek(numberOf(x)),
  EDATE: (x, months) => {
    const { year, month, day } = parts(numberOf(x));
    const to = month + Math.trunc(numberOf(months));
    return Math.min(serialOf(year, to, day), monthEnd(year, to));
  },
  EOMONTH: (x, months) => {
    const { year, month } = parts(numberOf(x));
    return monthEnd(year, month + Math.trunc(numberOf(months)));
  },
  DAYS: (to, from) => Math.floor(numberOf(to)) - Math.floor(numberOf(from)),
  DAYS360: (from, to) => {
    const [a, b] = [parts(numberOf(from)), parts(numberOf(to))];
    return (b.year - a.year) * 360 + (b.month - a.month) * 30 + Math.min(b.day, 30) - Math.min(a.day, 30);
  },
  DATEDIF: (from, to, unit) => {
    const [x, y] = [Math.floor(numberOf(from)), Math.floor(numberOf(to))];
    if (x > y) return fail("#NUM!");
    const [a, b] = [parts(x), parts(y)];
    const months = (b.year - a.year) * 12 + b.month - a.month - (b.day < a.day ? 1 : 0);
    switch (textOf(unit).toLowerCase()) {
      case "d":
        return y - x;
      case "m":
        return months;
      case "y":
        return Math.floor(months / 12);
      case "ym":
        return months % 12;
      default:
        return fail("#NUM!");
    }
  },
  NETWORKDAYS: (from, to, off) => {
    const [a, b] = [Math.floor(numberOf(from)), Math.floor(numberOf(to))];
    const free = holidays(off);
    let n = 0;
    for (let day = Math.min(a, b); day <= Math.max(a, b); day++) if (isWorkday(day, free)) n += 1;
    return a > b ? -n : n;
  },
  WORKDAY: (from, days, off) => {
    const free = holidays(off);
    let day = Math.floor(numberOf(from));
    let left = Math.trunc(numberOf(days));
    if (Math.abs(left) > 100_000) return fail("#NUM!");
    const way = Math.sign(left);
    while (left !== 0) {
      day += way;
      if (isWorkday(day, free)) left -= way;
    }
    return day;
  },

  ISNUMBER: asks((v) => typeof v === "number"),
  ISTEXT: asks((v) => typeof v === "string"),
  ISNONTEXT: asks((v) => typeof v !== "string"),
  ISBLANK: asks((v) => v === null),
  ISERROR: asks(isError),
  ISERR: asks((v) => isError(v) && v !== NA),
  ISNA: asks((v) => v === NA),
  ISLOGICAL: asks((v) => typeof v === "boolean"),
  ISEVEN: (x) => Math.trunc(numberOf(x)) % 2 === 0,
  ISODD: (x) => Math.trunc(numberOf(x)) % 2 !== 0,
  NA: () => NA,

  PMT: (rate, n, now, later, start) => payment(numberOf(rate), numberOf(n), numberOf(now), numberOf(later), numberOf(start)),
  FV: (rate, n, pay, now, start) => {
    const [r, k, p, v, s] = [numberOf(rate), numberOf(n), numberOf(pay), numberOf(now), numberOf(start)];
    return r === 0 ? -(v + p * k) : -(v * (1 + r) ** k + (p * (1 + r * s) * ((1 + r) ** k - 1)) / r);
  },
  PV: (rate, n, pay, later, start) => {
    const [r, k, p, f, s] = [numberOf(rate), numberOf(n), numberOf(pay), numberOf(later), numberOf(start)];
    return r === 0 ? -(f + p * k) : -(f + (p * (1 + r * s) * ((1 + r) ** k - 1)) / r) / (1 + r) ** k;
  },
  NPER: (rate, pay, now, later, start) => {
    const [r, p, v, f, s] = [numberOf(rate), numberOf(pay), numberOf(now), numberOf(later), numberOf(start)];
    if (r === 0) return -(v + f) / p;
    const q = p * (1 + r * s);
    const n = Math.log((q - f * r) / (q + v * r)) / Math.log(1 + r);
    return Number.isFinite(n) ? n : fail("#NUM!");
  },
  NPV: (rate, ...a) => {
    const r = numberOf(rate);
    return sum(numbers(a).map((v, i) => v / (1 + r) ** (i + 1)));
  },
  IRR: (a) => {
    const flows = numbers([a]);
    return rateWhere((r) => flows.reduce((total, v, i) => total + v / (1 + r) ** i, 0));
  },
  RATE: (n, pay, now, later, start) =>
    rateWhere((r) => numberOf(pay) - payment(r === 0 ? 1e-12 : r, numberOf(n), numberOf(now), numberOf(later), numberOf(start))),
};

/** Newer names for the same functions, and MIN and MAX of nothing, which is 0. */
const none = (f: WorkbookFunction): WorkbookFunction => {
  return (...a) => {
    const v = f(...a);
    return typeof v === "number" && !Number.isFinite(v) ? 0 : v;
  };
};
for (const name of ["MIN", "MAX", "MINIFS", "MAXIFS"]) table[name] = none(table[name] as WorkbookFunction);
for (const [name, same] of [
  ["STDEV.S", "STDEV"],
  ["STDEV.P", "STDEVP"],
  ["VAR.S", "VAR"],
  ["VAR.P", "VARP"],
  ["RANK.EQ", "RANK"],
  ["PERCENTILE.INC", "PERCENTILE"],
  ["QUARTILE.INC", "QUARTILE"],
  ["CEILING.MATH", "CEILING"],
  ["FLOOR.MATH", "FLOOR"],
] as const)
  table[name] = table[same] as WorkbookFunction;

export const FUNCTIONS: ReadonlyMap<string, WorkbookFunction> = new Map(Object.entries(table));
/** The ones that take an error in and answer for it; every other gives the first error it is handed straight back. */
export const TAKES_ERRORS: ReadonlySet<string> = new Set([
  "ISNUMBER",
  "ISTEXT",
  "ISNONTEXT",
  "ISBLANK",
  "ISERROR",
  "ISERR",
  "ISNA",
  "ISLOGICAL",
  "COUNT",
  "COUNTA",
  "N",
]);
/** The ones that answer for one value at a time. Given several, in a SUMPRODUCT or an array formula, they answer for each. */
export const ONE_BY_ONE: ReadonlySet<string> = new Set(
  (
    "ROUND ROUNDUP ROUNDDOWN TRUNC MROUND CEILING CEILING.MATH FLOOR FLOOR.MATH EVEN INT ABS SIGN SQRT EXP LN LOG LOG10 POWER MOD " +
    "LEFT RIGHT MID LEN TRIM CLEAN UPPER LOWER PROPER SUBSTITUTE REPLACE FIND SEARCH TEXT VALUE NUMBERVALUE REPT EXACT CHAR UNICHAR " +
    "CODE FIXED CONCATENATE DATE YEAR MONTH DAY HOUR MINUTE SECOND TIME DATEVALUE WEEKDAY ISOWEEKNUM DAYS DATEDIF " +
    "EDATE EOMONTH WEEKNUM"
  )
    .split(" ")
    .filter((name) => FUNCTIONS.has(name)),
);
/** The ones that never pick one cell of an area, and answer #VALUE! for it as Excel does: how many of their arguments that
 * goes for. Worked out from an area's first cell, they would be wrong with nothing to see it by. */
export const NO_AREA: ReadonlyMap<string, number> = new Map([
  ["EDATE", 2],
  ["EOMONTH", 2],
  ["WEEKNUM", 2],
  ["NETWORKDAYS", 2],
  ["WORKDAY", 2],
]);
/** `f` for each of the values it is given; a grid of one row, one column or one value is used again beside a larger one. */
export function oneByOne(f: WorkbookFunction, given: readonly Argument[]): Value | Grid {
  const grids = given.map((g) => (isGrid(g) ? g.used() : g));
  const [rows, columns] = grids.reduce<[number, number]>(
    ([r, c], g) => (isGrid(g) ? [Math.max(r, g.rows), Math.max(c, g.columns)] : [r, c]),
    [1, 1],
  );
  if (rows * columns === 1) return f(...grids);
  return build(rows, columns, (r, c) => {
    const here = grids.map((g) => {
      if (!isGrid(g)) return g;
      if ((g.rows > 1 && r >= g.rows) || (g.columns > 1 && c >= g.columns)) return NA;
      return g.at(g.rows === 1 ? 0 : r, g.columns === 1 ? 0 : c);
    });
    const wrong = here.find(isError);
    if (wrong) return wrong;
    try {
      return single(f(...here));
    } catch (e) {
      // One value that can't be worked out is an error in its own place, not in the others'.
      if (e instanceof Fault) return e.error;
      throw e;
    }
  });
}
export { isGrid };
