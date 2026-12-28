import { parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatDate, formatMoney, type Lang } from "@omnie/localization";
import { useEffect, useMemo, useState } from "react";
import { LINK } from "../components/page.tsx";
import { Panel, PanelHead, Reading } from "../components/panel.tsx";
import { StateChip } from "../components/state-chip.tsx";
import { Icon } from "../icons.tsx";
import { headlineAmount, headlineMoney } from "../lib/finances.ts";
import { api } from "../lib/ipc.ts";
import { AGES, type Age, ageOf, askable, type OwedInvoice, type OwedProject, type OwedRead, owedSums, readOwed } from "../lib/owed.ts";
import { projectColours } from "../lib/project-colours.ts";
import { recall, remember } from "../lib/remember.ts";
import { cn } from "../lib/utils.ts";

/** The panel's body, as tall while it is read as with its figures, so what is under it stays where it is. */
const OWED_BODY = "min-h-[172px] px-[18px] pt-2 pb-4 @max-[700px]/work:min-h-[252px]";

// Kunderne skylder, on Betalingsplaner: what has been invoiced and not paid, over all projects, from e-conomic. One figure; a bar
// of it by how long past its date it is, the longer the redder; and the invoices, the longest overdue first.

/** Pale where it isn't due, then redder: each part is named with its amount under the bar, so the colour isn't alone. */
const AGE_LOOK: Readonly<Record<Age, string>> = {
  notDue: "bg-[color-mix(in_srgb,var(--series-invoiced)_34%,var(--surface))] forced-colors:bg-[GrayText]",
  month: "bg-[color-mix(in_srgb,var(--bad-fill)_42%,var(--surface))] forced-colors:bg-[CanvasText]",
  two: "bg-[color-mix(in_srgb,var(--bad-fill)_70%,var(--surface))] forced-colors:bg-[CanvasText]",
  more: "bg-bad forced-colors:bg-[Highlight]",
};
/** Whether its invoices are shown, as the person left it: how it looks, never a figure. */
const OPEN_KEY = "omnie.owed.invoices";

/** What was read last, for as long as the list of projects it was read for stands: back on the page, it isn't asked for again. */
let last: { readonly of: string; readonly read: OwedRead } | null = null;

export function Owed({
  t,
  lang,
  projects,
  connections,
  readAt,
  today,
  toPayment,
}: {
  t: DesktopUi;
  lang: Lang;
  projects: readonly OwedProject[];
  connections: readonly { readonly id: string; readonly canReadInvoices?: boolean }[];
  /** When the list of projects was read: a new read asks for the invoices again. */
  readAt: string | null;
  today: string;
  /** Opens a project on its payments. */
  toPayment: (project: string) => void;
}) {
  const o = t.paymentPlans.owed;
  const asked = useMemo(() => askable(projects, connections), [projects, connections]);
  const of = [today, readAt, ...asked.map((p) => `${p.key} ${p.economic?.connectionId}/${p.economic?.sourceProjectId}`)].join("|");
  const [got, setGot] = useState(last);
  const [open, setOpen] = useState(() => recall(OPEN_KEY, ["shown", "hidden"], "hidden") === "shown");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `of` is what is asked, in one word; the lists are new on each render.
  useEffect(() => {
    if (asked.length === 0 || last?.of === of) return;
    let live = true;
    void readOwed(asked, (key) => (live ? api.economicProject(key, today, true) : Promise.reject("later")), today).then((read) => {
      if (!live) return;
      last = { of, read };
      setGot(last);
    });
    return () => {
      live = false;
    };
  }, [of]);
  const colours = useMemo(() => projectColours(projects.map((p) => p.number)), [projects]);
  // No connection gives invoices one by one: nothing to say.
  if (asked.length === 0) return null;
  const read = got?.of === of ? got.read : null;
  const head = <PanelHead id="owed-heading" title={o.title} info={o.info} />;
  if (!read)
    return (
      <Panel aria-labelledby="owed-heading" aria-busy="true" className="owed">
        {head}
        <Reading className={cn(OWED_BODY, "content-start")}>{o.reading}</Reading>
      </Panel>
    );
  // The currency most of them are in is added up; an invoice in another keeps its own in the list.
  const counts = new Map<string, number>();
  for (const i of read.invoices) counts.set(i.currency, (counts.get(i.currency) ?? 0) + 1);
  const currency = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "DKK";
  const sums = owedSums(read.invoices, currency);
  const large = (d: typeof sums.total) => (currency === "DKK" ? headlineMoney(lang, d) : `${headlineAmount(lang, d, d)} ${currency}`);
  const exact = (d: typeof sums.total, cur = currency) => formatMoney(lang, d.toDecimalPlaces(2).toFixed(), cur);
  const largest = read.invoices.reduce((a, i) => (i.currency === currency && i.amount.gt(a) ? i.amount : a), parseDecimal("0"));
  const when = (i: OwedInvoice): string =>
    i.due === null
      ? o.noDate
      : i.days > 1
        ? fill(o.days, { count: i.days })
        : i.days === 1
          ? o.day
          : i.due === today
            ? o.dueToday
            : fill(o.due, { date: formatDate(lang, i.due).replace(/\s?\d{4}$/, "") });
  return (
    <Panel aria-labelledby="owed-heading" className="owed">
      {head}
      <div className={cn(OWED_BODY, "grid content-start gap-4")}>
        {read.failed.length > 0 ? (
          <p className="owed-failed banner warning m-0" role="status">
            {fill(o.failed, { list: read.failed.join(", ") })}
          </p>
        ) : null}
        {read.invoices.length === 0 ? (
          // Only where every project was read: one that wasn't may owe something.
          read.failed.length > 0 ? null : (
            <StateChip tone="good" icon="check" className="justify-self-start">
              {o.allPaid}
            </StateChip>
          )
        ) : (
          <>
            <p className="m-0 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="owed-total font-bold text-[34px] leading-none tracking-[-0.03em] tabular-nums" title={exact(sums.total)}>
                {large(sums.total)}
              </span>
              <span className="text-note text-ink-3">{o.vat}</span>
              {sums.late.gt(0) ? (
                <span className="owed-late flex items-center gap-1.5 font-semibold text-bad text-body">
                  <Icon name="attention" size={15} />
                  {fill(o.late, { amount: large(sums.late) })}
                </span>
              ) : null}
            </p>
            <div>
              <div aria-hidden="true" className="flex h-[22px] gap-[2px] overflow-hidden rounded-[7px]">
                {AGES.filter((a) => sums.ages[a].gt(0)).map((a) => (
                  <span
                    key={a}
                    className={cn("owed-age min-w-[4px]", AGE_LOOK[a])}
                    style={{ flexGrow: Number(sums.ages[a].div(sums.total).toFixed(4)) }}
                  />
                ))}
              </div>
              <ul
                // biome-ignore lint/a11y/noRedundantRoles: WebKit, which the app runs in on a Mac, drops a list's meaning once its bullets are gone
                role="list"
                aria-label={o.agesLabel}
                className="m-0 mt-2.5 grid list-none grid-cols-2 gap-x-6 gap-y-2 p-0 text-note text-ink-2 @min-[700px]/work:grid-cols-4"
              >
                {/* All four always: the panel is as tall whatever is owed. */}
                {AGES.map((a) => (
                  <li key={a} className="min-w-0" title={exact(sums.ages[a])}>
                    <span className="flex items-center gap-2">
                      <span aria-hidden="true" className={cn("size-[10px] shrink-0 rounded-[3px]", AGE_LOOK[a])} />
                      <span className="truncate">{o.ages[a]}</span>
                    </span>{" "}
                    <strong
                      className={cn(
                        "block pl-[18px] text-body tabular-nums",
                        sums.ages[a].isZero() ? "font-normal text-ink-3" : "font-semibold text-ink",
                      )}
                    >
                      {sums.ages[a].isZero() ? "–" : large(sums.ages[a])}
                    </strong>
                  </li>
                ))}
              </ul>
            </div>
            <button
              type="button"
              className={cn(LINK, "owed-show justify-self-start")}
              aria-expanded={open}
              onClick={() => {
                remember(OPEN_KEY, open ? "hidden" : "shown");
                setOpen(!open);
              }}
            >
              {open ? o.hide : read.invoices.length === 1 ? o.showOne : fill(o.show, { count: read.invoices.length })}
            </button>
            {open ? (
              <ul
                // biome-ignore lint/a11y/noRedundantRoles: WebKit, as above
                role="list"
                className="owed-list -mx-2 m-0 list-none p-0"
              >
                {read.invoices.map((i) => (
                  <li key={i.key} className="border-border border-t">
                    <button
                      type="button"
                      aria-describedby={`owed-${i.key}`}
                      onClick={() => toPayment(i.project)}
                      className="grid min-h-[48px] w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 rounded-[8px] border-0 bg-transparent px-2 py-2 text-left text-body text-ink hover:bg-hover @min-[700px]/work:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(80px,1fr)_120px]"
                    >
                      <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className="size-[9px] shrink-0 rounded-full forced-colors:border"
                          style={{ background: `var(--project-${colours.get(i.project) ?? "none"}, var(--fill))` }}
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{i.name || i.project}</span>
                          <span className="block truncate text-note text-ink-3 tabular-nums">
                            {fill(o.invoice, { number: i.invoice })}
                            {i.partly ? ` · ${o.partly}` : ""}
                          </span>
                        </span>
                      </span>
                      <span
                        className={cn(
                          "col-start-1 row-start-2 pl-[18.5px] text-note tabular-nums @min-[700px]/work:col-start-2 @min-[700px]/work:row-start-1 @min-[700px]/work:pl-0 @min-[700px]/work:text-body",
                          i.days > 0 ? "font-semibold text-bad" : "text-ink-3",
                        )}
                      >
                        {when(i)}
                      </span>
                      <span aria-hidden="true" className="col-start-3 row-start-1 hidden h-[8px] @min-[700px]/work:block">
                        <span
                          className={cn("block h-full min-w-[4px] rounded-[4px]", AGE_LOOK[ageOf(i.days)])}
                          // Beside the others in its currency only: another's length would say nothing.
                          style={{ width: i.currency === currency ? `${Number(i.amount.div(largest).times(100).toFixed(1))}%` : 0 }}
                        />
                      </span>
                      <span className="col-start-2 row-start-1 text-right font-semibold tabular-nums @min-[700px]/work:col-start-4">
                        {exact(i.amount, i.currency).replace(/[,.]00(?=\D*$)/, "")}
                      </span>
                    </button>
                    <span id={`owed-${i.key}`} hidden>
                      {fill(o.open, { project: i.name || i.project })}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        )}
        {[...read.credit].map(([cur, d]) => (
          <p key={cur} className="owed-credit m-0 text-note text-ink-3">
            {fill(o.credit, { amount: exact(d, cur) })}
          </p>
        ))}
      </div>
    </Panel>
  );
}
