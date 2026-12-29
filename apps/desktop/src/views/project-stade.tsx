import type { Dec } from "@omnie/finance";
import { type DesktopUi, fill, formatAgo, formatMonth, formatPercent, type Lang } from "@omnie/localization";
import { useEffect, useMemo, useState } from "react";
import { LINK } from "../components/page.tsx";
import { KpiStrip, Panel, PanelHead, Reading } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import { headlineMoney } from "../lib/finances.ts";
import type { EconomicInvoice } from "../lib/ipc.ts";
import { notBooked, readMarked } from "../lib/marked.ts";
import { localToday } from "../lib/phases.ts";
import { mayWrite, type Records, recordsHere } from "../lib/records.ts";
import {
  economicInvoiced,
  invoicedShare,
  knownInvoiced,
  readStades,
  STADE_KIND,
  type StadeProject,
  type StadesRead,
  stadeFlaws,
  stadeRows,
} from "../lib/stade-record.ts";
import { cn } from "../lib/utils.ts";
import { Key, money } from "./record-words.tsx";
import { ProgressChart } from "./stade-chart.tsx";

// The project's stade on its page (module 6): its newest month's completion, the work done and what is invoiced, under or
// over, with the chart of every month, and the way to it in Stade; or, without one, the way to make it. Only where there
// is a store of records (the portal's web build, the demo); the desktop app has none and shows nothing.

/** Where the project's page sends the person: the project's stade in Stade, made there where it has none. */
export type ToStade = (project: string) => void;

/** What Stade says of the project's newest month where what is invoiced is known: under or over by how much, excl. VAT.
 * The page leads with it where it says how invoicing keeps up (the audit of 2026-12-21, money 8). */
export interface StadeSays {
  readonly state: "under" | "over" | "even";
  readonly amount: string;
  readonly month: string;
  /** The work done and what is invoiced, in percent of the project's value; null where either can't be told. */
  readonly shares: { readonly done: number; readonly invoiced: number } | null;
  /** Marked invoiced in Omnie and not in what is invoiced yet; null where nothing is. */
  readonly unbooked: string | null;
}

/** What the page knows of the project's stade: "reading" while it is read, "none" where it has none yet, and null where
 * there is nothing to say (no store of records, not read, nothing invoiced known). */
export type StadeWord = StadeSays | "reading" | "none" | null;

type Read = { readonly state: "loading" } | StadesRead;

export function ProjectStadePanel({
  t,
  lang,
  project,
  orgId,
  waiting,
  role,
  toStade,
  invoices = null,
  onSays,
  quiet = false,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The project, for its number, its approved revenue and its Budgetark's invoicing month by month. */
  project: StadeProject;
  /** The organization whose records these are (the portal session's); null in the demo. */
  orgId: string | null;
  /** Who is signed in isn't known yet: the records are asked for once it is. */
  waiting: boolean;
  role: string | null;
  toStade: ToStade;
  /** The project's invoices one by one, from the page's last read of e-conomic where it gave them: invoiced by them. */
  invoices?: { readonly invoices: readonly EconomicInvoice[]; readonly retrievedAt: string } | null;
  /** Told what Stade says of the newest month, as it is read. */
  onSays?: (says: StadeWord) => void;
  /** On the project's Stade tab: the one thing it says, and the chart, whose line under it has the figures. */
  quiet?: boolean;
}) {
  const s = t.stade;
  const number = project.number;
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const [read, setRead] = useState<Read>({ state: "loading" });
  const [marked, setMarked] = useState<Dec | undefined>(undefined);

  useEffect(() => {
    if (waiting) return;
    let alive = true;
    void recordsHere(orgId).then((r) => {
      if (alive) setRecords(r);
    });
    return () => {
      alive = false;
    };
  }, [orgId, waiting]);
  useEffect(() => {
    if (!records) return;
    let alive = true;
    setRead({ state: "loading" });
    void readStades(records, number).then((got) => {
      if (alive) setRead(got);
    });
    void readMarked(records, number).then((got) => {
      if (alive) setMarked(got.get(number));
    });
    return () => {
      alive = false;
    };
  }, [records, number]);

  // What was invoiced by each month's end: e-conomic's invoices where the page has read them, else the Budgetark's.
  const kept = read.state === "ready" ? (read.kept.find((k) => k.head.project === number) ?? null) : null;
  const rows = useMemo(
    () =>
      kept ? stadeRows(kept.stade, (month) => (invoices ? economicInvoiced(invoices.invoices, month) : knownInvoiced(project, month))) : [],
    [kept, invoices, project],
  );
  const newest = rows.at(-1) ?? null;
  const billing = newest?.billing ?? null;
  const saysState = billing?.state ?? null;
  const saysAmount = billing?.difference.abs().toFixed() ?? null;
  const saysMonth = newest?.month ?? null;
  const done = newest?.percent == null ? null : Number(newest.percent.toFixed(1));
  const invoiced = invoicedShare(newest);
  const missing = notBooked(marked, newest);
  const unbooked = missing?.toFixed() ?? null;
  const reading = records === undefined || (records !== null && read.state === "loading");
  const none = read.state === "ready" && kept === null;
  useEffect(() => {
    if (reading) onSays?.("reading");
    else if (none) onSays?.("none");
    else
      onSays?.(
        saysState === null || saysAmount === null || saysMonth === null
          ? null
          : {
              state: saysState,
              amount: saysAmount,
              month: saysMonth,
              shares: done === null || invoiced === null ? null : { done, invoiced },
              unbooked,
            },
      );
  }, [reading, none, saysState, saysAmount, saysMonth, done, invoiced, unbooked, onSays]);
  useEffect(() => () => onSays?.(null), [onSays]);

  // No store of records here (the desktop app): nothing to show.
  if (records === null) return null;
  const head = <PanelHead id="project-stade" title={s.project.title} />;
  if (records === undefined || read.state === "loading") {
    return (
      <Panel aria-labelledby="project-stade" className="project-stade">
        {head}
        <div className="px-5 pb-4">
          <Reading>{s.reading}</Reading>
        </div>
      </Panel>
    );
  }
  if (read.state === "failed") {
    return (
      <Panel aria-labelledby="project-stade" className="project-stade">
        {head}
        <p className="m-0 px-5 pb-4 text-ink-3">{s.project.unavailable}</p>
      </Panel>
    );
  }
  if (!kept) {
    return (
      <Panel aria-labelledby="project-stade" className="project-stade">
        {head}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 pb-4">
          <p className="m-0 min-w-0 flex-1 text-ink-2">{s.project.none}</p>
          {mayWrite(role, STADE_KIND) ? (
            <Button type="button" size="sm" onClick={() => toStade(number)}>
              <Icon name="plus" />
              {s.waiting.make}
            </Button>
          ) : null}
        </div>
      </Panel>
    );
  }

  const flaws = stadeFlaws(kept.stade, rows, project, localToday()).length;
  const source = invoices
    ? fill(s.editor.source.economic, { ago: formatAgo(lang, invoices.retrievedAt, new Date()) })
    : rows.some((r) => r.invoiced?.source === "plan")
      ? s.editor.source.plan
      : rows.some((r) => r.invoiced)
        ? s.editor.source.sheet
        : s.editor.source.noSheet;
  return (
    <Panel aria-labelledby="project-stade" className="project-stade">
      <PanelHead
        id="project-stade"
        title={s.project.title}
        description={newest === null ? s.noMonths : undefined}
        info={newest === null ? undefined : source}
        says={
          newest === null
            ? undefined
            : `${newest.percent === null ? "–" : formatPercent(lang, newest.percent.toFixed())} · ${formatMonth(lang, newest.month)}`
        }
        actions={
          <Button type="button" size="sm" variant="outline" onClick={() => toStade(number)}>
            {s.project.open}
          </Button>
        }
      />
      {newest === null ? null : (
        <>
          {quiet && newest.percent !== null ? (
            <p className="stade-says m-0 px-5 pt-2 pb-3 text-balance font-semibold text-ink text-lead leading-[1.3] tracking-[-0.018em] tabular-nums">
              {fill(s.project.says[billing?.state ?? "unknown"], {
                done: formatPercent(lang, newest.percent.toFixed(), 0),
                amount: billing ? headlineMoney(lang, billing.difference.abs()) : "",
              })}
            </p>
          ) : (
            <KpiStrip label={s.project.title} className="mx-5 mt-3 mb-4">
              <Key
                label={s.columns.stade}
                value={newest.percent === null ? null : formatPercent(lang, newest.percent.toFixed())}
                note={formatMonth(lang, newest.month)}
              />
              <Key label={s.earned} value={money(lang, newest.earned)} note={s.exclVat} />
              <Key label={s.invoiced} value={newest.invoiced ? money(lang, newest.invoiced.amount) : null} note={s.exclVat} />
              <Key
                label={
                  billing === null ? s.columns.difference : billing.state === "under" ? s.under : billing.state === "over" ? s.over : s.even
                }
                value={billing === null ? null : money(lang, billing.difference.abs())}
                note={
                  billing === null
                    ? s.unknownInvoiced
                    : billing.state === "under"
                      ? s.underNote
                      : billing.state === "over"
                        ? s.overNote
                        : null
                }
              />
            </KpiStrip>
          )}
          {missing ? (
            <p className="stade-unbooked m-0 px-5 pb-3 text-body text-ink-2">
              {fill(s.unbooked, { amount: headlineMoney(lang, missing) })}
            </p>
          ) : null}
          <div className="px-5 pb-4">
            <ProgressChart t={t} lang={lang} rows={rows} labelledBy="project-stade" />
          </div>
        </>
      )}
      {/* What Stade's own check finds, with the way to it: the fixes are there. */}
      {flaws > 0 ? (
        <p className="project-stade-look m-0 flex items-center gap-1.5 px-5 pb-4 text-body text-warn" role="status">
          <Icon name="attention" size={14} />
          <button type="button" className={cn(LINK, "text-warn hover:text-warn")} onClick={() => toStade(number)}>
            {flaws === 1 ? s.project.lookOne : fill(s.project.look, { count: String(flaws) })}
          </button>
        </p>
      ) : null}
    </Panel>
  );
}
