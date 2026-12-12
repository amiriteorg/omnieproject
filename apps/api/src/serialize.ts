import type { FinancialSummaryJson, MoneyJson } from "@omnie/contracts";
import { amountString, type Dec, decimalString, type Figure, type Money, type ProjectSummary } from "@omnie/finance";
import type { ProjectRecord } from "./repository.ts";

// Finance engine values to the API contract (@omnie/contracts). Amounts keep full precision;
// rounding is for display only.

export function moneyJson(m: Money): MoneyJson {
  return { amount: amountString(m), currency: m.currency, vat: m.vat };
}

type FigureJson<J> = { known: true; value: J } | { known: false; reason: Extract<Figure<unknown>, { known: false }>["reason"] };

function figureJson<T, J>(f: Figure<T>, fn: (value: T) => J): FigureJson<J> {
  return f.known ? { known: true, value: fn(f.value) } : { known: false, reason: f.reason };
}

const percentJson = (f: Figure<Dec>) => figureJson(f, decimalString);

type AccountingStatus = FinancialSummaryJson["sources"]["accounting"];

// The source status follows the figures themselves, so the two can't disagree. A source figure without
// a retrieval time breaks ADR-0002 decision 5 and is refused as an internal error.
function accountingStatus(record: ProjectRecord): AccountingStatus {
  const figures = [record.inputs.booked, record.inputs.netInvoiced];
  const read = figures.filter((f) => f.known).length;
  if (read > 0 && record.accountingRetrievedAt === null) {
    throw new Error("Source figures without a retrieval time (ADR-0002)");
  }
  if (read === 0) return { status: "unavailable", retrievedAt: null };
  return { status: read === figures.length ? "available" : "partial", retrievedAt: record.accountingRetrievedAt };
}

export function summaryJson(
  record: ProjectRecord,
  s: ProjectSummary,
  computedAt: Date,
  baseline: FinancialSummaryJson["baseline"],
): FinancialSummaryJson {
  return {
    projectId: record.ref.id,
    calculationVersion: s.calculationVersion,
    computedAt: computedAt.toISOString(),
    baseline,
    sold: { revenue: moneyJson(s.sold.revenue), cost: moneyJson(s.sold.cost), db: moneyJson(s.sold.db), dg: percentJson(s.sold.dg) },
    approved: { revenue: moneyJson(s.approved.revenue), pendingChangeRevenue: moneyJson(s.approved.pendingChangeRevenue) },
    forecast: figureJson(s.forecast, (f) => ({
      revenue: moneyJson(f.revenue),
      eac: moneyJson(f.eac),
      db: moneyJson(f.db),
      dg: percentJson(f.dg),
    })),
    variance: figureJson(s.variance, (v) => ({ db: moneyJson(v.db), cost: moneyJson(v.cost), dgPoints: percentJson(v.dgPoints) })),
    costProgress: percentJson(s.costProgress),
    uninvoiced: figureJson(s.uninvoiced, (u) => ({ amount: moneyJson(u.amount), overbilled: u.overbilled })),
    sources: { accounting: accountingStatus(record) },
  };
}
