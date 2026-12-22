import {
  addDays,
  daysBetween,
  LOST_REASONS,
  type LostReason,
  QUOTE_SOURCES,
  type Quote,
  type QuoteSource,
  type QuoteStage,
} from "@omnie/finance";
import { type DesktopUi, fill, type Lang, shortDates } from "@omnie/localization";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { FIELD, FIELD_LABEL, SELECT } from "../components/page.tsx";
import { QuietButton } from "../components/panel.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { localToday } from "../lib/phases.ts";
import { keepQuote, movedTo, QUOTE_KIND, readSales, type Sale, saleOf } from "../lib/quotes.ts";
import type { Records, RecordsFailure } from "../lib/records.ts";
import { cn } from "../lib/utils.ts";
import { failureText } from "./calculation-editor.tsx";

// A quote and what is done to it: sent, won, lost, or back, each one press, drawn at once and kept behind it, with a way
// back that stays until the next thing is done. Tilbud's board and a calculation's own page do it the same way.

export type SalesState =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | { readonly state: "ready"; readonly sales: readonly Sale[]; readonly cut: boolean };

/** A day as it is said on a card: "8. dec.", its year too where that isn't this one. */
const shortDay = (lang: Lang, day: string) =>
  shortDates(lang, {
    day: "numeric",
    month: "short",
    ...(day.slice(0, 4) === localToday().slice(0, 4) ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));

export interface Done {
  readonly text: string;
  readonly alert?: boolean;
  /** The quote as it was before, by its calculation. */
  readonly before?: { readonly id: string; readonly quote: Quote };
}

/** A sale with another quote, drawn as the store will have it. */
const withQuote = (s: Sale, quote: Quote): Sale => ({
  ...saleOf(
    {
      head: s.head,
      price: s.price?.amount ?? null,
      currency: s.price?.currency ?? null,
      customer: s.customer,
      quote: { id: "", version: 0, body: quote },
    },
    localToday(),
  ),
  kept: s.kept,
});

/** The organization's quotes, and changing one. `records` null: none to be had here yet. */
export function useSales(t: DesktopUi, lang: Lang, records: Records | null) {
  const q = t.quotes;
  const [read, setRead] = useState<SalesState>({ state: "loading" });
  const [done, setDone] = useState<Done | null>(null);
  /** The quotes as they are drawn, for a change made before the page has drawn the one before it. */
  const now = useRef<readonly Sale[]>([]);
  const cut = useRef(false);
  const draw = useCallback((sales: readonly Sale[]) => {
    now.current = sales;
    setRead({ state: "ready", sales, cut: cut.current });
  }, []);
  const load = useCallback(async () => {
    if (!records) return;
    const got = await readSales(records, localToday());
    if (got.state === "failed") return setRead(got);
    cut.current = got.cut;
    draw(got.sales);
  }, [records, draw]);
  const put = useCallback((id: string, next: (s: Sale) => Sale) => draw(now.current.map((s) => (s.head.id === id ? next(s) : s))), [draw]);
  // One at a time, each from the version the one before it made.
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const change = useCallback(
    (id: string, quote: Quote, said: string | null, undoable = true) => {
      const was = now.current.find((s) => s.head.id === id);
      if (!records || !was || was.unread) return;
      put(id, (s) => withQuote(s, quote));
      if (said !== null) setDone({ text: said, ...(undoable ? { before: { id, quote: was.quote } } : {}) });
      line.current = line.current.then(async () => {
        const sale = now.current.find((s) => s.head.id === id);
        if (!sale) return;
        const got = await keepQuote(records, sale, quote);
        if (got.ok) return put(id, (s) => ({ ...s, kept: { id: got.value.record.id, version: got.value.record.version } }));
        // Not kept: said, and the page read again, so what it shows is what the store has.
        setDone({ text: failureText(t, got.failure, QUOTE_KIND), alert: true });
        await load();
      });
    },
    [records, put, load, t],
  );
  const move = (sale: Sale, stage: QuoteStage) => {
    const title = sale.head.title;
    if (sale.head.state === "approved") {
      if (stage !== "won") setDone({ text: fill(q.said.sold, { title }), alert: true });
      return;
    }
    const quote = movedTo(sale, stage, localToday());
    const said =
      stage === "sent"
        ? fill(q.said.sent, { title, date: shortDay(lang, quote.followUp ?? localToday()) })
        : fill(stage === "won" ? q.said.wonApprove : q.said[stage], { title });
    change(sale.head.id, quote, said);
  };
  const undo = () => {
    if (!done?.before) return;
    const title = now.current.find((s) => s.head.id === done.before?.id)?.head.title ?? "";
    change(done.before.id, done.before.quote, fill(q.said.undone, { title }), false);
  };
  return { read, load, done, dismiss: () => setDone(null), change, move, undo };
}
export type SalesHand = ReturnType<typeof useSales>;

const ACT = "h-7 gap-1 px-2 has-[>svg]:px-1.5 text-[12px] pointer-coarse:h-9 pointer-coarse:px-3";

/** What can be done to a quote where it stands, one press each. */
export function QuoteActs({ t, sale, hand }: { t: DesktopUi; sale: Sale; hand: SalesHand }) {
  const a = t.quotes.act;
  const title = sale.head.title;
  if (sale.unread || sale.stage === "won" || sale.stage === "lost") return null;
  const act = (stage: QuoteStage, icon: IconName, word: string, long: string) => (
    <QuietButton
      key={stage}
      className={ACT}
      data-act={stage}
      aria-label={`${word}: ${fill(long, { title })}`}
      onClick={() => hand.move(sale, stage)}
    >
      <Icon name={icon} size={14} />
      {word}
    </QuietButton>
  );
  return sale.stage === "draft" ? (
    act("sent", "forward", a.send, a.sendLong)
  ) : (
    <>
      {act("won", "check", a.win, a.winLong)}
      {act("lost", "close", a.lose, a.loseLong)}
    </>
  );
}

/** Where a quote stands, in a line: the day it was sent, to follow up, or decided. */
export function QuoteLine({ t, lang, sale }: { t: DesktopUi; lang: Lang; sale: Sale }) {
  const c = t.quotes.card;
  const { quote, stage } = sale;
  const today = localToday();
  const date = (d: string) => shortDay(lang, d);
  if (sale.unread) return <span className="text-warn">{c.unread}</span>;
  if (stage === "sent" && quote.sent) {
    const late = quote.followUp === null ? 0 : daysBetween(quote.followUp, today);
    return (
      <>
        <span>{fill(c.sent, { date: date(quote.sent.on) })}</span>
        {quote.followUp === null ? null : (
          <span className={cn("inline-flex items-center gap-1", sale.due && "font-medium text-warn")}>
            {sale.due ? <Icon name="attention" size={13} /> : null}
            {late < 0
              ? fill(c.follow, { date: date(quote.followUp) })
              : late === 0
                ? c.followToday
                : late === 1
                  ? c.followLateOne
                  : fill(c.followLate, { days: late })}
          </span>
        )}
        {sale.changed ? <span className="font-medium text-ink">{c.changed}</span> : null}
      </>
    );
  }
  if (stage === "won")
    return (
      <>
        {sale.decidedOn ? <span>{fill(c.won, { date: date(sale.decidedOn) })}</span> : null}
        {sale.toApprove ? (
          <span className="inline-flex items-center gap-1 font-medium text-ink">
            <Icon name="signature" size={13} />
            {c.toApprove}
          </span>
        ) : null}
      </>
    );
  if (stage === "lost" && quote.decided?.outcome === "lost")
    return (
      <>
        <span>{fill(c.lost, { date: date(quote.decided.on) })}</span>
        {quote.decided.reason ? <span className="font-medium text-ink-2">{t.quotes.reasons[quote.decided.reason]}</span> : null}
      </>
    );
  return null;
}

/** Why it was lost, asked where the quote stands until it is said. */
export function WhyLost({ t, sale, hand, className }: { t: DesktopUi; sale: Sale; hand: SalesHand; className?: string }) {
  const d = sale.quote.decided;
  if (sale.stage !== "lost" || d?.outcome !== "lost") return null;
  return (
    <select
      aria-label={`${t.quotes.act.reason}: ${sale.head.title}`}
      className={cn(SELECT, "h-8 text-[13px] pointer-coarse:h-10 pointer-coarse:text-[16px]", className)}
      value={d.reason ?? ""}
      onChange={(e) =>
        hand.change(sale.head.id, { ...sale.quote, decided: { ...d, reason: (e.target.value || null) as LostReason | null } }, null)
      }
    >
      <option value="">{t.quotes.act.reasonAsk}</option>
      {LOST_REASONS.map((r) => (
        <option key={r} value={r}>
          {t.quotes.reasons[r]}
        </option>
      ))}
    </select>
  );
}

/** The rest of a quote: its days, where the job came from, why it was lost, and the way back. */
export function QuoteFields({ t, sale, hand }: { t: DesktopUi; sale: Sale; hand: SalesHand }) {
  const a = t.quotes.act;
  const id = useId();
  const { quote, stage } = sale;
  const today = localToday();
  const keep = (next: Quote) => hand.change(sale.head.id, next, null);
  const field = "h-8 px-2 text-[13px] pointer-coarse:h-10 pointer-coarse:text-[16px]";
  // A year half typed is a day too ("0002-12-22"): only one that can be meant is kept.
  const day = (v: string) => /^2\d{3}-/.test(v);
  return (
    <div className="quote-fields grid gap-2.5 border-border border-t pt-2.5">
      {stage === "sent" && quote.sent ? (
        <>
          <div className="grid gap-1">
            <label className={FIELD_LABEL} htmlFor={`${id}-follow`}>
              {a.follow}
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                id={`${id}-follow`}
                type="date"
                className={cn(FIELD, field, "w-auto flex-1")}
                value={quote.followUp ?? ""}
                onChange={(e) => (e.target.value === "" || day(e.target.value)) && keep({ ...quote, followUp: e.target.value || null })}
              />
              {(
                [
                  [7, a.week],
                  [30, a.month],
                ] as const
              ).map(([days, word]) => (
                <QuietButton key={days} className={ACT} onClick={() => keep({ ...quote, followUp: addDays(today, days) })}>
                  {word}
                </QuietButton>
              ))}
            </div>
          </div>
          <div className="grid gap-1">
            <label className={FIELD_LABEL} htmlFor={`${id}-sent`}>
              {a.sentOn}
            </label>
            <input
              id={`${id}-sent`}
              type="date"
              max={today}
              className={cn(FIELD, field)}
              value={quote.sent.on}
              onChange={(e) =>
                day(e.target.value) &&
                e.target.value <= today &&
                quote.sent &&
                keep({ ...quote, sent: { ...quote.sent, on: e.target.value } })
              }
            />
          </div>
        </>
      ) : null}
      <div className="grid gap-1">
        <label className={FIELD_LABEL} htmlFor={`${id}-source`}>
          {a.source}
        </label>
        <select
          id={`${id}-source`}
          className={cn(SELECT, field)}
          value={quote.source ?? ""}
          onChange={(e) => keep({ ...quote, source: (e.target.value || null) as QuoteSource | null })}
        >
          <option value="">{a.unset}</option>
          {QUOTE_SOURCES.map((s) => (
            <option key={s} value={s}>
              {t.quotes.sources[s]}
            </option>
          ))}
        </select>
      </div>
      {stage === "draft" || sale.head.state === "approved" ? null : (
        <div className="flex flex-wrap gap-1.5">
          {sale.changed ? (
            <QuietButton className={ACT} onClick={() => hand.move(sale, "sent")}>
              <Icon name="forward" size={14} />
              {a.resend}
            </QuietButton>
          ) : null}
          {stage !== "sent" ? (
            <QuietButton className={ACT} onClick={() => hand.move(sale, "sent")}>
              <Icon name="undo" size={14} />
              {a.backSent}
            </QuietButton>
          ) : (
            <QuietButton className={ACT} onClick={() => hand.move(sale, "draft")}>
              <Icon name="undo" size={14} />
              {a.backDraft}
            </QuietButton>
          )}
        </div>
      )}
    </div>
  );
}

/** What was done last, and its way back: over the foot of the page, so nothing moves, until the next thing is done. */
export function DoneBar({ t, hand, className }: { t: DesktopUi; hand: SalesHand; className?: string }) {
  const { done } = hand;
  return (
    <div className={cn("pointer-events-none sticky bottom-4 z-20 h-0", className)}>
      <div role={done?.alert ? "alert" : "status"} className="absolute bottom-0 left-1/2 w-max max-w-full -translate-x-1/2">
        {done ? (
          <p className="quote-done pointer-events-auto m-0 flex items-center gap-3 rounded-lg bg-ink py-2 pr-2 pl-4 text-[13.5px] text-surface shadow-[var(--shadow)] forced-colors:border">
            <span className="min-w-0">{done.text}</span>
            {done.before ? (
              <button
                type="button"
                className="cursor-pointer rounded-md border-0 bg-transparent px-2 py-1 font-semibold text-surface underline underline-offset-[3px] pointer-coarse:py-2.5"
                onClick={hand.undo}
              >
                {t.quotes.undo}
              </button>
            ) : null}
            <button
              type="button"
              aria-label={t.quotes.act.dismiss}
              className="grid size-7 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-surface pointer-coarse:size-10"
              onClick={hand.dismiss}
            >
              <Icon name="close" size={14} />
            </button>
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** A calculation's quote, on the calculation's own page: how far it has come, what can be done to it, and the rest of it a
 * press away. Nothing where the quotes can't be read: the calculation is what the page is for. */
export function QuoteStrip({
  t,
  lang,
  records,
  id,
  version,
  state,
  writes,
}: {
  t: DesktopUi;
  lang: Lang;
  records: Records;
  id: string;
  /** The calculation's version and state: read again when they change, as "changed since sent" and "sold" follow them. */
  version: number;
  state: string;
  writes: boolean;
}) {
  const q = t.quotes;
  const hand = useSales(t, lang, records);
  const { read, load } = hand;
  const [more, setMore] = useState(false);
  const fields = useId();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version is what reads it again.
  useEffect(() => {
    void load();
  }, [load, version, state]);
  const sale = read.state === "ready" ? read.sales.find((s) => s.head.id === id) : undefined;
  if (!sale) return null;
  const steps: readonly QuoteStage[] = ["draft", "sent", sale.stage === "lost" ? "lost" : "won"];
  const at = steps.indexOf(sale.stage);
  return (
    <>
      <section aria-label={q.here.label} className="quote-strip grid gap-2.5 rounded-xl border border-border bg-card px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <ol className="m-0 flex list-none items-center gap-1.5 p-0 text-[13px]">
            {steps.map((step, i) => (
              <li
                key={step}
                aria-current={i === at ? "step" : undefined}
                className={cn("flex items-center gap-1.5", i === at ? "font-semibold text-ink" : i < at ? "text-ink-2" : "text-ink-3")}
              >
                {i > 0 ? <span aria-hidden="true" className={cn("h-px w-5", i <= at ? "bg-ink" : "bg-line-strong")} /> : null}
                <span
                  aria-hidden="true"
                  className={cn(
                    "grid size-[18px] place-items-center rounded-full border",
                    i <= at ? "border-ink bg-ink text-surface" : "border-line-strong text-transparent",
                  )}
                >
                  <Icon name={step === "lost" ? "close" : "check"} size={11} />
                </span>
                {q.stages[step]}
              </li>
            ))}
          </ol>
          <span className="flex flex-wrap gap-x-3 text-[12.5px] text-ink-3 tabular-nums empty:hidden">
            <QuoteLine t={t} lang={lang} sale={sale} />
          </span>
          {writes && !sale.unread ? (
            <span className="ml-auto flex flex-wrap items-center gap-1.5">
              {sale.quote.decided?.outcome === "lost" && sale.quote.decided.reason === null ? (
                <WhyLost t={t} sale={sale} hand={hand} className="w-auto" />
              ) : null}
              <QuoteActs t={t} sale={sale} hand={hand} />
              <button
                type="button"
                aria-expanded={more}
                aria-controls={fields}
                aria-label={fill(q.act.more, { title: sale.head.title })}
                onClick={() => setMore(!more)}
                className="grid size-7 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-ink-3 hover:bg-hover hover:text-ink pointer-coarse:size-[44px]"
              >
                <Icon name={more ? "up" : "down"} size={15} />
              </button>
            </span>
          ) : null}
        </div>
        <div id={fields} hidden={!more} className="max-w-[360px]">
          {more ? <QuoteFields t={t} sale={sale} hand={hand} /> : null}
        </div>
      </section>
      {/* Above the save bar, and out of the page's spacing. */}
      <DoneBar t={t} hand={hand} className="bottom-20 -mt-4" />
    </>
  );
}
