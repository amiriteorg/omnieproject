import { formatAmount, formatDateShort, formatMonth, formatPercent, type Lang, LOCALES } from "@omnie/localization";
import { type Field, isNumber as isNumberKind } from "@/lib/grid.ts";

// What the grid and its panels both say and do (components/grid.tsx, components/grid-panels.tsx).

export const isNumber = (c: Pick<Field<never>, "kind">) => isNumberKind(c.kind);

/** A value as the grid shows it: whole kroner and percent, a day in words, a choice by its name. */
export function shownValue(lang: Lang, field: Pick<Field<never>, "kind" | "options">, value: string, exact = false): string {
  switch (field.kind) {
    case "amount": {
      const under = Math.abs(Number(value));
      return formatAmount(lang, value, exact || (under > 0 && under < 1) ? 2 : 0).replace(/^-/, "−");
    }
    case "percent":
      return formatPercent(lang, value, exact ? 1 : 0).replace(/^-/, "−");
    case "points":
      return new Intl.NumberFormat(LOCALES[lang], { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "exceptZero" })
        .format(Number(value))
        .replace("-", "−");
    case "date":
      return formatDateShort(lang, value);
    case "month":
      return formatMonth(lang, value, "short");
    case "choice":
      return field.options?.find((o) => o.key === value)?.name ?? value;
    default:
      return value;
  }
}

export const groupName = <R>(by: Field<R> | undefined, value: string, lang: Lang, empty: string): string =>
  value === "" || !by ? empty : shownValue(lang, by, value);

/** What happens in a panel over the grid is not the grid's: React passes it on to what the panel was opened from. */
export const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
export const OWN = {
  onKeyDown: stop,
  onPointerDown: stop,
  onPointerMove: stop,
  onPointerUp: stop,
  onClick: stop,
  onCopy: stop,
  onPaste: stop,
} as const;
