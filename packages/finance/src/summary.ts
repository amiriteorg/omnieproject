import { approvedContractRevenue, type ChangeOrder, type ForecastAssumption, forecastRevenue, pendingChangeRevenue } from "./contract.ts";
import type { Dec } from "./decimal.ts";
import { type Figure, flatMapFigure, mapFigure } from "./figure.ts";
import {
  type Baseline,
  type CostToComplete,
  estimateAtCompletion,
  type Forecast,
  forecast,
  type Variance,
  varianceToBaseline,
} from "./forecast.ts";
import { contributionMargin, contributionRatio } from "./margin.ts";
import type { Money } from "./money.ts";
import { costProgress, type Uninvoiced, uninvoicedContract } from "./progress.ts";

// Bump whenever a formula changes, so every figure traces to the calculation that produced it (FIN-012).
export const CALCULATION_VERSION = "1";

// Every input that can be missing is a Figure: source figures can be unreadable ("source-unavailable"),
// and forecast inputs may not have been entered yet ("not-provided"). None of them defaults to zero.
export interface ProjectInputs {
  readonly sold: Baseline; // the accepted quotation: contract revenue and estimated direct cost
  readonly changeOrders: readonly ChangeOrder[];
  readonly assumptions: readonly ForecastAssumption[];
  readonly booked: Figure<Money>; // read live from the accounting source
  readonly netInvoiced: Figure<Money>; // read live from the accounting source
  readonly incurredUnbooked: Figure<Money>; // entered in Omnie
  readonly openCommitments: Figure<Money>; // entered or imported in Omnie
  readonly uncommittedRemaining: Figure<Money>; // the project manager's estimate
}

export interface ProjectSummary {
  readonly calculationVersion: string;
  readonly sold: { readonly revenue: Money; readonly cost: Money; readonly db: Money; readonly dg: Figure<Dec> };
  readonly approved: { readonly revenue: Money; readonly pendingChangeRevenue: Money };
  readonly forecast: Figure<Forecast>;
  readonly variance: Figure<Variance>; // against the selected baseline
  readonly costProgress: Figure<Dec>; // booked cost / EAC; not physical completion
  readonly uninvoiced: Figure<Uninvoiced>;
}

// The four EAC parts, known only when every one of them is known. The first missing one gives the reason.
function costToComplete(inputs: ProjectInputs): Figure<CostToComplete> {
  return flatMapFigure(inputs.booked, (booked) =>
    flatMapFigure(inputs.incurredUnbooked, (incurredUnbooked) =>
      flatMapFigure(inputs.openCommitments, (openCommitments) =>
        mapFigure(inputs.uncommittedRemaining, (uncommittedRemaining) => ({
          booked,
          incurredUnbooked,
          openCommitments,
          uncommittedRemaining,
        })),
      ),
    ),
  );
}

// The financial summary of one project (plan §2.2). Anything that depends on a missing input is
// unknown, with the reason, rather than computed from a zero.
export function projectSummary(inputs: ProjectInputs, baseline: Baseline = inputs.sold): ProjectSummary {
  const soldDb = contributionMargin(inputs.sold.revenue, inputs.sold.cost);
  const approvedRevenue = approvedContractRevenue(inputs.sold.revenue, inputs.changeOrders);
  const revenue = forecastRevenue(approvedRevenue, inputs.assumptions);
  const costs = costToComplete(inputs);
  const fc = mapFigure(costs, (c) => forecast(revenue, c));

  return {
    calculationVersion: CALCULATION_VERSION,
    sold: { revenue: inputs.sold.revenue, cost: inputs.sold.cost, db: soldDb, dg: contributionRatio(soldDb, inputs.sold.revenue) },
    approved: { revenue: approvedRevenue, pendingChangeRevenue: pendingChangeRevenue(inputs.changeOrders, approvedRevenue) },
    forecast: fc,
    variance: mapFigure(fc, (f) => varianceToBaseline(f, baseline)),
    // Booked cost only, as the plan defines it; whether incurred-unbooked cost counts is for finance (FIN-001).
    costProgress: flatMapFigure(costs, (c) => costProgress(c.booked, estimateAtCompletion(c))),
    uninvoiced: mapFigure(inputs.netInvoiced, (invoiced) => uninvoicedContract(approvedRevenue, invoiced)),
  };
}
