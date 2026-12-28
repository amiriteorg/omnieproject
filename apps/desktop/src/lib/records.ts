import type {
  BasisProblem,
  ChangeOrderProblem,
  HoursProblem,
  PaymentPlanProblem,
  QuoteProblem,
  ResponsibleProblem,
  SettingsProblem,
  SharedCrewPlan,
  StadeProblem,
  SubcontractProblem,
} from "@omnie/finance";
import { holds } from "./held.ts";
import { capabilities } from "./ipc.ts";

// The organization's records (ADR-0010), from the page: a calculation and its offer, a budget and its revisions, a change
// order, a payment plan, a stade, a project's crew and a person's hours. On the portal (the web build) they are the
// organization's store, through /api/records (web/records.ts); in the demo an invented one kept in the page's memory
// (demo/records.ts); the desktop app has none yet. What each role may do is the portal's to decide, on every request; the
// page only offers what the role can.

export type RecordState = "draft" | "approved";

export interface RecordHead {
  readonly kind: string;
  readonly id: string;
  readonly project: string | null;
  /** The person the record is about (a person's timesheet, module 7), or null; absent from a portal before module 7. */
  readonly subject?: string | null;
  readonly title: string;
  readonly version: number;
  readonly state: RecordState;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly updatedAt: string;
  readonly updatedBy: string;
  readonly approvedAt: string | null;
  readonly approvedBy: string | null;
  readonly approvedRole: string | null;
  readonly approvedNote: string | null;
}

export interface VersionInfo {
  readonly version: number;
  readonly at: string;
  readonly by: string;
  readonly byName: string;
  readonly note: string | null;
  readonly sha256: string;
}

/** People's names by their IDs, as the portal knows them now. */
export type Names = Readonly<Record<string, string>>;

export interface StoredRecord {
  readonly head: RecordHead;
  /** The version shown: the head, or the one asked for. */
  readonly shown: VersionInfo;
  readonly body: unknown;
  readonly names: Names;
}

export interface Written {
  readonly record: RecordHead;
  readonly names: Names;
}

/** A rule a record of one kind keeps against the organization's others, as the portal names it (409 `bad_basis`). */
export type RecordRule =
  | BasisProblem
  | ChangeOrderProblem
  | HoursProblem
  | PaymentPlanProblem
  | QuoteProblem
  | ResponsibleProblem
  | SettingsProblem
  | StadeProblem
  | SubcontractProblem;

/** Why a request didn't do what was asked, in a word the page says in full. */
export type RecordsFailure =
  /** Saved or approved from a version that is no longer the newest: someone saved in between (the head says who). */
  | { readonly code: "conflict"; readonly head: RecordHead; readonly names: Names }
  /** It is approved, and so can't be changed. */
  | { readonly code: "approved"; readonly head: RecordHead; readonly names: Names }
  /** The body isn't one the portal reads: where, field by field. */
  | { readonly code: "bad-record"; readonly problems: readonly { readonly path: string; readonly problem: string }[] }
  /** A rule against the organization's other records broken, by name: a budget whose basis isn't what it may be made
   * from (module 3), a change order's number the project has, or one decided against being signed (module 4). */
  | { readonly code: "bad-basis"; readonly problem: RecordRule }
  | {
      readonly code:
        | "signed-out"
        | "forbidden"
        | "not-found"
        | "bad-input"
        | "unavailable"
        | "network"
        | "unexpected"
        /** The crew plan is written as this version can't read it: never shown as empty, nor saved over. */
        | "unreadable"
        /** The session was switched to another organization (in another tab) since the page was opened. */
        | "organization-changed";
    };

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: RecordsFailure };

export interface Draft {
  readonly title: string;
  readonly project: string | null;
  readonly body: unknown;
  readonly note: string | null;
}

/** A project the signed-in person is on (module 7, `/api/my-work`): its number, its name, and their first and last day on
 * it (`to` null while open). All of a project a fitter is shown. */
export interface Work {
  readonly project: string;
  readonly projectName: string;
  readonly from: string;
  readonly to: string | null;
}

/** Days the signed-in person is away, as the office has them: holiday or absent, never why. */
export interface AwayDays {
  readonly kind: "holiday" | "absent";
  readonly from: string;
  readonly to: string;
}

/** The organization's one crew plan (ADR-0010 amendment 4) as it is kept now: who saved it last and when, null where no
 * one has. */
export interface KeptCrew {
  readonly plan: SharedCrewPlan;
  readonly revision: number;
  readonly at: string | null;
  readonly byName: string | null;
}

/** One of the organization's fitters, whom a crew can name (module 7, `/api/fitters`). */
export interface Fitter {
  readonly user: string;
  readonly name: string;
}

/** One of the organization's people in the office, who can run a project or have a quote (`/api/office`); not `active`: they
 * no longer sign in. */
export interface OfficePerson {
  readonly user: string;
  readonly name: string;
  readonly active: boolean;
}

/** A project's hours from everyone's timesheets and their cost at each person's rate on each day (module 7,
 * `/api/hours-cost`): in all, by month, and the hours by person, never a person's cost (it would say their rate). Hours
 * with no rate for their person and day are `unpriced`, not costed at nothing. Decimals as text; the currency the rates'
 * (null where there are none). */
export interface HoursCost {
  readonly project: string;
  readonly currency: string | null;
  readonly hours: string;
  readonly cost: string;
  readonly unpriced: string;
  readonly months: readonly { readonly month: string; readonly hours: string; readonly cost: string; readonly unpriced: string }[];
  readonly people: readonly { readonly user: string; readonly name: string; readonly hours: string }[];
}

/** Who a calculation's offer is to (ADR-0010 amendment 2): beside the record, never in it, so it can be blanked for good.
 * `revision` 0 where there never was any. */
export interface Customer {
  readonly text: string | null;
  readonly revision: number;
  readonly at: string | null;
  readonly byName: string | null;
}

/** A calculation as the sales list has it (ADR-0010 amendment 3): its price, where its quote stands and who it is to. */
export interface QuoteRow {
  readonly head: RecordHead;
  /** As the store worked it out; null while it has none. */
  readonly price: string | null;
  readonly currency: string | null;
  /** The quote's record, its body not read yet; null where nothing has happened to it. */
  readonly quote: { readonly id: string; readonly version: number; readonly body: unknown } | null;
  /** The first line of who it is to. */
  readonly customer: string | null;
  /** The number its offers have in the organization's series, "2026-014" (ADR-0010 amendment 5); null until one is made. */
  readonly number: string | null;
}

export interface Records {
  /** A kind's records, of one project and about one person (`subject`, module 7) where asked; a role that reaches only its
   * own records of the kind gets those, whatever was asked. */
  list(
    kind: string,
    project?: string,
    subject?: string,
  ): Promise<Result<{ readonly records: readonly RecordHead[]; readonly names: Names }>>;
  /** Every record of a kind as it stands, with its body: for what a list needs of all projects at once. */
  whole(
    kind: string,
  ): Promise<Result<{ readonly records: readonly { readonly head: RecordHead; readonly body: unknown }[]; readonly names: Names }>>;
  get(kind: string, id: string, version?: number): Promise<Result<StoredRecord>>;
  history(kind: string, id: string): Promise<Result<readonly VersionInfo[]>>;
  create(kind: string, draft: Draft): Promise<Result<Written>>;
  /** A save made from `version`: refused as a conflict if that is no longer the newest. */
  save(kind: string, id: string, version: number, draft: Draft): Promise<Result<Written>>;
  /** Approves `version`, saying why: refused as a conflict if that is no longer the newest. */
  approve(kind: string, id: string, version: number, note: string): Promise<Result<Written>>;
  /** The projects the signed-in person is on, by the crews and the crew plan (module 7), and their own days away. */
  myWork(): Promise<Result<{ readonly work: readonly Work[]; readonly away: readonly AwayDays[] }>>;
  /** The organization's crew plan. */
  crewPlan(): Promise<Result<KeptCrew>>;
  /** Keeps it whole, from the revision it was read at. Someone saved in between: `kept` is false, and `crew` is theirs. */
  keepCrewPlan(revision: number, plan: SharedCrewPlan): Promise<Result<{ readonly kept: boolean; readonly crew: KeptCrew }>>;
  /** The organization's fitters, for a crew (module 7). */
  fitters(): Promise<Result<readonly Fitter[]>>;
  /** The organization's people in the office, for who runs a project and who sells. */
  office(): Promise<Result<readonly OfficePerson[]>>;
  /** A project's hours and what they cost (module 7). */
  hoursCost(project: string): Promise<Result<HoursCost>>;
  /** Every calculation with its quote, newest first. `cut`: there are more than were read. */
  quotes(): Promise<Result<{ readonly quotes: readonly QuoteRow[]; readonly cut: boolean; readonly names: Names }>>;
  /** The number a calculation's offers have, "2026-014"; null until one is made. */
  offerNumber(calculation: string): Promise<Result<string | null>>;
  /** The same, given now if it has none: the year's next, once and for good. */
  giveOfferNumber(calculation: string): Promise<Result<string>>;
  /** Who a calculation's offer is to. */
  customer(calculation: string): Promise<Result<Customer>>;
  /** Keeps it, or blanks it for good (null), from the revision it was read at. Someone wrote in between: `kept` is false,
   * and `customer` is theirs. */
  keepCustomer(
    calculation: string,
    revision: number,
    text: string | null,
  ): Promise<Result<{ readonly kept: boolean; readonly customer: Customer }>>;
}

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

let demo: Promise<Records> | null = null;
/** The fitter the demo can be seen as (module 7): invented, as the demo's four other fitters are. */
export const DEMO_FITTER = { id: "demo-fitter", name: "Mads Kjær" } as const;

/** Who the demo is seen as (demo/records.ts): the office, or the fitter whose page is Mine timer (module 7). */
let demoActor: "office" | "fitter" = "office";

/** The demo only: sees it as the office or as its fitter from the next request on. */
export function actInDemo(as: "office" | "fitter"): void {
  demoActor = as;
}

/** The records this build has: the demo's, the portal's for the organization the page shows (`orgId`, from the portal
 * session), or none (the desktop app, or a web page with no one signed in). Loaded when first asked for, so the first screen
 * carries neither. The demo's store is one for the page: what is saved in Kalkulationer is in Budgetter, and still there
 * after another place. */
export async function recordsHere(orgId: string | null): Promise<Records | null> {
  if (capabilities.demo) {
    demo ??= import("./demo/records.ts").then((m) =>
      m.demoRecords(
        () => new Date(),
        () => demoActor,
      ),
    );
    return demo;
  }
  if (capabilities.browserStorage && orgId !== null) {
    const [{ keptRecords }, { watchRecords }] = await Promise.all([import("./web/kept-records.ts"), import("./web/watch-records.ts")]);
    // One for the page, so what one place read the next has; another organization's, and the one before is let go of.
    if (portal?.orgId !== orgId) {
      portal?.stop();
      const records = keptRecords(orgId);
      portal = { orgId, records, stop: watchRecords(records) };
    }
    return portal.records;
  }
  portal?.stop();
  portal = null;
  return null;
}
let portal: { readonly orgId: string; readonly records: Records; readonly stop: () => void } | null = null;
