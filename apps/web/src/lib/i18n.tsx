import {
  fill,
  formatAgo,
  formatAmount,
  formatDateShort,
  formatDateTime,
  formatMoney,
  formatMoneyCompact,
  formatMonth,
  formatPercent,
  formatPoints,
  formatSignedAmount,
  isLang,
  type Lang,
  pickLang,
  type Ui,
  ui,
} from "@omnie/localization";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { readPref, writePref } from "./prefs.ts";

// The chosen language: an explicit choice is remembered; without one the browser decides between Danish
// and English, falling back to Danish (plan §3.3).

interface I18n {
  readonly lang: Lang;
  readonly t: Ui;
  setLang(lang: Lang): void;
  readonly f: {
    money(amount: string, currency: string): string;
    compact(amount: string, currency: string): string;
    amount(amount: string, digits?: number): string;
    signed(amount: string, digits?: number): string;
    percent(value: string, digits?: number): string;
    points(value: string, digits?: number): string;
    month(period: string, style?: "long" | "short"): string;
    date(iso: string): string;
    dateTime(iso: string): string;
    ago(iso: string): string;
    fill(template: string, values: Readonly<Record<string, string | number>>): string;
  };
}

const Context = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => pickLang(null, readPref("lang"), navigator.languages.join(",")));
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const value = useMemo<I18n>(
    () => ({
      lang,
      t: ui(lang),
      setLang(next) {
        if (!isLang(next)) return;
        writePref("lang", next);
        setLangState(next);
      },
      f: {
        money: (a, c) => formatMoney(lang, a, c),
        compact: (a, c) => formatMoneyCompact(lang, a, c),
        amount: (a, d) => formatAmount(lang, a, d),
        signed: (a, d) => formatSignedAmount(lang, a, d),
        percent: (v, d) => formatPercent(lang, v, d),
        points: (v, d) => formatPoints(lang, v, d),
        month: (p, s) => formatMonth(lang, p, s),
        date: (iso) => formatDateShort(lang, iso),
        dateTime: (iso) => formatDateTime(lang, iso),
        ago: (iso) => formatAgo(lang, iso, new Date()),
        fill,
      },
    }),
    [lang],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Context);
  if (!v) throw new Error("useI18n outside I18nProvider");
  return v;
}
