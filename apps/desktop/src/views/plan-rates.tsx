import { type Dec, type PaymentMilestone, parseDecimal } from "@omnie/finance";
import {
  type DesktopUi,
  fill,
  formatDate,
  formatDateShort,
  formatMoney,
  formatMonth,
  type Lang,
  LOCALES,
  shortDates,
} from "@omnie/localization";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LINK } from "../components/page.tsx";
import { ChartKey, Panel, PanelHead } from "../components/panel.tsx";
import { Roll } from "../components/roll.tsx";
import { ScrollX } from "../components/scroll-x.tsx";
import { Kbd } from "../components/ui/kbd.tsx";
import { Icon } from "../icons.tsx";
import { datesAgainstPhases, overdueOn } from "../lib/payment-plan-record.ts";
import { dueIn, type RateMark, type RateMonth, type RateState, ROOM, rateState, ratesOf, withDue } from "../lib/plan-rates.ts";
import { LABEL_ROOM, monthAt, monthIndex, monthLabels, spaced } from "../lib/timeline.ts";
import { cn } from "../lib/utils.ts";
import { CELL, HEAD, NUM, TABLE } from "./finances.tsx";
import { amount } from "./record-words.tsx";
import { ChartOrTable } from "./stade-chart.tsx";
import { OPEN_PART } from "./subcontracts-chart.tsx";

// Betalingsplaner's Rater (the second design review of 2026-12-21: the page had no picture of its instalments): each plan
// a row over the months, each instalment a mark in the month it is dated. Invoiced is filled in invoicing's violet, as
// Faktureret is everywhere; to come, open in the same violet; overdue, a red diamond, so it differs in shape as well as
// colour, and is said in words beside the key. This month is shaded down every row. Under the plans, each month's
// instalments added up, in the same three, so when the money is to be invoiced reads at a glance; the table view lists
// every instalment, the undated too. A row opens its plan, as the list's does; the list is the keyboard's way in.
//
// An instalment not invoiced can be held and carried to another month (the Try It Rule in DESIGN.md): its old place stays
// marked, the months' bars and the lines over the chart say what it would mean while it is held, and nothing is kept until
// it is let go, with Fortryd. The keyboard does the same: each is a slider, the arrows carry it a month, Enter keeps it,
// Escape puts it back.

/** The mark of each state: 10px, a 2px breath around it; overdue turned to a diamond. */
const MARK: Record<RateState, string> = {
  invoiced: "size-[10px] rounded-[4px] bg-series-invoiced forced-colors:forced-color-adjust-none forced-colors:bg-[Highlight]",
  coming: cn("size-[10px] rounded-[4px] [--part:var(--series-invoiced)]", OPEN_PART),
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
  "sticky left-0 z-[3] [[data-scrolled]_&]:bg-card [[data-scrolled]_&]:shadow-[inset_-1px_0_0_var(--border),6px_0_8px_-6px_rgba(0,0,0,0.18)]";
/** This month's shade, down every row. */
const NOW_SHADE = "row-start-1 self-stretch bg-[color-mix(in_srgb,var(--ink)_5%,transparent)] forced-colors:hidden";

/** The month an instalment is held over, down every row. */
const HELD_SHADE = "row-start-1 self-stretch bg-highlight motion-safe:transition-transform motion-safe:duration-150 forced-colors:hidden";

/** Between months, while one is held against the edge of what is in sight, in ms. */
const EDGE_BEAT = 380;

/** An instalment held: where it was dated, and where it is held now. */
interface Held {
  readonly key: string;
  readonly id: string;
  readonly from: string;
  readonly due: string;
  readonly by: "pointer" | "keys";
  readonly saving?: boolean;
}
/** What a move did, with the way back. */
interface Moved {
  readonly text: string;
  readonly bad?: boolean;
  readonly undo?: () => Promise<void>;
}

export interface RatesPlan {
  readonly key: string;
  /** The project's number, or null for a plan not given one yet. */
  readonly number: string | null;
  /** The project's name, or what a new plan is called. */
  readonly name: string;
  readonly currency: string;
  readonly milestones: readonly PaymentMilestone[];
  /** Its instalments not invoiced can be carried to another month here. */
  readonly movable?: boolean;
}

export function PlanRates({
  t,
  lang,
  plans,
  today,
  currency,
  open,
  move,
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
  /** Keeps an instalment's new date: null where it is kept, else what went wrong, in words. */
  move?: (key: string, id: string, due: string) => Promise<string | null>;
}) {
  const r = t.paymentPlans.rates;
  const canMove = move !== undefined && plans.some((p) => p.movable && p.milestones.some((m) => m.invoice === null && m.due !== null));
  const rates = useMemo(() => ratesOf(plans, today, currency, { room: canMove ? ROOM : 0 }), [plans, today, currency, canMove]);
  const [held, setHeld] = useState<Held | null>(null);
  const [moved, setMoved] = useState<Moved | null>(null);
  // The picture with the instalment where it is held: the months' sums follow it, the months themselves stay.
  const tried = useMemo(
    () =>
      rates && held && held.due !== held.from
        ? ratesOf(withDue(plans, held.key, held.id, held.due), today, currency, { span: { from: rates.from, to: rates.to } })
        : null,
    [rates, held, plans, today, currency],
  );
  // The latest `move`, for Fortryd: it saves from the version the list has by then.
  const undoMove = useRef(move);
  undoMove.current = move;
  const heldNow = useRef<Held | null>(null);
  heldNow.current = held;
  const letGo = useRef<(() => void) | null>(null);
  // A press on the row opens its plan; the click that ends a drag doesn't.
  const dragged = useRef(false);
  // Taken off the page while held (another place chosen): the window's listeners go with it.
  useEffect(() => () => letGo.current?.(), []);
  /** The instalment the keyboard goes back to, once the list is read again and its mark is in its new month. */
  const back = useRef<string | null>(null);
  useEffect(() => {
    if (back.current === null || held) return;
    const mark = scroller.current?.querySelector<HTMLElement>(`[data-rate="${CSS.escape(back.current)}"]`);
    back.current = null;
    mark?.focus({ preventScroll: true });
    // Its new month may be past the edge on a phone.
    mark?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [held]);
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
    let seen = el.clientWidth;
    const measure = () => {
      seen = el.clientWidth;
      const months = el.querySelector<HTMLElement>(".rates-months");
      const width = months ? months.getBoundingClientRect().width / count : LABEL_ROOM;
      setPx((p) => (p === width ? p : width));
      if (follow && !inSight()) bring();
    };
    bring();
    measure();
    // Only a scroll the person makes: one a resize makes comes a frame later, at another width, as on Tidslinje.
    const onScroll = () => {
      if (el.clientWidth === seen) follow = inSight();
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

  // ── Holding one ──
  const planOf = (key: string) => plans.find((p) => p.key === key);
  const nameOf = (m: { name: string }) => m.name.trim() || t.paymentPlans.editor.columns.name;
  /** `at` carried `steps` months from where it is dated: never before this month (its own place aside), nor off the chart. */
  const carried = (from: string, steps: number): string => {
    const was = monthIndex(from.slice(0, 7)) ?? rates.now;
    const to = Math.min(rates.to, Math.max(Math.min(rates.now, was), was + steps));
    if (to === was) return from;
    return to < rates.now ? from : dueIn(from, to, today);
  };
  const keep = async (h: Held) => {
    const m = planOf(h.key)?.milestones.find((x) => x.id === h.id);
    if (!move || !m || h.saving) return;
    if (h.due === h.from) return setHeld(null);
    setHeld({ ...h, saving: true });
    const wrong = await move(h.key, h.id, h.due);
    back.current = `${h.key}/${h.id}`;
    setHeld(null);
    if (wrong !== null) return setMoved({ text: wrong, bad: true });
    setMoved({
      text: fill(r.hold.moved, { name: nameOf(m), date: formatDate(lang, h.due) }),
      undo: async () => {
        const failed = await undoMove.current?.(h.key, h.id, h.from);
        back.current = `${h.key}/${h.id}`;
        setMoved(failed ? { text: failed, bad: true } : { text: fill(r.hold.undone, { name: nameOf(m), date: formatDate(lang, h.from) }) });
      },
    });
  };
  const take = (e: PointerEvent<HTMLElement>, key: string, id: string, from: string) => {
    if (e.button !== 0 || heldNow.current?.saving) return;
    const el = scroller.current;
    const startX = e.clientX + (el?.scrollLeft ?? 0);
    let begun = false;
    dragged.current = false;
    let x = e.clientX;
    let toward = 0;
    let beat = 0;
    const place = () => {
      const dx = x + (el?.scrollLeft ?? 0) - startX;
      const width = el?.querySelector<HTMLElement>(".rates-months")?.getBoundingClientRect().width ?? 0;
      const due = carried(from, width > 0 ? Math.round(dx / (width / count)) : 0);
      if (heldNow.current?.due !== due || heldNow.current?.id !== id) setHeld({ key, id, from, due, by: "pointer" });
    };
    // Held against the edge of what is in sight, the months come along one at a time, a beat between them: slow enough to
    // stop at the month meant.
    const atEdge = () => {
      if (!el || !begun) return 0;
      const box = el.getBoundingClientRect();
      const names = el.querySelector<HTMLElement>(".rates-name-head")?.offsetWidth ?? 0;
      return toward > 0 && x > box.right - 20 ? 1 : toward < 0 && x < box.left + names + 20 ? -1 : 0;
    };
    const pan = () => {
      beat = 0;
      const by = atEdge();
      if (!el || by === 0) return;
      const at = el.scrollLeft;
      el.scrollLeft += by * ((el.querySelector<HTMLElement>(".rates-months")?.getBoundingClientRect().width ?? 0) / count);
      if (Math.abs(el.scrollLeft - at) < 1) return;
      place();
      beat = window.setTimeout(pan, EDGE_BEAT);
    };
    const follow = (ev: globalThis.PointerEvent) => {
      if (ev.clientX !== x) toward = ev.clientX - x;
      x = ev.clientX;
      if (!begun && Math.abs(x - e.clientX) < 5) return;
      if (!begun) {
        begun = true;
        dragged.current = true;
        setMoved(null);
      }
      place();
      if (beat === 0 && atEdge() !== 0) beat = window.setTimeout(pan, EDGE_BEAT);
    };
    /** Once the press is over and its click has been, a press opens a plan again. */
    const pressOver = () =>
      setTimeout(() => {
        dragged.current = false;
      });
    const end = () => {
      letGo.current?.();
      pressOver();
      const h = heldNow.current;
      if (begun && h) void keep(h);
    };
    const onEscape = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      cancel();
      // The button is still down: the click it ends in is this drag's, and opens nothing.
      window.addEventListener("pointerup", pressOver, { once: true });
    };
    const cancel = () => {
      letGo.current?.();
      setHeld(null);
    };
    letGo.current = () => {
      clearTimeout(beat);
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", onEscape, true);
      letGo.current = null;
    };
    window.addEventListener("pointermove", follow);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", onEscape, true);
  };
  const onKeys = (e: KeyboardEvent<HTMLElement>, key: string, id: string, from: string) => {
    if (held?.saving) return;
    const mine = held?.key === key && held.id === id ? held : null;
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
    if (step !== 0) {
      e.preventDefault();
      const was = monthIndex(from.slice(0, 7)) ?? 0;
      const at = monthIndex((mine?.due ?? from).slice(0, 7)) ?? was;
      // From a date that has passed, the next month is this one.
      const next = step > 0 && at < rates.now ? rates.now : step < 0 && at === rates.now && was < rates.now ? was : at + step;
      setMoved(null);
      setHeld({ key, id, from, due: carried(from, next - was), by: "keys" });
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (mine) void keep(mine);
      else open(key);
    } else if (e.key === "Escape" && mine) {
      e.preventDefault();
      e.stopPropagation();
      setHeld(null);
    }
  };
  const heldPlan = held ? planOf(held.key) : undefined;
  const heldRate = held ? heldPlan?.milestones.find((m) => m.id === held.id) : undefined;
  const heldSteps = held ? (monthIndex(held.due.slice(0, 7)) ?? 0) - (monthIndex(held.from.slice(0, 7)) ?? 0) : 0;
  const heldAt = held ? (monthIndex(held.due.slice(0, 7)) ?? 0) - rates.from : -1;
  /** What Omnie would object to with it there: an order of phases it would break, not one already broken. */
  const against =
    held && heldPlan && heldSteps !== 0
      ? datesAgainstPhases({ milestones: withDue([heldPlan], held.key, held.id, held.due)[0]?.milestones ?? [] }).find(
          (f) => f.id === held.id || f.earlier.id === held.id,
        )
      : undefined;
  const sumOf = (m: RateMonth | undefined) => (m ? m.invoiced.plus(m.overdue).plus(m.coming) : parseDecimal("0"));
  /** The two months it moves between: what each comes to, before and with it moved. */
  const changes =
    held && tried && heldPlan?.currency === currency
      ? [held.from, held.due].flatMap((day) => {
          const i = (monthIndex(day.slice(0, 7)) ?? 0) - rates.from;
          const before = sumOf(rates.months[i]);
          const after = sumOf(tried.months[i]);
          return before.eq(after) ? [] : [{ month: rates.from + i, before, after }];
        })
      : [];

  const shortMonth = shortDates(lang, { month: "short", timeZone: "UTC" });
  const all = rates.count.invoiced + rates.count.coming + rates.count.overdue;
  // With room for every second name they are all asked for, and `spaced` keeps those that fit: the months to come too.
  const labels = spaced(monthLabels(rates.from, rates.to, today.slice(0, 7), lang, px * 2 >= LABEL_ROOM), px);
  const grid = { "--months": count } as CSSProperties;
  // The months' bars: each state's share of the fullest month (what is below 0, a deduction, isn't drawn).
  const positive = (d: Dec) => (d.gt(0) ? Number(d.toFixed(2)) : 0);
  const tall = (m: RateMonth) => positive(m.invoiced) + positive(m.overdue) + positive(m.coming);
  const months = tried?.months ?? rates.months;
  const fullest = Math.max(0, ...rates.months.map(tall), ...months.map(tall));
  // Each bar's amount over it, the unit said once in the row's name: thousands, or millions where the months are too
  // narrow for the longest of them (a phone).
  const written = (n: number, digits: number) =>
    new Intl.NumberFormat(LOCALES[lang], { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
  const fits = (text: string) => text.length * 6 + 4 <= px;
  const unit = fullest < 10_000 ? 1 : fullest >= 1e6 && !fits(written(fullest / 1000, 0)) ? 1e6 : 1000;
  const barAmount = (sum: number): string | null => {
    const digits = unit === 1e6 ? 1 : 0;
    const least = 10 ** -digits;
    const text = sum / unit < least / 2 ? `<${written(least, digits)}` : written(sum / unit, digits);
    return sum > 0 && fits(text) ? text : null;
  };
  const totalName =
    unit === 1
      ? r.total
      : currency === "DKK"
        ? unit === 1000
          ? r.totalK
          : r.totalM
        : fill(unit === 1000 ? r.totalKIn : r.totalMIn, { currency });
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

  // What the marks are, on the readout's second line until something is held or moved.
  const key = (
    <ChartKey
      className="pt-1.5"
      keys={[
        [MARK.invoiced, r.invoiced],
        [MARK.coming, r.coming],
        [cn(MARK.overdue, "mx-px"), r.overdue],
      ]}
    />
  );
  return (
    <Panel aria-labelledby="plan-rates-title" className="plan-rates overflow-clip">
      <PanelHead
        id="plan-rates-title"
        title={r.title}
        info={<p className="m-0">{r.info}</p>}
        actions={<ChartOrTable t={t} asTable={asTable} toggle={() => setAsTable((v) => !v)} />}
      />
      {/* The answer, or what the pointer is over; while an instalment is held, what moving it means; then what was done, with
          the way back. Two lines wherever one can be held, so the chart under them never moves. */}
      <div className={cn("plan-rates-readout px-5 pt-1 text-body text-ink-2 tabular-nums", asTable ? "h-[25px]" : "h-[50px]")}>
        {held && heldRate && heldPlan ? (
          <>
            <p className="m-0 flex min-w-0 items-center gap-2">
              <span className="truncate font-medium text-ink">
                {nameOf(heldRate)}
                <span className="ml-2 font-normal text-ink-3">{planTitle(heldPlan)}</span>
              </span>
              <span className="shrink-0 font-semibold text-title text-ink">
                <Roll text={formatDate(lang, held.due)} />
              </span>
              {heldSteps === 0 ? null : (
                <span className="rate-steps shrink-0 rounded-full bg-highlight px-2 font-medium text-[var(--accent-ink)] text-note leading-[20px]">
                  <Roll text={fill(heldSteps > 0 ? r.hold.later : r.hold.earlier, { count: Math.abs(heldSteps) })} />
                </span>
              )}
              {held.by === "keys" && heldSteps !== 0 && !held.saving ? (
                <span className="ml-auto flex shrink-0 items-center gap-1.5 text-note text-ink-3" aria-hidden="true">
                  <Kbd>↵</Kbd> {r.hold.save} <Kbd>esc</Kbd> {r.hold.putBack}
                </span>
              ) : null}
              {held.saving ? <span className="ml-auto shrink-0 text-note text-ink-3">{r.hold.saving}</span> : null}
            </p>
            <p className="rate-means m-0 mt-1 flex min-w-0 items-center gap-4 overflow-hidden whitespace-nowrap">
              {against ? (
                <span className="flex min-w-0 items-center gap-1.5 text-warn">
                  <Icon name="attention" size={14} className="shrink-0" />
                  <span className="truncate">
                    {fill(r.hold.order, {
                      name: against.name || t.paymentPlans.editor.columns.name,
                      date: formatDateShort(lang, against.due),
                      earlier: against.earlier.name || t.paymentPlans.editor.columns.name,
                      earlierDate: formatDateShort(lang, against.earlier.due),
                    })}
                  </span>
                </span>
              ) : null}
              {changes.map((c) => (
                <span key={c.month} className="flex shrink-0 items-center gap-1.5">
                  <span className="text-ink-3">{formatMonth(lang, monthAt(c.month), "short")}</span>
                  <span className="text-ink-3">{amount(lang, c.before)}</span>
                  <Icon name="forward" size={12} className="text-ink-3" />
                  <span className="font-medium text-ink">
                    <Roll text={amount(lang, c.after)} />
                  </span>
                </span>
              ))}
            </p>
          </>
        ) : (
          <>
            <p className="m-0 truncate">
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
            {!canMove || asTable ? null : moved ? (
              <p
                className={cn("rate-moved m-0 mt-1 flex min-w-0 items-center gap-2", moved.bad ? "text-bad" : "text-ink")}
                role={moved.bad ? "alert" : "status"}
              >
                <span className="truncate">{moved.text}</span>
                {moved.undo ? (
                  <button
                    type="button"
                    className={cn(LINK, "shrink-0")}
                    onClick={() => {
                      const undo = moved.undo;
                      setMoved(null);
                      void undo?.();
                    }}
                  >
                    {r.hold.undo}
                  </button>
                ) : null}
              </p>
            ) : (
              // The hand over an instalment says it to the eye.
              <p className="sr-only">{r.hold.hint}</p>
            )}
            {asTable || moved ? null : key}
          </>
        )}
      </div>
      {asTable ? (
        <RatesTable t={t} lang={lang} plans={plans} today={today} planTitle={planTitle} />
      ) : (
        <>
          <ScrollX className="mx-5 mt-2 pb-3" outer={scroller}>
            <div className="rates-body" style={grid} onPointerLeave={() => setOver(null)}>
              <div className="rates-head h-[38px] items-center border-border border-b text-note text-ink-3" aria-hidden="true">
                <span className={cn("rates-name-head self-stretch", PIN)} />
                <span className="rates-months self-stretch" style={grid}>
                  {nowAt >= 0 ? <span className={NOW_SHADE} style={{ gridColumn: nowAt + 1 }} /> : null}
                  {labels.map((l, i) => (
                    <span
                      key={l.index}
                      className={cn(
                        "row-start-1 grid content-center justify-items-center whitespace-nowrap leading-[1.25]",
                        l.current && "current font-semibold text-ink",
                        // Room for the name of the month one is held over.
                        held && Math.abs(i - heldAt) <= 1 && "opacity-0",
                      )}
                      style={{ gridColumn: i + 1 }}
                    >
                      <span>{l.short || " "}</span>
                      <span>{l.year ?? " "}</span>
                    </span>
                  ))}
                  {/* The month it is held over, by name, wherever the scale has room for one or not. */}
                  {held ? (
                    <span className="rates-held row-start-1 grid place-items-center" style={{ gridColumn: heldAt + 1 }}>
                      <span className="z-[1] whitespace-nowrap rounded-full bg-primary px-2 font-semibold text-primary-foreground leading-[22px]">
                        {shortMonth.format(new Date(`${held.due.slice(0, 7)}-01T00:00:00Z`)).replace(".", "")}
                      </span>
                    </span>
                  ) : null}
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
                      {/* biome-ignore lint/a11y/noStaticElementInteractions: as above, and each instalment opens it with Enter. */}
                      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
                      <div
                        className="rates-row group/row min-h-[40px] cursor-pointer border-border border-b hover:bg-[color-mix(in_srgb,var(--ink)_3.5%,var(--surface))]"
                        onClick={() => {
                          if (!dragged.current) open(plan.key);
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "rates-name flex min-w-0 items-center gap-2 self-stretch pr-3 group-hover/row:bg-[color-mix(in_srgb,var(--ink)_3.5%,var(--surface))]",
                            PIN,
                          )}
                        >
                          {p.number === null ? null : (
                            <span className="min-w-[2.4em] text-ink-3 tabular-nums @max-[520px]/work:hidden">{p.number}</span>
                          )}
                          {/* On two lines rather than cut; on a phone it has the room of its number too. */}
                          <span
                            title={p.name}
                            className="line-clamp-2 leading-[1.25] @max-[900px]/work:line-clamp-3 @max-[520px]/work:text-note"
                          >
                            {p.name || p.number}
                          </span>
                        </span>
                        <span className="rates-track self-stretch" style={grid}>
                          {nowAt >= 0 ? <span className={NOW_SHADE} style={{ gridColumn: nowAt + 1 }} /> : null}
                          {held ? <span className={HELD_SHADE} style={{ gridColumn: heldAt + 1 }} /> : null}
                          {[...byMonth].map(([month, marks]) => (
                            <span
                              key={month}
                              className="row-start-1 flex flex-wrap items-center justify-center self-center py-1"
                              style={{ gridColumn: month - rates.from + 1 }}
                            >
                              {marks.map((m) => {
                                const tell = () => setOver(`${planTitle(p)} · ${markText(m, p.currency)}`);
                                if (!canMove || !p.movable || m.state === "invoiced") {
                                  return (
                                    <span
                                      key={m.id}
                                      aria-hidden="true"
                                      className={cn("rate-mark grid place-items-center p-[3px]", `rate-${m.state}`)}
                                      onPointerEnter={tell}
                                    >
                                      <span className={cn("block", MARK[m.state])} />
                                    </span>
                                  );
                                }
                                const mine = held?.key === plan.key && held.id === m.id ? held : null;
                                const steps = mine ? heldSteps : 0;
                                const due = mine?.due ?? m.due;
                                // Carried, it is never overdue: a date that has passed is left for one to come.
                                const state = mine && !overdueOn({ ...(heldRate as PaymentMilestone), due }, today) ? "coming" : m.state;
                                return (
                                  <span key={m.id} className="relative grid place-items-center">
                                    {steps === 0 ? null : (
                                      <>
                                        {/* Where it was, and the way it has come. */}
                                        <span
                                          aria-hidden="true"
                                          className="rate-was absolute size-[10px] rounded-[4px] border-[1.5px] border-ink-3 border-dashed"
                                        />
                                        <span
                                          aria-hidden="true"
                                          className="absolute top-1/2 h-0 border-selected border-t-2 border-dotted opacity-60"
                                          style={{ width: Math.abs(steps) * px - 18, [steps > 0 ? "left" : "right"]: "calc(50% + 9px)" }}
                                        />
                                      </>
                                    )}
                                    <span
                                      role="slider"
                                      tabIndex={0}
                                      data-rate={`${plan.key}/${m.id}`}
                                      aria-label={fill(r.hold.label, { name: nameOf(m), project: planTitle(p) })}
                                      aria-valuemin={Math.min(m.month, rates.now) - rates.from}
                                      aria-valuemax={rates.to - rates.from}
                                      aria-valuenow={m.month + steps - rates.from}
                                      aria-valuetext={`${formatDate(lang, due)}, ${money(m.amount, p.currency)}, ${stateName(state)}`}
                                      className={cn(
                                        "rate-mark group/mark relative z-[1] grid h-[24px] w-[26px] touch-pan-y cursor-grab before:absolute before:inset-y-[-8px] before:inset-x-0 before:content-[''] select-none place-items-center rounded-[8px] outline-none focus-visible:ring-2 focus-visible:ring-ring motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out",
                                        `rate-${state}`,
                                        mine && "held z-[2] cursor-grabbing",
                                      )}
                                      style={{ transform: steps === 0 ? undefined : `translateX(${steps * px}px)` }}
                                      onPointerEnter={tell}
                                      onPointerDown={(e) => take(e, plan.key, m.id, m.due)}
                                      onKeyDown={(e) => onKeys(e, plan.key, m.id, m.due)}
                                      onBlur={() => {
                                        // Left with the keyboard, not let go: back where it was.
                                        if (mine?.by === "keys" && !mine.saving) setHeld(null);
                                      }}
                                    >
                                      <span
                                        className={cn(
                                          "block motion-safe:transition-[scale,box-shadow] motion-safe:duration-150 group-hover/mark:scale-125",
                                          MARK[state],
                                          mine && "scale-[1.4] outline outline-2 outline-selected outline-offset-2",
                                        )}
                                      />
                                    </span>
                                  </span>
                                );
                              })}
                            </span>
                          ))}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {fullest > 0 ? (
                <div className="rates-row rates-total min-h-[68px] items-end">
                  <span className={cn("rates-name flex items-center self-stretch pr-3 text-note text-ink-3", PIN)}>{totalName}</span>
                  <ul className="rates-track m-0 list-none self-stretch border-line-strong border-b p-0" style={grid} aria-label={r.total}>
                    {nowAt >= 0 ? <li className={NOW_SHADE} style={{ gridColumn: nowAt + 1 }} aria-hidden="true" /> : null}
                    {held ? <li className={HELD_SHADE} style={{ gridColumn: heldAt + 1 }} aria-hidden="true" /> : null}
                    {months.map((m, i) => {
                      const parts = (["coming", "overdue", "invoiced"] as const).filter((s) => positive(m[s]) > 0);
                      const before = rates.months[i];
                      const was = tried && before && tall(before) !== tall(m) ? tall(before) : 0;
                      if (parts.length === 0 && was === 0) return null;
                      const said = monthText(m);
                      return (
                        <li
                          key={m.month}
                          className="rate-month relative row-start-1 flex flex-col items-center justify-end gap-[2px] self-stretch pt-2"
                          style={{ gridColumn: m.month - rates.from + 1 }}
                          onPointerEnter={() => setOver(said)}
                        >
                          <span className="sr-only">{said}</span>
                          {barAmount(tall(m)) === null ? null : (
                            <small
                              aria-hidden="true"
                              className="rate-month-amount whitespace-nowrap text-[12px] text-ink-2 leading-none tracking-[-0.02em] tabular-nums"
                            >
                              {barAmount(tall(m))}
                            </small>
                          )}
                          {/* How tall it was, while an instalment is held over another month. */}
                          {was > 0 ? (
                            <span
                              aria-hidden="true"
                              className="rate-month-was absolute bottom-0 w-[min(16px,60%)] rounded-t-[4px] border-[1.5px] border-ink-3 border-b-0 border-dashed"
                              style={{ height: `${Math.max(2, Math.round((was / fullest) * BAR))}px` }}
                            />
                          ) : null}
                          {parts.map((s, k) => (
                            <span
                              key={s}
                              aria-hidden="true"
                              className={cn(
                                "block w-[min(16px,60%)] motion-safe:transition-[height] motion-safe:duration-150",
                                k === 0 ? "rounded-t-[4px]" : "rounded-none",
                                PART[s],
                              )}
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
        <footer className="grid gap-1 border-border border-t px-5 pt-[10px] pb-4 text-note text-ink-3">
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
    <div className="plan-rates-table table-edge relative mt-2 overflow-x-auto">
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
                    <td className={cn(CELL, "whitespace-normal", i > 0 && "continues")}>
                      {m.name.trim() || t.paymentPlans.editor.columns.name}
                    </td>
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
