import type { Dec } from "@omnie/finance";
import { type DesktopUi, fill, formatPercent, type Lang } from "@omnie/localization";
import { type CSSProperties, useId, useState } from "react";
import { Panel, PanelHead } from "../components/panel.tsx";
import { tint } from "../components/tile.tsx";
import { Icon } from "../icons.tsx";
import { type Accuracy, type Hit, type JobHit, type KindHit, lanes, reach } from "../lib/accuracy.ts";
import { headlineMoney } from "../lib/finances.ts";
import { cn } from "../lib/utils.ts";
import { kindName } from "./money-flow.tsx";

// Hvor godt ramte vi? (Nøgletal): a line per kind of cost, with what was calculated as the line down the middle. The bar goes
// from it to where the kind ended, red past it and green short of it, and each project is a dot in its colour where its own
// ended: filled once it is closed, a ring while it is going. Pressed, a kind lists its projects with their kroner.

/** "+9 %", "−4 %"; a decimal under ten, so a small miss isn't said as none. */
const off = (lang: Lang, ratio: Dec): string => {
  const said = formatPercent(lang, ratio.abs().toFixed(1), ratio.abs().lt(10) && !ratio.isInteger() ? 1 : 0);
  return `${ratio.isZero() ? "" : ratio.isNegative() ? "−" : "+"}${said}`;
};
const kroner = (lang: Lang, h: Hit): string => {
  const by = h.ended.minus(h.planned);
  return `${by.isZero() ? "" : by.isNegative() ? "−" : "+"}${headlineMoney(lang, by.abs())}`;
};
const colourOf = (h: Hit) => (h.ratio.isZero() ? "text-ink" : h.ratio.isNegative() ? "text-gain" : "text-bad");

export function AccuracyChart({
  t,
  lang,
  of,
  colours,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  of: Accuracy;
  colours: ReadonlyMap<string, number>;
  open: (key: string) => void;
}) {
  const c = t.keyFigures.accuracy;
  const [shown, setShown] = useState<string | null>(null);
  const far = reach(of.kinds);
  /** Where a percentage stands across the drawing, in percent of its width. */
  const at = (n: number) => ((Math.min(far, Math.max(-far, n)) + far) / (2 * far)) * 100;
  const going = of.kinds.some((k) => k.jobs.some((j) => !j.closed));
  const counted =
    of.basis === "closed"
      ? of.counted === 1
        ? c.closedOne
        : fill(c.closed, { count: of.counted })
      : of.counted === 1
        ? c.goingOne
        : fill(c.going, { count: of.counted });
  return (
    <div className="accuracy @container/hit">
      <p className="m-0 mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-note text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn("size-[9px] rounded-full", of.basis === "closed" ? "bg-ink-2" : "border-2 border-ink-2 bg-transparent")}
          />
          {counted}
        </span>
        {of.basis === "closed" && going ? (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-[9px] rounded-full border-2 border-ink-2" />
            {c.stillGoing}
          </span>
        ) : null}
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="h-[13px] w-[2px] rounded-full bg-ink-2" />
          {c.planned}
        </span>
      </p>
      <ul className="hits m-0 mt-2 list-none p-0">
        {of.kinds.map((k) => (
          <KindRow
            key={k.key}
            t={t}
            lang={lang}
            k={k}
            at={at}
            beyond={Math.abs(Number(k.ratio)) > far}
            colours={colours}
            shown={shown === k.key}
            press={() => setShown(shown === k.key ? null : k.key)}
            open={open}
          />
        ))}
      </ul>
      {of.total ? (
        <p className={cn(ROW, "hit-total m-0 border-border border-t py-2.5 font-semibold text-body")}>
          <span>{t.finances.total}</span>
          <span className="@max-[560px]/hit:hidden" />
          <Off lang={lang} h={of.total} />
        </p>
      ) : null}
      {of.outside.gt(0) || of.leftOut.length > 0 ? (
        <p className="m-0 mt-1 text-note text-ink-3">
          {[
            of.outside.gt(0) ? fill(c.outside, { amount: headlineMoney(lang, of.outside) }) : null,
            of.leftOut.length > 0 ? fill(c.leftOut, { list: of.leftOut.join(", ") }) : null,
          ]
            .filter((s) => s !== null)
            .join(" ")}
        </p>
      ) : null}
    </div>
  );
}

const ROW =
  "grid grid-cols-[minmax(120px,190px)_minmax(0,1fr)_132px] items-center gap-x-5 @max-[560px]/hit:grid-cols-[minmax(0,1fr)_auto] @max-[560px]/hit:gap-x-3";

/** Two marks nearer than this, in percent of the drawing's width, would cover one another. */
const NEAR = 4;

/** How far off, the percentage first, and its kroner. */
function Off({ lang, h }: { lang: Lang; h: Hit }) {
  return (
    <span className="flex items-baseline justify-end gap-2 whitespace-nowrap tabular-nums">
      <span className="text-note font-normal text-ink-3">{kroner(lang, h)}</span>
      <span className={cn("hit-off min-w-[56px] text-right font-semibold text-title", colourOf(h))}>{off(lang, h.ratio)}</span>
    </span>
  );
}

function KindRow({
  t,
  lang,
  k,
  at,
  beyond,
  colours,
  shown,
  press,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  k: KindHit;
  at: (n: number) => number;
  /** Further off than the drawing goes. */
  beyond: boolean;
  colours: ReadonlyMap<string, number>;
  shown: boolean;
  press: () => void;
  open: (key: string) => void;
}) {
  const id = useId();
  const zero = at(0);
  const end = at(Number(k.ratio));
  const places = k.jobs.map((j) => at(Number(j.ratio)));
  const lane = lanes(places, NEAR);
  const bar: CSSProperties = { left: `${Math.min(zero, end)}%`, width: `${Math.abs(end - zero)}%` };
  return (
    <li className="hit border-border border-t first:border-t-0">
      <button
        type="button"
        aria-expanded={shown}
        aria-controls={shown ? id : undefined}
        onClick={press}
        className={cn(
          ROW,
          "-mx-2.5 min-h-[52px] w-[calc(100%+20px)] cursor-pointer rounded-[12px] border-0 bg-transparent px-2.5 py-2 text-left font-normal text-ink hover:bg-hover",
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5 font-medium text-body leading-[1.3]">
          <Icon name="forward" size={12} className={cn("shrink-0 text-ink-3 transition-transform", shown && "rotate-90")} />
          <span className="min-w-0 hyphens-none">{kindName(t, k)}</span>
        </span>
        <span
          aria-hidden="true"
          className="hit-plot relative mx-[7px] block h-[30px] @max-[560px]/hit:order-last @max-[560px]/hit:col-span-2 @max-[560px]/hit:mt-1"
        >
          <span className="-translate-y-1/2 absolute inset-x-[-7px] top-1/2 h-px bg-border" />
          <span
            data-over={k.ratio.gt(0) || undefined}
            className={cn(
              "hit-bar -translate-y-1/2 absolute top-1/2 h-[10px] rounded-[3px] forced-colors:bg-[Highlight]",
              k.ratio.isNegative() ? "bg-gain" : "bg-bad",
            )}
            style={bar}
          />
          <span
            className="hit-zero -translate-x-1/2 absolute inset-y-0 w-[2px] rounded-full bg-ink-2 forced-colors:bg-[CanvasText]"
            style={{ left: `${zero}%` }}
          />
          {beyond ? (
            <span
              className="hit-beyond -translate-x-1/2 -translate-y-1/2 absolute top-1/2 h-[16px] w-[5px] rotate-[20deg] border-card border-x-2 bg-ink-3"
              style={{ left: `${(zero + 3 * end) / 4}%` }}
            />
          ) : null}
          {k.jobs.map((j, i) => (
            <span
              key={j.key}
              data-closed={j.closed || undefined}
              className={cn(
                "hit-dot -translate-x-1/2 -translate-y-1/2 absolute top-1/2 size-[12px] rounded-full border-[3px] shadow-[0_0_0_2px_var(--card)] forced-colors:border-[CanvasText]",
                j.closed ? "bg-[var(--tint)]" : "bg-card",
              )}
              style={{
                ...tint(colours.get(j.number)),
                borderColor: "var(--tint)",
                left: `${places[i]}%`,
                marginTop: `${(lane[i] ?? 0) * 8}px`,
              }}
            />
          ))}
        </span>
        <Off lang={lang} h={k} />
      </button>
      {shown ? (
        <ul id={id} className="hit-jobs m-0 list-none p-0 pb-2">
          {k.jobs.length === 0 ? (
            <li className="py-1.5 text-note text-ink-2">{t.keyFigures.accuracy.none}</li>
          ) : (
            k.jobs.map((j) => <JobRow key={j.key} t={t} lang={lang} j={j} colour={colours.get(j.number)} open={open} />)
          )}
        </ul>
      ) : null}
    </li>
  );
}

function JobRow({
  t,
  lang,
  j,
  colour,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  j: JobHit;
  colour: number | undefined;
  open: (key: string) => void;
}) {
  const c = t.keyFigures.accuracy;
  return (
    <li style={tint(colour)}>
      <button
        type="button"
        onClick={() => open(j.key)}
        className="-mx-2.5 flex min-h-[44px] w-[calc(100%+20px)] cursor-pointer items-center gap-2.5 rounded-[10px] border-0 bg-transparent px-2.5 py-1.5 text-left font-normal text-body text-ink hover:bg-hover"
      >
        <span
          aria-hidden="true"
          className={cn("size-[10px] shrink-0 rounded-full border-2", j.closed && "bg-[var(--tint)]")}
          style={{ borderColor: "var(--tint)" }}
        />
        <span className="min-w-0 flex-1">
          <span className="block hyphens-none leading-[1.3]">
            {j.name || j.number}
            {j.closed ? <span className="sr-only">, {c.isClosed}</span> : <span className="text-note text-ink-3"> · {c.isGoing}</span>}
          </span>
          <span className="block text-note text-ink-3 tabular-nums">
            {headlineMoney(lang, j.planned)} <span aria-hidden="true">→</span>
            <span className="sr-only">, {c.ended}</span> {headlineMoney(lang, j.ended)}
          </span>
        </span>
        <span className={cn("whitespace-nowrap font-semibold tabular-nums", colourOf(j))}>{off(lang, j.ratio)}</span>
      </button>
    </li>
  );
}

/** In its panel on Nøgletal's list. */
export function AccuracyPanel(props: Parameters<typeof AccuracyChart>[0]) {
  const c = props.t.keyFigures.accuracy;
  return (
    <Panel aria-labelledby="kf-accuracy" className="kf-accuracy px-5 pb-4">
      <PanelHead id="kf-accuracy" className="px-0" title={c.title} info={c.note} />
      <AccuracyChart {...props} />
    </Panel>
  );
}
