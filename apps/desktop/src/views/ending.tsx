import { parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatMoney, formatMonth, formatPercent, formatPoints, type Lang } from "@omnie/localization";
import { type CSSProperties, Fragment, type RefObject, useState } from "react";
import { FromExcel, sheetLines } from "../components/from-excel.tsx";
import { Answer, H3 } from "../components/page.tsx";
import { AboutButton, AboutText, ChartKey, Panel, useAbout } from "../components/panel.tsx";
import { bringTo, SectionsBar } from "../components/section-bar.tsx";
import { Kpi, TAG } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { contribution, contributionRatio, originalBudget } from "../lib/contribution.ts";
import {
  type Bridge,
  type BridgeStep,
  bridge,
  costRowId,
  type Forecast,
  forecast,
  isClosed,
  overruns,
  wholeKroner,
} from "../lib/forecast.ts";
import type { ProjectRow } from "../lib/ipc.ts";
import { soldLead } from "../lib/kalkyle.ts";
import { FELL_POINTS } from "../lib/key-figures.ts";
import { pace } from "../lib/pace.ts";
import { decimal as decimalOf } from "../lib/portfolio-months.ts";
import { scaled } from "../lib/sort.ts";
import { type Standing, standing } from "../lib/standing.ts";
import { forecastUnsignedNote } from "../lib/unsigned.ts";
import { cn } from "../lib/utils.ts";
import { groupName } from "./finances.tsx";
import type { StadeWord } from "./project-stade.tsx";

// Hvor ender vi? under a project's key figures: the expected cost and contribution by one plain rule (lib/forecast.ts),
// said to be a forecast and how it is made, then Hvorfor: what the cost budget has been regulated by, the unsigned
// changes the revenue leaves out, and the lines furthest past their budget, each leading to its row among the costs.
// And the page's sections, in a bar that stays at the top while the page scrolls.

/** A ratio with the minus sign amounts have (U+2212), not a hyphen. */
const ratioText = (lang: Lang, ratio: string) => formatPercent(lang, ratio, 1).replace(/^-/, "−");

/** A money amount with the minus sign amounts have (U+2212), not a hyphen. */
const moneyText = (lang: Lang, amount: string) => formatMoney(lang, amount, "DKK").replace(/^-/, "−");

/** An amount in whole kroner ("−70.440 kr."), as the answer, the bridge and the verdict say it: a forecast isn't known to
 * the øre, and the figures under them have it. */
const kroner = (lang: Lang, amount: string) =>
  moneyText(lang, parseDecimal(amount).toDecimalPlaces(0).toFixed()).replace(/[,.]00(?=\D*$)/, "");

/** A step of the bridge: what raises the DB says so, as what lowers it does. */
const step = (lang: Lang, amount: string) => `${amount.startsWith("-") ? "" : "+"}${kroner(lang, amount)}`;

type TypeStep = Extract<BridgeStep, { kind: "type" }>;
const typeSteps = (b: Bridge | null): TypeStep[] => (b?.steps ?? []).filter((s): s is TypeStep => s.kind === "type");

/** The answer, and under it what moved it most. */
type Says = { readonly head: string; readonly most: string | null };

/** Hvor ender vi?'s answer, first (DESIGN.md, the Answer First Rule): where the DG ends against the original budget's,
 * and the cost type that moved it most; with a cost type taken hold of, what that type's lines come to. Null where the
 * expected contribution isn't known: the figures below say why. */
function endSays(t: DesktopUi, lang: Lang, row: ProjectRow, f: Forecast, b: Bridge | null, open: number | null): Says | null {
  const w = t.project.endSays;
  // A job closed in e-conomic has ended.
  const s = f.setBy === "closed" ? { ...w, under: w.underClosed, over: w.overClosed, same: w.sameClosed, db: w.dbClosed } : w;
  const plan = row.plan;
  if (!plan) return null;
  const name = (group: number) => {
    const g = plan.finances.groups[group];
    return g ? groupName(t, g) : "";
  };
  const held = typeSteps(b).find((x) => x.group === open);
  if (held) {
    const count = held.lines.length + (held.more?.count ?? 0);
    return {
      head: fill(count === 1 ? s.typeOne : s.type, { type: name(held.group), count, amount: kroner(lang, held.amount) }),
      most: null,
    };
  }
  if (f.result.state !== "known") return null;
  const db = contribution(plan);
  const was = db.state === "known" ? contributionRatio(db, originalBudget(plan).revenue) : null;
  let head: string;
  if (f.ratio !== null && was !== null) {
    const moved = parseDecimal(f.ratio).minus(parseDecimal(was)).toDecimalPlaces(1);
    const ratio = ratioText(lang, f.ratio);
    head = moved.isZero()
      ? fill(s.same, { ratio })
      : fill(moved.isNegative() ? s.under : s.over, { ratio, points: formatPoints(lang, moved.abs().toFixed(1)).replace(/^\+/, "") });
  } else head = fill(s.db, { db: kroner(lang, f.result.amount) });
  const most = typeSteps(b)[0];
  return { head, most: most ? fill(s.most, { type: name(most.group), amount: kroner(lang, most.amount) }) : null };
}

/** Units (10⁻¹² kr., lib/sort.ts) rounded to whole kroner, half away from zero: what is shown is what is judged, so a
 * difference under half a krone is "as the original", never "0 kr. under". */
const KRONE = 10n ** 12n;
function toKrone(units: bigint): bigint {
  const q = units / KRONE;
  const r = units % KRONE;
  const away = 2n * (r < 0n ? -r : r) >= KRONE ? (units < 0n ? -1n : 1n) : 0n;
  return (q + away) * KRONE;
}

/** Whether the expected DG is more than FELL_POINTS under the one it was sold at, the rule Nøgletal flags a project by;
 * where no DG can be worked out, that it is worse is enough. */
export function fellFar(row: ProjectRow, expected: ProjectRow["revenue"]): boolean {
  const revenue = originalBudget(row.plan).revenue;
  const now = contributionRatio(expected, revenue);
  const was = contributionRatio(contribution(row.plan), revenue);
  const [a, b, fell] = [now === null ? null : scaled(now), was === null ? null : scaled(was), scaled(String(FELL_POINTS))];
  return a === null || b === null || fell === null || a - b < -fell;
}

/** The original DB and DG the forecast is measured from (Budget PROJEKT), in a sentence; null where it isn't known. */
function originalSays(t: DesktopUi, lang: Lang, row: ProjectRow): string | null {
  const db = contribution(row.plan);
  if (db.state !== "known") return null;
  const dg = contributionRatio(db, originalBudget(row.plan).revenue);
  // A loss is said as one, as the key figure above says "Forventet tab": its amount without a sign.
  const loss = db.amount.startsWith("-");
  return fill(
    dg === null
      ? loss
        ? t.project.verdictOriginalLossNoRatio
        : t.project.verdictOriginalNoRatio
      : loss
        ? t.project.verdictOriginalLoss
        : t.project.verdictOriginal,
    { db: kroner(lang, db.amount.replace(/^-/, "")), ratio: dg === null ? "" : ratioText(lang, dg) },
  );
}

/** Against the original budget: how much better or worse the expected contribution is, said as a status (icon, word,
 * colour), then the original DB and DG it is measured from (Budget PROJEKT, lib/contribution.ts). Where the original
 * isn't known, nothing is said; where the expected isn't, only the original. Worse is red only where the DG fell more
 * than FELL_POINTS since it was sold, the rule Nøgletal flags a project by; a smaller fall is said in ink (the QC of
 * 2026-12-20: "706,00 kr. under" in red beside a green "På sporet"). Where no DG can be worked out, worse is red. */
function Verdict({
  t,
  lang,
  row,
  expected,
  pictured,
  ended,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  expected: ProjectRow["revenue"];
  /** Closed in e-conomic: it ended there. */
  ended: boolean;
  /** A picture stands over it: what it is measured from waits with how the forecast is made, and that it ends as budgeted,
   * which the answer says, isn't said again. */
  pictured: boolean;
}) {
  const db = contribution(row.plan);
  if (db.state !== "known") return null;
  const now = expected.state === "known" ? scaled(expected.amount) : null;
  const was = scaled(db.amount);
  const diff = now === null || was === null ? null : toKrone(now - was);
  if (pictured && diff === 0n) return null;
  const amount = diff === null ? "" : kroner(lang, decimalOf(diff < 0n ? -diff : diff));
  const p = t.project;
  const worse = fill(ended ? p.verdictWorseClosed : p.verdictWorse, { amount });
  return (
    // A status line, 14px/500: the words carry it, the colour (with its icon) only repeats them; under it, in Ink 3,
    // what it is measured from.
    <div className="ending-verdict px-5 pt-[2px] pb-[10px]">
      {diff === null ? null : diff < 0n && fellFar(row, expected) ? (
        <p className={cn(VERDICT, "worse text-bad")}>
          <Icon name="over" size={15} />
          {worse}
        </p>
      ) : diff > 0n ? (
        <p className={cn(VERDICT, "better text-good")}>
          <Icon name="onTrack" size={15} />
          {fill(ended ? p.verdictBetterClosed : p.verdictBetter, { amount })}
        </p>
      ) : diff < 0n ? (
        <p className={VERDICT}>{worse}</p>
      ) : (
        <p className={VERDICT}>{ended ? p.verdictSameClosed : p.verdictSame}</p>
      )}
      {pictured ? null : <p className="verdict-original m-0 text-note text-ink-3 tabular-nums">{originalSays(t, lang, row)}</p>}
    </div>
  );
}

const VERDICT = "verdict-line m-0 mb-[4px] flex items-center gap-2 font-medium text-body tabular-nums";
/** How a figure is worked out, behind one quiet disclosure (12.5px, its summary Ink 2), the text in Ink 3 at 68ch. */
const METHOD = "ending-method mt-[4px] text-note text-ink-3";
const METHOD_TEXT = "ending-method-text m-0 mt-[6px] max-w-[68ch]";

/** Invoicing against progress: what the project's stade says, where it has one, first; then the work done so far by cost
 * (lib/pace.ts) as a share of the job, against what is invoiced of the contract, and how far apart, as an estimate; then
 * how it is worked out, and why the two can differ. Nothing where neither is known. */
function Pace({
  t,
  lang,
  row,
  expectedCost,
  stade,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  expectedCost: ProjectRow["revenue"];
  stade: StadeWord;
}) {
  const p = pace(row.revenue, row.invoiced, row.costToDate, expectedCost);
  if (!p && (stade === null || typeof stade === "string")) return null;
  const kroner = (amount: string) => formatMoney(lang, amount, "DKK").replace(/[,.]00(?=\D*$)/, "");
  const measured = stade !== null && typeof stade !== "string";
  const byCost = p
    ? fill(p.state === "under" ? t.project.paceUnder : p.state === "ahead" ? t.project.paceAhead : t.project.paceEven, {
        amount: kroner(p.amount),
      })
    : null;
  const shares = p
    ? fill(t.project.paceShares, {
        invoiced: formatPercent(lang, p.invoicedPercent, 0),
        progress: formatPercent(lang, p.progressPercent, 0),
      })
    : null;
  return (
    <div className="ending-pace px-5 pb-[6px]">
      {/* The line is there from the first: what it says came after the page was drawn, and moved all under it. */}
      {stade === "reading" ? (
        <p aria-hidden="true" className="invisible m-0 mb-[2px] text-body">
          –
        </p>
      ) : stade === "none" ? (
        <p className="pace-no-stade m-0 mb-[2px] text-body text-ink-3">{t.project.stadeNone}</p>
      ) : stade ? (
        <p className="pace-stade m-0 mb-[2px] font-medium text-body tabular-nums">
          {fill(stade.state === "under" ? t.project.stadeUnder : stade.state === "over" ? t.project.stadeOver : t.project.stadeEven, {
            month: formatMonth(lang, stade.month),
            amount: kroner(stade.amount),
          })}
        </p>
      ) : null}
      {/* Where the stade has said it, the estimate by cost waits with how it is worked out: two answers to one question side
          by side were one too many (the look of 2026-12-22). */}
      {p ? (
        <>
          {measured ? null : <p className="pace-line m-0 mb-[4px] text-body tabular-nums">{byCost}</p>}
          <details className={METHOD}>
            <summary>{t.project.howWorked}</summary>
            {measured ? <p className={cn(METHOD_TEXT, "pace-line tabular-nums")}>{byCost}</p> : null}
            <p className={cn(METHOD_TEXT, "pace-shares tabular-nums")}>{shares}</p>
            <p className={METHOD_TEXT}>{t.project.paceHow}</p>
          </details>
        </>
      ) : null}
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
  bad = false,
  was,
  go,
  press,
  out,
}: {
  label: string;
  amount: string;
  kind: string;
  from: number;
  to: number;
  at: (v: number) => number;
  /** The DG fell far (`fellFar`): what lowered it is drawn in red. */
  bad?: boolean;
  /** Where the original DB ended: on the expected one's row, the part gone is outlined. */
  was?: number;
  /** A line's way to its row among the costs, and what it says to a screen reader. */
  go?: { readonly to: () => void; readonly said: string } | undefined;
  /** A cost type, taken hold of by pressing it: its lines open under it, drawn out of its bar. */
  press?: { readonly id: string; readonly open: boolean; readonly controls: string; readonly toggle: () => void } | undefined;
  /** A line of a cost type taken hold of: the type's bar (left and width, in percent) its own bar is drawn out of. */
  out?: { readonly left: number; readonly width: number } | undefined;
}) {
  const left = at(Math.min(from, to));
  const width = at(Math.max(from, to)) - left;
  const total = kind === "total";
  const up = !total && to > from;
  return (
    <li
      data-kind={kind}
      className={cn(
        "bridge-row col-span-3 grid grid-cols-subgrid items-center py-[3px] @max-[520px]/work:col-span-2",
        // A type's line comes in from its bar, fading in where it is; under reduced motion it is simply there.
        out && "transition-opacity duration-200 starting:opacity-0 motion-reduce:transition-none",
      )}
    >
      {/* The amount's sign says which way it moves the DB, in words as on the screen. A line past its budget leads to its
          row among the costs, as Hvorfor's lines did (the QC of 2026-12-20: Hvorfor said this chart again in sentences). */}
      {press ? (
        <button
          type="button"
          id={press.id}
          aria-expanded={press.open}
          aria-controls={press.controls}
          className="bridge-type group/type inline-flex min-w-0 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left font-normal text-body text-ink-2 hover:text-ink aria-expanded:font-medium aria-expanded:text-ink"
          onClick={press.toggle}
        >
          <span className="inline-flex flex-none text-ink-3 transition-transform duration-200 group-aria-expanded/type:rotate-180 motion-reduce:transition-none">
            <Icon name="down" size={13} />
          </span>
          <span className="bridge-label min-w-0 decoration-line-strong underline-offset-[3px] group-hover/type:underline">{label}</span>
        </button>
      ) : go ? (
        <button
          type="button"
          className={cn(
            "bridge-link group/line min-w-0 cursor-pointer border-0 bg-transparent p-0 text-left font-normal text-body text-ink-2 hover:text-ink",
            out && "pl-[19px]",
          )}
          onClick={go.to}
        >
          <span className="bridge-label decoration-line-strong underline-offset-[3px] group-hover/line:underline">{label}</span>
          <span className="sr-only">. {go.said}</span>
        </button>
      ) : (
        <span className={cn("bridge-label min-w-0", total ? "font-medium text-ink" : "text-ink-2", out && "pl-[19px] text-ink-3")}>
          {label}
        </span>
      )}
      {/* The track, the bar on it; under 520px on a row of its own, under the words. */}
      <span aria-hidden="true" className="bridge-track relative h-[20px] @max-[520px]/work:order-last @max-[520px]/work:col-span-2">
        {was !== undefined && was > to ? (
          <span
            className="bridge-gone absolute inset-y-0 rounded-[4px] border border-line-strong border-dashed"
            style={{ left: `${at(Math.max(to, 0))}%`, width: `${at(was) - at(Math.max(to, 0))}%` }}
          />
        ) : null}
        <span
          className={cn(
            "bridge-bar absolute inset-y-0 min-w-[2px] rounded-[4px]",
            total
              ? // DB is green wherever it is drawn, and red under nothing.
                cn(to < 0 ? "bg-bad" : "bg-gain", "forced-colors:bg-[CanvasText]")
              : up
                ? "bg-gain/45 forced-colors:border forced-colors:border-[CanvasText]"
                : cn(bad ? "bg-bad" : "bg-series-cost", "forced-colors:bg-[GrayText]"),
            // A type's line: lighter than its type, and drawn out of the type's bar into its own share of it (the Same
            // Marks Rule): from the type's left and width to its own, on the draw-in's curve.
            out &&
              "inset-y-[4px] opacity-70 transition-[left,width] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] starting:[left:var(--from-left)] starting:[width:var(--from-width)] motion-reduce:transition-none",
          )}
          style={
            {
              left: `${left}%`,
              width: `${width}%`,
              ...(out ? { "--from-left": `${out.left}%`, "--from-width": `${out.width}%` } : {}),
            } as CSSProperties
          }
        />
      </span>
      <span className={cn("bridge-amount text-right", total ? "font-medium text-ink" : "text-ink-2")}>{amount}</span>
    </li>
  );
}

/** From the DB the project was sold on to its budget's, where the sheet has a Budget SALG that differs: the first steps of the
 * bridge, in whole kroner that end where the bridge begins (`wholeKroner`). */
function leadOf(row: ProjectRow, start: string) {
  const lead = soldLead(row);
  if (!lead) return null;
  const whole = (v: ReturnType<typeof parseDecimal>) => v.toDecimalPlaces(0);
  const sold = whole(parseDecimal(lead.start));
  const agreed = whole(parseDecimal(lead.start).plus(parseDecimal(lead.changes)));
  const steps = [
    { kind: "changes", amount: agreed.minus(sold), from: Number(sold), to: Number(agreed) },
    { kind: "planned", amount: parseDecimal(start).minus(agreed), from: Number(agreed), to: Number(start) },
  ] as const;
  return {
    sold,
    steps: steps.filter((s) => !s.amount.isZero()).map((s) => ({ ...s, less: s.amount.isNegative(), amount: s.amount.toFixed() })),
  };
}

/** From the original budget's DB to the expected one, by the forecast's rule (lib/forecast.ts `bridge`): a bridge for
 * the eye, under the verdict (the audit of 2026-12-20, C11). Each step lowers it (solid, in the costs' slate) or raises
 * it (hollow), and says how much in words; nothing where nothing moves it, or where it wouldn't add up. */
function DbBridge({
  t,
  lang,
  b: exact,
  row,
  bad,
  ended,
  open,
  setOpen,
}: {
  t: DesktopUi;
  lang: Lang;
  b: Bridge;
  row: ProjectRow;
  /** The DG fell far: what lowered it is red. */
  bad: boolean;
  /** The job has ended: nothing is expected of it any more. */
  ended: boolean;
  /** The cost type taken hold of, by its group's index, or none. */
  open: number | null;
  setOpen: (group: number | null) => void;
}) {
  const x = t.project.bridge;
  const about = useAbout();
  // Shown in whole kroner that still add up; the figures under it have the øre.
  const b = wholeKroner(exact);
  const start = Number(b.start);
  // Running totals for the drawing only; every amount is said exactly, from the strings.
  let now = start;
  const steps = b.steps.map((s) => {
    const from = now;
    now += Number(s.amount);
    return { s, from, to: now };
  });
  // What it was sold on first, where the budget isn't that.
  const lead = leadOf(row, b.start);
  const all = [0, start, Number(b.end), ...steps.map((m) => m.to), ...(lead ? [Number(lead.sold), ...lead.steps.map((m) => m.to)] : [])];
  const lo = Math.min(...all);
  const span = Math.max(...all) - lo || 1;
  const at = (v: number) => ((v - lo) / span) * 100;
  const typeName = (group: number) => {
    const g = row.plan?.finances.groups[group];
    return g ? groupName(t, g) : "";
  };
  const label = (s: BridgeStep): string => (s.kind === "type" ? fill(x.line, { name: typeName(s.group) }) : x[s.kind]);
  const lineName = (l: { readonly number: string | null; readonly name: string }) => (l.number ? `${l.number} ${l.name}` : l.name);
  return (
    // Escape puts a type's lines back, and the focus on the type (the Same Marks Rule).
    <figure
      className="ending-bridge m-0 px-5 pt-2 pb-[10px]"
      aria-labelledby="ending-bridge-title"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || open === null) return;
        e.preventDefault();
        const was = open;
        setOpen(null);
        document.getElementById(`ending-type-${was}`)?.focus();
      }}
    >
      <div className="flex items-center gap-1">
        <h3 id="ending-bridge-title" className={H3}>
          {ended ? (lead ? x.titleSoldClosed : x.titleClosed) : lead ? x.titleSold : x.title}
        </h3>
        <AboutButton about={about} of="ending-bridge-title" />
        {sheetLines(row) ? <FromExcel word={t.kalkyle.excel} className="ml-auto" /> : null}
      </div>
      <AboutText about={about} className="mt-[2px] mb-[8px] text-note">
        <p>{x.note}</p>
        {lead ? <p>{x.noteSold}</p> : null}
      </AboutText>
      {/* One grid for every row (each a subgrid of it), so every track is as wide and the bars line up. */}
      <ol className="m-0 grid list-none grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] gap-x-3 p-0 text-body tabular-nums @max-[520px]/work:grid-cols-[minmax(0,1fr)_auto] @max-[520px]/work:gap-y-1">
        {lead ? (
          <>
            <BridgeRow label={x.sold} amount={kroner(lang, lead.sold.toFixed())} kind="total" from={0} to={Number(lead.sold)} at={at} />
            {lead.steps.map((s) => (
              <BridgeRow
                key={s.kind}
                label={s.kind === "changes" ? x.changes : s.less ? x.plannedMore : x.plannedLess}
                amount={step(lang, s.amount)}
                kind={s.kind}
                from={s.from}
                to={s.to}
                at={at}
              />
            ))}
          </>
        ) : null}
        <BridgeRow label={x.start} amount={kroner(lang, b.start)} kind="total" from={0} to={start} at={at} />
        {steps.map(({ s, from, to }) => {
          if (s.kind !== "type") {
            return (
              <BridgeRow key={s.kind} label={label(s)} amount={step(lang, s.amount)} kind={s.kind} from={from} to={to} at={at} bad={bad} />
            );
          }
          const held = open === s.group;
          const controls = `ending-type-lines-${s.group}`;
          const typeRow = (
            <BridgeRow
              label={label(s)}
              amount={kroner(lang, s.amount)}
              kind="type"
              from={from}
              to={to}
              at={at}
              bad={bad}
              press={{ id: `ending-type-${s.group}`, open: held, controls, toggle: () => setOpen(held ? null : s.group) }}
            />
          );
          // One Fragment per type, open or not, so its button stays the same element and keeps the focus as it opens.
          if (!held) return <Fragment key={`type-${s.group}`}>{typeRow}</Fragment>;
          // Its lines, each its share of the type's bar, drawn out of it; then the rest as one.
          const bar = { left: at(Math.min(from, to)), width: at(Math.max(from, to)) - at(Math.min(from, to)) };
          let at0 = from;
          const parts = [
            ...s.lines.map((l) => ({ key: costRowId(l.group, l.line), l, amount: l.amount })),
            ...(s.more ? [{ key: "more", l: null, amount: s.more.amount }] : []),
          ].map((p) => {
            const start = at0;
            at0 += Number(p.amount);
            return { ...p, from: start, to: at0 };
          });
          return (
            <Fragment key={`type-${s.group}`}>
              {typeRow}
              <li className="bridge-lines col-span-3 grid grid-cols-subgrid @max-[520px]/work:col-span-2">
                <ol
                  id={controls}
                  aria-label={typeName(s.group)}
                  className="m-0 col-span-3 grid list-none grid-cols-subgrid p-0 @max-[520px]/work:col-span-2"
                >
                  {parts.map((p) => (
                    <BridgeRow
                      key={p.key}
                      label={
                        p.l
                          ? fill(x.line, { name: lineName(p.l) })
                          : s.more?.count === 1
                            ? x.linesOne
                            : fill(x.lines, { count: s.more?.count ?? 0 })
                      }
                      amount={kroner(lang, p.amount)}
                      bad={bad}
                      kind={p.l ? "line" : "lines"}
                      from={p.from}
                      to={p.to}
                      at={at}
                      out={bar}
                      go={
                        p.l
                          ? (() => {
                              const { group, line } = p.l;
                              return {
                                to: () => bringTo(document.getElementById(costRowId(group, line)), "center"),
                                said: t.project.whyGo,
                              };
                            })()
                          : undefined
                      }
                    />
                  ))}
                </ol>
              </li>
            </Fragment>
          );
        })}
        <BridgeRow
          label={ended ? x.endClosed : x.end}
          amount={kroner(lang, b.end)}
          kind="total"
          from={0}
          to={Number(b.end)}
          at={at}
          was={start}
        />
      </ol>
    </figure>
  );
}

/** How far the job is, where nothing moves its DB: what it is sold for as one bar (spent, still to spend, what is left),
 * and what is invoiced under it on the same scale, each with its amount. A project on its budget had no picture at all
 * (the owner's recording of 2026-12-22). The words carry it; the bars are hidden from a screen reader. */
function HowFar({ t, lang, s, ended }: { t: DesktopUi; lang: Lang; s: Standing; ended: boolean }) {
  const x = t.project.standing;
  const part = "h-full min-w-[2px] first:rounded-l-[4px] last:rounded-r-[4px]";
  const row = "col-span-3 grid grid-cols-subgrid items-center py-[3px] @max-[520px]/work:col-span-2";
  const track = "flex h-[20px] gap-[2px] @max-[520px]/work:order-last @max-[520px]/work:col-span-2";
  return (
    <figure className="ending-standing m-0 px-5 pt-2 pb-[10px]" aria-labelledby="ending-standing-title">
      <h3 id="ending-standing-title" className={cn(H3, "mb-[6px]")}>
        {x.title}
      </h3>
      <ol className="m-0 grid list-none grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] gap-x-3 p-0 text-body tabular-nums @max-[520px]/work:grid-cols-[minmax(0,1fr)_auto] @max-[520px]/work:gap-y-1">
        <li className={row}>
          <span className="font-medium text-ink">{x.sold}</span>
          <span aria-hidden="true" className={cn("standing-sold", track)}>
            {s.share.spent > 0 ? (
              <span className={cn(part, "bg-series-cost forced-colors:bg-[GrayText]")} style={{ width: `${s.share.spent}%` }} />
            ) : null}
            {s.share.toSpend > 0 ? (
              <span
                className={cn(part, "border border-series-cost bg-series-cost/20 forced-colors:border-[CanvasText]")}
                style={{ width: `${s.share.toSpend}%` }}
              />
            ) : null}
            {s.share.left > 0 ? (
              <span className={cn(part, "bg-gain forced-colors:bg-[CanvasText]")} style={{ width: `${s.share.left}%` }} />
            ) : null}
          </span>
          <span className="text-right font-medium text-ink">{kroner(lang, s.sold)}</span>
        </li>
        <li className={row}>
          <span className="text-ink-2">{x.invoiced}</span>
          <span aria-hidden="true" className={cn("standing-invoiced relative", track)}>
            {/* What is still to invoice, outlined up to what is sold. */}
            <span
              className="absolute inset-y-0 left-0 rounded-[4px] border border-line-strong border-dashed"
              style={{ width: `${s.share.sold}%` }}
            />
            {s.share.invoiced > 0 ? (
              <span
                className={cn(part, "relative rounded-[4px] bg-series-invoiced forced-colors:bg-[Highlight]")}
                style={{ width: `${s.share.invoiced}%` }}
              />
            ) : null}
          </span>
          <span className="text-right text-ink-2">{kroner(lang, s.invoiced)}</span>
        </li>
      </ol>
      <ChartKey
        className="mt-[8px] tabular-nums"
        keys={[
          ["size-[10px] bg-series-cost", `${x.spent} ${kroner(lang, s.spent)}`],
          // A job that has ended has nothing left to spend.
          ...(ended
            ? []
            : [["size-[10px] border border-series-cost bg-series-cost/20", `${x.toSpend} ${kroner(lang, s.toSpend)}`] as const]),
          ["size-[10px] bg-gain", `${x.left} ${kroner(lang, s.left)}`],
        ]}
      />
    </figure>
  );
}

/** A line of Hvorfor that is a fact, not a way to a row. */
const NOTE = "ending-note py-[4px] text-body tabular-nums";

/** How far the job is, where nothing moves its DB: drawn under the answer in the bridge's place. Null where there is a bridge. */
export function farOf(row: ProjectRow): Standing | null {
  if (!row.plan || bridge(row.plan, row.costToDate, row.commitments, undefined, isClosed(row)) !== null) return null;
  return standing(row.revenue, row.invoiced, row.costToDate, forecast(row.plan, row.costToDate, row.commitments, isClosed(row)).cost);
}

export function WhereWeEnd({
  t,
  lang,
  row,
  stade = null,
  quiet = false,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  /** On the project's Resultat tab: the answer and its picture, and what they are made of one press away. */
  quiet?: boolean;
  /** What the project's stade says of its invoicing, where it has one: said first (the audit of 2026-12-21, money 8). */
  stade?: StadeWord;
}) {
  // The cost type taken hold of in the bridge, by its group's index; another project starts with none.
  const [open, setOpen] = useState<number | null>(null);
  const [of, setOf] = useState(row.key);
  if (of !== row.key) {
    setOf(row.key);
    setOpen(null);
  }
  if (!row.plan) return null;
  const f = forecast(row.plan, row.costToDate, row.commitments, isClosed(row));
  const b = bridge(row.plan, row.costToDate, row.commitments, undefined, isClosed(row));
  const ended = f.setBy === "closed";
  const says = endSays(t, lang, row, f, b === null ? null : wholeKroner(b), open);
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
  // Where nothing moves the DB, how far the job is is drawn in its place, and says what the answer hasn't.
  const far = farOf(row);
  const pictured = drawn || far !== null;
  const original = pictured ? originalSays(t, lang, row) : null;
  const none =
    count === 0 && unknown === 0 && complete && regulated === null && f.adjusted === null && f.committed === null && unsigned === null;
  const why =
    unsigned !== null ||
    f.unplaced !== null ||
    unknown > 0 ||
    // "No line over its budget" is said by the cost table right under this: once is enough.
    (none && far === null) ||
    (!drawn && (regulated !== null || f.adjusted !== null || f.committed !== null || top.length > 0));
  // Its heading only over something that says why: what the figure leaves out needs none (046 had "Hvorfor" over nothing).
  const reasons = !drawn && (regulated !== null || f.adjusted !== null || f.committed !== null || top.length > 0 || (none && far === null));
  // Never what may make the forecast wrong: e-conomic not read is said where it is seen.
  const notRead = row.costToDate.state === "missing" && row.costToDate.reason === "not-read";
  const tucked = quiet && pictured && says !== null && f.result.state === "known" && !notRead;
  const figures = (
    <>
      {/* The two amounts behind it, on the same four columns as the key figures under them, and no louder: the sentence
          above is the answer (the owner, 2026-12-22: "my eyes dont know where to go"). */}
      <dl className="ending-figures m-0 mb-4 grid grid-cols-4 gap-x-8 gap-y-5 px-5 pt-3 @max-[900px]/work:grid-cols-2 @max-[480px]/work:gap-x-4">
        <Kpi
          t={t}
          lang={lang}
          label={ended ? t.project.closedCost : t.project.endCost}
          figure={f.cost}
          notes={[
            // The rule that set it (the review of #47): the floor (what is spent to date, e-conomic's booked cost or the sheet's
            // own if that is more, plus every open commitment), e-conomic's booked cost, or the lines (with what is on order on
            // them, where there is some). Under a missing cost, Kpi shows its reason in place of these notes, so no rule is said
            // under a dash.
            // The plain rule is said under Sådan laves prognosen: here only what departs from it.
            ...(f.setBy === "floor"
              ? [t.project.endCostNoteFloor]
              : f.setBy === "economic"
                ? [t.project.endRaised]
                : f.committed !== null
                  ? [t.project.endCostNoteCommitted]
                  : []),
            // e-conomic not read: the floor of what it has booked is unknown, so the cost may end higher.
            ...(row.costToDate.state === "missing" && row.costToDate.reason === "not-read" ? [t.project.endNotRead] : []),
          ]}
        />
        <Kpi
          t={t}
          lang={lang}
          label={ended ? t.project.closedResult : t.project.endResult}
          overLabel={ended ? t.project.closedLoss : t.project.endLoss}
          figure={f.result}
          notes={[f.ratio === null ? t.project.contributionNoRatio : fill(t.project.endRatio, { ratio: ratioText(lang, f.ratio) })]}
        />
      </dl>
      <Pace t={t} lang={lang} row={row} expectedCost={f.cost} stade={stade} />
    </>
  );
  return (
    <Panel className="ending mb-4 pb-4" aria-labelledby="ending-title">
      <header className="ending-head flex items-center gap-2.5 px-5 pt-4">
        <h2 id="ending-title" className="m-0 scroll-mt-[64px] font-semibold text-title text-ink tracking-[-0.005em]">
          {t.project.endTitle}
        </h2>
        <span className={TAG}>{ended ? t.status.closed : t.project.endForecast}</span>
      </header>
      {/* The answer, first: said again to a screen reader as it changes, when a cost type is taken hold of. */}
      {says === null ? null : (
        <Answer live flush className="ending-says px-5 pt-2 pb-2">
          {says.head}
          {says.most === null ? null : (
            <>
              <span className="sr-only">. </span>
              <span className="mt-0.5 block font-normal text-body text-ink-2 leading-[1.5] tracking-normal">{says.most}</span>
            </>
          )}
        </Answer>
      )}
      {/* The picture right under the answer: what moved it, before any other figure (the audit of 2026-12-22), and what it
          comes to under it. */}
      {b === null ? null : (
        <DbBridge t={t} lang={lang} b={b} row={row} bad={fellFar(row, f.result)} ended={ended} open={open} setOpen={setOpen} />
      )}
      {far === null ? null : <HowFar t={t} lang={lang} s={far} ended={ended} />}
      {tucked ? null : (
        <>
          <Verdict t={t} lang={lang} row={row} expected={f.result} pictured={pictured} ended={ended} />
          {figures}
        </>
      )}
      {/* Hvorfor: under a hairline, a quiet heading, then the regulation and the lines furthest past their budget, where
          the bridge doesn't draw them; nothing where it has nothing more to say. */}
      {why ? (
        <div className="ending-why border-border border-t px-5 pt-[14px]">
          {/* With the bridge drawn, what is left here is what the figure leaves out. */}
          {reasons ? <h3 className={cn(H3, "mb-[6px]")}>{t.project.why}</h3> : null}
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
                    className="ending-line group/line inline-flex cursor-pointer items-center gap-2 border-0 bg-transparent px-0 py-[4px] text-left font-normal text-body text-ink tabular-nums"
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
              <li className="ending-more pt-[4px] pl-[22px] text-note text-ink-3">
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
            {none && far === null ? <li className="text-ink-3">{t.project.whyNone}</li> : null}
          </ul>
        </div>
      ) : null}
      <div className={cn("ending-rule px-5 pb-4 text-note text-ink-3", why && "pt-3")}>
        {/* How the forecast is made, and the two costs to date it had to choose between (the cost table says them too). */}
        <details className={METHOD}>
          <summary>{tucked ? t.project.endBehind : ended ? t.project.howWorked : t.project.howForecast}</summary>
          {tucked ? <div className="-mx-5 text-ink">{figures}</div> : null}
          {original === null ? null : <p className={cn(METHOD_TEXT, "verdict-original tabular-nums")}>{original}</p>}
          {differs ? (
            <p className={METHOD_TEXT}>
              {fill(t.finances.sheetVsEconomic, { sheet: formatMoney(lang, sheet, "DKK"), economic: formatMoney(lang, economic, "DKK") })}
            </p>
          ) : null}
          <p className={METHOD_TEXT}>{ended ? t.project.closedRule : t.project.endRule}</p>
        </details>
      </div>
    </Panel>
  );
}

/** The page's sections, each by the id of its heading; only those on the page are offered. */
// In the page's own order (project.tsx), so the bar reads as the page does.
// In the page's order. Where a name covers two sections (Omnie's payment plan and the workbook's), it leads to the first
// of them that is there. Every money section is named, Fase after them, as it is on the page (the audit of 2026-12-20,
// Sales 10); and every section the page has, by the name its heading has (the audit of 2026-12-21, shell 9). Two
// sections side by side are named left first (the owner's decision 15 of 2026-12-21): Tilbud before Timer and
// Disponeret, Bemanding beside Fase before Montører and Datakilder.
const SECTIONS = [
  [["ending-title"], "sectionEnding"],
  [["finances-title"], "sectionEconomy"],
  [["months-title"], "sectionMonths"],
  [["figures-title"], "sectionFigures"],
  [["project-budget-title"], "sectionBudget"],
  [["to-sign"], "sectionToSign"],
  [["economic-costs"], "sectionEconomic"],
  [["project-payment-plan", "payments-title"], "sectionPayments"],
  [["project-stade"], "sectionStade"],
  [["project-subcontracts"], "sectionSubcontracts"],
  [["offer-title"], "sectionOffer"],
  [["hours-title"], "sectionHours"],
  [["commitments-title"], "sectionCommitments"],
  [["phase-title"], "sectionPhase"],
  [["crew-on"], "sectionCrew"],
  [["fitters-title"], "sectionFitters"],
  [["sources-title"], "sectionSources"],
] as const;

export function SectionBar({ t, page }: { t: DesktopUi; page: RefObject<HTMLElement | null> }) {
  return <SectionsBar label={t.project.sections} page={page} sections={SECTIONS.map(([ids, key]) => ({ ids, name: t.project[key] }))} />;
}
