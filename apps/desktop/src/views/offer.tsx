import { type DesktopUi, fill, formatAmount, formatDate, formatMoney, formatPercent, type Lang } from "@omnie/localization";
import type { ReactNode } from "react";
import { PANEL_FOOT, Panel, PanelHead, SourceFile } from "../components/panel.tsx";
import { ScrollX } from "../components/scroll-x.tsx";
import { Money, TAG } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { toTenths } from "../lib/hours.ts";
import type { Offer, OfferLine, ProjectRow, SheetValue } from "../lib/ipc.ts";
import { includedLines, linesDiffer, percentOf, unincludedLines, validUntil } from "../lib/offer.ts";
import { cn } from "../lib/utils.ts";

// Tilbud on a project's page: the offer the project was sold on, read from the workbook's Tilbud sheet, and what its
// own calculation (Budgetfordeling, or Gearing) says it costs and earns. The figures first, then the price table as the
// offer has it (incl. VAT), then the schedule, the option prices and the terms behind disclosures.
// The customer's and the writer's contact details at the sheet's top are never read (omnie_files::template::offer).

/** A money amount with the minus sign amounts have (U+2212), not a hyphen. */
const moneyText = (lang: Lang, amount: string) => formatMoney(lang, amount, "DKK").replace(/^-/, "−");

/** A figure from the sheet: its amount, or a mark with why there is none, never 0. */
function SheetAmount({ t, lang, value }: { t: DesktopUi; lang: Lang; value: SheetValue }) {
  if (value.state === "amount") return <Money lang={lang} amount={value.amount} />;
  const [mark, why] =
    value.state === "blank" ? ["–", t.offer.blank] : value.state === "error" ? ["?", t.offer.error] : ["?", t.offer.tooLarge];
  return (
    <span className="missing text-ink-3" title={why}>
      <span aria-hidden="true">{mark}</span>
      <span className="sr-only">{why}</span>
    </span>
  );
}

/** A quantity or hours: a plain number, or the same marks as an amount. */
function Plain({ t, lang, value, places }: { t: DesktopUi; lang: Lang; value: SheetValue; places: number }) {
  if (value.state === "amount") return <>{formatAmount(lang, value.amount, places).replace(/^-/, "−")}</>;
  return <SheetAmount t={t} lang={lang} value={value} />;
}

const FIGURE_VALUE = "m-0 mt-[6px] whitespace-nowrap font-semibold text-lead leading-[1.2] tracking-[-0.015em] tabular-nums";

function Figure({ label, note, children }: { label: string; note?: string | null; children: ReactNode }) {
  return (
    <div className="offer-figure min-w-0">
      <dt className="text-body text-ink-3">{label}</dt>
      <dd className={FIGURE_VALUE}>{children}</dd>
      {note ? <dd className="m-0 mt-[4px] text-note text-ink-3">{note}</dd> : null}
    </div>
  );
}

/** The offer's number, date and how long it holds, on one line: "Tilbud nr. 017-2025 · dateret 6. dec. 2026 · …". */
function heading(t: DesktopUi, lang: Lang, offer: Offer): string {
  const parts: string[] = [];
  if (offer.number) parts.push(fill(t.offer.number, { number: offer.number }));
  if (offer.date) parts.push(fill(t.offer.dated, { date: formatDate(lang, offer.date) }));
  const until = validUntil(offer);
  if (until) parts.push(fill(t.offer.validUntil, { date: formatDate(lang, until) }));
  else if (offer.validDays !== null) parts.push(fill(t.offer.validDays, { days: offer.validDays }));
  return parts.join(" · ");
}

function LineRow({ t, lang, line }: { t: DesktopUi; lang: Lang; line: OfferLine }) {
  return (
    <tr className="border-line border-t align-top">
      <th scope="row" className="py-[6px] pr-4 text-left font-normal">
        {line.label}
        {line.detail ? <span className="block text-note text-ink-3">{line.detail}</span> : null}
      </th>
      <td className="py-[6px] pr-4 text-right">
        <Plain t={t} lang={lang} value={line.quantity} places={0} />
      </td>
      {/* The unit price gives way on a narrow page: the quantity and the total say it. */}
      <td className="py-[6px] pr-4 text-right @max-[520px]/work:hidden">
        <SheetAmount t={t} lang={lang} value={line.unit} />
      </td>
      <td className="py-[6px] text-right">
        <SheetAmount t={t} lang={lang} value={line.total} />
      </td>
    </tr>
  );
}

export function OfferPanel({ t, lang, row }: { t: DesktopUi; lang: Lang; row: ProjectRow }) {
  const offer = row.plan?.offer;
  if (!row.plan || !offer) return null;
  const head = (
    <PanelHead
      id="offer-title"
      title={
        <>
          {t.offer.title}
          {/* The sheet it is read from, where that isn't the heading again. */}
          {t.offer.source === t.offer.title ? null : <span className={TAG}>{t.offer.source}</span>}
        </>
      }
      info={t.offer.intro}
      says={offer.problem ? undefined : <SheetAmount t={t} lang={lang} value={offer.exclVat} />}
    />
  );
  if (offer.problem) {
    const why = (t.offer.why as Readonly<Record<string, string>>)[offer.problem.code] ?? t.offer.why.unreadable;
    return (
      <Panel className="offer-panel mt-4 pb-4" aria-labelledby="offer-title">
        {head}
        <p className="banner warning m-0 mx-5 mt-3" role="status">
          {fill(t.offer.problem, {
            sheet: offer.sheet || t.offer.heldBack,
            why: fill(why, { columns: offer.problem.params.columns ?? "" }),
          })}
        </p>
      </Panel>
    );
  }
  const calc = offer.calculation;
  const margin = calc ? percentOf(calc.margin) : null;
  const included = includedLines(offer);
  const items = included.filter((l) => l.kind === "item");
  const shared = included.filter((l) => l.kind === "shared");
  const unincluded = unincludedLines(offer);
  const differs = linesDiffer(offer);
  const title = heading(t, lang, offer);
  const hours = calc?.hours.state === "amount" ? toTenths(calc.hours.amount) : null;
  const groups = [...new Set(offer.options.map((o) => o.group))];
  return (
    <Panel className="offer-panel mt-4" aria-labelledby="offer-title">
      {head}
      {title ? <p className="offer-heading m-0 mt-[10px] px-5 text-body text-ink-2">{title}</p> : null}
      <dl className="offer-figures m-0 mt-[14px] grid grid-cols-4 gap-x-6 gap-y-4 px-5 @max-[700px]/work:grid-cols-2">
        <Figure label={t.offer.exclVat}>
          <SheetAmount t={t} lang={lang} value={offer.exclVat} />
        </Figure>
        {calc ? (
          <>
            <Figure label={t.offer.cost}>
              <SheetAmount t={t} lang={lang} value={calc.cost} />
            </Figure>
            <Figure label={t.offer.contribution} note={margin ? fill(t.offer.marginIs, { percent: formatPercent(lang, margin, 1) }) : null}>
              <SheetAmount t={t} lang={lang} value={calc.contribution} />
            </Figure>
            <Figure label={t.offer.hours}>
              {hours !== null ? (
                fill(t.hours.unit, { hours: formatAmount(lang, hours, 1) })
              ) : (
                <SheetAmount t={t} lang={lang} value={calc.hours} />
              )}
            </Figure>
          </>
        ) : null}
      </dl>
      <div className="offer-lines mt-[14px] px-5 pb-[14px] text-body">
        {differs ? (
          <p className="offer-differs m-0 mb-[8px] flex items-center gap-2 text-warn">
            <Icon name="attention" size={15} />
            {fill(t.offer.linesDiffer, { lines: moneyText(lang, differs.lines), offer: moneyText(lang, differs.offer) })}
          </p>
        ) : null}
        {included.length > 0 ? (
          // A phone's width scrolls it sideways in its place, and says so; the page itself never does (at 320px it did).
          <ScrollX>
            <table className="w-full border-collapse text-body text-ink tabular-nums">
              <caption className="pb-[6px] text-left font-semibold text-body text-ink">
                {t.offer.linesTitle} <span className="font-normal text-ink-3">{t.offer.pricesIncl}</span>
              </caption>
              <thead>
                <tr className="text-ink-2">
                  <th scope="col" className="py-[4px] pr-4 text-left font-medium">
                    {t.offer.line}
                  </th>
                  <th scope="col" className="py-[4px] pr-4 text-right font-medium">
                    {t.offer.quantity}
                  </th>
                  <th scope="col" className="py-[4px] pr-4 text-right font-medium @max-[520px]/work:hidden">
                    {t.offer.unit}
                  </th>
                  <th scope="col" className="py-[4px] text-right font-medium">
                    {t.offer.total}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((line) => (
                  <LineRow key={line.cell} t={t} lang={lang} line={line} />
                ))}
                {shared.length > 0 ? (
                  <tr className="border-line border-t">
                    <th scope="rowgroup" colSpan={4} className="pt-[10px] pb-[2px] text-left font-medium text-ink-2">
                      {t.offer.shared}
                    </th>
                  </tr>
                ) : null}
                {shared.map((line) => (
                  <LineRow key={line.cell} t={t} lang={lang} line={line} />
                ))}
                <tr className="border-line-strong border-t font-semibold">
                  <th scope="row" colSpan={2} className="py-[6px] pr-4 text-left">
                    {t.offer.totalInclVat}
                    {offer.vat.state === "amount" ? (
                      <span className="ml-1 font-normal text-ink-3">
                        {" "}
                        {fill(t.offer.vatIs, { amount: moneyText(lang, offer.vat.amount) })}
                      </span>
                    ) : null}
                  </th>
                  <td className="@max-[520px]/work:hidden" />
                  <td className="py-[6px] text-right">
                    <SheetAmount t={t} lang={lang} value={offer.inclVat} />
                  </td>
                </tr>
              </tbody>
            </table>
          </ScrollX>
        ) : null}
        {offer.moreLines > 0 ? <p className="m-0 mt-[4px] text-ink-3">{fill(t.offer.moreLines, { count: offer.moreLines })}</p> : null}
      </div>
      <div className={cn(PANEL_FOOT, "offer-foot")}>
        {offer.leftOut ? <p className="m-0 text-ink-3">{t.offer.leftOut}</p> : null}
        {unincluded.length > 0 ? (
          <details className="offer-unincluded w-full text-ink-3">
            <summary>{fill(t.offer.unincluded, { count: unincluded.length })}</summary>
            <ul className="m-0 mt-[6px] grid gap-[2px] pl-5 text-body text-ink">
              {unincluded.map((line) => (
                <li key={line.cell}>{line.label}</li>
              ))}
            </ul>
          </details>
        ) : null}
        {offer.schedule.length > 0 ? (
          <details className="offer-schedule w-full text-ink-3">
            <summary>{t.offer.schedule}</summary>
            <table className="mt-[6px] w-full max-w-[720px] border-collapse text-body text-ink">
              <tbody>
                {offer.schedule.map((step) => (
                  <tr key={`${step.label}/${step.duration}`} className="border-line border-t align-top">
                    <th scope="row" className="py-[5px] pr-4 text-left font-normal">
                      {step.label}
                    </th>
                    <td className="whitespace-nowrap py-[5px] text-right tabular-nums">{step.duration}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        ) : null}
        {offer.options.length > 0 ? (
          <details className="offer-options w-full text-ink-3">
            <summary>{t.offer.options}</summary>
            <p className="m-0 mt-[6px]">{t.offer.optionsIncl}</p>
            <table className="mt-[6px] w-full max-w-[720px] border-collapse text-body text-ink tabular-nums">
              <tbody>
                {groups.map((group) => (
                  <OptionGroup key={group ?? ""} t={t} lang={lang} offer={offer} group={group} />
                ))}
              </tbody>
            </table>
            {offer.moreOptions > 0 ? <p className="m-0 mt-[4px]">{fill(t.offer.moreOptions, { count: offer.moreOptions })}</p> : null}
          </details>
        ) : null}
        {offer.terms.length > 0 ? (
          <details className="offer-terms w-full text-ink-3">
            <summary>{t.offer.terms}</summary>
            <ul className="m-0 mt-[6px] grid max-w-[760px] list-disc gap-[4px] pl-5 text-body text-ink">
              {offer.terms.map((term) => (
                <li key={term}>{term}</li>
              ))}
            </ul>
            {offer.moreTerms > 0 ? <p className="m-0 mt-[4px]">{fill(t.offer.moreTerms, { count: offer.moreTerms })}</p> : null}
          </details>
        ) : null}
        {offer.withheld > 0 ? (
          <p className="offer-withheld m-0 text-ink-3">
            {offer.withheld === 1 ? t.offer.withheldOne : fill(t.offer.withheld, { count: offer.withheld })}
          </p>
        ) : null}
        <SourceFile
          file={row.plan.file}
          sheet={offer.sheet || t.offer.heldBack}
          said={fill(t.offer.from, { sheet: offer.sheet || t.offer.heldBack, file: row.plan.file })}
        />
        {calc ? (
          <p className="offer-calculation m-0 text-ink-3">
            {fill(t.offer.calculationFrom, { sheet: calc.sheet || t.offer.heldBack })}
            {calc.gearing.state === "amount" ? ` ${fill(t.offer.gearing, { gearing: formatAmount(lang, calc.gearing.amount, 2) })}.` : null}
          </p>
        ) : (
          <p className="offer-calculation m-0 text-ink-3">{t.offer.noCalculation}</p>
        )}
        {offer.also.length > 0 ? (
          <p className="offer-also m-0 text-ink-3">{fill(t.offer.also, { sheets: offer.also.join(", ") })}</p>
        ) : null}
      </div>
    </Panel>
  );
}

/** A group of option prices under its heading ("Døre"), or without one. */
function OptionGroup({ t, lang, offer, group }: { t: DesktopUi; lang: Lang; offer: Offer; group: string | null }) {
  const options = offer.options.filter((o) => o.group === group);
  return (
    <>
      {group ? (
        <tr>
          <th scope="rowgroup" colSpan={2} className="pt-[10px] pb-[2px] text-left font-medium text-ink-2">
            {group}
          </th>
        </tr>
      ) : null}
      {options.map((option) => (
        <tr key={option.cell} className="border-line border-t align-top">
          <th scope="row" className="py-[5px] pr-4 text-left font-normal">
            {option.label}
          </th>
          <td className="py-[5px] text-right">
            <SheetAmount t={t} lang={lang} value={option.price} />
          </td>
        </tr>
      ))}
    </>
  );
}
