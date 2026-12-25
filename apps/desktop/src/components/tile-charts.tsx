import { type FirstUi, formatPercent, type Lang } from "@omnie/localization";
import { arc } from "@/lib/pictures.ts";
import { gaugeTop } from "@/lib/tile-sums.ts";
import { cn } from "@/lib/utils.ts";

// The DG's gauge, and a budget over what was spent. Apart from tile.tsx, whose ring is on the first screen: these come with
// the pages that draw them.

/** Half of a gauge's line, on its own scale of 100: how far a round end reaches past where the line stops. */
const GAUGE_END = (11 / (2 * Math.PI * 42)) * 100;

/** The DG on half a ring: where it ends in the tile's colour, what is gone since it was sold beside it, and a mark across it
 * at what it was sold at, which is said in the middle. Every gauge has the same end (`gaugeTop`), written at its feet: a mark on a scale
 * nobody can read says nothing. */
export function Gauge({
  t,
  lang,
  now,
  sold,
  className,
}: {
  t: FirstUi;
  lang: Lang;
  now: number | null;
  sold: number | null;
  className?: string;
}) {
  const top = gaugeTop(now, sold);
  const at = (v: number) => Math.min(100, Math.max(0, (v / top) * 100));
  const upTo = (v: number) => `${Math.max(0.01, v - GAUGE_END)} 100`;
  const turn = (v: number) => `rotate(${(v / 100) * 180} 50 50)`;
  const [n, s] = [now === null ? 0 : at(now), sold === null ? 0 : at(sold)];
  const arc = { d: "M8 50 A42 42 0 0 1 92 50", fill: "none", strokeWidth: 11, strokeLinecap: "round" as const, pathLength: 100 };
  return (
    <span className={cn("gauge relative grid", className)}>
      <svg viewBox="0 0 100 57" aria-hidden="true" className="w-full">
        <path {...arc} className="picture-rest stroke-[var(--tint-soft)]" />
        {now !== null && s > n ? (
          <path {...arc} strokeDasharray={upTo(s)} className="stroke-[var(--gone)] forced-colors:stroke-[Highlight]" />
        ) : null}
        {n > 0 ? (
          <path {...arc} strokeDasharray={upTo(n)} className="tile-draw stroke-[var(--tint)] forced-colors:stroke-[CanvasText]" />
        ) : null}
        {sold !== null && s > 0 ? (
          <path
            d="M1.5 50H14.5"
            transform={turn(s)}
            className="gauge-sold fill-none stroke-[1.8] stroke-ink [stroke-linecap:round] forced-colors:stroke-[CanvasText]"
          />
        ) : null}
      </svg>
      {sold === null ? null : (
        <span className="gauge-was absolute inset-x-[20%] bottom-[24px] @max-[560px]/tiles:bottom-[4px] grid justify-items-center text-note text-ink-2 leading-[1.25] tabular-nums">
          <span>{t.tiles.budget}</span>
          <span className="font-semibold text-ink">{formatPercent(lang, String(sold), 1).replace(/^-/, "\u2212")}</span>
        </span>
      )}
      <span
        aria-hidden="true"
        className="gauge-scale flex @max-[560px]/tiles:hidden justify-between text-[11px] text-ink-3 leading-[16px] tabular-nums"
      >
        <span className="w-[16%] text-center">0</span>
        <span className="w-[16%] whitespace-nowrap text-center">{top}</span>
      </span>
    </span>
  );
}

/** What was meant over what it came to, each by its name and with its amount: past what was meant, the end of the second is red. */
export function TwoBars({ bars }: { bars: readonly { readonly name: string; readonly size: number; readonly amount: string }[] }) {
  const most = Math.max(1, ...bars.map((b) => b.size));
  const meant = bars[0]?.size ?? 0;
  return (
    <span className="two-bars grid gap-1.5">
      {bars.map((b, i) => (
        <span key={b.name} className="grid gap-0.5">
          <span className="flex justify-between gap-2 text-note text-ink-2 tabular-nums">
            {b.name}
            <span>{b.amount}</span>
          </span>
          <span
            aria-hidden="true"
            className="relative block h-[12px] overflow-clip rounded-[5px]"
            style={{ width: `${Math.max(3, (b.size / most) * 100)}%` }}
          >
            <span
              className={cn(
                "absolute inset-0 forced-colors:bg-[CanvasText]",
                i === 0 ? "bg-[color-mix(in_srgb,var(--tint)_38%,var(--surface))]" : "bg-[var(--tint)]",
              )}
            />
            {i > 0 && b.size > meant ? (
              <span
                className="absolute inset-y-0 right-0 min-w-[5px] bg-bad forced-colors:bg-[Highlight]"
                style={{ width: `${((b.size - meant) / b.size) * 100}%` }}
              />
            ) : null}
          </span>
        </span>
      ))}
    </span>
  );
}

/** What is invoiced, as a thinner ring inside a ring of the work done (components/tile.tsx `Ring`), from the same point and of the same
 * whole. */
export function InnerRing({ percent }: { percent: number }) {
  const [stroke, r] = [6.5, 33];
  // `arc` knows a ring that fills its box; this one is smaller, so its round ends are longer beside it.
  const a = arc(Math.min(100, percent), stroke * ((50 - stroke / 2) / r));
  const circle = { cx: 50, cy: 50, r, fill: "none", strokeWidth: stroke, pathLength: 100 };
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className="ring-inside absolute inset-0 size-full -rotate-90">
      <circle {...circle} className="stroke-[color-mix(in_srgb,var(--series-invoiced)_14%,transparent)]" />
      {a.length > 0 ? (
        <circle
          {...circle}
          strokeLinecap={a.round ? "round" : "butt"}
          strokeDasharray={`${a.length} 100`}
          strokeDashoffset={-a.start}
          className="stroke-series-invoiced forced-colors:stroke-[Highlight]"
        />
      ) : null}
    </svg>
  );
}
