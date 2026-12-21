import { type Dec, type PaymentMilestone, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatDate, formatMoney, formatMonth, type Lang } from "@omnie/localization";
import { type CSSProperties, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChartKey, Panel, PanelHead } from "../components/panel.tsx";
import { ScrollX } from "../components/scroll-x.tsx";
import { Icon } from "../icons.tsx";
import { type RateMark, type RateMonth, type RateState, rateState, ratesOf } from "../lib/plan-rates.ts";
import { LABEL_ROOM, monthAt, monthLabels, spaced } from "../lib/timeline.ts";
import { cn } from "../lib/utils.ts";
import { amount } from "./calculation-editor.tsx";
import { CELL, HEAD, NUM, TABLE } from "./finances.tsx";
import { ChartOrTable } from "./stade-chart.tsx";
import { OPEN_PART } from "./subcontracts-chart.tsx";

// Betalingsplaner's Rater (the second design review of 2026-12-21: the page had no picture of its instalments): each plan
// a row over the months, each instalment a mark in the month it is dated. Invoiced is filled in invoicing's violet, as
// Faktureret is everywhere; to come, open in the same violet; overdue, a red diamond, so it differs in shape as well as
// colour, and is said in words beside the key. This month is shaded down every row. Under the plans, each month's
// instalments added up, in the same three, so when the money is to be invoiced reads at a glance; the table view lists
// every instalment, the undated too. A row opens its plan, as the list's does; the list is the keyboard's way in.

/** The mark of each state: 10px, a 2px breath around it; overdue turned to a diamond. */
const MARK: Record<RateState, string> = {
  invoiced: "size-[10px] rounded-[3px] bg-series-invoiced forced-colors:forced-color-adjust-none forced-colors:bg-[Highlight]",
  coming: cn("size-[10px] rounded-[3px] [--part:var(--series-invoiced)]", OPEN_PART),
  overdue: "size-[9px] rotate-45 rounded-[2px] bg-bad forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]",
};
/** A month's sum, in the same three: invoiced filled, overdue red, to come open. */
const PART: Record<RateState, string> = {
  invoiced: "bg-series-invoiced forced-colors:forced-color-adjust-none forced-colors:bg-[Highlight]",
  overdue: "bg-bad forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]",
  coming: cn("[--part:var(--series-invoiced)]", OPEN_PART),
};
/** The tallest month's bar, in px. */
const BAR = 40;
/** The names, pinned while the months scroll under them: on the card's colour once they do (the panel's sheen shows
 * through them until then, so they aren't a box of their own), with an edge. */
const PIN =
  "sticky left-0 z-[1] [[data-scrolled]_&]:bg-card [[data-scrolled]_&]:shadow-[inset_-1px_0_0_var(--border),6px_0_8px_-6px_rgba(0,0,0,0.18)]";
/** This month's shade, down every row. */
const NOW_SHADE = "row-start-1 self-stretch bg-[color-mix(in_srgb,var(--ink)_5%,transparent)] forced-colors:hidden";

export interface RatesPlan {
  readonly key: string;
  /** The project's number, or null for a plan not given one yet. */
  readonly number: string | null;
  /** The project's name, or what a new plan is called. */
  readonly name: string;
  readonly currency: string;
  readonly milestones: readonly PaymentMilestone[];
}

export function PlanRates({
  t,
  lang,
  plans,
  today,
  currency,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  /** In the list's order. */
  plans: readonly RatesPlan[];
  /** "YYYY-MM-DD". */
  today: string;
  /** The organization's currency: the months add up only its plans' instalments. */
  currency: string;
  /** Opens a plan, by its key. */
  open: (key: string) => void;
}) {
  const r = t.paymentPlans.rates;
  const rates = useMemo(() => ratesOf(plans, today, currency), [plans, today, currency]);
  const [asTable, setAsTable] = useState(false);
  // What the pointer is over, said in the line above the chart; else the answer.
  const [over, setOver] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const [px, setPx] = useState(LABEL_ROOM);
  const count = rates ? rates.to - rates.from + 1 : 0;
  const nowAt = rates ? rates.now - rates.from : -1;

  // The months' width, for how many labels fit. Wider than its place (a phone), the chart opens with this month two thirds
  // across what is in sight, right of the pinned names, and keeps it there as the window narrows, until the person
  // scrolls it out of sight themselves, as Tidslinje does.
  // biome-ignore lint/correctness/useExhaustiveDependencies: back from the table, the scroller is a new element.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || count === 0) return;
    const names = () => el.querySelector<HTMLElement>(".rates-name-head")?.offsetWidth ?? 0;
    const now = () => el.querySelector<HTMLElement>(".rates-head .current");
    const inSight = () => {
      const at = now();
      if (!at) return true;
      const x = at.offsetLeft - el.scrollLeft;
      return x >= names() && x + at.offsetWidth <= el.clientWidth;
    };
    const bring = () => {
      const at = now();
      if (!at || el.scrollWidth <= el.clientWidth) return;
      el.scrollLeft = Math.max(0, at.offsetLeft + at.offsetWidth / 2 - names() - (el.clientWidth - names()) * (2 / 3));
    };
    let follow = true;
    const measure = () => {
      const months = el.querySelector<HTMLElement>(".rates-months");
      const width = months ? months.getBoundingClientRect().width / count : LABEL_ROOM;
      setPx((p) => (p === width ? p : width));
      if (follow && !inSight()) bring();
    };
    bring();
    measure();
    const onScroll = () => {
      follow = inSight();
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      watch.disconnect();
    };
  }, [count, asTable]);

  if (!rates) return null;

  const money = (d: Dec, cur: string) => formatMoney(lang, d.toDecimalPlaces(2).toFixed(), cur);
  const stateName = (s: RateState) => r[s];
  const markText = (m: { name: string; due: string | null; amount: Dec; state: RateState }, cur: string) =>
    fill(r.mark, {
      name: m.name.trim() || t.paymentPlans.editor.columns.name,
      date: m.due === null ? "–" : formatDate(lang, m.due),
      amount: money(m.amount, cur),
      state: stateName(m.state),
    });
  const planTitle = (p: RatesPlan) => (p.number === null ? p.name : `${p.number} ${p.name}`.trim());
  const monthText = (m: RateMonth) => {
    const parts = (["invoiced", "overdue", "coming"] as const).filter((s) => !m[s].isZero()).map((s) => `${r[s]} ${money(m[s], currency)}`);
    return `${formatMonth(lang, monthAt(m.month))}: ${parts.length === 0 ? r.monthNone : parts.join(" · ")}`;
  };

  const all = rates.count.invoiced + rates.count.coming + rates.count.overdue;
  const labels = spaced(monthLabels(rates.from, rates.to, today.slice(0, 7), lang), px);
  const grid = { "--months": count } as CSSProperties;
  // The months' bars: each state's share of the fullest month (what is below 0, a deduction, isn't drawn).
  const positive = (d: Dec) => (d.gt(0) ? Number(d.toFixed(2)) : 0);
  const fullest = Math.max(0, ...rates.months.map((m) => positive(m.invoiced) + positive(m.overdue) + positive(m.coming)));
  const notes = [
    rates.undated === 0 ? null : rates.undated === 1 ? r.undatedOne : fill(r.undated, { count: rates.undated }),
    rates.outside === 0 ? null : rates.outside === 1 ? r.outsideOne : fill(r.outside, { count: rates.outside }),
    plans.some((p) => p.currency !== currency)
      ? (() => {
          const others = plans.filter((p) => p.currency !== currency).length;
          return others === 1 ? t.paymentPlans.otherCurrencyOne : fill(t.paymentPlans.otherCurrency, { count: others });
        })()
      : null,
  ].filter((n) => n !== null);

  return (
    <Panel aria-labelledby="plan-rates-title" className="plan-rates overflow-clip">
      <PanelHead
        id="plan-rates-title"
        title={r.title}
        info={<p className="m-0">{r.info}</p>}
        actions={<ChartOrTable t={t} asTable={asTable} toggle={() => setAsTable((v) => !v)} />}
      />
      {/* The answer, or what the pointer is over: one line, so the chart under it never moves. */}
      <p className="plan-rates-readout m-0 min-h-[21px] truncate px-5 pt-1 text-[13px] text-ink-2 tabular-nums">
        {over ?? (
          <>
            {fill(r.answer, { invoiced: rates.count.invoiced, count: all })}
            {rates.count.overdue > 0 ? (
              <>
                {" · "}
                <span className="inline-flex items-center gap-1 align-[-2px] text-bad">
                  <Icon name="attention" size={14} />
                  {rates.count.overdue === 1 ? r.overdueCountOne : fill(r.overdueCount, { count: rates.count.overdue })}
                </span>
              </>
            ) : null}
          </>
        )}
      </p>
      {asTable ? (
        <RatesTable t={t} lang={lang} plans={plans} today={today} planTitle={planTitle} />
      ) : (
        <>
          <ChartKey
            className="px-5 pt-2"
            keys={[
              [MARK.invoiced, r.invoiced],
              [MARK.coming, r.coming],
              [cn(MARK.overdue, "mx-px"), r.overdue],
            ]}
          />
          <ScrollX className="mx-5 mt-2 pb-3" outer={scroller}>
            <div className="rates-body" style={grid} onPointerLeave={() => setOver(null)}>
              <div className="rates-head h-[38px] items-center border-border border-b text-[11.5px] text-ink-3" aria-hidden="true">
                <span className={cn("rates-name-head self-stretch", PIN)} />
                <span className="rates-months self-stretch" style={grid}>
                  {nowAt >= 0 ? <span className={NOW_SHADE} style={{ gridColumn: nowAt + 1 }} /> : null}
                  {labels.map((l, i) => (
                    <span
                      key={l.index}
                      className={cn(
                        "row-start-1 grid content-center justify-items-center whitespace-nowrap leading-[1.25]",
                        l.current && "current font-semibold text-ink",
                      )}
                      style={{ gridColumn: i + 1 }}
                    >
                      <span>{l.short || " "}</span>
                      <span>{l.year ?? " "}</span>
                    </span>
                  ))}
                </span>
              </div>
              <ul className="m-0 list-none p-0" aria-label={r.caption}>
                {rates.plans.map((plan, i) => {
                  const p = plans[i];
                  if (!p) return null;
                  const byMonth = new Map<number, RateMark[]>();
                  for (const m of plan.marks) byMonth.set(m.month, [...(byMonth.get(m.month) ?? []), m]);
                  const said = fill(r.rowLabel, {
                    project: planTitle(p),
                    rates: plan.marks.length === 0 ? r.monthNone : plan.marks.map((m) => markText(m, p.currency)).join("; "),
                  });
                  return (
                    <li key={plan.key} className="rates-plan">
                      <span className="sr-only">{said}</span>
                      {/* Pressed, it opens the plan, as the list's row does; the list's project is the keyboard's way. */}
                      <div
                        className="rates-row group/row min-h-[40px] cursor-pointer border-border border-b hover:bg-[color-mix(in_srgb,var(--ink)_3.5%,var(--surface))]"
                        aria-hidden="true"
                        onClick={() => open(plan.key)}
                      >
                        <span
                          className={cn(
                            "rates-name flex min-w-0 items-center gap-2 self-stretch pr-3 group-hover/row:bg-[color-mix(in_srgb,var(--ink)_3.5%,var(--surface))]",
                            PIN,
                          )}
                        >
                          {p.number === null ? null : <span className="min-w-[2.4em] text-ink-3 tabular-nums">{p.number}</span>}
                          <span className="truncate">{p.name}</span>
                        </span>
                        <span className="rates-track self-stretch" style={grid}>
                          {nowAt >= 0 ? <span className={NOW_SHADE} style={{ gridColumn: nowAt + 1 }} /> : null}
                          {[...byMonth].map(([month, marks]) => (
                            <span
                              key={month}
                              className="row-start-1 flex flex-wrap items-center justify-center self-center py-1"
                              style={{ gridColumn: month - rates.from + 1 }}
                            >
                              {marks.map((m) => (
                                <span
                                  key={m.id}
                                  className={cn("rate-mark grid place-items-center p-[3px]", `rate-${m.state}`)}
                                  onPointerEnter={() => setOver(`${planTitle(p)} · ${markText(m, p.currency)}`)}
                                >
                                  <span className={cn("block", MARK[m.state])} />
                                </span>
                              ))}
                            </span>
                          ))}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {fullest > 0 ? (
                <div className="rates-row rates-total min-h-[52px] items-end">
                  <span className={cn("rates-name flex items-center self-stretch pr-3 text-[12.5px] text-ink-3", PIN)}>{r.total}</span>
                  <ul className="rates-track m-0 list-none self-stretch border-line-strong border-b p-0" style={grid} aria-label={r.total}>
                    {nowAt >= 0 ? <li className={NOW_SHADE} style={{ gridColumn: nowAt + 1 }} aria-hidden="true" /> : null}
                    {rates.months.map((m) => {
                      const parts = (["coming", "overdue", "invoiced"] as const).filter((s) => positive(m[s]) > 0);
                      if (parts.length === 0) return null;
                      const said = monthText(m);
                      return (
                        <li
                          key={m.month}
                          className="rate-month row-start-1 flex flex-col items-center justify-end gap-[2px] self-stretch pt-2"
                          style={{ gridColumn: m.month - rates.from + 1 }}
                          onPointerEnter={() => setOver(said)}
                        >
                          <span className="sr-only">{said}</span>
                          {parts.map((s, k) => (
                            <span
                              key={s}
                              aria-hidden="true"
                              className={cn("block w-[min(16px,60%)]", k === 0 ? "rounded-t-[4px]" : "rounded-none", PART[s])}
                              style={{ height: `${Math.max(2, Math.round((positive(m[s]) / fullest) * BAR))}px` }}
                            />
                          ))}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}
            </div>
          </ScrollX>
        </>
      )}
      {notes.length > 0 ? (
        <footer className="grid gap-1 border-border border-t px-5 pt-[10px] pb-4 text-[12.5px] text-ink-3">
          {notes.map((n) => (
            <p key={n} className="m-0">
              {n}
            </p>
          ))}
        </footer>
      ) : null}
    </Panel>
  );
}

/** Every plan's instalments, the undated too: the chart as a table. */
function RatesTable({
  t,
  lang,
  plans,
  today,
  planTitle,
}: {
  t: DesktopUi;
  lang: Lang;
  plans: readonly RatesPlan[];
  today: string;
  planTitle: (p: RatesPlan) => string;
}) {
  const r = t.paymentPlans.rates;
  return (
    <div className="plan-rates-table relative mt-2 overflow-x-auto">
      <table className={TABLE}>
        <caption className="sr-only">{r.caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={HEAD}>
              {t.paymentPlans.columns.project}
            </th>
            <th scope="col" className={HEAD}>
              {r.columns.rate}
            </th>
            <th scope="col" className={HEAD}>
              {r.columns.date}
            </th>
            <th scope="col" className={cn(HEAD, NUM)}>
              {r.columns.amount}
            </th>
            <th scope="col" className={HEAD}>
              {r.columns.state}
            </th>
          </tr>
        </thead>
        {plans.map((p) => {
          // By date, the undated last, each in the plan's order.
          const rows = [...p.milestones].sort((a, b) => (a.due ?? "~").localeCompare(b.due ?? "~"));
          return (
            <tbody key={p.key}>
              {rows.map((m, i) => {
                const state = rateState(m, today);
                return (
                  <tr key={m.id}>
                    {i === 0 ? (
                      <th scope="rowgroup" rowSpan={rows.length} className={cn(CELL, "align-top font-normal")}>
                        {planTitle(p)}
                      </th>
                    ) : null}
                    <td className={cn(CELL, "whitespace-normal")}>{m.name.trim() || t.paymentPlans.editor.columns.name}</td>
                    <td className={CELL}>{m.due === null ? "–" : formatDate(lang, m.due)}</td>
                    <td className={cn(CELL, NUM)}>
                      {amount(lang, parseDecimal(m.amount))}
                      {p.currency === "DKK" ? null : ` ${p.currency}`}
                    </td>
                    <td className={CELL}>
                      <span className={cn("inline-flex items-center gap-2", state === "overdue" && "text-bad")}>
                        <span className={cn("inline-block", MARK[state], state === "overdue" && "mx-px")} aria-hidden="true" />
                        {r[state]}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
