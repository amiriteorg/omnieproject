// A figure is either known or unknown for a stated reason. Omnie never shows a missing value as
// zero (plan §2.1, FIN-010, FIN-011), so anything that can be missing is a Figure.

export type UnknownReason =
  | "zero-revenue" // DG with no revenue
  | "negative-revenue" // DG with negative revenue; the policy is for finance to agree (plan §2.2)
  | "zero-estimate" // cost progress when the estimate at completion is zero
  | "negative-estimate" // cost progress when the estimate at completion is negative
  | "source-unavailable" // the accounting source could not be read (ADR-0002)
  | "source-mismatch" // the source answered with figures that don't fit the project (currency, link)
  | "not-provided" // an input nobody has entered yet
  | "incomplete"; // an aggregate where some members are unknown

export const UNKNOWN_REASONS: readonly UnknownReason[] = [
  "zero-revenue",
  "negative-revenue",
  "zero-estimate",
  "negative-estimate",
  "source-unavailable",
  "source-mismatch",
  "not-provided",
  "incomplete",
];

export type Figure<T> = { readonly known: true; readonly value: T } | { readonly known: false; readonly reason: UnknownReason };

export function known<T>(value: T): Figure<T> {
  return { known: true, value };
}

export function unknown<T = never>(reason: UnknownReason): Figure<T> {
  return { known: false, reason };
}

export function mapFigure<A, B>(figure: Figure<A>, fn: (value: A) => B): Figure<B> {
  return figure.known ? known(fn(figure.value)) : figure;
}

export function flatMapFigure<A, B>(figure: Figure<A>, fn: (value: A) => Figure<B>): Figure<B> {
  return figure.known ? fn(figure.value) : figure;
}

// Both known: apply fn. Otherwise the first unknown reason is kept.
export function combine<A, B, C>(a: Figure<A>, b: Figure<B>, fn: (a: A, b: B) => C): Figure<C> {
  if (!a.known) return a;
  if (!b.known) return b;
  return known(fn(a.value, b.value));
}
