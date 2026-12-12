import { add, type Money, sum, type Unit } from "./money.ts";

// Tillæg, tilvalg and aftalesedler (plan §3.1). Revenue can be negative when scope is removed.
export type ChangeOrderKind = "tillaeg" | "tilvalg" | "aftaleseddel";
export type ChangeOrderStatus = "draft" | "submitted" | "approved" | "rejected" | "disputed" | "withdrawn";

export interface ChangeOrder {
  readonly id: string;
  readonly kind: ChangeOrderKind;
  readonly status: ChangeOrderStatus;
  readonly revenue: Money;
  readonly cost: Money;
}

// Changes that are decided neither way yet. Shown next to the contract value, never inside it.
export const PENDING_STATUSES: readonly ChangeOrderStatus[] = ["submitted", "disputed"];

function changeTotal(
  changes: readonly ChangeOrder[],
  statuses: readonly ChangeOrderStatus[],
  pick: (c: ChangeOrder) => Money,
  unit: Unit,
): Money {
  return sum(changes.filter((c) => statuses.includes(c.status)).map(pick), unit);
}

// Approved contract revenue = original contract + approved net scope changes (plan §2.2).
// Only approved changes count: unapproved scope never becomes contract value (FIN-007).
export function approvedContractRevenue(original: Money, changes: readonly ChangeOrder[]): Money {
  return add(
    original,
    changeTotal(changes, ["approved"], (c) => c.revenue, original),
  );
}

// Approved budget cost = original budget cost + the estimated cost of approved changes.
export function approvedBudgetCost(original: Money, changes: readonly ChangeOrder[]): Money {
  return add(
    original,
    changeTotal(changes, ["approved"], (c) => c.cost, original),
  );
}

export function pendingChangeRevenue(changes: readonly ChangeOrder[], unit: Unit): Money {
  return changeTotal(changes, PENDING_STATUSES, (c) => c.revenue, unit);
}

export type AssumptionStatus = "proposed" | "approved" | "rejected";

export interface ForecastAssumption {
  readonly id: string;
  readonly status: AssumptionStatus;
  readonly revenue: Money;
}

// Forecast revenue = approved contract revenue + separately identified, explicitly approved
// forecast assumptions (plan §2.2).
export function forecastRevenue(approvedRevenue: Money, assumptions: readonly ForecastAssumption[]): Money {
  return add(
    approvedRevenue,
    sum(
      assumptions.filter((a) => a.status === "approved").map((a) => a.revenue),
      approvedRevenue,
    ),
  );
}
