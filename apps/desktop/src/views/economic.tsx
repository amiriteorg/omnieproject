import { type DesktopUi, fill, formatAgo, formatDate, formatMoney, type Lang } from "@omnie/localization";
import { useEffect, useRef, useState } from "react";
import { Panel, QuietButton } from "../components/panel.tsx";
import { Hook } from "../components/shell/mark.tsx";
import { Skeleton } from "../components/ui/skeleton.tsx";
import { errorText, Money } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { api, type EconomicProject, errorCode, type Portfolio, type ProjectRow } from "../lib/ipc.ts";
import { decimal } from "../lib/portfolio-months.ts";
import { scaled } from "../lib/sort.ts";

/** Units (10⁻¹² kr., lib/sort.ts) rounded to whole øre, half away from zero: each figure as it is shown, so what is
 * compared is what is on screen. */
const ORE = 10n ** 10n;
function toOre(units: bigint): bigint {
  const q = units / ORE;
  const r = units % ORE;
  return (q + (2n * (r < 0n ? -r : r) >= ORE ? (units < 0n ? -1n : 1n) : 0n)) * ORE;
}

/** Whether two exact amounts differ as each is shown, to the øre. Null where either can't be read. */
export function differsToOre(a: string, b: string): boolean | null {
  const x = scaled(a);
  const y = scaled(b);
  return x === null || y === null ? null : toOre(x) !== toOre(y);
}

/** What was invoiced beside e-conomic's project card's invoiced total, as the booked cost is: only where they differ,
 * with when the card was read. */
function InvoicedBesideTheCard({
  t,
  lang,
  row,
  invoiced,
  currency,
  cardReadAt,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  invoiced: string;
  currency: string;
  cardReadAt: string | null;
}) {
  const card = row.invoiced;
  if (card.state !== "known" || card.source !== "economic" || cardReadAt === null) return null;
  const a = scaled(invoiced);
  const c = scaled(card.amount);
  if (a === null || c === null) return null;
  const diff = toOre(c) - toOre(a);
  if (diff === 0n) return null;
  const money = (amount: string) => formatMoney(lang, amount, currency).replace(/^-/, "−");
  return (
    <p className="economic-card economic-card-invoiced m-0 mb-[4px] tabular-nums">
      {fill(diff < 0n ? t.economic.cardInvoicedLess : t.economic.cardInvoicedMore, {
        card: money(card.amount),
        diff: money(decimal(diff < 0n ? -diff : diff)),
        ago: formatAgo(lang, cardReadAt, new Date()),
      })}
    </p>
  );
}

/** The booked total beside e-conomic's project card (the project's cost to date, where e-conomic gives it): the same,
 * or how much the card says less or more, said with when the card was read (the project list's read, often earlier
 * than the booked total's), and why they can differ. Nothing where the card's figure isn't e-conomic's, or when it was
 * read isn't known. */
function BesideTheCard({
  t,
  lang,
  row,
  booked,
  currency,
  cardReadAt,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  booked: string;
  currency: string;
  cardReadAt: string | null;
}) {
  const card = row.costToDate;
  if (card.state !== "known" || card.source !== "economic" || cardReadAt === null) return null;
  const b = scaled(booked);
  const c = scaled(card.amount);
  if (b === null || c === null) return null;
  const diff = toOre(c) - toOre(b);
  const ago = formatAgo(lang, cardReadAt, new Date());
  if (diff === 0n) return <p className="economic-card m-0 mb-[4px] tabular-nums">{fill(t.economic.cardSame, { ago })}</p>;
  const money = (amount: string) => formatMoney(lang, amount, currency).replace(/^-/, "−");
  return (
    <>
      <p className="economic-card m-0 mb-[4px] tabular-nums">
        {fill(diff < 0n ? t.economic.cardLess : t.economic.cardMore, {
          card: money(card.amount),
          diff: money(decimal(diff < 0n ? -diff : diff)),
          ago,
        })}
      </p>
      <p className="economic-note m-0 mb-[10px] text-ink-3">{t.economic.cardWhy}</p>
    </>
  );
}

// Fra e-conomic, on a paired project's page: its costs by cost type and what it has invoiced, read from e-conomic
// when the person asks (ADR-0002: never on a schedule), up to today. Not kept, and never sent to an AI (economic.rs).
// Each half shows where the connection gives it; the panel shows where it gives either.

/** Today where the person is, as e-conomic dates are written. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function EconomicCosts({
  t,
  lang,
  row,
  data,
  onRead,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  data: Portfolio;
  /** Told what a read brought (null after one that failed), so the page's key figures can say where they differ. */
  onRead?: (read: EconomicProject | null) => void;
}) {
  const [read, setRead] = useState<EconomicProject | null>(null);
  const [reading, setReading] = useState(false);
  // Re-paired, this panel is replaced (keyed by the pairing); a read it started then lands nowhere, never as the new
  // pairing's.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [error, setError] = useState<string | null>(null);
  // Only where the project is paired, and its connection lets a read through: a button that can only fail isn't
  // offered.
  const connection = data.connections.find((c) => c.id === row.economic?.connectionId);
  if (!row.economic || !connection || !(connection.canReadCosts || connection.canReadInvoiced)) return null;
  // What the panel gives: what the last read brought, else what the connection says it grants. The intro says it, so
  // it never contradicts the figures under it.
  const gives = read
    ? { costs: read.lines !== null && read.total !== null, invoiced: read.netInvoiced !== null }
    : { costs: connection.canReadCosts, invoiced: connection.canReadInvoiced };
  const intro = !gives.costs ? t.economic.introInvoiced : !gives.invoiced ? t.economic.introCosts : t.economic.intro;
  const fetchNow = async () => {
    setReading(true);
    try {
      const got = await api.economicProject(row.key, today());
      if (!mounted.current) return;
      setRead(got);
      onRead?.(got);
      setError(null);
    } catch (e) {
      if (!mounted.current) return;
      // Figures from an earlier read aren't left under a read that failed.
      setRead(null);
      onRead?.(null);
      setError(errorCode(e));
    } finally {
      setReading(false);
    }
  };
  const count = read?.invoiceCount ?? 0;
  // The invoiced sentence around its amount, each half filled, so a language may put the count on either side.
  const [before = "", after = ""] = (count === 1 ? t.economic.invoicedOne : t.economic.invoiced).split("{amount}");
  return (
    <Panel className="economic-costs mt-4 px-5 pt-4 pb-[18px]" aria-labelledby="economic-costs" aria-busy={reading}>
      <div className="economic-head mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id="economic-costs" className="economic-title m-0 scroll-mt-[64px] font-semibold text-[15px] text-ink tracking-[-0.005em]">
          {t.economic.title}
        </h2>
        <QuietButton disabled={reading} onClick={() => void fetchNow()}>
          {/* While e-conomic is read, the hook turns in the refresh icon's place, as in the sidebar. */}
          {reading ? <Hook className="size-4 motion-safe:animate-spin" /> : <Icon name="refresh" size={15} />}
          {reading ? t.economic.reading : read ? t.economic.readAgain : t.economic.read}
        </QuietButton>
      </div>
      <p className="economic-note m-0 mb-[10px] text-ink-3">{intro}</p>
      {error ? (
        <p className="banner critical" role="alert">
          {errorText(t, error)}
        </p>
      ) : null}
      {/* Always there, so a screen reader hears the read finish: one short line, not the whole table. */}
      <p className="sr-only" role="status">
        {read?.total != null
          ? fill(t.economic.done, { total: formatMoney(lang, read.total, read.currency) })
          : read?.netInvoiced != null
            ? fill(t.economic.doneInvoiced, { amount: formatMoney(lang, read.netInvoiced, read.currency) })
            : ""}
      </p>
      {reading && !read ? (
        // The first read under way: the table's place, still, beside the button saying "Henter…".
        <div className="economic-loading grid max-w-[860px] gap-3 pt-2 pb-1" aria-hidden="true">
          <Skeleton className="h-3.5 w-56" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center justify-between gap-6 border-border border-b pb-2.5">
              <Skeleton className="h-3.5 w-[min(260px,60%)]" />
              <Skeleton className="h-3.5 w-24" />
            </div>
          ))}
          <Skeleton className="h-3.5 w-72 max-w-full" />
        </div>
      ) : null}
      {read ? (
        <div>
          {/* A half not given has no place here: the intro says it isn't given. */}
          {read.lines === null || read.total === null ? null : read.lines.length === 0 ? (
            <p className="economic-note m-0 mb-[10px]">{t.economic.noLines}</p>
          ) : (
            <table className="mt-[6px] mb-[10px] w-full max-w-[860px] border-collapse tabular-nums">
              <caption className="caption-top pb-[6px] text-left font-medium text-[13px] text-ink-2">{t.economic.costs}</caption>
              <thead>
                <tr>
                  <th scope="col" className="border-border border-b py-[6px] pr-[10px] pl-0 text-left font-medium text-[12.5px] text-ink-3">
                    {t.economic.number}
                  </th>
                  <th scope="col" className="border-border border-b py-[6px] pr-[10px] pl-0 text-left font-medium text-[12.5px] text-ink-3">
                    {t.economic.costType}
                  </th>
                  <th
                    scope="col"
                    className="border-border border-b py-[6px] pr-[10px] pl-0 text-left whitespace-nowrap text-right font-medium text-[12.5px] text-ink-3"
                  >
                    {t.economic.amount}
                  </th>
                </tr>
              </thead>
              <tbody>
                {read.lines.map((l, i) => (
                  // e-conomic may give a line no cost type: its place is its identity.
                  // biome-ignore lint/suspicious/noArrayIndexKey: see above
                  <tr key={`${l.number ?? "-"}-${i}`}>
                    <td className="border-border border-b py-[6px] pr-[10px] pl-0 text-left w-[5em] text-ink-3">{l.number ?? ""}</td>
                    <td className="border-border border-b py-[6px] pr-[10px] pl-0 text-left">{l.name ?? t.economic.noType}</td>
                    <td className="border-border border-b py-[6px] pr-[10px] pl-0 text-left whitespace-nowrap text-right">
                      <Money lang={lang} amount={l.amount} currency={read.currency} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th
                    scope="row"
                    colSpan={2}
                    className="border-border border-b py-[6px] pr-[10px] pl-0 text-left border-b-0 border-t border-t-line-strong font-semibold"
                  >
                    {t.economic.total}
                  </th>
                  <td className="border-border border-b py-[6px] pr-[10px] pl-0 text-left whitespace-nowrap border-b-0 border-t border-t-line-strong text-right font-semibold">
                    <Money lang={lang} amount={read.total} currency={read.currency} />
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
          {read.total === null ? null : (
            <BesideTheCard t={t} lang={lang} row={row} booked={read.total} currency={read.currency} cardReadAt={data.retrievedAt} />
          )}
          {read.netInvoiced === null ? null : (
            <p className="economic-invoiced m-0 mb-[4px]">
              {count === 0 ? (
                t.economic.invoicedNone
              ) : (
                <>
                  {fill(before, { count })}
                  <Money lang={lang} amount={read.netInvoiced} currency={read.currency} />
                  {fill(after, { count })}
                </>
              )}
            </p>
          )}
          {read.netInvoiced === null ? null : (
            <InvoicedBesideTheCard
              t={t}
              lang={lang}
              row={row}
              invoiced={read.netInvoiced}
              currency={read.currency}
              cardReadAt={data.retrievedAt}
            />
          )}
          <p className="m-0 text-ink-3">
            {fill(t.economic.readAt, { ago: formatAgo(lang, read.retrievedAt, new Date()), to: formatDate(lang, read.to) })}
          </p>
        </div>
      ) : null}
    </Panel>
  );
}
