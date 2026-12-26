import { parseDecimal } from "@omnie/finance";
import type { RateState } from "./plan-rates.ts";

// A payment plan drawn as one bar (views/rate-track.tsx): each part's share of it, and how much of it is invoiced.

/** How an instalment stands in the bar: as Betalingsplaner's Rater has it, and once e-conomic is read, invoiced, past its due
 * date and not paid. */
export type TrackState = RateState | "unpaid";

export interface RateSize {
  readonly key: string;
  /** An exact decimal string; null where it isn't known. */
  readonly amount: string | null;
  readonly state: TrackState;
}

/** The parts to draw, each with its size, for the drawing only, and what share of the plan is invoiced, in percent; null
 * where an amount isn't known, or the plan comes to nothing, so that no share is said that may be wrong. A deduction
 * (below 0) counts in the share, and has no width to draw. */
export function share(parts: readonly RateSize[]): {
  readonly drawn: readonly { readonly key: string; readonly state: TrackState; readonly size: number }[];
  readonly percent: string | null;
} {
  const zero = parseDecimal("0");
  let [all, invoiced] = [zero, zero];
  const drawn = [];
  for (const p of parts) {
    if (p.amount === null) continue;
    const amount = parseDecimal(p.amount);
    all = all.plus(amount);
    if (p.state === "invoiced" || p.state === "unpaid") invoiced = invoiced.plus(amount);
    if (amount.gt(zero)) drawn.push({ key: p.key, state: p.state, size: Number(p.amount) });
  }
  const known = parts.every((p) => p.amount !== null) && all.gt(zero);
  return { drawn, percent: known ? invoiced.div(all).times(100).toFixed(4) : null };
}
