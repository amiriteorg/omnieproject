import { type DesktopUi, fill, formatAmount, formatMoney, type Lang } from "@omnie/localization";
import { Icon } from "../icons.tsx";
import { headlineMoney } from "../lib/finances.ts";
import type { ProjectRow } from "../lib/ipc.ts";
import { sheetApart } from "../lib/sheet-apart.ts";
import { cn } from "../lib/utils.ts";

/** Whether a project's costs are booked in e-conomic and in its Budgetark both: the two need not agree on the day, so a figure
 * out of the sheet says so. */
export const twoSources = (row: ProjectRow): boolean =>
  row.plan !== null && row.costToDate.state === "known" && row.costToDate.source === "economic";

/** Whether the cost lines are the Budgetark's own where e-conomic has the project's too: its cost types weren't read, or can't be
 * put on them (lib/booked.ts). */
export const sheetLines = (row: ProjectRow): boolean => twoSources(row) && row.sheetPlan === undefined;

/** The mark of a figure that is the Budgetark's own, where e-conomic has one too. On a phone the icon alone. */
export function FromExcel({ word, className }: { word: string; className?: string }) {
  return (
    <span title={word} className={cn("from-excel inline-flex shrink-0 items-center gap-1 font-normal text-note text-ink-3", className)}>
      <Icon name="sheet" size={13} />
      <span className="@max-[560px]/work:sr-only">{word}</span>
    </span>
  );
}

/** By the project's name, on every tab: how far its Budgetark's costs are behind e-conomic's, or ahead of them, so a line that
 * isn't the same on two tabs is explained before it is met. Nothing where they agree. It leads to Kalkyle, which shows either. */
export function SheetApartNote({ t, lang, row, go }: { t: DesktopUi; lang: Lang; row: ProjectRow; go: () => void }) {
  const apart = sheetApart(row);
  if (apart === null) return null;
  const said = fill(apart.behind ? t.kalkyle.behind : t.kalkyle.ahead, { amount: headlineMoney(lang, apart.by) });
  const both = fill(t.finances.sheetVsEconomic, {
    sheet: formatMoney(lang, apart.sheet, "DKK"),
    economic: formatMoney(lang, apart.economic, "DKK"),
  });
  return (
    <button
      type="button"
      onClick={go}
      title={both}
      aria-label={`${said}. ${both} ${t.kalkyle.toKalkyle}`}
      className="sheet-apart inline-flex min-h-[28px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-card px-2.5 font-medium text-ink-2 text-note tabular-nums hover:text-ink pointer-coarse:min-h-[44px]"
    >
      <Icon name="sheet" size={14} />
      <span className="max-[600px]:hidden">{said}</span>
      {/* On a phone the sheet and what it is short of, or has more, in whole kroner: "24 t" was read as hours. */}
      <span className="min-[601px]:hidden">
        Excel {apart.behind ? "−" : "+"}
        {formatAmount(lang, apart.by.toFixed(0), 0)}
      </span>
    </button>
  );
}
