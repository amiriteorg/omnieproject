import { type DesktopUi, fill, formatMoney, formatPercent, type Lang } from "@omnie/localization";
import { type RefObject, useEffect, useState } from "react";
import { AboutButton, AboutText, Panel, useAbout } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Kpi, TAG } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { contribution, contributionRatio, originalBudget } from "../lib/contribution.ts";
import { type Bridge, bridge, costRowId, forecast, overruns } from "../lib/forecast.ts";
import type { ProjectRow } from "../lib/ipc.ts";
import { FELL_POINTS } from "../lib/key-figures.ts";
import { pace } from "../lib/pace.ts";
import { decimal as decimalOf } from "../lib/portfolio-months.ts";
import { scaled } from "../lib/sort.ts";
import { forecastUnsignedNote } from "../lib/unsigned.ts";
import { cn } from "../lib/utils.ts";

// Hvor ender vi? under a project's key figures: the expected cost and contribution by one plain rule (lib/forecast.ts),
// said to be a forecast and how it is made, then Hvorfor: what the cost budget has been regulated by, the unsigned
// changes the revenue leaves out, and the lines furthest past their budget, each leading to its row among the costs.
// And the page's sections, in a bar that stays at the top while the page scrolls.

/** A ratio with the minus sign amounts have (U+2212), not a hyphen. */
const ratioText = (lang: Lang, ratio: string) => formatPercent(lang, ratio, 1).replace(/^-/, "−");

/** Brings an element into view and gives it the focus, so the keyboard and the eye are both there. It takes the focus
 * only while it has it: a row or heading clicked with the mouse never shows a focus ring of its own (the review of #76). */
function bringTo(element: HTMLElement | null, block: ScrollLogicalPosition) {
  if (!element) return;
  element.scrollIntoView({ block });
  if (!element.hasAttribute("tabindex")) {
    element.setAttribute("tabindex", "-1");
    element.addEventListener("blur", () => element.removeAttribute("tabindex"), { once: true });
  }
  element.focus({ preventScroll: true });
}

/** A money amount with the minus sign amounts have (U+2212), not a hyphen. */
const moneyText = (lang: Lang, amount: string) => formatMoney(lang, amount, "DKK").replace(/^-/, "−");

/** Units (10⁻¹² kr., lib/sort.ts) rounded to whole øre, half away from zero: what is shown is what is judged, so a
 * difference under half an øre is "as the original", never "0,00 kr. under". */
const ORE = 10n ** 10n;
function toOre(units: bigint): bigint {
  const q = units / ORE;
  const r = units % ORE;
  const away = 2n * (r < 0n ? -r : r) >= ORE ? (units < 0n ? -1n : 1n) : 0n;
  return (q + away) * ORE;
}

/** Against the original budget: how much better or worse the expected contribution is, said as a status (icon, word,
 * colour), then the original DB and DG it is measured from (Budget PROJEKT, lib/contribution.ts). Where the original
 * isn't known, nothing is said; where the expected isn't, only the original. Worse is red only where the DG fell more
 * than FELL_POINTS since it was sold, the rule Nøgletal flags a project by; a smaller fall is said in ink (the QC of
 * 2026-12-20: "706,00 kr. under" in red beside a green "På sporet"). Where no DG can be worked out, worse is red. */
function Verdict({ t, lang, row, expected }: { t: DesktopUi; lang: Lang; row: ProjectRow; expected: ProjectRow["revenue"] }) {
  const db = contribution(row.plan);
  if (db.state !== "known") return null;
  const dg = contributionRatio(db, originalBudget(row.plan).revenue);
  // A loss is said as one, as the key figure above says "Forventet tab": its amount without a sign.
  const loss = db.amount.startsWith("-");
  const original = fill(
    dg === null
      ? loss
        ? t.project.verdictOriginalLossNoRatio
        : t.project.verdictOriginalNoRatio
      : loss
        ? t.project.verdictOriginalLoss
        : t.project.verdictOriginal,
    { db: moneyText(lang, db.amount.replace(/^-/, "")), ratio: dg === null ? "" : ratioText(lang, dg) },
  );
  const now = expected.state === "known" ? scaled(expected.amount) : null;
  const was = scaled(db.amount);
  const diff = now === null || was === null ? null : toOre(now - was);
  const amount = diff === null ? "" : moneyText(lang, decimalOf(diff < 0n ? -diff : diff));
  const ratioNow = contributionRatio(expected, originalBudget(row.plan).revenue);
  const dgNow = ratioNow === null ? null : scaled(ratioNow);
  const dgWas = dg === null ? null : scaled(dg);
  const fell = scaled(String(FELL_POINTS));
  const fellFar = dgNow === null || dgWas === null || fell === null || dgNow - dgWas < -fell;
  return (
    // A status line, 14px/500: the words carry it, the colour (with its icon) only repeats them; under it, in Ink 3,
    // what it is measured from.
    <div className="ending-verdict px-5 pt-[2px] pb-[14px]">
      {diff === null ? null : diff < 0n && fellFar ? (
        <p className={cn(VERDICT, "worse text-bad")}>
          <Icon name="over" size={15} />
          {fill(t.project.verdictWorse, { amount })}
        </p>
      ) : diff > 0n ? (
        <p className={cn(VERDICT, "better text-good")}>
          <Icon name="onTrack" size={15} />
          {fill(t.project.verdictBetter, { amount })}
        </p>
      ) : diff < 0n ? (
        <p className={VERDICT}>{fill(t.project.verdictWorse, { amount })}</p>
      ) : (
        <p className={VERDICT}>{t.project.verdictSame}</p>
      )}
      <p className="verdict-original m-0 text-[12.5px] text-ink-3 tabular-nums">{original}</p>
    </div>
  );
}

const VERDICT = "verdict-line m-0 mb-[4px] flex items-center gap-2 font-medium text-[14px] tabular-nums";
/** How a figure is worked out, behind one quiet disclosure (12.5px, its summary Ink 2), the text in Ink 3 at 68ch. */
const METHOD = "ending-method mt-[4px] text-[12.5px] text-ink-3";
const METHOD_TEXT = "ending-method-text m-0 mt-[6px] max-w-[68ch]";

/** Invoicing against progress (lib/pace.ts): the work done so far as a share of the job, against what is invoiced of
 * the contract, and how far apart, as an estimate; then how it is worked out. Nothing where a figure is missing. */
function Pace({ t, lang, row, expectedCost }: { t: DesktopUi; lang: Lang; row: ProjectRow; expectedCost: ProjectRow["revenue"] }) {
  const p = pace(row.revenue, row.invoiced, row.costToDate, expectedCost);
  if (!p) return null;
  const kroner = formatMoney(lang, p.amount, "DKK").replace(/[,.]00(?=\D*$)/, "");
  const said = { invoiced: formatPercent(lang, p.invoicedPercent, 0), progress: formatPercent(lang, p.progressPercent, 0), amount: kroner };
  return (
    <div className="ending-pace px-5 pb-[14px]">
      <p className="pace-line m-0 mb-[4px] text-[13.5px] tabular-nums">
        {fill(p.state === "under" ? t.project.paceUnder : p.state === "ahead" ? t.project.paceAhead : t.project.paceEven, said)}
      </p>
      <details className={METHOD}>
        <summary>{t.project.howWorked}</summary>
        <p className={METHOD_TEXT}>{t.project.paceHow}</p>
      </details>
    </div>
  );
}

/** A bridge's row: what it is, the bar drawn from where the one before ended (the totals from the zero line), and the
 * amount. The words carry it; the bar is drawn for the eye, and hidden from a screen reader. */
function BridgeRow({
  label,
  amount,
  kind,
  from,
  to,
  at,
  go,
}: {
  label: string;
  amount: string;
  kind: string;
  from: number;
  to: number;
  at: (v: number) => number;
  /** A line's way to its row among the costs, and what it says to a screen reader. */
  go?: { readonly to: () => void; readonly said: string } | undefined;
}) {
  const left = at(Math.min(from, to));
  const width = at(Math.max(from, to)) - left;
  const total = kind === "total";
  const up = !total && to > from;
  return (
    <li data-kind={kind} className="bridge-row col-span-3 grid grid-cols-subgrid items-center py-[3px] @max-[520px]/work:col-span-2">
      {/* The amount's sign says which way it moves the DB, in words as on the screen. A line past its budget leads to its
          row among the costs, as Hvorfor's lines did (the QC of 2026-12-20: Hvorfor said this chart again in sentences). */}
      {go ? (
        <button
          type="button"
          className="bridge-link group/line min-w-0 cursor-pointer border-0 bg-transparent p-0 text-left font-normal text-[13px] text-ink-2 hover:text-ink"
          onClick={go.to}
        >
          <span className="bridge-label decoration-line-strong underline-offset-[3px] group-hover/line:underline">{label}</span>
          <span className="sr-only">. {go.said}</span>
        </button>
      ) : (
        <span className={cn("bridge-label min-w-0", total ? "font-medium text-ink" : "text-ink-2")}>{label}</span>
      )}
      {/* The track, the bar on it; under 520px on a row of its own, under the words. */}
      <span aria-hidden="true" className="bridge-track relative h-[14px] @max-[520px]/work:order-last @max-[520px]/work:col-span-2">
        <span
          className={cn(
            "bridge-bar absolute inset-y-0 min-w-[2px] rounded-[3px]",
            total
              ? "bg-[var(--fill)] forced-colors:bg-[CanvasText]"
              : up
                ? "border border-series-cost bg-transparent forced-colors:border-[CanvasText]"
                : "bg-series-cost forced-colors:bg-[GrayText]",
          )}
          style={{ left: `${left}%`, width: `${width}%` }}
        />
      </span>
      <span className={cn("bridge-amount text-right", total ? "font-medium text-ink" : "text-ink-2")}>{amount}</span>
    </li>
  );
}

/** From the original budget's DB to the expected one, by the forecast's rule (lib/forecast.ts `bridge`): a bridge for
 * the eye, under the verdict (the audit of 2026-12-20, C11). Each step lowers it (solid, in the costs' slate) or raises
 * it (hollow), and says how much in words; nothing where nothing moves it, or where it wouldn't add up. */
function DbBridge({ t, lang, b }: { t: DesktopUi; lang: Lang; b: Bridge }) {
  const x = t.project.bridge;
  const about = useAbout();
  const start = Number(b.start);
  // Running totals for the drawing only; every amount is said exactly, from the strings.
  let now = start;
  const steps = b.steps.map((s) => {
    const from = now;
    now += Number(s.amount);
    return { s, from, to: now };
  });
  const all = [0, start, Number(b.end), ...steps.map((m) => m.to)];
  const lo = Math.min(...all);
  const span = Math.max(...all) - lo || 1;
  const at = (v: number) => ((v - lo) / span) * 100;
  const label = (s: Bridge["steps"][number]): string => {
    switch (s.kind) {
      case "line":
        return fill(x.line, { name: s.number ? `${s.number} ${s.name}` : s.name });
      case "lines":
        return s.count === 1 ? x.linesOne : fill(x.lines, { count: s.count });
      default:
        return x[s.kind];
    }
  };
  return (
    <figure className="ending-bridge m-0 border-border border-t px-5 pt-[14px] pb-[10px]" aria-labelledby="ending-bridge-title">
      <div className="flex items-center gap-1">
        <h3 id="ending-bridge-title" className="m-0 font-medium text-[13px] text-ink-2">
          {x.title}
        </h3>
        <AboutButton about={about} of="ending-bridge-title" />
      </div>
      <AboutText about={about} className="mt-[2px] mb-[8px] text-[12.5px]">
        <p>{x.note}</p>
      </AboutText>
      {/* One grid for every row (each a subgrid of it), so every track is as wide and the bars line up. */}
      <ol className="m-0 grid list-none grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] gap-x-3 p-0 text-[13px] tabular-nums @max-[520px]/work:grid-cols-[minmax(0,1fr)_auto] @max-[520px]/work:gap-y-1">
        <BridgeRow label={x.start} amount={moneyText(lang, b.start)} kind="total" from={0} to={start} at={at} />
        {steps.map(({ s, from, to }) => (
          <BridgeRow
            key={s.kind === "line" ? costRowId(s.group, s.line) : s.kind}
            label={label(s)}
            amount={moneyText(lang, s.amount)}
            kind={s.kind}
            from={from}
            to={to}
            at={at}
            go={
              s.kind === "line"
                ? { to: () => bringTo(document.getElementById(costRowId(s.group, s.line)), "center"), said: t.project.whyGo }
                : undefined
            }
          />
        ))}
        <BridgeRow label={x.end} amount={moneyText(lang, b.end)} kind="total" from={0} to={Number(b.end)} at={at} />
      </ol>
    </figure>
  );
}

/** A line of Hvorfor that is a fact, not a way to a row. */
const NOTE = "ending-note py-[4px] text-[13.5px] tabular-nums";

export function WhereWeEnd({ t, lang, row }: { t: DesktopUi; lang: Lang; row: ProjectRow }) {
  if (!row.plan) return null;
  const f = forecast(row.plan, row.costToDate, row.commitments);
  const b = bridge(row.plan, row.costToDate, row.commitments);
  const { top, count, unknown, complete } = overruns(row.plan);
  const more = count - top.length;
  const regulated = f.regulated === null ? null : f.regulated.startsWith("-") ? f.regulated.slice(1) : f.regulated;
  // The sheet's own cost to date beside e-conomic's, as the cost table says it, when the key figure is e-conomic's.
  const sheet = row.plan.costToDate;
  const economic = row.costToDate.state === "known" && row.costToDate.source === "economic" ? row.costToDate.amount : null;
  const differs = economic !== null && sheet !== null && economic !== sheet;
  // The unsigned changes the expected result's revenue leaves out (FIN-004).
  const unsigned = forecastUnsignedNote(t, lang, row.plan, f.result);
  // Where the bridge is drawn, it names the regulation, the edits, the lines past their budget (each leading to its row)
  // and the open commitments, with their amounts; Hvorfor then says only what it doesn't (the QC of 2026-12-20: Hvorfor
  // said the chart again in sentences). Without a bridge, Hvorfor says them all, as before.
  const drawn = b !== null;
  const none =
    count === 0 && unknown === 0 && complete && regulated === null && f.adjusted === null && f.committed === null && unsigned === null;
  const why =
    unsigned !== null ||
    f.unplaced !== null ||
    unknown > 0 ||
    none ||
    (!drawn && (regulated !== null || f.adjusted !== null || f.committed !== null || top.length > 0));
  return (
    <Panel className="ending mb-4" aria-labelledby="ending-title">
      <header className="ending-head flex items-center gap-2.5 px-5 pt-4">
        <h2 id="ending-title" className="m-0 font-semibold text-[15px] text-ink tracking-[-0.005em]">
          {t.project.endTitle}
        </h2>
        <span className={TAG}>{t.project.endForecast}</span>
      </header>
      {/* The page's loudest figures: "Hvor ender vi?" answers first. Down a little in a narrow window, so nine whole
          digits still fit their half; on a phone one above the other, as no half holds them (the QC of 2026-12-20). */}
      <dl className="ending-figures m-0 grid grid-cols-2 @max-[520px]/work:grid-cols-1 [&>.kpi+.kpi]:border-border [&>.kpi+.kpi]:border-l @max-[520px]/work:[&>.kpi+.kpi]:border-t @max-[520px]/work:[&>.kpi+.kpi]:border-l-0 [&_.kpi-value]:text-[clamp(30px,3.4vw,38px)] [&_.kpi-value]:leading-[1.1] [&_.kpi-value]:tracking-[-0.03em]">
        <Kpi
          t={t}
          lang={lang}
          label={t.project.endCost}
          figure={f.cost}
          notes={[
            // The rule that set it (the review of #47): the floor (what is spent to date, e-conomic's booked cost or the sheet's
            // own if that is more, plus every open commitment), e-conomic's booked cost, or the lines (with what is on order on
            // them, where there is some). Under a missing cost, Kpi shows its reason in place of these notes, so no rule is said
            // under a dash.
            f.setBy === "floor"
              ? t.project.endCostNoteFloor
              : f.setBy === "economic"
                ? t.project.endRaised
                : f.committed !== null
                  ? t.project.endCostNoteCommitted
                  : t.project.endCostNote,
            // e-conomic not read: the floor of what it has booked is unknown, so the cost may end higher.
            ...(row.costToDate.state === "missing" && row.costToDate.reason === "not-read" ? [t.project.endNotRead] : []),
          ]}
        />
        <Kpi
          t={t}
          lang={lang}
          label={t.project.endResult}
          overLabel={t.project.endLoss}
          figure={f.result}
          notes={[f.ratio === null ? t.project.contributionNoRatio : fill(t.project.endRatio, { ratio: ratioText(lang, f.ratio) })]}
        />
      </dl>
      <Verdict t={t} lang={lang} row={row} expected={f.result} />
      <Pace t={t} lang={lang} row={row} expectedCost={f.cost} />
      {b === null ? null : <DbBridge t={t} lang={lang} b={b} />}
      {/* Hvorfor: under a hairline, a quiet heading, then the regulation and the lines furthest past their budget, where
          the bridge doesn't draw them; nothing where it has nothing more to say. */}
      {why ? (
        <div className="ending-why border-border border-t px-5 pt-[14px]">
          <h3 className="m-0 mb-[6px] font-medium text-[13px] text-ink-2">{t.project.why}</h3>
          <ul className="m-0 list-none p-0">
            {!drawn && regulated !== null && f.regulated !== null ? (
              <li className={NOTE}>
                {fill(f.regulated.startsWith("-") ? t.project.regulatedDown : t.project.regulatedUp, {
                  amount: formatMoney(lang, regulated, "DKK"),
                })}
              </li>
            ) : null}
            {unsigned !== null ? <li className={cn(NOTE, "ending-unsigned")}>{unsigned}</li> : null}
            {/* Budget edits made in Omnie, which the expected cost uses: how far they move the budget from the sheet's own. */}
            {!drawn && f.adjusted !== null ? (
              <li className={cn(NOTE, "ending-edited")}>
                {f.adjusted === "0"
                  ? t.adjust.whySame
                  : fill(f.adjusted.startsWith("-") ? t.adjust.whyDown : t.adjust.whyUp, {
                      amount: formatMoney(lang, f.adjusted.replace(/^-/, ""), "DKK"),
                    })}
              </li>
            ) : null}
            {/* Open commitments recorded in Omnie (Disponeret), where they raise the expected cost: by how much. */}
            {!drawn && f.committed !== null ? (
              <li className={cn(NOTE, "ending-committed")}>
                {fill(t.project.whyCommitted, { amount: formatMoney(lang, f.committed, "DKK") })}
              </li>
            ) : null}
            {/* Of that, what is ordered on lines the sheet no longer has exactly once, added in full. */}
            {f.unplaced !== null ? (
              <li className={cn(NOTE, "ending-unplaced")}>
                {fill(t.project.whyUnplaced, { amount: formatMoney(lang, f.unplaced, "DKK") })}
              </li>
            ) : null}
            {(drawn ? [] : top).map((o) => {
              const name = o.number ? `${o.number} ${o.name}` : o.name;
              const over = formatMoney(lang, o.over, "DKK");
              return (
                <li key={costRowId(o.group, o.line)}>
                  {/* A line that leads to its row: underlined in a strong hairline under the pointer. */}
                  <button
                    type="button"
                    className="ending-line group/line inline-flex cursor-pointer items-center gap-2 border-0 bg-transparent px-0 py-[4px] text-left font-normal text-[13.5px] text-ink tabular-nums"
                    onClick={() => bringTo(document.getElementById(costRowId(o.group, o.line)), "center")}
                  >
                    <span className="inline-flex flex-none text-bad">
                      <Icon name="over" size={14} />
                    </span>
                    <span className="ending-text decoration-line-strong underline-offset-[3px] group-hover/line:underline">
                      {o.used === null
                        ? fill(t.project.whyLineNoRatio, { name, over })
                        : fill(t.project.whyLine, { name, over, used: ratioText(lang, o.used) })}
                    </span>
                    {/* Its name is what it says (WCAG 2.5.3), then where it leads, for a screen reader. */}
                    <span className="sr-only">. {t.project.whyGo}</span>
                  </button>
                </li>
              );
            })}
            {!drawn && more > 0 ? (
              <li className="ending-more pt-[4px] pl-[22px] text-[12.5px] text-ink-3">
                {more === 1 ? t.project.whyMoreOne : fill(t.project.whyMore, { count: more })}
              </li>
            ) : null}
            {unknown > 0 ? (
              <li className={NOTE}>
                <span className="inline-flex items-center gap-2 text-warn">
                  <Icon name="attention" size={14} />
                  {unknown === 1 ? t.finances.unreadableLine : fill(t.finances.unreadableLines, { count: unknown })}
                </span>
              </li>
            ) : null}
            {/* "None over" only where every line was read and can be. */}
            {none ? <li className="text-ink-3">{t.project.whyNone}</li> : null}
          </ul>
        </div>
      ) : null}
      <div className="ending-rule px-5 pt-3 pb-4 text-[12.5px] text-ink-3">
        {/* A fact about these figures stays in view; how the forecast is made waits behind its own disclosure. */}
        {differs ? (
          <p className="m-0 mb-[4px] max-w-[68ch]">
            {fill(t.finances.sheetVsEconomic, { sheet: formatMoney(lang, sheet, "DKK"), economic: formatMoney(lang, economic, "DKK") })}
          </p>
        ) : null}
        <details className={METHOD}>
          <summary>{t.project.howForecast}</summary>
          <p className={METHOD_TEXT}>{t.project.endRule}</p>
        </details>
      </div>
    </Panel>
  );
}

/** The page's sections, each by the id of its heading; only those on the page are offered. */
// In the page's own order (project.tsx), so the bar reads as the page does.
// In the page's order. Where a name covers two sections (Omnie's payment plan and the workbook's; who is on the job and
// the crew plan), it leads to the first of them that is there. Every money section is named, Fase after them, as it is
// on the page (the audit of 2026-12-20, Sales 10).
const SECTIONS = [
  [["project-budget-title"], "sectionBudget"],
  [["finances-title"], "sectionEconomy"],
  [["economic-costs"], "sectionEconomic"],
  [["project-payment-plan", "payments-title"], "sectionPayments"],
  [["project-stade"], "sectionStade"],
  [["project-subcontracts"], "sectionSubcontracts"],
  [["hours-title"], "sectionHours"],
  [["offer-title"], "sectionOffer"],
  [["commitments-title"], "sectionCommitments"],
  [["phase-title"], "sectionPhase"],
  [["fitters-title", "crew-on"], "sectionCrew"],
  [["sources-title"], "sectionSources"],
] as const;

export function SectionBar({ t, page }: { t: DesktopUi; page: RefObject<HTMLElement | null> }) {
  // Some sections arrive after the page does (Bemanding reads its plan), so the bar follows what is there. Not a layout
  // effect: the page's ref, on the element around the bar, is set only after the bar's own layout effects have run.
  const [present, setPresent] = useState<readonly string[]>([]);
  useEffect(() => {
    const root = page.current;
    if (!root) return;
    const look = () => {
      const now = SECTIONS.flatMap(([ids]) => ids.filter((id) => root.querySelector(`#${id}`) !== null).slice(0, 1));
      setPresent((was) => (was.length === now.length && was.every((id, i) => id === now[i]) ? was : now));
    };
    look();
    const watch = new MutationObserver(look);
    watch.observe(root, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [page]);
  if (present.length < 2) return null;
  return (
    // Stays at the top of the window while the page scrolls: quiet buttons on the ground, a hairline under them. The
    // headings they lead to stop below it.
    // On a phone it is one row that scrolls sideways, not three rows held over the page.
    <nav
      className="section-bar sticky top-0 z-[3] mb-4 flex flex-wrap gap-1 border-border border-b bg-background py-2 @max-[600px]/work:flex-nowrap @max-[600px]/work:overflow-x-auto @max-[600px]/work:[scrollbar-width:none]"
      aria-label={t.project.sections}
    >
      {SECTIONS.flatMap(([ids, key]) => {
        const id = ids.find((i) => present.includes(i));
        return id ? [[id, key] as const] : [];
      }).map(([id, key]) => (
        <Button
          key={id}
          type="button"
          variant="ghost"
          size="sm"
          className="section-link h-7 shrink-0 rounded-[7px] px-2.5 font-normal text-[13px] text-ink-2 hover:bg-hover hover:text-ink dark:hover:bg-hover"
          onClick={() => bringTo(document.getElementById(id), "start")}
        >
          {t.project[key]}
        </Button>
      ))}
    </nav>
  );
}
