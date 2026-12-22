import type { Calculation, CalculationFigures, Dec } from "@omnie/finance";
import { type DesktopUi, fill, formatPercent, type Lang } from "@omnie/localization";
import { amount } from "./calculation-editor.tsx";

// Where a quote's price goes, in one bar under it: its three largest costs, the rest of them as one, and what is earned, in
// the one green. Shares, so it is read at a glance; each part's exact amount is its tip, and the figures beside the price
// say the sums. Nothing without a price over its cost: a loss is said in words and red there, not drawn as a share.

const SHADES = ["var(--split-1)", "var(--split-2)", "var(--split-3)", "var(--split-4)"] as const;
/** Named one by one, before the rest are one. */
const NAMED = 3;

interface Part {
  readonly key: string;
  readonly name: string;
  readonly value: Dec;
  readonly share: number;
  readonly colour: string;
}

export function splitOf(t: DesktopUi, calc: Calculation, figures: CalculationFigures): readonly Part[] {
  if (!figures.price.known || !figures.margin.known) return [];
  const price = figures.price.value;
  const earned = figures.margin.value;
  if (!price.isPositive() || price.isZero() || earned.isNegative()) return [];
  const share = (v: Dec) => v.div(price).toNumber();
  const lines = calc.budgetLines
    .map((b, i) => ({ key: b.number, name: b.name.trim() || b.number, value: figures.budget[i]?.cost }))
    .filter((x): x is { key: string; name: string; value: Dec } => x.value?.isPositive() === true && !x.value.isZero())
    .sort((a, b) => b.value.comparedTo(a.value));
  // Four costs are named as they are: a "rest" of one would only hide its name.
  const named = lines.slice(0, lines.length === NAMED + 1 ? NAMED + 1 : NAMED);
  const rest = named.reduce((left, x) => left.minus(x.value), figures.cost);
  return [
    ...named.map((x, i) => ({ ...x, share: share(x.value), colour: SHADES[i] as string })),
    ...(rest.isPositive() && !rest.isZero()
      ? [{ key: "rest", name: t.calculation.split.rest, value: rest, share: share(rest), colour: SHADES[3] }]
      : []),
    ...(earned.isZero()
      ? []
      : [{ key: "earned", name: t.calculation.split.earned, value: earned, share: share(earned), colour: "var(--gain)" }]),
  ];
}

export function PriceSplit({ t, lang, calc, figures }: { t: DesktopUi; lang: Lang; calc: Calculation; figures: CalculationFigures }) {
  const parts = splitOf(t, calc, figures);
  if (parts.length < 2) return null;
  const said = (p: Part) => fill(t.calculation.split.part, { name: p.name, share: formatPercent(lang, (p.share * 100).toFixed(4), 0) });
  return (
    <figure className="price-split m-0 mt-4" aria-label={`${t.calculation.split.label}: ${parts.map(said).join(", ")}`} role="img">
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {parts.map((p) => (
          <span
            key={p.key}
            title={`${p.name}: ${amount(lang, p.value)}`}
            className="min-w-[2px] rounded-[2px] transition-[flex-grow] duration-200 motion-reduce:transition-none forced-colors:bg-[CanvasText]"
            style={{ flex: `${p.share} 1 0`, background: p.colour }}
          />
        ))}
      </div>
      <figcaption className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-ink-2" aria-hidden="true">
        {parts.map((p) => (
          <span
            key={p.key}
            className={
              p.key === "earned" ? "ml-auto inline-flex items-center gap-1.5 @max-[600px]/work:ml-0" : "inline-flex items-center gap-1.5"
            }
          >
            <span className="size-2 rounded-[2px]" style={{ background: p.colour }} />
            {p.name}
            <span className="text-ink-3 tabular-nums">{formatPercent(lang, (p.share * 100).toFixed(4), 0)}</span>
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
