import { type Dec, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill } from "@omnie/localization";
import { contribution, originalBudget } from "./contribution.ts";
import type { ExportCell, ExportRow, Report } from "./export.ts";
import { forecast } from "./forecast.ts";
import type { Figure, ProjectRow } from "./ipc.ts";
import type { MoneyMonth, StadeRow } from "./stade-record.ts";

// Nøgletal (module 9): the business on one page. Here, the figures worked out from the projects as read (each one's
// Budgetark and e-conomic): what is sold and its DG, where the jobs are expected to end (Hvor ender vi?, the same rule as
// a project's page) and its DG, and what is invoiced. A project whose figure can't be known is left out of that figure
// and counted, never taken for 0 (FIN-011). Exact: decimals, never floating point; the points a DG moved are rounded to
// one decimal only for saying and drawing.

const zero = () => parseDecimal("0");
/** A figure as a decimal; unknown where it isn't known, or isn't a decimal Omnie can add exactly. */
function amountOf(f: Figure): Dec | null {
  if (f.state !== "known") return null;
  try {
    return parseDecimal(f.amount);
  } catch {
    return null;
  }
}
/** A share in percent to one decimal, half away from zero; null where the whole is nothing or less. */
export function percentOf(part: Dec, whole: Dec): Dec | null {
  if (!whole.gt(0)) return null;
  return part.dividedBy(whole).times(100).toDecimalPlaces(1);
}

/** Why a project is left out of DG per project. */
export type MarginLeftOut = "no-budgetark" | "unknown" | "nothing-sold";

/** A project's DG as sold (Budget PROJEKT) and as expected now (Hvor ender vi?), on the same revenue. */
export interface MarginRow {
  readonly key: string;
  readonly number: string;
  readonly name: string;
  /** Budget PROJEKT's revenue: the contract and its signed changes. */
  readonly revenue: Dec;
  /** DB as sold, and as expected now. */
  readonly sold: Dec;
  readonly expected: Dec;
  /** DG in percent to one decimal, as sold and as expected. */
  readonly soldRatio: Dec;
  readonly expectedRatio: Dec;
  /** Expected less sold, in points. */
  readonly moved: Dec;
}

export interface Margins {
  /** The projects whose DG is known both ways, the most fallen first. */
  readonly rows: readonly MarginRow[];
  readonly leftOut: readonly { readonly key: string; readonly number: string; readonly name: string; readonly why: MarginLeftOut }[];
}

export function margins(projects: readonly ProjectRow[]): Margins {
  const rows: MarginRow[] = [];
  const leftOut: Margins["leftOut"][number][] = [];
  for (const p of projects) {
    const out = (why: MarginLeftOut) => leftOut.push({ key: p.key, number: p.number, name: p.name, why });
    if (!p.plan) {
      out("no-budgetark");
      continue;
    }
    const revenue = amountOf(originalBudget(p.plan).revenue);
    const sold = amountOf(contribution(p.plan));
    const expected = amountOf(forecast(p.plan, p.costToDate, p.commitments).result);
    if (revenue === null || sold === null || expected === null) {
      out("unknown");
      continue;
    }
    const soldRatio = percentOf(sold, revenue);
    const expectedRatio = percentOf(expected, revenue);
    if (soldRatio === null || expectedRatio === null) {
      out("nothing-sold");
      continue;
    }
    rows.push({
      key: p.key,
      number: p.number,
      name: p.name,
      revenue,
      sold,
      expected,
      soldRatio,
      expectedRatio,
      moved: expectedRatio.minus(soldRatio),
    });
  }
  rows.sort((a, b) => a.moved.comparedTo(b.moved) || a.number.localeCompare(b.number, "da", { numeric: true }));
  return { rows, leftOut };
}

/** The portfolio now: sold and expected, summed over the projects whose DG is known both ways; invoiced against the
 * approved revenue, summed over the projects where both are known. */
export interface PortfolioNow {
  readonly revenue: Dec;
  readonly sold: Dec;
  readonly soldRatio: Dec | null;
  readonly expected: Dec;
  readonly expectedRatio: Dec | null;
  /** Expected DG less sold DG, in points. */
  readonly moved: Dec | null;
  /** The projects in the DG figures, and those left out. */
  readonly counted: number;
  readonly leftOut: number;
  readonly invoiced: Dec;
  /** The approved revenue of the projects whose invoicing is known, and what share of it is invoiced. */
  readonly invoicedOf: Dec;
  readonly invoicedShare: Dec | null;
  readonly invoicedCounted: number;
  readonly invoicedLeftOut: number;
}

export function portfolioNow(projects: readonly ProjectRow[], m: Margins = margins(projects)): PortfolioNow {
  let revenue = zero();
  let sold = zero();
  let expected = zero();
  for (const r of m.rows) {
    revenue = revenue.plus(r.revenue);
    sold = sold.plus(r.sold);
    expected = expected.plus(r.expected);
  }
  const soldRatio = percentOf(sold, revenue);
  const expectedRatio = percentOf(expected, revenue);
  let invoiced = zero();
  let invoicedOf = zero();
  let invoicedCounted = 0;
  for (const p of projects) {
    const i = amountOf(p.invoiced);
    const r = amountOf(p.revenue);
    if (i === null || r === null) continue;
    invoiced = invoiced.plus(i);
    invoicedOf = invoicedOf.plus(r);
    invoicedCounted += 1;
  }
  return {
    revenue,
    sold,
    soldRatio,
    expected,
    expectedRatio,
    moved: soldRatio !== null && expectedRatio !== null ? expectedRatio.minus(soldRatio) : null,
    counted: m.rows.length,
    leftOut: m.leftOut.length,
    invoiced,
    invoicedOf,
    invoicedShare: percentOf(invoiced, invoicedOf),
    invoicedCounted,
    invoicedLeftOut: projects.length - invoicedCounted,
  };
}

/** A DG that fell more than this many points since it was sold is said in the bad colour. */
export const FELL_POINTS = 2;

/** The DG axis: from below the lowest DG (0 at least) to above the highest (10 at least), in steps of 10 points, or of 20,
 * 50, 100… where the DGs are so far apart that tens would be more than 8 lines, a line and a label at each. Drawing only:
 * the figures said are the decimals'. */
export interface DgAxis {
  readonly from: number;
  readonly to: number;
  readonly ticks: readonly number[];
}

const STEPS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];

export function dgAxis(rows: readonly MarginRow[]): DgAxis {
  const all = rows.flatMap((r) => [Number(r.soldRatio.toFixed(1)), Number(r.expectedRatio.toFixed(1))]);
  const low = Math.min(0, ...all);
  const high = Math.max(10, ...all);
  const step = STEPS.find((s) => Math.ceil(high / s) - Math.floor(low / s) <= 8) ?? (STEPS.at(-1) as number);
  const from = Math.floor(low / step) * step;
  const to = Math.ceil(high / step) * step;
  const ticks: number[] = [];
  for (let v = from; v <= to; v += step) ticks.push(v);
  return { from, to, ticks };
}

/** Where a DG sits on the axis, in percent of its width. */
export const along = (axis: DgAxis, ratio: Dec): number => ((Number(ratio.toFixed(1)) - axis.from) / (axis.to - axis.from)) * 100;

/** The stade now, summed over the projects with one: each at its newest month, work done beside what was invoiced by
 * its end, as Stade's own figures. A project whose invoicing that month isn't known is left out and counted. */
export interface StadeNow {
  readonly earned: Dec;
  readonly invoiced: Dec;
  readonly under: Dec;
  readonly over: Dec;
  readonly counted: number;
  readonly unknown: number;
  /** The newest month any of them is at, or null where none has a month. */
  readonly month: string | null;
}

export function stadeNow(projects: readonly (readonly StadeRow[])[]): StadeNow {
  let earned = zero();
  let invoiced = zero();
  let under = zero();
  let over = zero();
  let counted = 0;
  let unknown = 0;
  let month: string | null = null;
  for (const rows of projects) {
    const last = rows.at(-1);
    if (!last) continue;
    if (month === null || last.month > month) month = last.month;
    if (!last.invoiced || !last.billing) {
      unknown += 1;
      continue;
    }
    counted += 1;
    earned = earned.plus(last.earned);
    invoiced = invoiced.plus(last.invoiced.amount);
    if (last.billing.state === "under") under = under.plus(last.billing.difference.abs());
    if (last.billing.state === "over") over = over.plus(last.billing.difference);
  }
  return { earned, invoiced, under, over, counted, unknown, month };
}

// ── The export ───────────────────────────────────────────────────────────────────────────────────────────────────────

const text = (s: string): ExportCell => ({ kind: "text", text: s });
const amountCell = (d: Dec | null): ExportCell => (d === null ? null : { kind: "amount", amount: d.toDecimalPlaces(2).toFixed() });
const count = (n: number): ExportCell => ({ kind: "count", count: n });
const row = (cells: readonly ExportCell[], look: ExportRow["look"] = "plain"): ExportRow => ({ cells, look });

/** Nøgletal as a workbook's sheets, or CSV: the figures, DG per project, and where the money is month by month (where
 * the organization's stades were read). */
export function keyFiguresReport(
  u: DesktopUi["keyFigures"],
  figures: readonly { readonly label: string; readonly value: Dec | null; readonly unit: "kr" | "percent"; readonly note: string }[],
  m: Margins,
  money: readonly MoneyMonth[] | null,
): Report {
  const x = u.export;
  return {
    heading: [u.title],
    tables: [
      {
        sheet: x.sheetFigures,
        title: null,
        header: [x.figure, x.amount, x.percent, x.note],
        rows: figures.map((f) =>
          row([
            text(f.label),
            f.unit === "kr" ? amountCell(f.value) : null,
            f.unit === "percent" ? amountCell(f.value) : null,
            f.note ? text(f.note) : null,
          ]),
        ),
        notes: [x.exclVat],
        freezeColumns: 1,
      },
      {
        sheet: x.sheetMargins,
        title: null,
        header: [x.project, x.projectName, x.revenue, x.soldDb, x.soldDg, x.expectedDb, x.expectedDg, x.moved],
        rows: m.rows.map((r) =>
          row([
            text(r.number),
            text(r.name),
            amountCell(r.revenue),
            amountCell(r.sold),
            amountCell(r.soldRatio),
            amountCell(r.expected),
            amountCell(r.expectedRatio),
            amountCell(r.moved),
          ]),
        ),
        notes: [
          x.exclVat,
          ...m.leftOut.map((l) =>
            fill(x.leftOut, {
              project: l.name ? `${l.number} ${l.name}` : l.number,
              why: l.why === "no-budgetark" ? x.noBudgetark : l.why === "unknown" ? x.unknown : x.nothingSold,
            }),
          ),
        ],
        freezeColumns: 2,
      },
      ...(money === null
        ? []
        : [
            {
              sheet: x.sheetMoney,
              title: null,
              header: [x.month, x.earned, x.invoiced, x.under, x.over, x.counted, x.notKnown],
              rows: money.map((mm) =>
                row([
                  text(mm.month),
                  amountCell(mm.earned),
                  amountCell(mm.invoiced),
                  amountCell(mm.under),
                  amountCell(mm.over),
                  count(mm.counted),
                  count(mm.unknown),
                ]),
              ),
              notes: [x.exclVat, x.moneyNote],
              freezeColumns: 1,
            },
          ]),
    ],
  };
}
