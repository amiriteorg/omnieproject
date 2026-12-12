import type { Dec } from "./decimal.ts";
import { combine, type Figure } from "./figure.ts";
import { contributionMargin, contributionRatio } from "./margin.ts";
import { isNegative, type Money, negate, subtract, sum, zero } from "./money.ts";

// The four parts of the estimate at completion. They must not overlap: open commitments exclude
// anything already incurred, booked or not (FIN-005).
export interface CostToComplete {
  readonly booked: Money; // booked accounting actuals, read live from the source (ADR-0002)
  readonly incurredUnbooked: Money; // incurred, not yet booked
  readonly openCommitments: Money; // outstanding commitments not already incurred
  readonly uncommittedRemaining: Money; // further remaining cost, not yet committed
}

// EAC (expected final cost) = booked + incurred unbooked + open commitments + uncommitted remaining.
export function estimateAtCompletion(c: CostToComplete): Money {
  return sum([c.booked, c.incurredUnbooked, c.openCommitments, c.uncommittedRemaining], c.booked);
}

export interface Forecast {
  readonly revenue: Money;
  readonly eac: Money;
  readonly db: Money;
  readonly dg: Figure<Dec>;
}

// Forecast DB = forecast revenue − EAC; forecast DG = forecast DB / forecast revenue × 100.
export function forecast(revenue: Money, costs: CostToComplete): Forecast {
  const eac = estimateAtCompletion(costs);
  const db = contributionMargin(revenue, eac);
  return { revenue, eac, db, dg: contributionRatio(db, revenue) };
}

export interface Baseline {
  readonly revenue: Money;
  readonly cost: Money;
}

export interface Variance {
  readonly db: Money;
  readonly cost: Money;
  readonly dgPoints: Figure<Dec>;
}

// DB variance = forecast DB − baseline DB; cost variance = EAC − baseline cost;
// DG variance in percentage points (plan §2.2).
export function varianceToBaseline(f: Forecast, baseline: Baseline): Variance {
  const baselineDb = contributionMargin(baseline.revenue, baseline.cost);
  return {
    db: subtract(f.db, baselineDb),
    cost: subtract(f.eac, baseline.cost),
    dgPoints: combine(f.dg, contributionRatio(baselineDb, baseline.revenue), (a, b) => a.minus(b)),
  };
}

export interface RemainingCommitment {
  readonly remaining: Money;
  readonly overrun: Money;
}

// What is left of a commitment once its fulfilment (incurred or invoiced) is taken off.
// Fulfilment beyond the commitment is reported as an overrun, not hidden by clamping (FIN-005).
export function remainingCommitment(commitment: Money, fulfilled: Money): RemainingCommitment {
  const left = subtract(commitment, fulfilled);
  return isNegative(left) ? { remaining: zero(commitment), overrun: negate(left) } : { remaining: left, overrun: zero(commitment) };
}
