import {
  type BudgetLine,
  type Calculation,
  type CalculationFigures,
  type CalculationLine,
  type CalculationProblem,
  decimalString,
  type PriceRule,
  ROUNDING_STEPS,
  readCalculation,
  storedFigures,
} from "@omnie/finance";
import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import type { AmountProblem } from "./adjust.ts";
import { type Field, newId, parseField } from "./calculation.ts";
import type { Book, BookCell, BookRow } from "./export.ts";
import type { ViewCell } from "./ipc.ts";
import { cellAt } from "./sheet-back.ts";

// A sales calculation as an Excel workbook, and back (module 1c). The workbook is one sheet that works as the page does:
// the inputs a person changes are filled yellow, and every figure is a formula Excel works out from them (a line's cost,
// a type's unit cost and price, the totals, DB and DG, the cost per budget line), with the figure Omnie worked out cached
// beside it, so a reader that doesn't calculate shows the right one. Only formulas the Rust writer takes are written
// (omnie_files::xlsx_write::formula): references to this sheet, arithmetic, and SUM, SUMIF, SUMPRODUCT, ROUND, IF, LOG10.
//
// Reading it back takes the inputs only, never a figure: the calculation is worked out again by @omnie/finance, as the
// portal does on saving. Each row says what it is by a key in column A, which is hidden; a row a person added in Excel
// has none, and is a line where it sits inside a type (a surcharge if its unit is "%" and it has no unit cost) or a
// budget line under the budget lines. What can't be read is said by its cell, never guessed at or dropped.

/** What A1 holds: an Omnie calculation, in this layout. Bumped, with a reader for the old one, if the layout changes. */
export const FILE_MARK = "omnie-calculation:1";

/** The word a type's unit cell holds where the type has no unit of its own, in each language (`file.countUnit`): read
 * back as no unit, so a file goes to Excel and back unchanged in either. */
export const PIECE_WORDS: readonly string[] = ["stk.", "units"];

// The columns, from 0 (A, hidden: the keys).
const KEY = 0;
const TEXT = 1;
const QUANTITY = 2;
const UNIT = 3;
const UNIT_COST = 4;
const BUDGET_LINE = 5;
const COST_ONE = 6;
const COST_TOTAL = 7;
const PRICE_ONE = 8;
const PRICE_TOTAL = 9;
const LETTERS = "ABCDEFGHIJ";
const at = (column: number, row: number): string => `${LETTERS[column]}${row}`;
const fixed = (column: number, row: number): string => `$${LETTERS[column]}$${row}`;

// The rows at the top, numbered from 1 as Excel numbers them.
const RULE_ROW = 4;
const VALUE_ROW = 5;
const ROUND_ROW = 6;
const PERCENT_ROW = 8;
const HEAD_ROW = 9;
const PERCENT = "%";

type Strings = DesktopUi["calculation"];

const text = (t: string): BookCell => ({ kind: "text", text: t });
const input = (t: string): BookCell => ({ kind: "text", text: t, input: true });
const number = (n: string): BookCell => ({ kind: "number", number: n, input: true });
const formula = (f: string, amount: string | null | undefined): BookCell =>
  amount === null || amount === undefined ? { kind: "formula", formula: f } : { kind: "formula", formula: f, amount };
/** A row's cells, from A, with the key first. */
const cells = (key: string | null, values: Readonly<Record<number, BookCell>>): BookCell[] => {
  const last = Math.max(KEY, ...Object.keys(values).map(Number));
  return Array.from({ length: last + 1 }, (_, i) => (i === KEY ? (key === null ? null : text(key)) : (values[i] ?? null)));
};
const sum = (refs: readonly string[]): string => (refs.length === 0 ? "0" : `SUM(${refs.join(",")})`);

/** The rule's input: what C5 holds, and how. */
function ruleValue(p: PriceRule): BookCell {
  if (p.rule === "markup") return number(p.factor);
  if (p.rule === "margin") return number(p.percent);
  return { kind: "amount", amount: p.amount, input: true };
}

/** One type's price for one unit, by the rule, rounded to the step in C6. */
function unitPrice(p: PriceRule, row: number): string {
  const digits = `ROUND(-LOG10(${fixed(QUANTITY, ROUND_ROW)}),0)`;
  const value = fixed(QUANTITY, VALUE_ROW);
  const cost = at(COST_ONE, row);
  if (p.rule === "markup") return `ROUND(${cost}*${value},${digits})`;
  if (p.rule === "margin") return `ROUND(${cost}*100/(100-${value}),${digits})`;
  const total = fixed(PRICE_TOTAL, RULE_ROW);
  return `IF(${total}>0,ROUND(${cost}*${value}/${total},${digits}),"")`;
}

/** The calculation as a workbook: `when` is said in the note at the top, as the page says it. */
export function calculationBook(c: Strings, title: string, calculation: Calculation, figures: CalculationFigures, when: string): Book {
  const f = c.file;
  const stored = storedFigures(figures);
  const p = calculation.pricing;
  const rows: BookRow[] = [];
  const add = (look: BookRow["look"], row: BookCell[]): number => {
    rows.push({ cells: row, look });
    return rows.length;
  };

  // Where each type's rows go, first: the totals at the top add up their cells.
  let next = HEAD_ROW + 1;
  const places = calculation.groups.map((g) => {
    const head = next;
    const end = head + g.lines.length + 1;
    next = end + 1;
    return { head, end };
  });
  const firstRow = HEAD_ROW + 1;
  const lastRow = places.at(-1)?.end ?? firstRow;
  const costCell = fixed(PRICE_TOTAL, RULE_ROW);
  const priceCell = at(PRICE_TOTAL, VALUE_ROW);
  const priceTotal = sum(places.map(({ head }) => at(PRICE_TOTAL, head)));

  add("title", cells(FILE_MARK, { [TEXT]: text(title) }));
  add("note", cells(`currency:${calculation.currency}`, { [TEXT]: text(fill(f.note, { when })) }));
  add("plain", []);
  add(
    "plain",
    cells(`rule:${p.rule}`, {
      [TEXT]: text(fill(f.ruleIs, { rule: c.rules[p.rule] })),
      [PRICE_ONE]: text(c.cost),
      [PRICE_TOTAL]: formula(sum(places.map(({ head }) => at(COST_TOTAL, head))), stored.cost),
    }),
  );
  add(
    "plain",
    cells("value", {
      [TEXT]: text(c.ruleValue[p.rule]),
      [QUANTITY]: ruleValue(p),
      [PRICE_ONE]: text(c.price),
      [PRICE_TOTAL]: formula(p.rule === "fixed" ? `IF(${costCell}>0,${priceTotal},"")` : priceTotal, stored.price),
    }),
  );
  add(
    "plain",
    cells("round", {
      [TEXT]: text(fill(f.roundTo, { currency: calculation.currency })),
      [QUANTITY]: number(p.roundTo),
      [PRICE_ONE]: text(c.margin),
      [PRICE_TOTAL]: formula(`IF(${priceCell}="","",${priceCell}-${at(PRICE_TOTAL, RULE_ROW)})`, stored.margin),
    }),
  );
  add(
    "plain",
    cells("totals", {
      [PRICE_ONE]: text(f.ratio),
      [PRICE_TOTAL]: formula(
        `IF(${priceCell}="","",IF(${priceCell}>0,(${priceCell}-${at(PRICE_TOTAL, RULE_ROW)})/${priceCell}*100,""))`,
        stored.ratio,
      ),
    }),
  );
  // The word of a surcharge, for the formulas below to know one by: a formula holds no words of its own.
  add("plain", cells(PERCENT, {}));
  add(
    "header",
    cells("head", {
      [TEXT]: text(c.lineText),
      [QUANTITY]: text(c.quantity),
      [UNIT]: text(c.unit),
      [UNIT_COST]: text(c.unitCost),
      [BUDGET_LINE]: text(c.budgetLine),
      [COST_ONE]: text(f.costOne),
      [COST_TOTAL]: text(f.costTotal),
      [PRICE_ONE]: text(f.priceOne),
      [PRICE_TOTAL]: text(f.priceTotal),
    }),
  );

  calculation.groups.forEach((g, gi) => {
    const { head, end } = places[gi] as { head: number; end: number };
    const gs = stored.groups[gi];
    const gf = figures.groups[gi];
    const count = Number(g.count);
    add(
      "strong",
      cells(`group:${g.id}`, {
        [TEXT]: input(g.name),
        [QUANTITY]: { kind: "count", count, input: true },
        [UNIT]: input(g.unit ?? f.countUnit),
        [COST_ONE]: formula(`SUM(${at(COST_ONE, head + 1)}:${at(COST_ONE, end)})`, gs?.unitCost),
        [COST_TOTAL]: formula(`${at(COST_ONE, head)}*${at(QUANTITY, head)}`, gs?.cost),
        [PRICE_ONE]: formula(unitPrice(p, head), gs?.unitPrice),
        [PRICE_TOTAL]: formula(
          p.rule === "fixed"
            ? `IF(${at(PRICE_ONE, head)}="","",${at(PRICE_ONE, head)}*${at(QUANTITY, head)})`
            : `${at(PRICE_ONE, head)}*${at(QUANTITY, head)}`,
          gs?.price,
        ),
      }),
    );
    g.lines.forEach((line, li) => {
      const row = head + 1 + li;
      const one = gf?.lines[li];
      const cost = one === undefined ? null : decimalString(one);
      const total = one === undefined ? null : decimalString(one.times(g.count));
      const shared = {
        [TEXT]: input(line.text),
        [BUDGET_LINE]: input(line.budgetLine ?? ""),
        [COST_TOTAL]: formula(`${at(COST_ONE, row)}*${fixed(QUANTITY, head)}`, total),
      };
      add(
        "plain",
        line.kind === "item"
          ? cells(`item:${line.id}`, {
              ...shared,
              [QUANTITY]: number(line.quantity),
              [UNIT]: input(line.unit),
              [UNIT_COST]: { kind: "amount", amount: line.unitCost, input: true },
              [COST_ONE]: formula(`${at(QUANTITY, row)}*${at(UNIT_COST, row)}`, cost),
            })
          : cells(`percent:${line.id}`, {
              ...shared,
              [QUANTITY]: number(line.percent),
              [UNIT]: text("%"),
              [COST_ONE]: formula(
                `SUMPRODUCT(${at(QUANTITY, head + 1)}:${at(QUANTITY, end)},${at(UNIT_COST, head + 1)}:${at(UNIT_COST, end)})*${at(QUANTITY, row)}/100`,
                cost,
              ),
            }),
      );
    });
    // The type's last row, empty: its sums reach it, so a row added above it in Excel is counted. So is a line written in it,
    // or a surcharge, which has no unit cost of its own.
    const goods = (column: number) => `${at(column, head + 1)}:${at(column, end)}`;
    const share = `SUMPRODUCT(${goods(QUANTITY)},${goods(UNIT_COST)})*${at(QUANTITY, end)}/100`;
    add(
      "plain",
      cells("end", {
        [COST_ONE]: formula(
          `IF(${at(UNIT_COST, end)}="",IF(${at(UNIT, end)}=${fixed(KEY, PERCENT_ROW)},${share},""),${at(QUANTITY, end)}*${at(UNIT_COST, end)})`,
          null,
        ),
        [COST_TOTAL]: formula(`IF(${at(COST_ONE, end)}="","",${at(COST_ONE, end)}*${fixed(QUANTITY, head)})`, null),
      }),
    );
  });

  add("plain", []);
  add("section", cells("budgets", { [TEXT]: text(c.budget) }));
  add("header", cells("head", { [TEXT]: text(c.budgetName), [BUDGET_LINE]: text(c.budgetNumber), [COST_TOTAL]: text(f.costTotal) }));
  const budgetRows = calculation.budgetLines.map((b, bi) => {
    const row = rows.length + 1;
    const lines = `${fixed(BUDGET_LINE, firstRow)}:${fixed(BUDGET_LINE, lastRow)}`;
    const costs = `${fixed(COST_TOTAL, firstRow)}:${fixed(COST_TOTAL, lastRow)}`;
    add(
      "plain",
      cells("budget", {
        [TEXT]: input(b.name),
        [BUDGET_LINE]: input(b.number),
        [COST_TOTAL]: formula(places.length === 0 ? "0" : `SUMIF(${lines},${at(BUDGET_LINE, row)},${costs})`, stored.budget[bi]?.cost),
      }),
    );
    return row;
  });
  const first = budgetRows[0];
  const last = budgetRows.at(-1);
  add(
    "strong",
    cells("rest", {
      [TEXT]: text(c.undistributed),
      [COST_TOTAL]: formula(
        first === undefined || last === undefined
          ? at(PRICE_TOTAL, RULE_ROW)
          : `${at(PRICE_TOTAL, RULE_ROW)}-SUM(${at(COST_TOTAL, first)}:${at(COST_TOTAL, last)})`,
        stored.undistributed,
      ),
    }),
  );

  return {
    sheets: [{ name: f.sheet, rows, freezeRows: HEAD_ROW, freezeColumns: 0, hiddenColumns: [KEY], reads: { quiet: [UNIT, BUDGET_LINE] } }],
  };
}

// ── Reading it back ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Why a cell wasn't read: a number typed wrong, or a field @omnie/finance refuses, or a row that isn't anywhere. */
export type FileProblemCode = AmountProblem | CalculationProblem["problem"] | "outside" | "unknown-row" | "no-column";
export interface FileProblem {
  /** The cell, as Excel names it ("C14"); null where it is the whole calculation. */
  readonly cell: string | null;
  readonly problem: FileProblemCode;
}

export type ReadFile =
  | { readonly ok: true; readonly title: string; readonly calculation: Calculation }
  | { readonly ok: false; readonly reason: "not-a-calculation" }
  | { readonly ok: false; readonly reason: "too-large" }
  | { readonly ok: false; readonly reason: "problems"; readonly problems: readonly FileProblem[] };

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const PROBLEMS_SAID = 20;

// A line break typed in a cell (Alt+Enter) is a space, as the page makes it when typed and the workbook when written.
const textOf = (cell: ViewCell | undefined): string => {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "string") return cell.replace(/\p{Cc}/gu, " ").trim();
  if (typeof cell === "boolean") return cell ? "TRUE" : "FALSE";
  return "n" in cell ? cell.n : cell.e;
};
const empty = (cell: ViewCell | undefined): boolean => textOf(cell) === "";

/** Where each column read is now, by its place when written: one may have been put in or taken out before it. By their heads;
 * by their places where no head is known, as in a file made in the other language. -1 where a column is gone. */
function columnsNow(rows: readonly (readonly ViewCell[])[], c: Strings | undefined): readonly number[] {
  const written = [KEY, TEXT, QUANTITY, UNIT, UNIT_COST, BUDGET_LINE];
  const heads = (rows.find((row) => textOf(row[KEY]) === "head") ?? []).map(textOf);
  const titles = c ? ["", c.lineText, c.quantity, c.unit, c.unitCost, c.budgetLine].map((x) => x.trim()) : [];
  if (!titles.some((x) => x !== "" && heads.includes(x))) return written;
  return written.map((column) => (column === KEY || heads[column] === titles[column] ? column : heads.indexOf(titles[column] ?? "")));
}

/** The sheet's rows (the sheet view's: crates/omnie-files view.rs) as a calculation, or why not. `lang` reads a number
 * a person typed as text in a cell (Excel reads its own numbers in any language). `totalRows` is how many rows the sheet
 * has: more than were read means the file was too large to read whole. `c` names the columns, for one moved in the sheet. */
export function calculationFromSheet(
  sheet: readonly (readonly ViewCell[])[],
  totalRows: number,
  lang: Lang,
  c?: DesktopUi["calculation"],
): ReadFile {
  if (textOf(sheet[0]?.[KEY]) !== FILE_MARK) return { ok: false, reason: "not-a-calculation" };
  if (totalRows > sheet.length) return { ok: false, reason: "too-large" };
  const now = columnsNow(sheet, c);
  if (now.includes(-1)) return { ok: false, reason: "problems", problems: [{ cell: null, problem: "no-column" }] };
  const rows = sheet.map((row) => now.map((column) => row[column] ?? null));
  const at = (column: number, row: number) => cellAt(now[column] ?? column, row);
  const problems: FileProblem[] = [];
  const fail = (cell: string | null, problem: FileProblemCode) => {
    if (problems.length < PROBLEMS_SAID) problems.push({ cell, problem });
  };
  /** Where each field of the body was read from, by its path: what @omnie/finance refuses is said by its cell. */
  const where = new Map<string, string>();
  const ids = new Set<string>();
  const idOf = (key: string): string => {
    const id = key.slice(key.indexOf(":") + 1);
    const fresh = ID.test(id) && !ids.has(id) ? id : newId();
    ids.add(fresh);
    return fresh;
  };
  const numberAt = (row: readonly ViewCell[], r: number, column: number, field: Field, blank: string | null): string => {
    const cell = row[column];
    const ref = at(column, r);
    if (empty(cell)) {
      if (blank === null) fail(ref, "empty");
      return blank ?? "0";
    }
    if (typeof cell === "object" && cell !== null && "e" in cell) {
      fail(ref, "not-a-number");
      return "0";
    }
    // Excel's own number is plain, with a point; text is as the person typed it, in their language.
    const read = typeof cell === "object" && cell !== null ? parseField(field, cell.n, "en") : parseField(field, textOf(cell), lang);
    if (!read.ok) {
      fail(ref, read.problem);
      return "0";
    }
    return read.amount;
  };

  let currency = "DKK";
  let rule: string | null = null;
  let value: { row: readonly ViewCell[]; r: number } | null = null;
  let round: { row: readonly ViewCell[]; r: number } | null = null;
  type Group = { id: string; name: string; count: string; unit?: string; lines: CalculationLine[] };
  const groups: Group[] = [];
  const budgetLines: BudgetLine[] = [];
  let place: "top" | "group" | "between" | "budget" = "top";

  const line = (row: readonly ViewCell[], r: number, kind: "item" | "percent", id: string) => {
    const g = groups.length - 1;
    const group = groups[g] as Group;
    const path = `groups.${g}.lines.${group.lines.length}.`;
    where.set(`${path}text`, at(TEXT, r));
    where.set(`${path}budgetLine`, at(BUDGET_LINE, r));
    const budgetLine = textOf(row[BUDGET_LINE]) || null;
    if (kind === "percent") {
      where.set(`${path}percent`, at(QUANTITY, r));
      group.lines.push({ id, kind, text: textOf(row[TEXT]), percent: numberAt(row, r, QUANTITY, "percent", "0"), budgetLine });
      return;
    }
    where.set(`${path}quantity`, at(QUANTITY, r));
    where.set(`${path}unit`, at(UNIT, r));
    where.set(`${path}unitCost`, at(UNIT_COST, r));
    group.lines.push({
      id,
      kind,
      text: textOf(row[TEXT]),
      quantity: numberAt(row, r, QUANTITY, "quantity", "0"),
      unit: textOf(row[UNIT]),
      unitCost: numberAt(row, r, UNIT_COST, "unitCost", "0"),
      budgetLine,
    });
  };
  /** A row added in Excel: a surcharge where its unit is "%" and it has no unit cost, else a line. */
  const inferred = (row: readonly ViewCell[]): "item" | "percent" =>
    textOf(row[UNIT]) === "%" && empty(row[UNIT_COST]) ? "percent" : "item";
  const budget = (row: readonly ViewCell[], r: number) => {
    const path = `budgetLines.${budgetLines.length}.`;
    where.set(`${path}number`, at(BUDGET_LINE, r));
    where.set(`${path}name`, at(TEXT, r));
    budgetLines.push({ number: textOf(row[BUDGET_LINE]), name: textOf(row[TEXT]) });
  };

  rows.forEach((row, i) => {
    const r = i + 1;
    const key = textOf(row[KEY]);
    const kind = key.includes(":") ? key.slice(0, key.indexOf(":")) : key;
    const content = [TEXT, QUANTITY, UNIT, UNIT_COST, BUDGET_LINE].some((c) => !empty(row[c]));
    // A line or budget line emptied in Excel is let go of, as a row deleted would be.
    if (i === 0 || (!content && ["item", "percent", "budget", ""].includes(kind))) return;
    switch (kind) {
      case "currency":
        currency = key.slice(key.indexOf(":") + 1);
        return;
      case "rule":
        rule = key.slice(key.indexOf(":") + 1);
        return;
      case "value":
        value = { row, r };
        return;
      case "round":
        round = { row, r };
        return;
      case "totals":
      case "head":
      case "rest":
      case PERCENT:
      // What the record held when the sheet was made (sheet-check.ts).
      case "made":
        return;
      case "group": {
        const g = groups.length;
        where.set(`groups.${g}.name`, at(TEXT, r));
        where.set(`groups.${g}.count`, at(QUANTITY, r));
        where.set(`groups.${g}.unit`, at(UNIT, r));
        // Its unit, unless it is the word for a piece (in either language) or nothing.
        const unit = textOf(row[UNIT]).trim();
        groups.push({
          id: idOf(key),
          name: textOf(row[TEXT]),
          count: numberAt(row, r, QUANTITY, "count", "0"),
          ...(unit === "" || PIECE_WORDS.includes(unit.toLowerCase()) ? {} : { unit }),
          lines: [],
        });
        place = "group";
        return;
      }
      case "item":
      case "percent":
        if (place === "group") line(row, r, kind, idOf(key));
        else fail(at(TEXT, r), "outside");
        return;
      case "end":
        // The type's sums reach its last row, so what was typed there in Excel is one of its lines.
        if (content && place === "group") line(row, r, inferred(row), idOf(""));
        else if (content) fail(at(TEXT, r), "outside");
        if (place === "group") place = "between";
        return;
      case "budgets":
        place = "budget";
        return;
      case "budget":
        budget(row, r);
        return;
      case "":
        if (place === "group") line(row, r, inferred(row), idOf(""));
        else if (place === "budget") budget(row, r);
        else fail(at(TEXT, r), "outside");
        return;
      default:
        fail(at(KEY, r), "unknown-row");
    }
  });

  const valueField: Field = rule === "markup" ? "factor" : rule === "margin" ? "margin" : "amount";
  const valueRef = value as { row: readonly ViewCell[]; r: number } | null;
  const roundRef = round as { row: readonly ViewCell[]; r: number } | null;
  const valueText = valueRef ? numberAt(valueRef.row, valueRef.r, QUANTITY, valueField, null) : "0";
  const roundTo = roundRef ? numberAt(roundRef.row, roundRef.r, QUANTITY, "amount", null) : "1";
  if (valueRef) where.set(`pricing.${rule === "markup" ? "factor" : rule === "margin" ? "percent" : "amount"}`, at(QUANTITY, valueRef.r));
  const roundCell = roundRef ? at(QUANTITY, roundRef.r) : null;
  if (roundCell) where.set("pricing.roundTo", roundCell);
  if (!(ROUNDING_STEPS as readonly string[]).includes(roundTo)) fail(roundCell, "out-of-range");
  if (rule === null || valueRef === null) fail(null, "missing");
  if (problems.length > 0) return { ok: false, reason: "problems", problems };

  const pricing =
    rule === "markup"
      ? { rule, factor: valueText, roundTo }
      : rule === "margin"
        ? { rule, percent: valueText, roundTo }
        : { rule, amount: valueText, roundTo };
  const read = readCalculation({ format: 1, currency, pricing, budgetLines, groups });
  if (!read.ok) {
    return {
      ok: false,
      reason: "problems",
      problems: read.problems.slice(0, PROBLEMS_SAID).map((p) => ({ cell: where.get(p.path) ?? null, problem: p.problem })),
    };
  }
  return { ok: true, title: textOf(rows[0]?.[TEXT]), calculation: read.calculation };
}

/** A workbook read back, with what the workbook doesn't hold kept from the calculation it was exported from: the offer's
 * words (module 2) and each type's description, matched by the type's key. A type added in Excel has none; one deleted
 * there takes its description with it. Never lost on the way to Excel and back. */
export function withOfferWords(from: Calculation, read: Calculation): Calculation {
  const descriptions = new Map(from.groups.flatMap((g) => (g.description ? [[g.id, g.description] as const] : [])));
  return {
    ...read,
    groups: read.groups.map((g) => {
      const description = descriptions.get(g.id);
      return description === undefined ? g : { ...g, description };
    }),
    ...(from.offer ? { offer: from.offer } : {}),
  };
}

/** What was wrong with a file, said: each cell and its problem, in the page's words ("C14: ikke et tal"). */
export function fileProblemsText(c: Strings, problems: readonly FileProblem[]): string {
  const said = (p: FileProblemCode): string => {
    if (p === "outside") return c.file.outside;
    if (p === "unknown-row") return c.file.unknownRow;
    if (p === "no-column") return c.file.noColumn;
    if (p === "decimals") return c.file.decimals;
    if (p === "empty") return c.fieldProblem.missing;
    if (p === "negative" || p === "too-large") return c.fieldProblem["out-of-range"];
    return c.fieldProblem[p];
  };
  return problems.map((p) => (p.cell ? fill(c.file.at, { cell: p.cell, problem: said(p.problem) }) : said(p.problem))).join("; ");
}
