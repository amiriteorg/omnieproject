import { type DesktopUi, fill, formatDateTime, formatMoney, formatMonth, formatPercent, type Lang, LOCALES } from "@omnie/localization";
import { useState } from "react";
import { FromExcel } from "../components/from-excel.tsx";
import { H3 } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton } from "../components/panel.tsx";
import { errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import {
  type Comparison,
  canFingerprint,
  comparable,
  compare,
  fingerprint,
  knowsCalculation,
  lastDay,
  resultFor,
  sameFingerprint,
} from "../lib/close-make.ts";
import { lastClose, laterUnreadable } from "../lib/closes.ts";
import {
  api,
  type ClosedFigure,
  type ClosedProject,
  errorCode,
  type Figure,
  type Missing,
  type Portfolio,
  type ProjectRow,
} from "../lib/ipc.ts";
import { cn } from "../lib/utils.ts";
import type { Closing } from "./closes.tsx";

// Siden sidste månedsafslutning, on a project's page (lib/closes.ts): its expected cost, contribution and ratio at the last close
// and now, the change, and of the cost's change what Omnie can say it came from: the budget revised, what is on order, and the
// rest (cost booked since, in e-conomic or the sheet, and anything else, never e-conomic's amount on its own). And, asked for,
// e-conomic read again for the closed months: whether its figures have changed since the close, by the fingerprint the close
// kept. Worked out here and shown, never kept.

/** An amount with its sign: "+12.000,00 kr." or "−12.000,00 kr." (U+2212), and nothing for none. */
function signed(lang: Lang, amount: string): string {
  const text = formatMoney(lang, amount.replace(/^-/, ""), "DKK");
  return amount.startsWith("-") ? `−${text}` : /^0(\.0*)?$/.test(amount) ? text : `+${text}`;
}
const money = (lang: Lang, amount: string) => formatMoney(lang, amount, "DKK").replace(/^-/, "−");
const ratio = (lang: Lang, value: string) => formatPercent(lang, value, 1).replace(/^-/, "−");
function points(lang: Lang, value: string): string {
  const text = new Intl.NumberFormat(LOCALES[lang], { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "exceptZero" })
    .format(Number(value))
    .replace(/^-/, "−");
  return text;
}

const CELL = "px-3 py-2 text-right tabular-nums";

/** A recheck's result, and the close it was made against (`resultFor` shows it for that close only). */
type Check = { readonly close: string } & (
  | { readonly state: "reading" }
  | { readonly state: "same" | "changed" | "not-read-now" | "no-key" | "newer" }
  | { readonly state: "failed"; readonly code: string }
);

export function SinceClose({
  t,
  lang,
  row,
  data,
  closing,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  data: Portfolio;
  closing: Closing;
}) {
  const [made, setCheck] = useState<Check | null>(null);
  const close = lastClose(closing.closes);
  if (!close) return null;
  // Only the result made against this close: one made before another tab added a restatement is not said of the new close.
  const check = resultFor(made, close.id);
  const closed = close.projects.find((p) => p.key === row.key) ?? null;
  const unreadableLater = laterUnreadable(close, closing.unreadable);
  const month = formatMonth(lang, close.period);
  const says = close.madeBy
    ? { first: t.closes.closedBy, again: t.closes.restatedBy }
    : { first: t.closes.closedOn, again: t.closes.restatedOn };
  const when = fill(close.restates === null ? says.first : says.again, {
    month,
    name: close.madeBy ?? "",
    date: formatDateTime(lang, close.madeAt),
  });
  const thenText = (f: ClosedFigure, show: (amount: string) => string) =>
    "known" in f ? show(f.known) : f.missing === "economic-figure" ? t.closes.notKeptEconomic : t.closes.notKept;
  const nowText = (f: Figure) => (f.state === "known" ? money(lang, f.amount) : (t.missing[f.reason as Missing] ?? t.closes.unknownNow));

  // Under this computer's key, read without making one: where it isn't the key the close was fingerprinted with (or there is
  // none), it can't be compared, and e-conomic isn't read for nothing.
  const recheck = async (kept: ClosedProject) => {
    if (!kept.economic || !("fingerprint" in kept.economic)) return;
    const was = kept.economic.fingerprint;
    const against = close.id;
    // Made by a newer Omnie, whose rule this one doesn't know: not rechecked, and said.
    if (!knowsCalculation(close.calculation)) {
      setCheck({ close: against, state: "newer" });
      return;
    }
    setCheck({ close: against, state: "reading" });
    try {
      const key = await closing.key(false);
      if (typeof key === "string" && key !== "closes-key-missing") {
        setCheck({ close: against, state: "failed", code: key });
        return;
      }
      if (typeof key === "string" || !comparable(was, key)) {
        setCheck({ close: against, state: "no-key" });
        return;
      }
      // By the close's own version of the calculation, never the app's.
      const now = await fingerprint(await api.economicProject(row.key, lastDay(close.period)), close.period, key, close.calculation);
      if (!("fingerprint" in now)) setCheck({ close: against, state: "not-read-now" });
      else setCheck({ close: against, state: sameFingerprint(was, now.fingerprint) ? "same" : "changed" });
    } catch (e) {
      setCheck({ close: against, state: "failed", code: errorCode(e) });
    }
  };

  return (
    <Panel className="since-close mb-4" aria-labelledby="since-close-title">
      <PanelHead
        id="since-close-title"
        title={t.closes.sectionTitle}
        description={when}
        // Both are by the Budgetark's own lines, as a close keeps nothing of e-conomic's.
        actions={row.sheetPlan ? <FromExcel word={t.kalkyle.excel} /> : undefined}
      />
      <div className="px-5 pt-3 pb-4">
        {/* A later month whose file can't be read may hold the real last close: what this is set against is said. */}
        {unreadableLater !== null ? (
          <p className="since-close-later-unreadable m-0 mb-3 flex items-center gap-2 text-body text-warn">
            <Icon name="attention" size={15} />
            {fill(t.closes.laterUnreadable, { unreadable: formatMonth(lang, unreadableLater), month })}
          </p>
        ) : null}
        {closed === null ? (
          <p className="since-close-absent m-0 text-body text-ink-2">{fill(t.closes.notInClose, { month })}</p>
        ) : (
          <Compared t={t} lang={lang} c={compare(closed, row, close.calculation)} thenText={thenText} nowText={nowText} />
        )}
        {closed?.economic ? (
          <div className="since-close-economic mt-3 grid justify-items-start gap-2 text-body">
            {"notRead" in closed.economic ? (
              <p className="m-0 text-ink-3">{t.closes.notReadThen}</p>
            ) : canFingerprint(row, data.connections) ? (
              // Not disabled while reading: the focus stays on it, rather than dropping to the page (the audit of
              // 2026-12-21, money 4).
              <QuietButton
                className="since-close-check"
                aria-disabled={check?.state === "reading" || undefined}
                onClick={() => (check?.state === "reading" ? undefined : void recheck(closed))}
              >
                {check?.state === "reading" ? t.closes.checking : t.closes.check}
              </QuietButton>
            ) : null}
            <div role="status" className="since-close-said">
              {check?.state === "same" ? (
                <p className="fingerprint-same m-0 text-ink-2">{t.closes.same}</p>
              ) : check?.state === "changed" ? (
                <>
                  <p className="fingerprint-changed m-0 flex items-center gap-2 font-medium text-warn">
                    <Icon name="attention" size={15} />
                    {t.closes.changed}
                  </p>
                  <p className="m-0 mt-[2px] text-ink-3">{fill(t.closes.changedHint, { month })}</p>
                </>
              ) : check?.state === "newer" ? (
                <p className="fingerprint-newer m-0 text-ink-3">{t.closes.newerCalculation}</p>
              ) : check?.state === "no-key" ? (
                <p className="fingerprint-no-key m-0 text-ink-3">{closing.shared ? t.closes.noKeyShared : t.closes.noKey}</p>
              ) : check?.state === "not-read-now" ? (
                <p className="m-0 text-ink-3">{t.closes.notReadNow}</p>
              ) : check?.state === "failed" ? (
                <p className="m-0 text-bad">{errorText(t, check.code)}</p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function Compared({
  t,
  lang,
  c,
  thenText,
  nowText,
}: {
  t: DesktopUi;
  lang: Lang;
  c: Comparison;
  thenText: (f: ClosedFigure, show: (amount: string) => string) => string;
  nowText: (f: Figure) => string;
}) {
  const rows: readonly { key: string; label: string; atClose: string; now: string; change: string | null; worse: boolean }[] = [
    {
      key: "cost",
      label: t.closes.cost,
      atClose: thenText(c.atClose.cost, (a) => money(lang, a)),
      now: nowText(c.now.cost),
      change: c.costChange === null ? null : signed(lang, c.costChange),
      worse: c.costChange !== null && !c.costChange.startsWith("-") && c.costChange !== "0",
    },
    {
      key: "result",
      label: t.closes.result,
      atClose: thenText(c.atClose.result, (a) => money(lang, a)),
      now: nowText(c.now.result),
      change: c.resultChange === null ? null : signed(lang, c.resultChange),
      worse: c.resultChange?.startsWith("-") ?? false,
    },
    {
      key: "ratio",
      label: t.closes.ratio,
      atClose: thenText(c.atClose.ratio, (a) => ratio(lang, a)),
      now: c.now.ratio === null ? t.closes.unknownNow : ratio(lang, c.now.ratio),
      change: c.ratioChange === null ? null : fill(t.closes.points, { points: points(lang, c.ratioChange) }),
      worse: c.ratioChange?.startsWith("-") ?? false,
    },
  ];
  const parts = [
    { key: "budget", label: t.closes.splitBudget, amount: c.budget },
    { key: "ordered", label: t.closes.splitOrdered, amount: c.ordered },
    { key: "rest", label: t.closes.splitRest, amount: c.rest },
  ];
  return (
    <>
      <table className="since-close-table w-full border-collapse text-body">
        <thead>
          <tr className="text-note text-ink-3">
            <th scope="col" className="py-2 pr-3 text-left font-medium">
              {t.closes.figure}
            </th>
            <th scope="col" className={cn(CELL, "font-medium")}>
              {t.closes.atClose}
            </th>
            <th scope="col" className={cn(CELL, "font-medium")}>
              {t.closes.now}
            </th>
            <th scope="col" className={cn(CELL, "pr-0 font-medium")}>
              {t.closes.change}
            </th>
          </tr>
        </thead>
        <tbody className="[&>tr>*]:border-border [&>tr>*]:border-t">
          {rows.map((r) => (
            <tr key={r.key} className={`since-${r.key}`}>
              <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                {r.label}
              </th>
              <td className={cn(CELL, "text-ink-2")}>{r.atClose}</td>
              <td className={cn(CELL, "text-ink")}>{r.now}</td>
              <td className={cn(CELL, "pr-0 font-medium", r.worse ? "text-bad" : "text-ink")}>{r.change ?? "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3 className={cn(H3, "mt-4 mb-[6px]")}>{t.closes.splitTitle}</h3>
      <ul className="since-close-split m-0 grid list-none gap-[2px] p-0 text-body tabular-nums">
        {parts.map((p) => (
          <li key={p.key} className={cn("flex justify-between gap-4", `split-${p.key}`)}>
            <span className="text-ink-2">{p.label}</span>
            <span className={p.amount === null ? "text-ink-3" : "text-ink"}>
              {p.amount === null ? t.closes.splitUnknown : signed(lang, p.amount)}
            </span>
          </li>
        ))}
      </ul>
      {c.olderCalculation ? <p className="since-close-older m-0 mt-2 text-note text-ink-3">{t.closes.olderCalculation}</p> : null}
      {c.newerCalculation ? <p className="since-close-newer m-0 mt-2 text-note text-ink-3">{t.closes.newerFigures}</p> : null}
      {c.revenue !== null ? (
        <p className="since-close-revenue m-0 mt-2 text-note text-ink-3">{fill(t.closes.revenue, { amount: signed(lang, c.revenue) })}</p>
      ) : null}
    </>
  );
}
