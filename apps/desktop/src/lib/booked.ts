import type { CostFigures, CostGroup, CostLine, EconomicCostLine, Finances, Portfolio, ProjectRow, SheetValue } from "./ipc.ts";
import { type Placing, placeTypes } from "./kalkyle.ts";
import { decimal } from "./portfolio-months.ts";
import { sheetApart } from "./sheet-apart.ts";
import { scaled } from "./sort.ts";

// Where a project's Budgetark and e-conomic don't agree on what is spent, e-conomic's figure shows (the owner's decision of
// 2026-12-26). The list has e-conomic's total for every project already; its lines were the sheet's own, so the same line said one
// thing on Kalkyle and another on Overblik and Resultat, and the expected DB was worked out on a sheet that was behind. Here
// the cost types e-conomic has booked are put on the sheet's lines, as Kalkyle does, in place of its Til dato.
//
// Only where nearly all of it is on a line (at most a tenth isn't) and it comes to the total the list has. A firm whose cost types
// don't have its sheet's numbers would else see lines with nothing spent on them: the sheet's stay, marked as Excel's, and Kalkyle
// asks where the cost types belong. What is on no line is said beside the lines (`unplaced`), and is added to the
// expected cost in full: it has no budget to end within (lib/forecast.ts). The sheet's own plan is
// kept beside (`sheetPlan`), for what must be the sheet's: Kalkyle's Excel view, and the monthly closes, which keep nothing of
// e-conomic's (ADR-0002 decision 6). In memory only, sent nowhere.

/** The projects whose cost types are asked for: those the two don't agree on, and whose connection gives them. The open ones
 * first, as they are what is looked at. */
export function askedFor(data: Portfolio): readonly ProjectRow[] {
  const gives = new Set(data.connections.filter((c) => c.canReadCosts && !c.needsReconnect).map((c) => c.id));
  const asked = data.projects.filter((p) => p.economic !== null && gives.has(p.economic.connectionId) && sheetApart(p) !== null);
  return [...asked.filter((p) => !p.economic?.closed), ...asked.filter((p) => p.economic?.closed)];
}

const units = (v: SheetValue): bigint | null => (v.state === "amount" ? scaled(v.amount) : v.state === "blank" ? 0n : null);
const amount = (u: bigint): SheetValue => ({ state: "amount", amount: decimal(u) });

/** The figures with what is spent said by e-conomic, and what is left worked out again. */
function spent(f: CostFigures, to: bigint): CostFigures {
  const budget = units(f.budget);
  return { ...f, toDate: amount(to), left: budget === null ? f.left : amount(budget - to) };
}

const KRONE = 1_000_000_000_000n;

/** The project with e-conomic's booked costs on its lines; as it is where they can't all be put there. */
export function bookedRow(row: ProjectRow, types: readonly EconomicCostLine[], placing: Placing): ProjectRow {
  const plan = row.plan;
  if (!plan || row.costToDate.state !== "known" || row.costToDate.source !== "economic") return row;
  const f = plan.finances;
  if (f.leftOut || f.moreLines > 0) return row;
  const lines = f.groups.flatMap((g) => g.lines);
  const at = placeTypes(lines, types, placing);
  const on = lines.map(() => 0n);
  let placed = 0n;
  let total = 0n;
  for (const type of types) {
    const u = scaled(type.amount);
    if (u === null) return row;
    total += u;
    const line = at.get(type);
    if (line === undefined) continue;
    on[line] = (on[line] ?? 0n) + u;
    placed += u;
  }
  const loose = total - placed;
  if ((loose < 0n ? -loose : loose) * 10n > total) return row;
  // The list's own total and the lines' were read a moment apart: more than a krone between them, and they aren't one picture.
  const card = scaled(row.costToDate.amount);
  const apart = card === null ? null : card - total;
  if (apart === null || apart >= KRONE || apart <= -KRONE) return row;
  let i = -1;
  const groups = f.groups.map((g): CostGroup => {
    let sum = 0n;
    const own = g.lines.map((l): CostLine => {
      i += 1;
      const u = on[i] ?? 0n;
      sum += u;
      return { ...l, figures: spent(l.figures, u) };
    });
    return { ...g, lines: own, total: spent(g.total, sum) };
  });
  return {
    ...row,
    sheetPlan: plan,
    plan: { ...plan, finances: { ...f, groups, total: spent(f.total, placed), unplaced: loose === 0n ? null : decimal(loose) } },
  };
}

/** What e-conomic has booked on none of the lines, as a row of the table they are in, and the total with it; null where there is
 * none. */
export function besideLines(f: Finances): { readonly row: CostFigures; readonly total: CostFigures } | null {
  const loose = f.unplaced ? scaled(f.unplaced) : null;
  const on = units(f.total.toDate);
  if (loose === null || on === null) return null;
  return { row: { budget: { state: "blank" }, toDate: amount(loose), left: amount(-loose) }, total: spent(f.total, on + loose) };
}

/** What was read of each project's cost types, by its key and pairing: a project paired anew is never given another's. */
export type BookedTypes = ReadonlyMap<string, readonly EconomicCostLine[]>;
export const pairKey = (row: ProjectRow): string => `${row.key} ${row.economic?.connectionId ?? ""}/${row.economic?.sourceProjectId ?? ""}`;

export function withBooked(data: Portfolio, read: BookedTypes, placing: Placing): Portfolio {
  if (read.size === 0) return data;
  return {
    ...data,
    projects: data.projects.map((p) => {
      const types = read.get(pairKey(p));
      return types && sheetApart(p) !== null ? bookedRow(p, types, placing) : p;
    }),
  };
}

/** Each asked project's cost types, `at once` at a time; one that can't be read is left out, and its lines stay the sheet's. */
export async function readTypes(
  rows: readonly ProjectRow[],
  read: (key: string) => Promise<{ readonly lines: readonly EconomicCostLine[] | null }>,
  atOnce = 3,
): Promise<BookedTypes> {
  const got = new Map<string, readonly EconomicCostLine[]>();
  const left = [...rows];
  const next = async (): Promise<void> => {
    for (let row = left.shift(); row; row = left.shift()) {
      try {
        const { lines } = await read(row.key);
        if (lines) got.set(pairKey(row), lines);
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, rows.length) }, next));
  return got;
}
