import { holds } from "./held.ts";

// What each role may do with the organization's records, as the portal has it (apps/portal/src/records.ts, KINDS; its
// test/record-roles.ptest.ts holds the two together). The page offers by these, the demo goes by them, and the portal decides
// again on every request.

/** The roles that may change and approve calculations, as the portal has them (apps/portal/src/records.ts). The page
 * offers by these; the portal decides. */
export const CALCULATION_ROLES = {
  write: ["management", "finance", "project-manager", "sales"],
  approve: ["management", "finance"],
} as const satisfies Record<string, readonly string[]>;

/** And where a calculation's quote stands: by who writes calculations, never approved. */
export const QUOTE_ROLES = {
  write: CALCULATION_ROLES.write,
  approve: [],
} as const satisfies Record<string, readonly string[]>;

/** And a project's budgets (module 3): kept by who runs the project, approved by management or finance. */
export const BUDGET_ROLES = {
  write: ["management", "finance", "project-manager"],
  approve: ["management", "finance"],
} as const satisfies Record<string, readonly string[]>;

/** And a project's change orders (module 4): kept by who runs the project, and signed (approved) by them too, or by
 * management or finance. */
export const CHANGE_ORDER_ROLES = {
  write: ["management", "finance", "project-manager"],
  approve: ["management", "finance", "project-manager"],
} as const satisfies Record<string, readonly string[]>;

/** And a project's payment plan (module 5): kept by who runs the project and who invoices. Never approved: it is kept as
 * it changes, each save a version, as the invoicing it plans goes on. */
export const PAYMENT_PLAN_ROLES = {
  write: ["management", "finance", "project-manager"],
  approve: [],
} as const satisfies Record<string, readonly string[]>;

/** And a project's stade (module 6): kept by who runs the project, and finance. Never approved: each month adds to it,
 * each save a version; the monthly close keeps what a month's figures were. */
export const STADE_ROLES = {
  write: ["management", "finance", "project-manager"],
  approve: [],
} as const satisfies Record<string, readonly string[]>;

/** Who is on a project (module 7): kept by who runs it. Never approved. */
export const CREW_ROLES = {
  write: ["management", "project-manager"],
  approve: [],
} as const satisfies Record<string, readonly string[]>;

/** The organization's crew plan (Bemanding): changed by who runs the projects and finance, read by sales too, as the
 * portal has it (PLAN_READERS, PLAN_WRITERS). One plan, so no kind of record. */
export const CREW_PLAN_ROLES = {
  read: ["management", "finance", "project-manager", "sales"],
  write: ["management", "finance", "project-manager"],
} as const satisfies Record<string, readonly string[]>;

/** A person's month of hours (module 7): a fitter keeps their own, who runs the projects anyone's; approved by them, never
 * by the fitter, and frozen once approved. */
export const TIMESHEET_ROLES = {
  write: ["management", "project-manager", "fitter"],
  approve: ["management", "project-manager"],
} as const satisfies Record<string, readonly string[]>;

/** A person's hours approved by a period other than the month (the organization's settings): made by who approves a
 * month, kept as made, never approved again. */
export const HOURS_APPROVAL_ROLES = {
  write: ["management", "project-manager"],
  approve: [],
} as const satisfies Record<string, readonly string[]>;

/** Who in the office reads everyone's timesheets (Timer): the portal gives a fitter only their own. */
export const TIMESHEET_READERS: readonly string[] = ["management", "finance", "project-manager", "auditor"];

/** What an hour costs (module 7): kept by management and finance alone. */
export const RATES_ROLES = {
  write: ["management", "finance"],
  approve: [],
} as const satisfies Record<string, readonly string[]>;

/** A firm's subcontract on a project (module 8): kept by who runs the project and finance. Never approved. */
export const SUBCONTRACT_ROLES = {
  write: ["management", "finance", "project-manager"],
  approve: [],
} as const satisfies Record<string, readonly string[]>;

/** A subcontractor's invoice (module 8): approved for what the work justifies, which freezes it, by the same. */
export const SUBCONTRACT_INVOICE_ROLES = {
  write: ["management", "finance", "project-manager"],
  approve: ["management", "finance", "project-manager"],
} as const satisfies Record<string, readonly string[]>;

/** How the organization works (2026-12-21): kept by its administrator and management, read by the office. Never
 * approved. */
export const SETTINGS_ROLES = {
  write: ["organization-admin", "management"],
  approve: [],
} as const satisfies Record<string, readonly string[]>;

/** What the office shares (ADR-0010 amendment 7), never approved: what is ordered on a project, its phases, the monthly
 * closes with the key of their fingerprints, the lines the cost types are on, the budgets revised in Omnie, and the projects
 * done with their Budgetark. */
const SHARED_ROLES = {
  orders: { write: ["management", "finance", "project-manager"], approve: [] },
  phases: { write: ["management", "finance", "project-manager", "sales"], approve: [] },
  "month-close": { write: ["management", "finance"], approve: [] },
  "close-key": { write: ["management", "finance"], approve: [] },
  "cost-types": { write: ["management", "finance", "project-manager"], approve: [] },
  "budget-edits": { write: ["management", "finance", "project-manager"], approve: [] },
  "budget-source": { write: ["management", "finance"], approve: [] },
  responsible: { write: ["management", "finance", "project-manager", "sales"], approve: [] },
} as const satisfies Record<string, Record<string, readonly string[]>>;

const ROLES = {
  ...SHARED_ROLES,
  calculation: CALCULATION_ROLES,
  quote: QUOTE_ROLES,
  budget: BUDGET_ROLES,
  "change-order": CHANGE_ORDER_ROLES,
  "payment-plan": PAYMENT_PLAN_ROLES,
  stade: STADE_ROLES,
  crew: CREW_ROLES,
  timesheet: TIMESHEET_ROLES,
  "hours-approval": HOURS_APPROVAL_ROLES,
  rates: RATES_ROLES,
  subcontract: SUBCONTRACT_ROLES,
  "subcontract-invoice": SUBCONTRACT_INVOICE_ROLES,
  settings: SETTINGS_ROLES,
} as const;
export type RecordKind = keyof typeof ROLES;

export const mayWrite = (role: string | null, kind: RecordKind = "calculation"): boolean => holds(role, ROLES[kind].write);
export const mayApprove = (role: string | null, kind: RecordKind = "calculation"): boolean => holds(role, ROLES[kind].approve);

/** Every role in the office, an administrator's and an auditor's too, reads what the office keeps; a fitter and an integration
 * administrator don't. */
const EVERYONE: readonly string[] = ["organization-admin", "management", "finance", "project-manager", "sales", "auditor"];
/** The kinds others read, or fewer. */
const READERS: Partial<Record<RecordKind, readonly string[]>> = {
  timesheet: [...TIMESHEET_READERS, "fitter"],
  "hours-approval": [...TIMESHEET_READERS, "fitter"],
  rates: ["management", "finance"],
};
export const mayRead = (role: string | null, kind: RecordKind = "calculation"): boolean => holds(role, READERS[kind] ?? EVERYONE);
/** Who reads what has been done to the records (Historik), and what a project's hours cost. */
export const AUDIT_READERS: readonly string[] = ["organization-admin", "management", "finance", "auditor"];
export const HOURS_COST_READERS: readonly string[] = TIMESHEET_READERS;
export const RECORD_KINDS = Object.keys(ROLES) as readonly RecordKind[];
