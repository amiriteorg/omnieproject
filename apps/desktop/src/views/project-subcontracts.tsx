import { type Dec, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatMoney, type Lang } from "@omnie/localization";
import { useEffect, useState } from "react";
import { LINK } from "../components/page.tsx";
import { KpiStrip, Panel, PanelHead, Reading } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import { headlineMoney } from "../lib/finances.ts";
import { copenhagenDay } from "../lib/my-hours.ts";
import { mayWrite, type Records, recordsHere } from "../lib/records.ts";
import { decisions, readSubcontracts, type SubcontractsRead, totals } from "../lib/subcontracts.ts";
import { cn } from "../lib/utils.ts";
import { Key, money } from "./calculation-editor.tsx";
import { FirmBars } from "./subcontracts-chart.tsx";

// The project's subcontractors on its page (module 8): what their contracts come to, their work done by the stade against
// what they have invoiced, what waits for a decision and what Omnie finds on it, with the way to Underentreprenører, shown
// for this project; or, with none, the way to register the first. Only where there is a store of records (the portal's
// web build, the demo); the desktop app has none and shows nothing.

/** Where the project's page sends the person: Underentreprenører for the project, a new subcontract's form open on it
 * where `add`. */
export type ToSubcontracts = (project: string, add?: boolean) => void;

type Read = { readonly state: "loading" } | SubcontractsRead;

const sum = (values: readonly Dec[]) => values.reduce((a, b) => a.plus(b), parseDecimal("0"));

export function ProjectSubcontractsPanel({
  t,
  lang,
  number,
  orgId,
  waiting,
  role,
  toSubcontracts,
  quiet = false,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The project's number. */
  number: string;
  /** The organization whose records these are (the portal session's); null in the demo. */
  orgId: string | null;
  /** Who is signed in isn't known yet: the records are asked for once it is. */
  waiting: boolean;
  role: string | null;
  toSubcontracts: ToSubcontracts;
  /** On the project's Stade tab: what waits for a decision, and the firms' bars. */
  quiet?: boolean;
}) {
  const u = t.subcontracts;
  const p = u.project;
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const [read, setRead] = useState<Read>({ state: "loading" });
  const today = copenhagenDay(new Date());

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
    void readSubcontracts(records, today).then((got) => {
      if (alive) setRead(got);
    });
    return () => {
      alive = false;
    };
  }, [records, today]);

  // No store of records here (the desktop app): nothing to show.
  if (records === null) return null;
  const head = <PanelHead id="project-subcontracts" title={p.title} />;
  if (records === undefined || read.state === "loading") {
    return (
      <Panel aria-labelledby="project-subcontracts" className="project-subcontracts">
        {head}
        <div className="px-5 pb-4">
          <Reading>{u.reading}</Reading>
        </div>
      </Panel>
    );
  }
  if (read.state === "failed") {
    return (
      <Panel aria-labelledby="project-subcontracts" className="project-subcontracts">
        {head}
        <p className="m-0 px-5 pb-4 text-ink-3">{p.unavailable}</p>
      </Panel>
    );
  }
  const rows = read.firms.filter((r) => r.firm.head.project === number);
  if (rows.length === 0) {
    return (
      <Panel aria-labelledby="project-subcontracts" className="project-subcontracts">
        {head}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 pb-4">
          <p className="m-0 min-w-0 flex-1 text-ink-2">{p.none}</p>
          {mayWrite(role, "subcontract") ? (
            <Button type="button" size="sm" onClick={() => toSubcontracts(number, true)}>
              <Icon name="plus" />
              {u.addFirm}
            </Button>
          ) : null}
        </div>
      </Panel>
    );
  }

  const sums = totals(rows, today);
  const look = decisions(rows).filter((d) => d.figures.state === "waiting" && d.flaws.some((f) => f.kind !== "due")).length;
  const measured = rows.filter((r) => r.figures.earned !== null);
  const earned = sum(measured.map((r) => r.figures.earned ?? parseDecimal("0")));
  return (
    <Panel aria-labelledby="project-subcontracts" className="project-subcontracts">
      <PanelHead
        id="project-subcontracts"
        title={p.title}
        description={rows.length === 1 ? p.firmsOne : fill(p.firms, { count: rows.length })}
        actions={
          <Button type="button" size="sm" variant="outline" onClick={() => toSubcontracts(number)}>
            {p.open}
          </Button>
        }
      />
      {quiet ? (
        <p className="firms-says m-0 px-5 pt-2 pb-4 font-semibold text-ink text-lead leading-[1.3] tracking-[-0.018em] tabular-nums">
          {sums.waitingCount === 0 ? p.waitingNone : fill(p.says, { amount: headlineMoney(lang, sums.waiting) })}
        </p>
      ) : (
        <KpiStrip label={p.title} className="mx-5 mt-3 mb-4">
          <Key label={p.contract} value={money(lang, sum(rows.map((r) => r.figures.contract)))} note={p.contractNote} />
          <Key
            label={p.earned}
            value={measured.length > 0 ? money(lang, earned) : null}
            note={measured.length === rows.length ? p.earnedAll : fill(p.earnedNote, { count: measured.length, all: rows.length })}
          />
          <Key
            label={p.invoiced}
            value={money(lang, sum(rows.map((r) => r.figures.invoiced)))}
            note={fill(p.invoicedNote, { amount: formatMoney(lang, sums.approved.toDecimalPlaces(2).toFixed(), "DKK") })}
          />
          <Key
            label={p.waiting}
            value={money(lang, sums.waiting)}
            note={
              sums.waitingCount === 0
                ? p.waitingNone
                : [
                    sums.waitingCount === 1 ? p.waitingNoteOne : fill(p.waitingNote, { count: sums.waitingCount }),
                    ...(sums.overdue > 0 ? [fill(u.kpi.overdueNote, { count: sums.overdue })] : []),
                  ].join(" · ")
            }
          />
        </KpiStrip>
      )}
      <FirmBars t={t} lang={lang} rows={rows} className="px-5 pb-4" />
      {/* What Omnie finds on the invoices waiting, with the way to them: the fixes are there. */}
      {look > 0 ? (
        <p className="project-subcontracts-look m-0 flex items-center gap-1.5 px-5 pb-4 text-body text-warn" role="status">
          <Icon name="attention" size={14} />
          <button type="button" className={cn(LINK, "text-warn hover:text-warn")} onClick={() => toSubcontracts(number)}>
            {look === 1 ? p.lookOne : fill(p.look, { count: look })}
          </button>
        </p>
      ) : null}
    </Panel>
  );
}
