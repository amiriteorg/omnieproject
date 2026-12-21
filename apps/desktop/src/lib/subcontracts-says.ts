import { type DesktopUi, fill, formatMoney, type Lang } from "@omnie/localization";
import type { Totals } from "./subcontracts.ts";

// Underentreprenører thinks out loud (DESIGN.md; place 6 of docs/plans/thinking-out-loud.md): the invoices waiting for a
// decision, their sum to the øre and how many of them are overdue, for the firms shown or the one chosen. The key figures
// under it are the same sums (totals in lib/subcontracts.ts).

/** The sentence: who is counted (a firm's name, or how many firms), how many invoices wait and for how much, and how many
 * of them are overdue. */
export function subcontractsSays(t: DesktopUi, lang: Lang, sums: Totals, firms: number, firm?: string): string {
  const s = t.subcontracts.says;
  const who = firm ?? (firms === 1 ? s.whoOne : fill(s.who, { count: firms }));
  if (sums.waitingCount === 0) return fill(s.none, { who });
  const sum = formatMoney(lang, sums.waiting.toFixed(), "DKK");
  if (sums.waitingCount === 1) return fill(sums.overdue > 0 ? s.oneOverdue : s.one, { who, sum });
  const figures = { who, count: sums.waitingCount, sum, overdue: sums.overdue };
  return fill(sums.overdue === 0 ? s.many : sums.overdue === 1 ? s.manyOverdueOne : s.manyOverdue, figures);
}
