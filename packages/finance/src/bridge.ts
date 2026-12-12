import { Dec } from "./decimal.ts";
import { type Figure, known, mapFigure } from "./figure.ts";
import { add, isZero, type Money, negate, roundToMinorUnit, subtract, sum, zero } from "./money.ts";
import { costProgress } from "./progress.ts";

// The bridge from sold DB to forecast DB (plan §3.3): it reconciles exactly and keeps scope revenue,
// budget revisions, execution and the latest estimate change apart.
export type BridgeStep = "contract" | "scope-revenue" | "forecast-assumptions" | "budget-revisions" | "execution" | "estimate-change";

export interface BridgeInputs {
  readonly soldRevenue: Money;
  readonly soldCost: Money;
  // The signed contract before changes, when it differs from what was sold: shown as a step of its own, so
  // negotiation isn't mistaken for approved changes.
  readonly contractRevenue?: Money;
  readonly approvedRevenue: Money; // sold + approved changes
  readonly forecastRevenue: Money; // approved + approved forecast assumptions
  readonly approvedBudgetCost: Money; // the latest approved budget
  readonly lastApprovedEac: Money | null; // the latest approved forecast, if any
  readonly eac: Money; // the current forecast
}

export interface Bridge {
  readonly start: Money; // sold DB
  readonly steps: readonly { readonly step: BridgeStep; readonly amount: Money }[];
  readonly end: Money; // forecast DB
}

export class BridgeMismatchError extends Error {
  constructor() {
    super("The margin bridge doesn't reconcile");
    this.name = "BridgeMismatchError";
  }
}

export function marginBridge(i: BridgeInputs): Bridge {
  const start = subtract(i.soldRevenue, i.soldCost);
  const end = subtract(i.forecastRevenue, i.eac);
  const reference = i.lastApprovedEac ?? i.eac;
  const contract = i.contractRevenue ?? i.soldRevenue;
  const steps: { step: BridgeStep; amount: Money }[] = [
    ...(i.contractRevenue ? [{ step: "contract" as const, amount: subtract(i.contractRevenue, i.soldRevenue) }] : []),
    { step: "scope-revenue", amount: subtract(i.approvedRevenue, contract) },
    { step: "forecast-assumptions", amount: subtract(i.forecastRevenue, i.approvedRevenue) },
    { step: "budget-revisions", amount: negate(subtract(i.approvedBudgetCost, i.soldCost)) },
    { step: "execution", amount: negate(subtract(reference, i.approvedBudgetCost)) },
  ];
  if (i.lastApprovedEac) steps.push({ step: "estimate-change", amount: negate(subtract(i.eac, i.lastApprovedEac)) });
  // By construction the steps add up; checked anyway, because a bridge that doesn't is worse than none.
  if (
    !isZero(
      subtract(
        add(
          start,
          sum(
            steps.map((s) => s.amount),
            start,
          ),
        ),
        end,
      ),
    )
  )
    throw new BridgeMismatchError();
  return { start, steps, end };
}

// Work in progress on the cost-to-cost method: revenue recognized in proportion to cost progress, set
// against what has been invoiced. A management estimate until finance agrees the IGVA policy (plan §2.4).
// Recognized revenue is a share of an amount, so it is rounded to the currency's minor unit (øre).
export interface WorkInProgress {
  readonly recognizedRevenue: Money;
  // Invoiced minus recognized: positive is invoiced ahead of progress, negative is behind.
  readonly overUnderInvoiced: Money;
}

const HUNDRED = new Dec(100);

export function workInProgress(forecastRevenue: Money, booked: Money, eac: Money, invoiced: Money): Figure<WorkInProgress> {
  // Nothing booked means nothing recognized, whatever the estimate (even one still at zero).
  if (isZero(booked)) return known({ recognizedRevenue: zero(forecastRevenue), overUnderInvoiced: invoiced });
  return mapFigure(costProgress(booked, eac), (percent) => {
    const recognizedRevenue = roundToMinorUnit({ ...forecastRevenue, amount: forecastRevenue.amount.times(percent).div(HUNDRED) });
    return { recognizedRevenue, overUnderInvoiced: subtract(invoiced, recognizedRevenue) };
  });
}
