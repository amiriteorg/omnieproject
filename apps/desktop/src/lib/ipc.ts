import { type Channel, capabilities, invoke, onExternalChange } from "#transport";
import type { Book, PdfDocument } from "./export.ts";
import type { Phase, Phases } from "./phases.ts";

// What the Rust side answers (apps/desktop/src-tauri/src/commands.rs, crates/omnie-core/src/overview.rs).
// Amounts are exact decimal strings; every missing figure says why. The webview only renders these.

/** "omnie": a revised budget set in Omnie in place of the Budgetark's own (lib/adjust.ts); "budget": the project's budget
 * approved in Omnie, where it has no Budgetark (lib/own-projects.ts). The webview's alone, never sent by Rust. */
export type Source = "budgetark" | "economic" | "calculated" | "omnie" | "budget" | "plan";
/** "commitments-unreadable" and "commitments-not-read": the webview's alone, never sent by Rust: a forecast while the
 * commitments it counts can't be read, or aren't read yet (lib/forecast.ts). */
export type Missing =
  | "not-provided"
  | "no-budgetark"
  | "currency-mismatch"
  | "sheet-error"
  | "incomplete"
  | "overflow"
  | "not-read"
  | "commitments-unreadable"
  | "commitments-not-read"
  | "totals-disagree";
export type Figure =
  | { readonly state: "known"; readonly amount: string; readonly source: Source }
  | { readonly state: "missing"; readonly reason: Missing };
export type Status =
  | "over-budget"
  | "needs-attention"
  | "economic-not-read"
  | "no-budgetark"
  | "not-in-economic"
  /** The webview's alone (lib/unconnected.ts): a budget, and nothing that says what is spent. */
  | "budget-only"
  | "closed"
  | "on-track";

export interface Plan {
  readonly number: string;
  readonly name: string;
  readonly file: string;
  /** Approved revenue: the contract and its signed changes, line by line in Budget PROJEKT; null where unknown. */
  readonly revenue: string | null;
  /** Why `revenue` is unknown; absent in a Plan from before it was sent. The key figures below carry theirs too
   * (`costBudgetUnknown`, `costToDateUnknown`, `invoicedToDateUnknown`); the read model gives each figure its reason. */
  readonly revenueUnknown?: "blank" | "unreadable" | "too-large" | "totals-disagree";
  /** The cost budget as Budget PROJEKT holds it, the same basis as `revenue`. */
  readonly costBudgetProject: string | null;
  /** The changes the sheet marks unsigned with a figure in Budget PROJEKT, which `revenue` leaves out (FIN-007):
   * how many, their sum (null where one isn't an amount, or there are none), and the first 20 by name. */
  readonly unsigned: {
    readonly count: number;
    readonly revenue: string | null;
    /** Absent in a Plan from before they were named. */
    readonly changes?: readonly UnsignedChange[];
  };
  /** The sheet's own cost to date (Omkostninger i alt, til dato); null where blank or not an amount. */
  readonly costToDate: string | null;
  readonly needsAttention: boolean;
  /** What needs a person in the sheet: the import's error-severity exceptions. */
  readonly problems: readonly PlanProblem[];
  /** How many more there are than `problems` holds. */
  readonly moreProblems: number;
  /** Its costs line by line and its month columns, as the sheet records them. */
  readonly finances: Finances;
  /** The workbook's payment plan (Faktureringsskema) and hours (Timeregistrering): null or absent where it has none. */
  readonly paymentPlan?: PaymentPlan | null;
  readonly hours?: HoursPlan | null;
  /** The offer the project was sold on (Tilbud) and its calculation: null or absent where the workbook has none. */
  readonly offer?: Offer | null;
  /** Every change order in the revenue section, for Tillæg (lib/change-orders.ts); null or absent in a Plan from before
   * they were carried, which is not a sheet without any. */
  readonly changeOrders?: ChangeOrders | null;
}

/** A Budgetark's change orders (omnie_core::overview::ChangeOrders): the first 60 in the sheet's order, how many more,
 * whether a revenue row holding an error wasn't read as a line, so one may be missing, and whether the lines add up. */
export interface ChangeOrders {
  readonly items: readonly ChangeOrder[];
  readonly more: number;
  readonly rowsUnread: boolean;
  /** How its revenue lines stand against Indtægter i alt, each column the amounts rest on as the sheet sums it: only
   * "reconciled" lets their totals be known. Absent in a Plan from before it was checked, which isn't known to add up. */
  readonly reconciliation?: Reconciliation | null;
}

/** Every column in use checked, and adding up; one that doesn't; or one that can't be checked (its total blank, a cell
 * that isn't a figure, or more than one row reading as Indtægter i alt). */
export type Reconciliation = "reconciled" | "mismatch" | "total-blank" | "cell-unreadable" | "ambiguous-total";

/** One change order as the sheet has it: no date, and no signature but its label's words. */
export interface ChangeOrder {
  readonly label: string;
  /** The label's cell, "B5". */
  readonly cell: string;
  /** False where the label says it isn't signed; true where it doesn't, as Solgt counts it (FIN-007): not marked, which
   * the register never shows as signed. */
  readonly signed: boolean;
  /** Revideret projekt, or where blank, Budget PROJEKT plus Budget reg. */
  readonly amount: SheetValue;
  /** Indt. til dato: what the sheet says has been invoiced of it. */
  readonly toDate: SheetValue;
}

// The workbook's two other sheets (crates/omnie-core/src/sheets.rs). Every figure a SheetValue: blank, an exact
// decimal, a cell that isn't a figure, or too large. The customer's contact details are never read.

/** Why a sheet that is there couldn't be read: "no-header", "missing-columns" (`params.columns`) or "unreadable". */
export interface SheetProblem {
  readonly code: string;
  readonly params: Readonly<Record<string, string>>;
}

export interface Invoice {
  /** "YYYY-MM-DD" where the cell is a date, otherwise its text as written. */
  readonly date: string | null;
  readonly number: string | null;
  readonly amount: SheetValue;
}

export interface PaymentItem {
  readonly kind: "milestone" | "change-order";
  /** Empty where it was left out for looking like contact details. */
  readonly label: string;
  readonly cell: string;
  readonly inclVat: SheetValue;
  readonly exclVat: SheetValue;
  /** Null while not invoiced. */
  readonly invoice: Invoice | null;
}

export interface PaymentPlan {
  readonly sheet: string;
  readonly problem: SheetProblem | null;
  readonly contract: { readonly label: string; readonly cell: string; readonly amount: SheetValue } | null;
  readonly items: readonly PaymentItem[];
  readonly moreItems: number;
  /** Every row's amount ex. VAT, every invoiced amount, and the one less the other, added up exactly. */
  readonly total: SheetValue;
  readonly invoiced: SheetValue;
  readonly notInvoiced: SheetValue;
  /** Invoiced rows with a blank amount, which `invoiced` doesn't count. */
  readonly invoicedWithoutAmount: number;
  /** The sheet's own totals; null where it has no such line. */
  readonly stated: {
    readonly total: SheetValue | null;
    /** The stated total's row, 1-based: above the first change order, it is the instalments' subtotal. */
    readonly totalRow?: number | null;
    readonly invoiced: SheetValue | null;
    readonly notInvoiced: SheetValue | null;
  };
  /** The first change order's row, 1-based, of all of them. */
  readonly firstChangeOrderRow?: number | null;
  /** Other sheets in the workbook with the name, which weren't read. */
  readonly also?: readonly string[];
  /** The cells of totals that hold text, not a figure ("ca. 110.000"). */
  readonly unreadable?: readonly string[];
  readonly notes: readonly string[];
  readonly moreNotes: number;
  /** Texts left out for looking like contact details. */
  readonly withheld: number;
  readonly leftOut: boolean;
}

export interface HoursTask {
  readonly label: string;
  readonly cell: string;
  readonly hours: SheetValue;
  readonly warning: string | null;
}

export interface HoursSection {
  readonly label: string | null;
  readonly hours: SheetValue;
  readonly tasks: readonly HoursTask[];
}

export interface WeekFigures {
  readonly previous: SheetValue;
  readonly this: SheetValue;
  readonly change: SheetValue;
}

/** A line of the offer's price table (omnie_core::sheets::OfferLine): something offered, or a cost shared by all of it.
 * Prices as the table has them, incl. VAT. */
export interface OfferLine {
  readonly kind: "item" | "shared";
  readonly label: string;
  /** The line under it that says more, where it doesn't look like contact details. */
  readonly detail: string | null;
  readonly cell: string;
  /** 0 is a type the offer prices but doesn't include. */
  readonly quantity: SheetValue;
  readonly unit: SheetValue;
  readonly total: SheetValue;
}

/** What the offer's own calculation says (Budgetfordeling, or Gearing): `margin` a fraction, 0.375 for 37.5 %. */
export interface OfferCalculation {
  readonly sheet: string;
  readonly cost: SheetValue;
  readonly contribution: SheetValue;
  readonly margin: SheetValue;
  readonly hours: SheetValue;
  readonly gearing: SheetValue;
}

/** The offer the project was sold on (omnie_core::sheets::Offer). */
export interface Offer {
  readonly sheet: string;
  readonly problem: SheetProblem | null;
  readonly number: string | null;
  /** "YYYY-MM-DD". */
  readonly date: string | null;
  readonly validDays: number | null;
  readonly exclVat: SheetValue;
  readonly vat: SheetValue;
  readonly inclVat: SheetValue;
  readonly lines: readonly OfferLine[];
  readonly moreLines: number;
  /** Every line's total added up, against `inclVat`. */
  readonly linesTotal: SheetValue;
  readonly schedule: readonly { readonly label: string; readonly duration: string }[];
  readonly options: readonly { readonly group: string | null; readonly label: string; readonly cell: string; readonly price: SheetValue }[];
  readonly moreOptions: number;
  readonly terms: readonly string[];
  readonly moreTerms: number;
  readonly calculation: OfferCalculation | null;
  readonly withheld: number;
  readonly leftOut: boolean;
  readonly also: readonly string[];
}

/** Each figure null where the sheet has no such line, and blank where it isn't filled in (a block of 0s nobody has
 * filled in is blank, not 0). */
export interface HoursPlan {
  readonly sheet: string;
  readonly problem: SheetProblem | null;
  readonly budget: SheetValue | null;
  readonly offerCheck: SheetValue | null;
  readonly difference: SheetValue | null;
  readonly produced: SheetValue | null;
  readonly consumed: SheetValue | null;
  readonly deviation: SheetValue | null;
  readonly siteManager: SheetValue | null;
  readonly waiting: SheetValue | null;
  readonly weather: SheetValue | null;
  /** Percentages: 35 for 35 %. */
  readonly completionBudget: SheetValue | null;
  readonly completionActual: SheetValue | null;
  readonly week: { readonly produced: WeekFigures; readonly consumed: WeekFigures; readonly deviation: WeekFigures } | null;
  readonly fitters: SheetValue | null;
  readonly sections: readonly HoursSection[];
  readonly moreTasks: number;
  readonly tasksTotal: SheetValue;
  readonly leftOut: boolean;
  /** Labels and warnings held back for looking like contact details. */
  readonly withheld?: number;
  /** The cells of totals that hold text, not a figure ("ca. 40"). */
  readonly unreadable?: readonly string[];
  /** Other sheets in the workbook with the name, which weren't read. */
  readonly also?: readonly string[];
}

/** A change the sheet marks unsigned: its label as the sheet writes it, its figure in Budget PROJEKT (null where the
 * cell isn't an amount), and its label's cell ("B5"). */
export interface UnsignedChange {
  readonly label: string;
  readonly revenue: string | null;
  readonly cell: string;
}

/** One figure of a Budgetark: blank, an exact decimal string, a cell holding an error or text, or a sum too large
 * to write. Only `amount` is a figure; the others are shown as a dash with their reason, never as zero. */
export type SheetValue =
  | { readonly state: "blank" }
  | { readonly state: "amount"; readonly amount: string }
  | { readonly state: "error" }
  | { readonly state: "too-large" };

/** `left` is negative past the budget. */
export interface CostFigures {
  readonly budget: SheetValue;
  readonly toDate: SheetValue;
  readonly left: SheetValue;
  /** The Budgetark's own budget, where a budget edit made in Omnie stands in `budget` (lib/adjust.ts); never from Rust. */
  readonly sheetBudget?: SheetValue;
}

export interface CostLine {
  readonly number: string | null;
  readonly name: string;
  readonly labour: boolean;
  readonly figures: CostFigures;
  /** How the sheet's own budget came to be, column by column; absent where each is blank, or in a Plan from before. */
  readonly steps?: BudgetSteps;
  /** The budget edit made in Omnie that `figures.budget` is (lib/adjust.ts); never from Rust. */
  readonly edit?: PlacedEdit;
}

/** The columns before Revideret projekt: Budget SALG, Budget PROJEKT and Budget reg. An absent one is blank. */
export interface BudgetSteps {
  readonly sold?: SheetValue;
  readonly project?: SheetValue;
  readonly adjustment?: SheetValue;
}

/** One revenue line, the contract's or a change order's, column by column. */
export interface IncomeLine {
  readonly label: string;
  /** The label's cell, "B5". */
  readonly cell: string;
  /** False where the sheet says it isn't signed. */
  readonly signed: boolean;
  readonly steps: BudgetSteps;
  readonly revised: SheetValue;
  readonly toDate: SheetValue;
}

/** A budget edit on the line it is for: `changed` where the Budgetark's own figure is no longer the one it was when the
 * edit was made. Then it is used, and said, until the person keeps or removes it. (An edit made for another project of
 * the number is never put on a line: see `UnplacedEdit`.) */
export interface PlacedEdit {
  readonly edit: BudgetEdit;
  readonly changed: boolean;
}

/** Consecutive cost lines in one block of the sheet: under its own subtotal (`sheet`, named by `label`), the
 * other external costs, in-house labour, or the rest. */
export interface CostGroup {
  readonly kind: "sheet" | "other-external" | "labour" | "other";
  readonly label: string | null;
  readonly lines: readonly CostLine[];
  readonly total: CostFigures;
}

/** What a month column records: costs booked and revenue invoiced in it. */
export interface MonthFigures {
  readonly cost: SheetValue;
  readonly revenue: SheetValue;
}

export interface PlanMonth {
  /** "YYYY-MM", or null while the sheet doesn't say the year. */
  readonly month: string | null;
  readonly label: string;
  readonly figures: MonthFigures;
  /** Everything up to and including this month, Før opstart too. */
  readonly running: MonthFigures;
}

export interface Finances {
  /** What e-conomic has booked on none of the lines, where theirs are its own (lib/booked.ts); null where all of it is on one,
   * and absent where the lines are the sheet's. Never from Rust. */
  readonly unplaced?: string | null;
  readonly groups: readonly CostGroup[];
  readonly total: CostFigures;
  /** Every line's steps added up; absent as a line's are. */
  readonly totalSteps?: BudgetSteps;
  /** The contract and its change orders, in the sheet's order; absent in a Plan from before. */
  readonly income?: readonly IncomeLine[];
  readonly moreLines: number;
  readonly beforeStart: MonthFigures;
  readonly months: readonly PlanMonth[];
  readonly moreMonths: number;
  /** The sheet holds so much text that its lines and months were left out. */
  readonly leftOut: boolean;
  /** The month columns are out of order, repeat a month or have a heading that isn't one: they can't be placed. */
  readonly monthProblem: boolean;
  /** A month column without a month in its heading ("mdr") holds figures, which no month carries. */
  readonly unlabelledFigures: boolean;
  /** Two rows are labelled Indtægter i alt and which is the total can't be told (they disagree, or lines lie between
   * them): Før opstart's and the months' revenue are unknown for that,
   * not for a cell that isn't a figure. Absent in a Plan from before. */
  readonly revenueTotalsDisagree?: boolean;
}

export interface PlanProblem {
  readonly code: string;
  readonly cell: string | null;
  readonly params: Readonly<Record<string, string>>;
}

export interface EconomicRef {
  readonly connectionId: string;
  readonly connectionName: string;
  readonly sourceProjectId: string;
  readonly number: string;
  readonly name: string;
  readonly closed: boolean;
  readonly byNumber: boolean;
}

/** An instalment marked invoiced: how much, and the day it was planned for ("YYYY-MM-DD"), or null. */
export interface PlanMark {
  readonly due: string | null;
  readonly amount: string;
}

export interface ProjectRow {
  readonly key: string;
  readonly number: string;
  readonly name: string;
  readonly plan: Plan | null;
  readonly economic: EconomicRef | null;
  readonly revenue: Figure;
  readonly costBudget: Figure;
  readonly costToDate: Figure;
  readonly invoiced: Figure;
  readonly leftToInvoice: Figure;
  readonly budgetLeft: Figure;
  readonly status: Status;
  /** Where the project has budget edits made in Omnie (lib/adjust.ts), which the figures above already use; never
   * from Rust. */
  readonly adjusted?: Adjusted;
  /** The project's open commitments recorded in Omnie (commitments.rs, lib/commitments.ts), which its forecast counts, or why
   * they aren't known; the webview's alone, never from Rust and never sent anywhere. */
  readonly commitments?: readonly Commitment[] | CommitmentsUnknown;
  /** The Budgetark's plan as it is, where `plan` has e-conomic's booked costs on its lines (lib/booked.ts); the webview's
   * alone, never from Rust. */
  readonly sheetPlan?: Plan;
  /** What the project's budget approved in Omnie sells it for and lets it cost, where it counts by no Budgetark
   * (lib/own-projects.ts); the webview's alone, never from Rust. */
  readonly budget?: { readonly revenue: Figure; readonly cost: Figure };
  /** The instalments its payment plan in Omnie has marked invoiced, where nothing else says what is (lib/own-projects.ts). */
  readonly marks?: readonly PlanMark[];
  /** The months ("2026-11") its payment plan in Omnie has instalments in, invoiced or not, each once (lib/own-projects.ts). */
  readonly instalmentMonths?: readonly string[];
  /** Its Budgetark, where the office is done with it and its budget in Omnie counts (lib/own-projects.ts): nothing here is
   * from it. The webview's alone, never from Rust. */
  readonly doneWith?: Plan;
}

/** A project's budget edits: what the Budgetark itself says, and the edits that can't be used. */
export interface Adjusted {
  /** The cost budget, what is left of it and the status as the Budgetark alone gives them (as Rust sent them). */
  readonly sheetCostBudget: Figure;
  readonly sheetBudgetLeft: Figure;
  readonly sheetStatus: Status;
  /** How many edits are on a line, and how many of those lines the sheet has changed since. */
  readonly applied: number;
  readonly changed: number;
  /** The edits less the sheet's own figures on their lines, exactly; null where none is on a line. */
  readonly change: string | null;
  /** Edits whose line isn't in the sheet as it is now (gone, there twice, or not a figure): kept, but not used. */
  readonly unplaced: readonly UnplacedEdit[];
}

/** Why an edit isn't on a line: it was made for another project than the one with the number now (another project
 * took the number, or it was renamed), and isn't used until the person keeps it; the line is gone from the sheet, is
 * there twice, or no longer holds a figure; or the sheet has more lines than a Plan carries (100), or so much text that
 * its lines were left out, so the line can't be shown, whether it is there or not. `keep`: for another project's edit
 * whose line is in the sheet once and holds a figure, that figure now (null for a blank cell), so it can be kept. */
export interface UnplacedEdit {
  readonly edit: BudgetEdit;
  readonly why: "other-project" | "gone" | "twice" | "unreadable" | "not-shown";
  readonly keep?: string | null;
  /** For another project's edit with nothing to keep it on: why (its line is gone, there twice, not a figure, or not
   * shown). Then it can only be removed. */
  readonly cannot?: "gone" | "twice" | "unreadable" | "not-shown";
}
export type LiveProblem =
  | "not-configured"
  | "invalid-config"
  | "token-readable-by-others"
  | "pairings-unreadable"
  | "unreadable"
  /** The web version can't connect e-conomic yet (ADR-0009 W5): never sent by the desktop. */
  | "not-in-web"
  /** Served by the portal (W5b): the organization has no Connect token yet. Never sent by the desktop. */
  | "not-connected"
  /** Served by the portal (W5b): the session ended while e-conomic was being read. Never sent by the desktop. */
  | "signed-out"
  /** Served by the portal (W5b): the person switched organization in another tab while e-conomic was being read; the
   * list is read again. Never sent by the desktop. */
  | "organization-changed";
export type ReadProblem = "unauthorized" | "unavailable" | "rate-limited";
export type ConnectionProblem = "needs-reconnect" | "capability-missing" | "unavailable";
export type FileCode =
  | "folder-unreadable"
  | "too-many-files"
  | "too-large"
  | "unsupported"
  | "encrypted"
  | "unreadable"
  | "took-too-long"
  | "not-a-budgetark"
  | "duplicate-number"
  | "reader-not-started";
/** A cell in the sheet view (crates/omnie-files view.rs): text as a string, a boolean, a number's exact decimal text as
 * `{n}`, an Excel error as `{e}`; an empty cell is null. */
export type ViewCell = string | boolean | { readonly n: string } | { readonly e: string } | null;
/** A workbook as it is, for reading on screen: its sheets, and one sheet's values (or why it isn't shown). */
export interface WorkbookView {
  readonly format: "xlsx" | "xlsb" | "xls" | "ods" | "csv" | "json";
  readonly sheets: readonly { readonly name: string; readonly hidden: boolean }[];
  readonly sheet: {
    readonly index: number;
    readonly date1904: boolean;
    readonly rows: readonly (readonly ViewCell[])[];
    /** The shown cells' formulas, `[row, column, text]` without the leading "=": read, never run. */
    readonly formulas: readonly (readonly [number, number, string])[];
    /** Some couldn't be read or were too many: a cell without one may still have one. */
    readonly formulasLeftOut: boolean;
    readonly totalRows: number;
    readonly totalColumns: number;
  } | null;
  readonly problem: "too-large" | "unreadable" | null;
}
export type StaleReason = "project-not-loaded" | "connection-gone" | "source-gone";

export interface Portfolio {
  readonly liveProblem: LiveProblem | null;
  readonly readProblem: ReadProblem | null;
  readonly organizationName: string | null;
  readonly connections: readonly {
    readonly id: string;
    readonly name: string;
    readonly needsReconnect: boolean;
    readonly problem: ConnectionProblem | null;
    /** Whether a project's costs by type may be read through it (Fra e-conomic). */
    readonly canReadCosts: boolean;
    /** Whether what a project has invoiced may be read through it (Fra e-conomic). */
    readonly canReadInvoiced: boolean;
    /** Whether a project's invoices may be read one by one, with what is still to be paid (the payment plan). */
    readonly canReadInvoices: boolean;
  }[];
  readonly retrievedAt: string | null;
  /** e-conomic doesn't answer, and its figures here are the ones it gave at `retrievedAt` (the web build). */
  readonly held?: boolean;
  readonly projects: readonly ProjectRow[];
  readonly stale: readonly {
    readonly projectNumber: string;
    readonly connectionId: string;
    readonly sourceProjectId: string;
    readonly reason: StaleReason;
  }[];
  readonly unpaired: readonly {
    readonly connectionId: string;
    readonly sourceProjectId: string;
    readonly number: string;
    readonly name: string;
  }[];
  readonly budgetFolder: string | null;
  readonly files: { readonly read: number; readonly problems: readonly { readonly file: string; readonly code: FileCode }[] };
  readonly pairedByNumber: number;
  readonly totals: Totals;
}

/** The list's figures added up exactly; each says how many projects it covers. */
export interface Totals {
  readonly projects: number;
  readonly revenue: Figure;
  readonly revenueCounted: number;
  readonly invoiced: Figure;
  readonly invoicedCounted: number;
  readonly costToDate: Figure;
  readonly costBudget: Figure;
  readonly budgetLeft: Figure;
  readonly budgetCounted: number;
}

export interface Settings {
  readonly connectDir: string;
  readonly budgetFolder: string | null;
  readonly organizationName: string | null;
  readonly liveProblem: LiveProblem | null;
  /** Only where the desktop's settings file couldn't be read: where a save moved it, or null until one has. */
  readonly unreadableSettings?: { readonly keptAs: string | null };
}

export type PairOutcome = { readonly outcome: "paired" } | { readonly outcome: "taken"; readonly holder: string | null };

export type AiKind = "anthropic" | "openai-compatible";
export type AiLocation = "this-machine" | "internet";
export interface AiProvider {
  readonly id: string;
  readonly kind: AiKind;
  readonly baseUrl: string;
  readonly model: string;
  readonly location: AiLocation;
  readonly takesKey: boolean;
  readonly consented: boolean;
}
export interface AiSettings {
  readonly providers: readonly AiProvider[];
  readonly mcpConsented: boolean;
  readonly economicToAi: boolean;
  readonly economicMayLeave: boolean;
  readonly mcp: { readonly command: string; readonly args: readonly string[] };
}
export interface AiProviderInput {
  readonly id: string | null;
  readonly kind: AiKind;
  readonly baseUrl: string;
  readonly model: string;
  readonly takesKey: boolean;
}
export interface AiPreview {
  readonly id: number;
  readonly destination: string;
  readonly location: AiLocation;
  /** The headers' names; the key's header is named, its value never shown. */
  readonly headers: readonly string[];
  readonly keyHeader: string | null;
  /** The figures as they are in the body, laid out for reading. */
  readonly figures: string;
  readonly question: string;
  /** The exact bytes that will be sent. */
  readonly body: string;
}
export type AiStop = "complete" | "truncated" | "declined" | "other";
export interface AiAnswer {
  readonly text: string;
  readonly stop: AiStop;
}
/** What a setup code would set up (setup.rs), shown before anything is written. */
export interface SetupPreview {
  host: string;
  organizationId: string;
  organizationName: string | null;
  /** Whether it replaces the setup already on this computer. */
  replaces: boolean;
}

export interface Connecting {
  readonly status: "pending" | "connected" | "expired" | "failed";
  readonly connectionId: string | null;
  readonly expiresAt: string;
}
export type ConsentTarget = { readonly recipient: "provider"; readonly id: string } | { readonly recipient: "mcp" };

/** Bemanding: someone on the crew, with their trade if given. On the portal the plan is the organization's
 * (lib/crew-store.ts); the desktop app keeps one on this computer only (crew.rs), without users or days away. */
export interface CrewPerson {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  /** Their user in Omnie, in the shared plan: then their name is that user's. */
  readonly user?: string | null;
}
/** A person away in the shared plan, from a day to a day, both included: holiday or absent, never why. */
export interface CrewAway {
  readonly id: string;
  readonly person: string;
  readonly kind: "holiday" | "absent";
  readonly from: string;
  readonly to: string;
}
/** A person on a project for `weeks` weeks from the week starting Monday `from` (YYYY-MM-DD). The project is its
 * number, with its name as it was when planned. */
export interface CrewAssignment {
  readonly id: string;
  readonly person: string;
  readonly project: string;
  readonly projectName: string;
  readonly from: string;
  readonly weeks: number;
}
export interface CrewPlan {
  readonly people: readonly CrewPerson[];
  readonly assignments: readonly CrewAssignment[];
  /** Who is away, in the shared plan. */
  readonly away?: readonly CrewAway[];
  /** The shared plan's revision, as text. In a browser's own plan: which version of the file this plan was read from (a hash of its text). It is sent back with a save,
   * which is refused (`crew-changed`) if another window has saved since. The desktop has one window and sends none. */
  readonly revision?: string;
}

/** Disponeret (commitments.rs): something ordered and not yet invoiced, kept on this computer only and never sent
 * anywhere. The amount is an exact decimal above zero, to the øre; the cost line of the project's Budgetark it belongs
 * to and the month ("YYYY-MM") it is expected to be invoiced in are null where not given. */
export interface Commitment {
  readonly id: string;
  readonly description: string;
  readonly amount: string;
  readonly line: LineRef | null;
  readonly month: string | null;
}
/** The commitments while they can't be read, or aren't read yet: a forecast is missing then (lib/forecast.ts). */
export interface CommitmentsUnknown {
  readonly unknown: "commitments-unreadable" | "commitments-not-read";
}
/** Every project's commitments by its key (`ProjectRow.key`), and which save of the file they are: a save names it,
 * and is refused (`commitments-changed`) where the file has been saved since. */
export interface Commitments {
  readonly revision: number;
  readonly projects: Readonly<Record<string, readonly Commitment[]>>;
}

/** Månedsafslutning (closes.rs): a figure as a close keeps it, known as an exact decimal or missing with why (never 0). */
export type ClosedFigure = { readonly known: string } | { readonly missing: string };
/** A project as a close kept it: Omnie's own figures, and from e-conomic only a fingerprint (ADR-0002 decision 6). */
export interface ClosedProject {
  readonly key: string;
  readonly number: string;
  readonly expectedCost: ClosedFigure;
  readonly expectedResult: ClosedFigure;
  readonly ratio: ClosedFigure;
  /** The cost budget Hvor ender vi? used (the Budgetark's with the edits made in Omnie), and of that, the edits. */
  readonly budget: ClosedFigure;
  readonly edited: ClosedFigure;
  /** The Budgetark's approved revenue. */
  readonly revenue: ClosedFigure;
  /** What is ordered and not yet invoiced (Disponeret), in all and by line. */
  readonly ordered: ClosedFigure;
  /** Each cost line by its hash (lib/close-make.ts `lineHash`) and its budget, exactly; none where a budget couldn't be read. */
  readonly lines: readonly (readonly [string, string])[];
  /** What is ordered, by its line's hash (none: on no line). */
  readonly onOrder: readonly { readonly line: string | null; readonly amount: string }[];
  /** Null for a project not paired with e-conomic. */
  readonly economic: { readonly fingerprint: Fingerprint } | { readonly notRead: string } | null;
}
/** e-conomic's figures for the closed months, as a keyed hash (closes.rs): the scheme ("hmac-sha256/1"), which key (`keyId`, its id,
 * never the key), the MAC and how many values went in. */
export interface Fingerprint {
  readonly scheme: string;
  /** Which key it was made with: the key's id, never the key. */
  readonly keyId: string;
  readonly mac: string;
  readonly count: number;
}
/** The key fingerprints are made with: 32 random bytes and an id, both lowercase hex, kept on this computer only (the keychain, or
 * its own file closes.key; in the web build its own file in OPFS), never in the closes' files and never sent anywhere. */
export interface FingerprintKey {
  readonly id: string;
  readonly key: string;
}
/** A close as the webview sends it; the rules stamp when it was made. */
export interface NewClose {
  readonly id: string;
  /** "YYYY-MM". */
  readonly period: string;
  readonly calculation: number;
  /** The close of the same month this one restates (replaces), or null for the month's first. */
  readonly restates: string | null;
  readonly projects: readonly ClosedProject[];
}
export interface Close extends NewClose {
  /** When it was made, in UTC ("2026-12-13T10:40:12Z"). */
  readonly madeAt: string;
  /** Who made it, where the closes are the organization's (lib/shared-kept.ts); on a computer's own, no one is named. */
  readonly madeBy?: string | null;
}
/** Every close, in the order made, never changed or removed, and which save of the file they are. */
export interface Closes {
  readonly revision: number;
  readonly closes: readonly Close[];
}

/** A paired project's own e-conomic figures, read when asked (economic.rs): never kept, never sent to an AI. */
export interface EconomicCostLine {
  readonly number: string | null;
  readonly name: string | null;
  readonly amount: string;
}
/** One invoice or credit note of a paired project, as e-conomic has it (project-invoices): amounts in the read's
 * currency, a credit note's negative; the remainder is what is still to be paid, incl. VAT, 0 once settled. */
export interface EconomicInvoice {
  readonly number: string;
  readonly date: string;
  readonly dueDate: string | null;
  readonly netAmount: string;
  readonly grossAmount: string;
  readonly remainder: string;
}
export interface EconomicProject {
  readonly from: string;
  readonly to: string;
  readonly currency: string;
  /** Null where the connection doesn't give costs by cost type. */
  readonly lines: readonly EconomicCostLine[] | null;
  readonly total: string | null;
  /** Null where the connection doesn't give what was invoiced. */
  readonly netInvoiced: string | null;
  readonly invoiceCount: number | null;
  readonly retrievedAt: string;
  /** The invoices one by one, where they were asked for and given; absent or null otherwise. */
  readonly invoices?: readonly EconomicInvoice[] | null;
  /** Why they couldn't be read (a code the page says in words), the rest of the read still shown. */
  readonly invoicesError?: string | null;
}

/** Which cost line of a Budgetark: its number in the sheet (if any) and its name, as the Plan gives them. */
export interface LineRef {
  readonly number: string | null;
  readonly name: string;
}
/** A line's revised budget set in Omnie, the organization's where someone is signed in (lib/shared-kept.ts), else on this computer
 * only (budget_edits.rs): the project's number, with its
 * name and Budgetark file as they were then, the amount (an exact decimal, zero or more, to the øre), an optional
 * note, the Budgetark's own figure when it was set (null for a blank cell), and when (UTC). Never written to the
 * Budgetark, never sent to e-conomic or an AI. */
export interface BudgetEdit {
  readonly project: string;
  readonly projectName: string;
  readonly file: string;
  readonly line: LineRef;
  readonly amount: string;
  readonly note: string;
  readonly sheet: string | null;
  readonly at: string;
}
export interface BudgetEdits {
  readonly edits: readonly BudgetEdit[];
}
/** Which project an edit is for: its Budgetark's number, name and file as the Plan gives them now. */
export interface ProjectId {
  readonly project: string;
  readonly projectName: string;
  readonly file: string;
}
/** A newer version, as update_check answers (update.rs): the feed's version, notes and publication time. */
export interface UpdateOffer {
  readonly version: string;
  readonly notes: string | null;
  readonly date: string | null;
}
/** The download's progress, as update_install sends it. */
export type UpdateProgress =
  | { readonly event: "Started"; readonly data: { readonly contentLength: number | null } }
  | { readonly event: "Progress"; readonly data: { readonly chunkLength: number } }
  | { readonly event: "Finished" };

/** Where the web build's Budgetarks come from, as `web_source` answers: a folder the browser may read, or files copied into it. */
export interface WebSource {
  readonly mode: "folder" | "files" | null;
  /** The folder's name, or "budgetark/" for copied files. */
  readonly name: string | null;
  /** For a folder: whether the browser lets the page read it now. "prompt" is a button for the person to press. */
  readonly permission: "granted" | "prompt" | "denied" | null;
  /** How many Budgetark files are copied in. */
  readonly copied: number;
  /** Whether the saved settings can't be used (they are reported, not replaced). */
  readonly settingsUnreadable: boolean;
}
/** One file of the Budgetark source, without what is in it. */
export interface BudgetFileAt {
  readonly file: string;
  readonly size: number;
  /** When it was last changed; a copy's, when it was added. */
  readonly modified: string;
}
/** What the browser keeps for the web build, as `web_storage` answers. */
export interface WebStorage {
  /** Whether the browser promised to keep it (`navigator.storage.persist()`); if not, it may clear it when short of space. */
  readonly persistent: boolean;
  readonly usage: number | null;
  readonly quota: number | null;
}
/** What adding files did: how many were kept, and the files that weren't, each with its code. */
export type RefusedCode = "too-large" | "unsupported" | "too-many-files" | "unreadable" | "storage-full";
export interface AddedFiles {
  readonly added: number;
  readonly refused: readonly { readonly file: string; readonly code: RefusedCode }[];
}

/** The files the person's own records are kept in, which another tab's change notice (`onExternalChange`) names: the
 * desktop's names (crates/omnie-local), the web build's too. */
export const RECORD_FILES = {
  edits: "budget-edits.json",
  phases: "phases.json",
  crew: "crew.json",
  commitments: "commitments.json",
  closesKey: "closes.key",
} as const;
/** Whether a file is a month's closes (closes.rs: `closes-2026-11.json`). */
export const isClosesFile = (file: string): boolean => /^closes-\d{4}-\d{2}\.json$/.test(file);
/** Whether a change notice is for one of the records, which their own views read again, and not for the list. */
export const isRecordFile = (file: string): boolean => (Object.values(RECORD_FILES) as string[]).includes(file) || isClosesFile(file);

export { capabilities, onExternalChange };

/** What saving an export answers: where it was saved (the desktop: the file's path; the web build's save dialog: the
 * file's name), `downloaded` where the web build handed it to the browser as a download (which names and places it as
 * the browser does), or null where the person closed the dialog. */
export type Saved = string | { readonly downloaded: string } | null;

export const api = {
  portfolio: () => invoke<Portfolio>("portfolio"),
  settings: () => invoke<Settings>("settings"),
  pair: (number: string, connectionId: string, sourceProjectId: string, replaces: string | null) =>
    invoke<PairOutcome>("pair", { number, connectionId, sourceProjectId, replaces }),
  unpair: (number: string, forget: boolean) => invoke<null>("unpair", { number, forget }),
  chooseBudgetFolder: () => invoke<string | null>("choose_budget_folder"),
  /** The web build only (`capabilities.addFiles`): copies Budgetark files the person picked into the browser's storage. */
  addBudgetFiles: (files: readonly File[]) => invoke<AddedFiles>("add_budget_files", { files }),
  /** The web build only (`capabilities.browserStorage`). */
  webSource: () => invoke<WebSource>("web_source"),
  /** The web build only: asks the browser to let the page read the kept folder again; answers whether it did. Only a click
   * may call it. */
  allowBudgetFolder: () => invoke<"granted" | "prompt" | "denied">("allow_budget_folder"),
  /** The web build only. */
  webStorage: () => invoke<WebStorage>("web_storage"),
  /** The web build only (and the demo): the source's files, with when each was changed. */
  budgetFiles: () => invoke<readonly BudgetFileAt[]>("budget_files"),
  /** The web build only: one file of the source as it is. */
  budgetFileBytes: (file: string) => invoke<Uint8Array>("budget_file_bytes", { file }),
  /** The web build only: the project a picked file is the Budgetark of, before it is added. */
  identifyBudgetBytes: (file: string, bytes: Uint8Array) =>
    invoke<{ readonly number: string; readonly name: string }>("identify_budget_bytes", { file, bytes }),
  /** The web build, where the Budgetarks are added files: removes Omnie's copy of one. Never a folder's file. */
  removeBudgetFile: (file: string) => invoke<null>("remove_budget_file", { file }),
  aiSettings: () => invoke<AiSettings>("ai_settings"),
  aiSaveProvider: (input: AiProviderInput) => invoke<AiSettings>("ai_save_provider", { input }),
  aiRemoveProvider: (id: string) => invoke<AiSettings>("ai_remove_provider", { id }),
  // The key goes to the Rust side and into the keychain; it is never read back.
  aiSetKey: (id: string, key: string) => invoke<null>("ai_set_key", { id, key }),
  aiSetConsent: (target: ConsentTarget, given: boolean) => invoke<AiSettings>("ai_set_consent", { target, given }),
  /** `project`: a project's key, to ask about that project with its figures alone. */
  aiPrepare: (providerId: string, question: string, project?: string) =>
    invoke<AiPreview>("ai_prepare", { providerId, question, project: project ?? null }),
  aiSend: (id: number) => invoke<AiAnswer>("ai_send", { id }),
  // Opens e-conomic in the person's browser; the link itself stays on the Rust side.
  connectEconomic: (organizationName: string) => invoke<Connecting>("connect_economic", { organizationName }),
  /** Sets Omnie Connect up from a setup code (setup.rs). The code holds a key: it goes to Rust and isn't kept here. */
  connectSetup: (code: string, replace: boolean) => invoke<void>("connect_setup", { code, replace }),
  /** Where a setup code points, writing nothing: the host and organization, never the key. */
  connectSetupCheck: (code: string) => invoke<SetupPreview>("connect_setup_check", { code }),
  connectEconomicStatus: () => invoke<Connecting | null>("connect_economic_status"),
  // Asks where to save an export with the system's dialog and saves it: the saved file's name, or null if
  // cancelled. The webview only suggests a plain file name; the path stays on the Rust side.
  saveExport: (name: string, content: string) => invoke<Saved>("save_export", { name, content }),
  /** A workbook's bytes, as `saveWorkbook` would save them (the web build and the demo): to open it in Regneark. */
  workbookBytes: (book: Book) => invoke<Uint8Array>("write_workbook", { book }),
  saveWorkbook: (name: string, book: Book) => invoke<Saved>("save_workbook", { name, book }),
  /** A PDF (an offer, module 2), written by the same Rust writer in the web build's worker. The desktop app has no
   * command for it yet: it has no calculations to make an offer from. */
  saveDocument: (name: string, document: PdfDocument) => invoke<Saved>("save_document", { name, document }),
  crew: () => invoke<CrewPlan>("crew"),
  /** Saves the whole plan; answers with it as saved. */
  crewSave: (plan: CrewPlan) => invoke<CrewPlan>("crew_save", { plan, base: plan.revision ?? null }),
  budgetEdits: () => invoke<BudgetEdits>("budget_edits"),
  /** Sets a line's revised budget (`amount` an exact decimal), stamped by Rust; answers with every edit as saved. */
  /** `at`: the time the edit was first made, where it is kept as it is (Behold justering) or put back (Fortryd);
   * null stamps it now. */
  budgetEditSet: (who: ProjectId, line: LineRef, amount: string, note: string, sheet: string | null, at: string | null = null) =>
    invoke<BudgetEdits>("budget_edit_set", { who, line, amount, note, sheet, at }),
  budgetEditRemove: (project: string, line: LineRef) => invoke<BudgetEdits>("budget_edit_remove", { project, line }),
  /** The projects' phases (phases.rs), kept on this computer only. */
  phases: () => invoke<Phases>("phases"),
  /** Sets a project's phase from `from` (YYYY-MM-DD, today or earlier), recorded by Rust; answers with every change
   * as saved. */
  phaseSet: (project: string, projectName: string, phase: Phase, from: string) =>
    invoke<Phases>("phase_set", { project, projectName, phase, from }),
  /** Removes one of a project's changes (Fortryd); answers with the rest as saved. */
  phaseRemove: (project: string, id: number) => invoke<Phases>("phase_remove", { project, id }),
  /** Every project's open commitments (commitments.rs), kept on this computer only. */
  commitments: () => invoke<Commitments>("commitments"),
  /** Saves one project's commitments, whole (none takes it out), made from the file's revision `base`; answers with every
   * project's as saved. */
  commitmentsSave: (project: string, commitments: readonly Commitment[], base: number) =>
    invoke<Commitments>("commitments_save", { project, commitments, base }),
  /** One month's closes: its close and its restatements (closes.rs, `closes-2026-11.json`), kept on this computer only. */
  closes: (period: string) => invoke<Closes>("closes", { period }),
  /** Adds a close, made from the file's revision `base`; answers with every close as saved. */
  closesSave: (close: NewClose, base: number) => invoke<Closes>("closes_save", { close, base }),
  /** The web build (`capabilities.backendFingerprints` false): the closes' fingerprint key kept in its storage;
   * `closes-key-missing` where there is none. */
  closesKey: () => invoke<FingerprintKey>("closes_key"),
  /** The web build: keeps the key offered (made from the page's own random bytes) where none is kept yet; answers with the key kept. */
  closesKeyCreate: (offered: FingerprintKey) => invoke<FingerprintKey>("closes_key_create", { offered }),
  /** The desktop (`capabilities.backendFingerprints`): the id of the key kept in Rust, made first with `create` where there is
   * none; never the key. `closes-key-missing` where there is none. */
  closesKeyId: (create: boolean) => invoke<string>("closes_key_id", { create }),
  /** The desktop: a fingerprint of e-conomic's values for a month, made in Rust under the key kept there. */
  closesFingerprint: (period: string, currency: string, values: readonly string[], version: number) =>
    invoke<Fingerprint>("closes_fingerprint", { period, currency, values, version }),
  /** Reads e-conomic now, for one paired project: its costs by type and net invoicing, to `to` (YYYY-MM-DD). */
  /** One file of the Budgetark source, as it is: its sheets and one sheet's values (the first shown sheet without `sheet`). */
  viewWorkbook: (file: string, sheet?: number) => invoke<WorkbookView>("view_workbook", { file, sheet: sheet ?? null }),
  /** A workbook the person picked, by its bytes (the web build's and the demo's, to import a sales calculation): its first
   * sheet that isn't hidden. `file` names its format ("import.xlsx"). */
  viewWorkbookBytes: (file: string, bytes: Uint8Array) => invoke<WorkbookView>("view_workbook_bytes", { file, bytes }),
  /** With `invoices` (only where the connection can give them, `canReadInvoices`), the invoices one by one too. */
  economicProject: (key: string, to: string, invoices = false) => invoke<EconomicProject>("economic_project", { key, to, invoices }),
  /** The web build served by the portal: starts the organization's pairings over where the file can't be read (W5b). */
  webPairingsReset: () => invoke<null>("web_pairings_reset"),
  /** The web build served by the portal: clears the signed-in person's own files in this browser, before signing out (W3b). */
  webClearOwn: () => invoke<null>("web_clear_own"),
  /** Checks the release feed (update.rs): a newer version, or null. Rejects with { problem, detail }. */
  updateCheck: () => invoke<UpdateOffer | null>("update_check"),
  /** Downloads, verifies and installs the version the last check found, its progress down `onEvent`. */
  updateInstall: (onEvent: Channel<UpdateProgress>) => invoke<null>("update_install", { onEvent }),
  /** Starts the app again, once an update is installed (update.rs). It doesn't answer: the app closes. */
  restart: () => invoke<null>("restart"),
};

// A failed command's code, for the error line. Tauri rejects with the string the command returned.
export function errorCode(error: unknown): string {
  return typeof error === "string" && /^[a-z0-9 :./_-]{1,200}$/i.test(error) ? error : "unexpected";
}
