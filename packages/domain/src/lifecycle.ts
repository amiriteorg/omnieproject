import type { ChangeOrderStatus } from "@omnie/finance";

// Which status a change order may move to from each status. The database enforces the same table in a
// trigger (packages/database), and a test checks that the two agree.
export const CHANGE_ORDER_TRANSITIONS: Readonly<Record<ChangeOrderStatus, readonly ChangeOrderStatus[]>> = {
  draft: ["submitted", "withdrawn"],
  submitted: ["approved", "rejected", "disputed", "withdrawn"],
  disputed: ["approved", "rejected", "withdrawn"],
  approved: [],
  rejected: [],
  withdrawn: [],
};

export const CHANGE_ORDER_STATUSES = Object.keys(CHANGE_ORDER_TRANSITIONS) as ChangeOrderStatus[];

// Decisions record who decided, when and why (FIN-002).
export const CHANGE_ORDER_DECISIONS: readonly ChangeOrderStatus[] = ["approved", "rejected"];

export function canTransition(from: ChangeOrderStatus, to: ChangeOrderStatus): boolean {
  return CHANGE_ORDER_TRANSITIONS[from].includes(to);
}

// Budget versions: the accepted quotation ("sold"), the operational handover budget ("original") and
// later revisions. Each is a draft until approved, and immutable afterwards (FIN-001).
export type BudgetKind = "sold" | "original" | "revision";
export type VersionStatus = "draft" | "approved";
