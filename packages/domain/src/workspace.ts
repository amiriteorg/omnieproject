import type { ChangeOrder, ChangeOrderStatus, ForecastAssumption, Money } from "@omnie/finance";
import type { BudgetKind, VersionStatus } from "./lifecycle.ts";
import type { ProjectRef, SourceLink } from "./ports.ts";

// The project workspace (plan §3.1, §3.3): cost categories, budget versions per category, change orders,
// forecast versions, history and the monthly close. Source figures are not here: they are read live through
// Omnie Connect (ADR-0002). A first cut, shaped by the pilot's budget workbooks; the persisted model follows
// with FIN-002/FIN-004 and is checked against these types.

// The default lifecycle (plan §3.2).
export const PHASES = [
  "tilbud",
  "solgt",
  "overdragelse",
  "myndighedsbehandling",
  "byggetilladelse",
  "opstart",
  "udfoerelse",
  "aflevering",
  "afsluttet",
  "garanti",
] as const;
export type Phase = (typeof PHASES)[number];

// A group of cost categories: named in the organization's own sheet, or one of Omnie's own groups.
export type CostGroup = { readonly kind: "sheet"; readonly label: string } | { readonly kind: "other-external" | "labour" | "other" };

// An organization's cost category. Its number is the key to the source's cost type (pilot finding 6);
// in-house labour has none.
export interface CostCategory {
  readonly id: string;
  readonly number: string | null;
  readonly name: string;
  readonly group: CostGroup;
  readonly labour: boolean;
}

// Which source cost type feeds a category: by number, or null for source lines without a cost type.
export interface CostTypeMapping {
  readonly categoryId: string;
  readonly costTypeNumber: string | null;
}

export interface Approval {
  readonly by: string;
  readonly at: string;
  readonly rationale: string;
}

export interface BudgetVersion {
  readonly id: string;
  readonly seq: number;
  readonly kind: BudgetKind;
  readonly status: VersionStatus;
  readonly revenue: Money;
  readonly lines: readonly { readonly categoryId: string; readonly cost: Money }[];
  readonly hours: string | null; // budgeted in-house hours, a decimal string
  readonly createdBy: string;
  readonly createdAt: string;
  readonly approval: Approval | null;
  readonly provenance: string | null; // where an imported version came from
}

// When a decision or other change takes effect: from that period on. Before it the record had status
// `from`, so a period whose forecast or close is approved is never changed afterwards (FIN-008).
export interface Effective<S extends string> {
  readonly period: string;
  readonly from: S;
}

export interface ChangeOrderRecord extends ChangeOrder {
  readonly number: string;
  readonly title: string;
  // "other": revenue the sheet keeps next to change orders, such as parking or fees passed on.
  readonly origin: "change" | "other";
  // Whether the change's own cost is recorded. The pilot's sheets keep it inside the budget revision.
  readonly costTracked: boolean;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly decision: Approval | null;
  readonly version: number;
  readonly effective: Effective<ChangeOrderStatus> | null; // null: as imported, in every period
  readonly provenance: string | null;
}

// Revenue the forecast counts on top of the approved contract (plan §2.2): separately identified and
// approved, never part of the contract value. In the pilot's sheets, the regulation on revenue lines.
export interface RevenueAssumption extends ForecastAssumption {
  readonly label: string;
  readonly decision: Approval | null;
  readonly version: number;
  readonly effective: Effective<ForecastAssumption["status"]> | null;
  readonly provenance: string | null;
}

export interface ForecastLine {
  readonly categoryId: string;
  readonly incurredUnbooked: Money;
  readonly openCommitments: Money;
  readonly uncommittedRemaining: Money;
}

// A forecast for one period end. Drafts can be replaced; an approved one is final (FIN-008).
export interface ForecastVersion {
  readonly id: string;
  readonly seq: number;
  readonly period: string; // "YYYY-MM"
  readonly status: VersionStatus;
  readonly lines: readonly ForecastLine[];
  readonly note: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly approval: Approval | null;
}

export interface AuditEntry {
  readonly seq: number;
  readonly at: string;
  readonly actor: string;
  readonly action: string;
  readonly details: Readonly<Record<string, string>>;
}

// A problem found when data came in, with where it was found (plan §4.4).
export interface ImportIssue {
  readonly code: string;
  readonly severity: "info" | "warning" | "error";
  readonly file: string;
  readonly cell: string | null;
  readonly params: Readonly<Record<string, string>>;
}

export interface WorkspaceProject {
  readonly ref: ProjectRef;
  readonly description: string;
  readonly link: SourceLink;
  // The signed contract sum before any change (Entreprisesum).
  readonly contractSum: Money;
  readonly categories: readonly CostCategory[];
  readonly mappings: readonly CostTypeMapping[];
  readonly budgets: readonly BudgetVersion[];
  readonly changeOrders: readonly ChangeOrderRecord[];
  readonly assumptions: readonly RevenueAssumption[];
  readonly forecasts: readonly ForecastVersion[];
  readonly history: readonly AuditEntry[];
  readonly importIssues: readonly ImportIssue[];
  // The first and last month with any cost or invoicing, if known.
  readonly activity: { readonly first: string | null; readonly last: string | null };
}

export interface Organization {
  readonly id: string;
  readonly name: string;
  readonly currency: ProjectRef["currency"];
}

export type SignOffRole = "pm" | "finance";

export interface CloseRecord {
  readonly period: string;
  readonly signOffs: readonly { readonly projectId: string; readonly role: SignOffRole; readonly by: string; readonly at: string }[];
  readonly approval: Approval | null;
  // The projects the approved close covered, fixed at approval.
  readonly scope: readonly string[] | null;
}

export interface ForecastInput {
  readonly period: string;
  readonly lines: readonly ForecastLine[];
  readonly note: string;
  readonly approve: { readonly rationale: string } | null;
  // The version the forecast was edited from (its seq), or null if there was none for the period.
  readonly basedOn: number | null;
}

export interface Actor {
  readonly id: string;
  readonly requestId: string | null;
}

export interface WorkspaceStore {
  organization(): Promise<Organization>;
  list(): Promise<readonly WorkspaceProject[]>;
  get(id: string): Promise<WorkspaceProject | null>;
  moveChangeOrder(
    projectId: string,
    changeOrderId: string,
    to: ChangeOrderStatus,
    options: { readonly expectedVersion: number; readonly rationale: string | null; readonly period: string },
    actor: Actor,
  ): Promise<ChangeOrderRecord>;
  saveForecast(projectId: string, input: ForecastInput, actor: Actor): Promise<ForecastVersion>;
  // A proposed assumption is approved into the forecast or rejected, once, with a rationale.
  decideAssumption(
    projectId: string,
    assumptionId: string,
    to: "approved" | "rejected",
    options: { readonly expectedVersion: number; readonly rationale: string; readonly period: string },
    actor: Actor,
  ): Promise<RevenueAssumption>;
  closes(): Promise<readonly CloseRecord[]>;
  signOff(period: string, projectId: string, role: SignOffRole, actor: Actor): Promise<CloseRecord>;
  approveClose(period: string, rationale: string, scope: readonly string[], actor: Actor): Promise<CloseRecord>;
}
