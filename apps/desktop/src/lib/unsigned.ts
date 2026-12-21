import { type DesktopUi, fill, formatMoney, type Lang } from "@omnie/localization";
import type { Figure, Plan, ProjectRow } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// What Solgt leaves out, said under it: the changes the Budgetark marks unsigned with a figure in Budget PROJEKT.
// Approved revenue doesn't count them (FIN-007) though the sheet's own Indtægter i alt does, so without this line
// the two would differ with nothing to say why. Only where Solgt is the Budgetark's own figure; a Plan from before
// this was sent has no note, not a fault.
export function unsignedNote(t: DesktopUi, lang: Lang, plan: Plan | null, revenue: Figure): string | null {
  const unsigned = plan?.unsigned;
  if (!unsigned || unsigned.count === 0 || revenue.state !== "known" || revenue.source !== "budgetark") return null;
  return said(t, lang, unsigned.count, unsigned.revenue);
}

/** The same in Hvorfor under Hvor ender vi?: the expected result's revenue is the approved one (lib/forecast.ts), the
 * contract and every signed change, whether invoiced or booked in e-conomic yet or not; a change the sheet marks
 * unsigned is left out until it is signed (FIN-004, after FIN-007). Said only where the result is worked out. */
export function forecastUnsignedNote(t: DesktopUi, lang: Lang, plan: Plan | null, result: Figure): string | null {
  const unsigned = plan?.unsigned;
  if (!unsigned || unsigned.count === 0 || result.state !== "known") return null;
  return said(t, lang, unsigned.count, unsigned.revenue);
}

/** The same for the portfolio's Solgt: the unsigned changes of every project whose Solgt the total counts (its own
 * Budgetark figure), added up exactly. One project's sum unknown leaves the whole unknown, never short. */
export function portfolioUnsignedNote(t: DesktopUi, lang: Lang, rows: readonly ProjectRow[]): string | null {
  const all = portfolioUnsigned(rows);
  return all === null ? null : said(t, lang, all.count, all.sum);
}

/** The same drawn short beside the pen and the count, the sentence said to a screen reader: "31.300,00 kr. ikke
 * medregnet". */
export function portfolioUnsignedShort(
  t: DesktopUi,
  lang: Lang,
  rows: readonly ProjectRow[],
): { count: number; shown: string; said: string } | null {
  const all = portfolioUnsigned(rows);
  if (all === null) return null;
  const shown = all.sum === null ? t.kpi.unsignedShortUnknown : fill(t.kpi.unsignedShort, { amount: formatMoney(lang, all.sum, "DKK") });
  return { count: all.count, shown, said: said(t, lang, all.count, all.sum) };
}

/** The unsigned changes of the projects whose Solgt leaves them out: how many, and their sum exactly (null where one isn't
 * known); null where there are none. */
export function portfolioUnsigned(rows: readonly ProjectRow[]): { count: number; sum: string | null } | null {
  let count = 0;
  let sum: bigint | null = 0n;
  for (const row of rows) {
    const unsigned = row.plan?.unsigned;
    if (!unsigned || !awaitsSignature(row)) continue;
    count += unsigned.count;
    const units = unsigned.revenue === null ? null : scaled(unsigned.revenue);
    sum = sum === null || units === null ? null : sum + units;
  }
  return count === 0 ? null : { count, sum: sum === null ? null : decimal(sum) };
}

/** A project whose Solgt, its own Budgetark figure, leaves unsigned changes out: one the note counts, and the list's
 * "Mangler underskrift" shows. */
export function awaitsSignature(row: ProjectRow): boolean {
  return (row.plan?.unsigned?.count ?? 0) > 0 && row.revenue.state === "known" && row.revenue.source === "budgetark";
}

function said(t: DesktopUi, lang: Lang, count: number, sum: string | null): string {
  if (sum === null) return count === 1 ? t.project.unsignedOneUnknown : fill(t.project.unsignedManyUnknown, { count });
  // More than one: their total ("på i alt"), so it can't be read as each one's.
  return fill(count === 1 ? t.project.unsignedOne : t.project.unsignedMany, { count, amount: formatMoney(lang, sum, "DKK") });
}
