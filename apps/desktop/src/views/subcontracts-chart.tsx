import { type Dec, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { ChartKey } from "../components/panel.tsx";
import { tint } from "../components/tile.tsx";
import { Icon } from "../icons.tsx";
import { headlineAmount } from "../lib/finances.ts";
import type { FirmRow } from "../lib/subcontracts.ts";
import { kroner } from "../lib/subcontracts-says.ts";
import { cn } from "../lib/utils.ts";

// Each firm's invoicing against its work done (module 8), on Underentreprenører and on a project's page: both as shares of
// the firm's contract, so firms of any size sit side by side. Work done is in the stade's earned ink, the firm's
// invoicing in the costs' grey, as subcontractors' invoices are everywhere; the amounts are said beside each bar, and in words for a screen reader. The firms' table is its
// table view.
//
// The filled part is what may be paid for the work (contract × stade × (1 − retention), as each invoice is judged), the
// share held back until handover open after it: its edge in the ink itself, 3:1 or more on the card (at 40 % it was
// 1.74:1, the QC of 2026-12-20); where invoices still to decide go beyond that, the row says by how much, as
// the page's "Ud over arbejdet" does (the audit of 2026-12-20 found the chart saying fine where the page said beyond).

const share = (part: Dec | null, whole: Dec) =>
  part === null || whole.isZero() ? 0 : Math.max(0, Math.min(100, Number(part.dividedBy(whole).times(100).toFixed(2))));
/** What may be paid for work worth `earned`: the share held back until handover taken off. */
const payableOf = (earned: Dec, retention: string) =>
  earned
    .times(parseDecimal("100").minus(parseDecimal(retention || "0")))
    .dividedBy(100)
    .toDecimalPlaces(2);
/** How far the firm's invoices still to decide go beyond the work, as the page's key figure counts it. */
const beyondOf = (r: FirmRow) =>
  r.figures.invoices.reduce((sum, f) => (f.state === "waiting" && f.beyond ? sum.plus(f.beyond) : sum), parseDecimal("0"));
const SWATCH = "inline-block size-[8px] shrink-0 rounded-[2px]";
/** A part drawn open: its colour (--part) on its edge, a breath of it inside. */
export const OPEN_PART =
  "shadow-[inset_0_0_0_1.5px_var(--part)] bg-[color-mix(in_srgb,var(--part)_12%,transparent)] forced-colors:border forced-colors:border-[CanvasText] forced-colors:bg-transparent forced-colors:shadow-none";

/** The mark for the work done, across a bar: in a chart's key, and on the bar itself. */
export const DONE_MARK = "h-[14px] w-[3px] rounded-full bg-series-earned forced-colors:bg-[CanvasText]";

/** One bar for a contract, its whole length the contract sum (or what is invoiced, where that is more): invoiced before,
 * open; invoiced now, filled; what of it is beyond the work, in the warning's colour; and a mark across it at what the work
 * done lets be paid. Two bars to compare became one with a mark on it (the audit of 2026-12-26). Drawing only: the row
 * says it in words. */
export function ContractBar({
  contract,
  before,
  now,
  beyond,
  done,
  className,
}: {
  contract: Dec;
  before: Dec;
  now: Dec;
  beyond: Dec;
  /** What may be paid of the work done. Null where nothing measures it: no mark. */
  done: Dec | null;
  className?: string;
}) {
  const invoiced = before.plus(now);
  const whole = [contract, invoiced, done ?? contract].reduce((a, b) => (b.gt(a) ? b : a));
  const parts = [
    ["before", before, cn("[--part:var(--series-cost)]", OPEN_PART)],
    ["now", now.minus(beyond), "bg-series-cost forced-colors:bg-[Highlight]"],
    ["beyond", beyond, "bg-warn forced-colors:bg-[Mark]"],
  ] as const;
  return (
    <span aria-hidden="true" className={cn("contract-bar relative block py-[4px]", className)}>
      <span className="flex h-[12px] gap-[2px] overflow-clip rounded-[4px] bg-track forced-colors:border forced-colors:border-[CanvasText]">
        {parts.map(([key, size, look]) =>
          size.gt(0) ? (
            <span key={key} data-part={key} className={cn("block h-full", look)} style={{ width: `${share(size, whole)}%` }} />
          ) : null,
        )}
      </span>
      {done ? (
        <span
          data-part="done"
          className="-translate-x-1/2 absolute inset-y-0 w-[3px] rounded-full bg-series-earned shadow-[0_0_0_2px_var(--surface)] forced-colors:bg-[CanvasText]"
          style={{ left: `${share(done, whole)}%` }}
        />
      ) : null}
    </span>
  );
}

/** The firms' bars. With `choose` (Underentreprenører, place 6), each firm is a button: pressed, the page shows that firm,
 * and the other firms' bars dim; pressed again, or Escape, every firm is back. */
export function FirmBars({
  t,
  lang,
  rows,
  className,
  chosen = null,
  choose,
  open,
  colours,
}: {
  t: DesktopUi;
  lang: Lang;
  rows: readonly FirmRow[];
  className?: string;
  /** The firm shown, by its record's ID. */
  chosen?: string | null;
  /** Shows a firm (null: every firm), from the button pressed. */
  choose?: (firm: string | null, from: HTMLElement) => void;
  /** On the page's tiles: a press opens the firm. One bar with the work's mark on it, as an invoice's above it, and beside
   * it only what is left of its contract. */
  open?: (firm: string) => void;
  /** Each project's colour, for the mark before its firm. */
  colours?: ReadonlyMap<string, number>;
}) {
  const u = t.subcontracts;
  const holds = rows.some((r) => r.figures.earned !== null && !parseDecimal(r.firm.body.retention || "0").isZero());
  return (
    <div className={cn("firm-bars", className)}>
      {/* The key, and what the bars' lengths are: each firm's own contract, so two firms' bars aren't kroner side by side. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-[18px] gap-y-1">
        <ChartKey
          keys={
            open
              ? [
                  ["h-[8px] w-[14px] rounded-[2px] bg-series-cost forced-colors:bg-[Highlight]", u.chart.invoiced],
                  [DONE_MARK, u.chart.payable],
                ]
              : [
                  ["h-[8px] w-[14px] bg-series-earned forced-colors:bg-[CanvasText]", holds ? u.chart.payable : u.chart.earned],
                  ...(holds
                    ? [[cn("h-[8px] w-[14px] rounded-[2px] [--part:var(--series-earned)]", OPEN_PART), u.chart.held] as const]
                    : []),
                  ["h-[8px] w-[14px] bg-series-cost forced-colors:bg-[Highlight]", u.chart.invoiced],
                ]
          }
        />
        <span className="firm-bars-scale text-note text-ink-3">{u.chart.scale}</span>
      </div>
      {/* Pressable, each firm's button carries its own breath (py-1.5), so the firms keep their spacing. */}
      <ul className={cn("m-0 mt-3 grid list-none p-0", choose || open ? "gap-0.5" : "gap-3.5")}>
        {rows.map((r) => {
          const earned = r.figures.earned;
          const payable = earned ? payableOf(earned, r.firm.body.retention) : null;
          const held = share(earned, r.figures.contract) - share(payable, r.figures.contract);
          // Held back of the work done, in kroner: not the Tilbageholdt of what is approved (the audit of 2026-12-21,
          // charts 5, where both were called held back).
          const heldBack = earned && payable && held > 0 ? earned.minus(payable) : null;
          const beyond = beyondOf(r);
          const turnedDown = r.figures.turnedDown;
          const label = fill(heldBack ? u.chart.labelHeld : u.chart.label, {
            firm: r.firm.body.name,
            earned: earned ? kroner(lang, earned) : u.chart.notMeasured,
            invoiced: kroner(lang, r.figures.invoiced),
            ...(heldBack ? { held: kroner(lang, heldBack) } : {}),
          });
          const id = r.firm.head.id;
          const on = chosen === id;
          const grid =
            "grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)_minmax(0,11rem)] items-center gap-x-4 text-body @max-[400px]/work:gap-x-3 @max-[700px]/work:grid-cols-[minmax(0,1fr)_minmax(0,9rem)]";
          const { left } = r.figures;
          const marks = (
            <>
              <span className="sr-only">{label}</span>
              {/* In a button the label above names it; the name is drawn only. */}
              <span
                aria-hidden={choose || open ? true : undefined}
                className={cn(
                  "min-w-0 font-medium text-ink @max-[700px]/work:col-start-1 @max-[700px]/work:row-start-1",
                  open ? "flex items-baseline whole-name hyphens-none break-words" : "truncate",
                )}
              >
                {colours ? (
                  <span
                    className="mr-2 inline-block size-[10px] shrink-0 rounded-full bg-[var(--tint,var(--ink-3))] forced-colors:border"
                    style={tint(colours.get(r.firm.head.project ?? ""))}
                  />
                ) : null}
                {r.firm.body.name}
              </span>
              {open ? (
                <ContractBar
                  contract={r.figures.contract}
                  before={parseDecimal("0")}
                  now={r.figures.invoiced}
                  beyond={beyond}
                  done={payable}
                  className="@max-[700px]/work:col-span-2 @max-[700px]/work:row-start-2"
                />
              ) : (
                <span
                  className={cn(
                    "grid gap-[2px] @max-[700px]/work:col-span-2 @max-[700px]/work:row-start-2",
                    chosen !== null && !on && "opacity-30",
                  )}
                  aria-hidden="true"
                >
                  <span className={"flex h-[8px] gap-[2px] rounded-[2px] bg-[var(--track)]"}>
                    <span
                      data-part="payable"
                      className={cn("block h-full bg-series-earned forced-colors:bg-[CanvasText]", held > 0 ? "" : "rounded-r-[4px]")}
                      style={{ width: `${share(payable, r.figures.contract)}%` }}
                    />
                    {held > 0 ? (
                      <span
                        data-part="held"
                        className={cn("block h-full rounded-r-[4px] [--part:var(--series-earned)]", OPEN_PART)}
                        style={{ width: `${held}%` }}
                      />
                    ) : null}
                  </span>
                  <span className={"block h-[8px] rounded-[2px] bg-[var(--track)]"}>
                    <span
                      className="block h-full rounded-r-[4px] bg-series-cost forced-colors:bg-[Highlight]"
                      style={{ width: `${share(r.figures.invoiced, r.figures.contract)}%` }}
                    />
                  </span>
                </span>
              )}
              {open ? (
                <span
                  className={cn(
                    "firm-left text-right font-semibold text-body tabular-nums @max-[700px]/work:col-start-2 @max-[700px]/work:row-start-1",
                    left.isNegative() ? "text-bad" : "text-ink",
                  )}
                >
                  {fill(left.isNegative() ? u.tiles.beyond : u.tiles.left, { amount: headlineAmount(lang, left.abs(), left) })}
                </span>
              ) : (
                <span className="firm-amounts grid text-right text-note text-ink-2 tabular-nums @max-[700px]/work:col-start-2 @max-[700px]/work:row-start-1">
                  <span aria-hidden="true" className="inline-flex items-center justify-end gap-1.5">
                    <span className={cn(SWATCH, "bg-series-earned forced-colors:bg-[CanvasText]")} />
                    {/* The filled part's own amount: it said the whole of the work beside a bar drawn at less (the audit of 2026-12-22). */}
                    {payable ? kroner(lang, payable) : u.chart.notMeasured}
                  </span>
                  {heldBack ? (
                    <span aria-hidden="true" className="firm-held inline-flex items-center justify-end gap-1.5">
                      <span className={cn(SWATCH, "rounded-[2px] [--part:var(--series-earned)]", OPEN_PART)} />
                      {kroner(lang, heldBack)}
                    </span>
                  ) : null}
                  <span aria-hidden="true" className="inline-flex items-center justify-end gap-1.5">
                    <span className={cn(SWATCH, "bg-series-cost forced-colors:bg-[Highlight]")} />
                    {kroner(lang, r.figures.invoiced)}
                  </span>
                </span>
              )}
              {/* Its invoices reach past the work, but that was decided: the rest was turned down, and waits for the firm's credit. */}
              {turnedDown.gt(0) ? (
                <span className="firm-turned-down col-span-2 col-start-2 text-note text-ink-2 @max-[700px]/work:col-span-2 @max-[700px]/work:col-start-1">
                  {fill(u.chart.turnedDown, { amount: kroner(lang, turnedDown) })}
                </span>
              ) : null}
              {/* On the tiles the invoice above says it, with its amount: here the bar shows it. */}
              {beyond.gt(0) && !open ? (
                <span className="firm-beyond col-span-2 col-start-2 inline-flex items-center gap-1 font-medium text-note text-warn @max-[700px]/work:col-span-2 @max-[700px]/work:col-start-1 @max-[700px]/work:row-start-3">
                  <Icon name="attention" size={13} />
                  {fill(u.chart.beyond, { amount: kroner(lang, beyond) })}
                </span>
              ) : null}
            </>
          );
          return open ? (
            <li key={id} title={label}>
              <button
                type="button"
                className={cn(
                  grid,
                  "firm-press -mx-2 w-[calc(100%+1rem)] cursor-pointer rounded-[12px] border-0 bg-transparent px-2 py-3 text-left hover:bg-hover",
                )}
                onClick={() => open(id)}
              >
                {marks}
              </button>
            </li>
          ) : choose ? (
            <li key={id} title={label}>
              <button
                type="button"
                aria-pressed={on}
                className={cn(
                  grid,
                  "firm-press -mx-2 w-[calc(100%+1rem)] cursor-pointer rounded-[8px] border-0 bg-transparent px-2 py-1.5 text-left hover:bg-hover",
                  on && "bg-hover shadow-[inset_3px_0_0_var(--accent)]",
                )}
                onClick={(e) => {
                  const pressed = e.currentTarget;
                  choose(on ? null : id, pressed);
                  // The keyboard stays on the firm pressed, so Escape puts every firm back: Safari, and the Mac app's
                  // webview, don't focus a button on a click.
                  pressed.focus({ preventScroll: true });
                }}
                onKeyDown={(e) => {
                  // Escape puts every firm back (the Same Marks Rule).
                  if (e.key === "Escape" && chosen !== null) {
                    e.preventDefault();
                    choose(null, e.currentTarget);
                  }
                }}
              >
                {marks}
              </button>
            </li>
          ) : (
            <li key={id} className={grid} title={label}>
              {marks}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
