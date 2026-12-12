import { type Catalogue, catalogue, type Lang } from "@omnie/localization";
import { useI18n } from "../lib/i18n.tsx";

// How figures are shown: exact on hover, rounded in place, and an unknown figure as a dash with its reason,
// never as zero (FIN-011).

export interface MoneyJ {
  readonly amount: string;
  readonly currency: string;
  readonly vat: string;
}
export type UnknownReason = keyof Catalogue["unknown"];
export type Fig<T> = { readonly known: true; readonly value: T } | { readonly known: false; readonly reason: UnknownReason };

export function reasonText(lang: Lang, reason: UnknownReason): string {
  return catalogue(lang).unknown[reason];
}

export function Unknown({ reason }: { reason: UnknownReason }) {
  const { lang } = useI18n();
  const text = reasonText(lang, reason);
  return (
    <span className="cursor-help text-muted underline decoration-dotted underline-offset-4" title={text}>
      <span aria-hidden>—</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}

export function Money({
  m,
  digits = 0,
  signed = false,
  tone,
}: {
  m: MoneyJ;
  digits?: number;
  signed?: boolean;
  tone?: "up-good" | "up-bad";
}) {
  const { f } = useI18n();
  const text = signed ? f.signed(m.amount, digits) : f.amount(m.amount, digits);
  // What counts is what is shown: an amount that rounds to 0 is neither good nor bad.
  const zero = !/[1-9]/.test(text);
  const negative = m.amount.startsWith("-") && !zero;
  // A variance is coloured by whether it is good or bad, and always carries its sign as well.
  const good = tone === "up-good" ? !negative : negative;
  const cls = !tone || zero ? "" : good ? "text-pos" : "text-neg";
  return (
    <span className={`num ${cls}`} title={f.money(m.amount, m.currency)}>
      {text}
    </span>
  );
}

export function MoneyFig({
  f: fig,
  digits,
  signed,
  tone,
}: {
  f: Fig<MoneyJ>;
  digits?: number;
  signed?: boolean;
  tone?: "up-good" | "up-bad";
}) {
  return fig.known ? (
    <Money m={fig.value} {...(digits !== undefined ? { digits } : {})} {...(signed ? { signed } : {})} {...(tone ? { tone } : {})} />
  ) : (
    <Unknown reason={fig.reason} />
  );
}

export function Compact({ m }: { m: MoneyJ }) {
  const { f } = useI18n();
  return (
    <span className="num" title={f.money(m.amount, m.currency)}>
      {f.compact(m.amount, m.currency)}
    </span>
  );
}

export function CompactFig({ f: fig }: { f: Fig<MoneyJ> }) {
  return fig.known ? <Compact m={fig.value} /> : <Unknown reason={fig.reason} />;
}

export function Pct({ f: fig, digits = 1 }: { f: Fig<string>; digits?: number }) {
  const { f } = useI18n();
  return fig.known ? (
    <span className="num" title={`${fig.value} %`}>
      {f.percent(fig.value, digits)}
    </span>
  ) : (
    <Unknown reason={fig.reason} />
  );
}

export function Points({ f: fig, digits = 1 }: { f: Fig<string>; digits?: number }) {
  const { f } = useI18n();
  if (!fig.known) return <Unknown reason={fig.reason} />;
  const text = f.points(fig.value, digits);
  const zero = !/[1-9]/.test(text.replace(/[^\d]/g, ""));
  const negative = fig.value.startsWith("-");
  return (
    <span className={`num ${zero ? "" : negative ? "text-neg" : "text-pos"}`} title={fig.value}>
      {zero ? f.points("0", digits) : text}
    </span>
  );
}
