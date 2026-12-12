import type { Figure } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Invoicing against progress, on a project's page under Hvor ender vi?: how much of the contract the work done so far
// has earned, against what is invoiced. Progress is the cost to date as a share of the expected cost (lib/forecast.ts),
// at most all of it; earned is that share of the contract (the approved revenue). Within 1 % of the contract the
// invoicing keeps pace; otherwise the difference is said, in whole kroner, as an estimate of what the work is worth,
// never of what may be invoiced (that is the agreement's). Exact (BigInt over 10⁻¹² units), never floating point.
// Nothing is said where a figure is missing, the contract or expected cost is nothing (FIN-011), or what is invoiced is
// below nothing or past the contract: the approved revenue leaves out changes not yet signed, which may well be
// invoiced, so past it the comparison says nothing true. Worked out here, sent nowhere.

export interface Pace {
  /** "under": more is earned than invoiced; "ahead": invoiced past what is earned; "even": within 1 % of the contract. */
  readonly state: "under" | "ahead" | "even";
  /** Invoiced as a share of the contract, and progress, in whole percent ("40", "100"). */
  readonly invoicedPercent: string;
  readonly progressPercent: string;
  /** How far apart, in whole kroner, never negative ("240000"); "0" when even. */
  readonly amount: string;
}

const KRONE = 10n ** 12n;

/** a / b, rounded half away from zero (b > 0). */
function divRound(a: bigint, b: bigint): bigint {
  const q = a / b;
  const r = a % b;
  return 2n * (r < 0n ? -r : r) >= b ? q + (a < 0n ? -1n : 1n) : q;
}

export function pace(revenue: Figure, invoiced: Figure, costToDate: Figure, expectedCost: Figure): Pace | null {
  if (revenue.state !== "known" || invoiced.state !== "known" || costToDate.state !== "known" || expectedCost.state !== "known") {
    return null;
  }
  const sold = scaled(revenue.amount);
  const billed = scaled(invoiced.amount);
  const spent = scaled(costToDate.amount);
  const expected = scaled(expectedCost.amount);
  if (sold === null || billed === null || spent === null || expected === null || sold <= 0n || expected <= 0n || spent < 0n) {
    return null;
  }
  if (billed < 0n || billed > sold) return null;
  // A cost that has reached the expected cost (every line at or past its budget, or the forecast raised to what is
  // booked) says nothing about how far the work has come: "all of it done" would be a guess. Nothing is said, the same
  // rule as Penge pr. uge's (lib/cashflow.ts) (QA 2026-12-08).
  if (spent >= expected) return null;
  const done = spent;
  const earned = (done * sold) / expected;
  const diff = earned - billed;
  const abs = diff < 0n ? -diff : diff;
  const state = abs * 100n <= sold ? "even" : diff > 0n ? "under" : "ahead";
  return {
    state,
    invoicedPercent: String(divRound(billed * 100n, sold)),
    progressPercent: String(divRound(done * 100n, expected)),
    amount: state === "even" ? "0" : decimal(divRound(abs, KRONE) * KRONE),
  };
}
