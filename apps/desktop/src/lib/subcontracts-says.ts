import type { Dec } from "@omnie/finance";
import { type DesktopUi, fill, formatMoney, type Lang } from "@omnie/localization";
import { headlineAmount } from "./finances.ts";
import type { Totals } from "./subcontracts.ts";

// Underentreprenører thinks out loud (DESIGN.md; place 6 of docs/plans/thinking-out-loud.md): the invoices waiting for a
// decision, their sum, short (headlineAmount), and how many of them are overdue, for the firms shown or the one chosen. The key figures
// under it are the same sums (totals in lib/subcontracts.ts).

/** The sentence: who is counted (a firm's name, or how many firms), how many invoices wait and for how much, and how many
 * of them are overdue. */
export function subcontractsSays(t: DesktopUi, lang: Lang, sums: Totals, firms: number, firm?: string): string {
  const s = t.subcontracts.says;
  const who = firm ?? (firms === 1 ? s.whoOne : fill(s.who, { count: firms }));
  if (sums.waitingCount === 0) return fill(s.none, { who });
  const sum = headlineAmount(lang, sums.waiting, sums.waiting);
  if (sums.waitingCount === 1) return fill(sums.overdue > 0 ? s.oneOverdue : s.one, { who, sum });
  const figures = { who, count: sums.waitingCount, sum, overdue: sums.overdue };
  return fill(sums.overdue === 0 ? s.many : sums.overdue === 1 ? s.manyOverdueOne : s.manyOverdue, figures);
}

/** An amount beside Underentreprenører's pictures, exact: to the krone where it is whole ("72.000 kr."), to the øre where
 * it isn't, as the firms' table and At se på write them (the second design review of 2026-12-21: the page read as much
 * text as picture, ",00" after nearly every amount). The invoice's amount, the key figures and an approval's note keep
 * the øre; the sentence above is short (the owner's decision 17). */
export const kroner = (lang: Lang, d: Dec): string =>
  formatMoney(lang, d.toDecimalPlaces(2).toFixed(), "DKK").replace(/[,.]00(?=\D*$)/, "");
