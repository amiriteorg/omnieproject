import { z } from "zod";
import { AmountString, CurrencyCode, figureOf, MoneyJson, RatioString, SourceStatus } from "./base.ts";

// The workspace API behind the web app (WEB-001): portfolio, project workspace, change orders, monthly
// close, analysis and integrations. Same rules as the rest of the contract: money as decimal strings,
// unknown figures with their reason, and source freshness next to every source figure.

const M = MoneyJson;
const FM = figureOf(MoneyJson);
const P = figureOf(RatioString);

export const PeriodJson = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "a month, YYYY-MM");

export const PhaseJson = z.enum([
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
]);

// Codes the client localizes; params fill the message.
export const IssueJson = z.object({
  code: z.string(),
  severity: z.enum(["info", "warning", "error"]),
  params: z.record(z.string(), z.string()),
  cell: z.string().nullable(),
  file: z.string().nullable(),
});
export type IssueJson = z.infer<typeof IssueJson>;

export const ApprovalJson = z.object({ by: z.string(), at: z.iso.datetime(), rationale: z.string() });

export const WorkspaceInfoJson = z.object({
  organization: z.object({ id: z.string(), name: z.string(), currency: CurrencyCode }),
  source: z.object({ kind: z.enum(["synthetic", "workbooks"]), files: z.number().int(), projects: z.number().int() }),
  periods: z.array(PeriodJson),
  defaultPeriod: PeriodJson,
  demo: z.object({ enabled: z.boolean(), sourceOnline: z.boolean() }),
  user: z.object({ id: z.string() }),
  // Whether this server takes workbook uploads (Import).
  imports: z.boolean(),
  // Where booked cost and invoicing come from: e-conomic through Omnie Connect (in the demo, its stand-in), or
  // the Budgetarks' own month columns, for an organization whose e-conomic can't give them by cost type and
  // month yet (INT-003). The app says which.
  actuals: z.enum(["economic", "workbooks"]),
});
export type WorkspaceInfoJson = z.infer<typeof WorkspaceInfoJson>;

export const ForecastStatusJson = z.enum(["auto", "draft", "approved"]);

// One project's headline figures for a period: what the portfolio and the project overview show.
export const ProjectFiguresJson = z.object({
  sold: z.object({ revenue: M, cost: M, db: M, dg: P, fromBudget: z.boolean() }),
  budget: z.object({ revenue: M, cost: M, db: M, dg: P }),
  // Contract plus approved changes: in the pilot's sheets, Budget PROJEKT.
  approvedRevenue: M,
  pendingRevenue: M,
  // Revenue the forecast adds on top of the contract (the regulation, Budget reg.).
  regulatedRevenue: M,
  booked: FM,
  invoiced: FM,
  eac: FM,
  forecast: figureOf(z.object({ revenue: M, db: M, dg: P })),
  // Against the approved budget.
  variance: figureOf(z.object({ db: M, cost: M, dgPoints: P })),
  // Against what was sold (sold.fromBudget says when the approved budget stood in): the forecast, or for a
  // finished project its booked outcome, minus the sale.
  salesVariance: figureOf(z.object({ revenue: M, cost: M, db: M, dgPoints: P })),
  costProgress: P,
  uninvoiced: figureOf(z.object({ amount: M, overbilled: z.boolean() })),
  wip: figureOf(z.object({ recognizedRevenue: M, overUnderInvoiced: M })),
  forecastStatus: ForecastStatusJson,
  source: SourceStatus,
});
export type ProjectFiguresJson = z.infer<typeof ProjectFiguresJson>;

export const ProjectHeadJson = z.object({
  id: z.string(),
  number: z.string(),
  name: z.string(),
  description: z.string(),
  currency: CurrencyCode,
  // Derived from the figures until phases are recorded; null while the source figures it needs are unknown.
  phase: PhaseJson.nullable(),
  activity: z.object({ first: PeriodJson.nullable(), last: PeriodJson.nullable() }),
});

export const PortfolioRowJson = ProjectHeadJson.extend({ figures: ProjectFiguresJson, issues: z.array(IssueJson) });

export const PortfolioJson = z.object({
  period: PeriodJson,
  computedAt: z.iso.datetime(),
  totals: z.object({
    approvedRevenue: M,
    budgetDb: M,
    budgetDg: P,
    forecastRevenue: FM,
    forecastDb: FM,
    forecastDg: P,
    dbVariance: FM,
    // Against what was sold, over the projects with a sales calculation only (counts.withSales).
    salesDbVariance: FM,
    soldDb: M,
    soldDg: P,
    booked: FM,
    invoiced: FM,
    overUnderInvoiced: FM,
    backlog: FM,
    // Projects whose figures are unknown, which make the totals that depend on them unknown.
    missing: z.array(z.string()),
  }),
  counts: z.object({
    notStarted: z.number().int(),
    active: z.number().int(),
    finished: z.number().int(),
    withWarnings: z.number().int(),
    // Projects with their own sales calculation (Budget SALG).
    withSales: z.number().int(),
  }),
  projects: z.array(PortfolioRowJson),
  source: SourceStatus,
});
export type PortfolioJson = z.infer<typeof PortfolioJson>;

export const CostGroupJson = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sheet"), label: z.string() }),
  z.object({ kind: z.enum(["other-external", "labour", "other"]) }),
]);

export const CategoryRowJson = z.object({
  id: z.string(),
  number: z.string().nullable(),
  name: z.string(),
  group: CostGroupJson,
  labour: z.boolean(),
  sold: M.nullable(),
  original: M,
  approved: M,
  // The project manager's regulated estimate (a draft revision), if there is one.
  revised: M.nullable(),
  booked: FM,
  incurredUnbooked: M,
  openCommitments: M,
  remaining: FM,
  eac: FM,
  variance: FM, // EAC − approved budget
  soldVariance: FM.nullable(), // EAC − sold, where the sheet has a sales calculation
  progress: P,
  overrun: z.boolean(),
});
export type CategoryRowJson = z.infer<typeof CategoryRowJson>;

export const BridgeStepJson = z.enum([
  "contract",
  "scope-revenue",
  "forecast-assumptions",
  "budget-revisions",
  "execution",
  "estimate-change",
]);

export const MonthPointJson = z.object({ month: PeriodJson, booked: M, invoiced: M, bookedToDate: M, invoicedToDate: M });

export const ChangeOrderStatusJson = z.enum(["draft", "submitted", "approved", "rejected", "disputed", "withdrawn"]);

export const ChangeOrderJson = z.object({
  id: z.string(),
  number: z.string(),
  title: z.string(),
  kind: z.enum(["tillaeg", "tilvalg", "aftaleseddel"]),
  origin: z.enum(["change", "other"]),
  status: ChangeOrderStatusJson,
  revenue: M,
  costTracked: z.boolean(),
  version: z.number().int(),
  decision: ApprovalJson.nullable(),
  provenance: z.string().nullable(),
  transitions: z.array(ChangeOrderStatusJson),
});
export type ChangeOrderJson = z.infer<typeof ChangeOrderJson>;

export const AssumptionJson = z.object({
  id: z.string(),
  label: z.string(),
  status: z.enum(["proposed", "approved", "rejected"]),
  revenue: M,
  decision: ApprovalJson.nullable(),
  version: z.number().int(),
  provenance: z.string().nullable(),
});

export const BudgetVersionJson = z.object({
  id: z.string(),
  seq: z.number().int(),
  kind: z.enum(["sold", "original", "revision"]),
  status: z.enum(["draft", "approved"]),
  revenue: M,
  cost: M,
  db: M,
  dg: P,
  hours: z.string().nullable(),
  approval: ApprovalJson.nullable(),
  provenance: z.string().nullable(),
});

export const ForecastLineJson = z.object({ categoryId: z.string(), incurredUnbooked: M, openCommitments: M, uncommittedRemaining: M });

export const ForecastJson = z.object({
  period: PeriodJson,
  status: ForecastStatusJson,
  // The version shown, which a save must name: a save against a newer version is refused (FIN-013).
  seq: z.number().int().positive().nullable(),
  note: z.string(),
  approval: ApprovalJson.nullable(),
  lines: z.array(ForecastLineJson),
  versions: z.array(
    z.object({
      id: z.string(),
      seq: z.number().int(),
      period: PeriodJson,
      status: z.enum(["draft", "approved"]),
      createdBy: z.string(),
      createdAt: z.iso.datetime(),
      approval: ApprovalJson.nullable(),
    }),
  ),
});

export const HistoryEntryJson = z.object({
  seq: z.number().int(),
  at: z.iso.datetime(),
  actor: z.string(),
  action: z.string(),
  details: z.record(z.string(), z.string()),
});

export const ProjectWorkspaceJson = z.object({
  project: ProjectHeadJson.extend({ link: z.object({ connectionId: z.string(), sourceProjectId: z.string() }) }),
  period: PeriodJson,
  computedAt: z.iso.datetime(),
  calculationVersion: z.string(),
  figures: ProjectFiguresJson,
  categories: z.array(CategoryRowJson),
  // Source cost types no category maps to. Counted in the totals, never dropped (FIN-011).
  unmapped: z.array(z.object({ costTypeNumber: z.string().nullable(), costTypeName: z.string().nullable(), booked: M })),
  bridge: figureOf(z.object({ start: M, steps: z.array(z.object({ step: BridgeStepJson, amount: M })), end: M })),
  months: figureOf(z.array(MonthPointJson)),
  budgets: z.array(BudgetVersionJson),
  changeOrders: z.array(ChangeOrderJson),
  assumptions: z.array(AssumptionJson),
  forecast: ForecastJson,
  history: z.array(HistoryEntryJson),
  issues: z.array(IssueJson),
});
export type ProjectWorkspaceJson = z.infer<typeof ProjectWorkspaceJson>;

export const EntriesJson = z.object({
  period: PeriodJson,
  items: z.array(
    z.object({
      entryNumber: z.number().int(),
      date: z.iso.date(),
      accountNumber: z.number().int(),
      costTypeNumber: z.string().nullable(),
      categoryId: z.string().nullable(),
      text: z.string(),
      amount: M,
    }),
  ),
  // Unknown when the source can't be read, and incomplete when there are more entries than one listing shows.
  total: FM,
  truncated: z.boolean(),
  source: SourceStatus,
});
export type EntriesJson = z.infer<typeof EntriesJson>;

export const ChangeOrderListJson = z.object({
  items: z.array(ChangeOrderJson.extend({ project: z.object({ id: z.string(), number: z.string(), name: z.string() }) })),
  assumptions: z.array(AssumptionJson.extend({ project: z.object({ id: z.string(), number: z.string(), name: z.string() }) })),
});
export type ChangeOrderListJson = z.infer<typeof ChangeOrderListJson>;

export const SignOffJson = z.object({ by: z.string(), at: z.iso.datetime() });

export const CloseJson = z.object({
  period: PeriodJson,
  approval: ApprovalJson.nullable(),
  projects: z.array(
    z.object({
      id: z.string(),
      number: z.string(),
      name: z.string(),
      phase: PhaseJson.nullable(),
      forecastStatus: ForecastStatusJson,
      eac: FM,
      forecastDb: FM,
      checks: z.array(IssueJson),
      pm: SignOffJson.nullable(),
      finance: SignOffJson.nullable(),
    }),
  ),
  ready: z.boolean(),
});
export type CloseJson = z.infer<typeof CloseJson>;

export const AnalysisJson = z.object({
  period: PeriodJson,
  projects: z.array(
    z.object({
      id: z.string(),
      number: z.string(),
      name: z.string(),
      revenue: M,
      originalCost: M,
      finalCost: M,
      costVariance: M,
      originalDg: P,
      finalDg: P,
      dgPoints: P,
      // Against the sales calculation (Budget SALG), for projects that have one.
      sales: z.object({ cost: M, dg: P, costVariance: M, dgPoints: P }).nullable(),
    }),
  ),
  categories: z.array(
    z.object({
      key: z.string(),
      number: z.string().nullable(),
      name: z.string(),
      projects: z.number().int(),
      original: M,
      revised: M,
      actual: M,
      variance: M, // actual − original
      variancePercent: P,
      // Over the projects with a sales calculation only, so sold and actual compare like with like.
      sales: z.object({ projects: z.number().int(), sold: M, actual: M, variance: M, variancePercent: P }).nullable(),
    }),
  ),
  totals: z.object({
    revenue: M,
    originalCost: M,
    finalCost: M,
    originalDg: P,
    finalDg: P,
    sales: z.object({ projects: z.number().int(), soldCost: M, finalCost: M, soldDg: P, finalDg: P }).nullable(),
  }),
  source: SourceStatus,
});
export type AnalysisJson = z.infer<typeof AnalysisJson>;

export const IntegrationsJson = z.object({
  connections: figureOf(
    z.array(
      z.object({
        id: z.string(),
        provider: z.string(),
        displayName: z.string(),
        status: z.string(),
        capabilities: z.array(z.string()),
        connectedAt: z.iso.datetime(),
        lastSuccessfulReadAt: z.iso.datetime().nullable(),
      }),
    ),
  ),
  sourceProjects: figureOf(
    z.array(z.object({ sourceProjectId: z.string(), number: z.string(), name: z.string(), linkedProjectId: z.string().nullable() })),
  ),
  mappings: z.array(
    z.object({ costTypeNumber: z.string().nullable(), names: z.array(z.string()), projects: z.number().int(), categoryId: z.string() }),
  ),
  imports: z.array(
    z.object({
      file: z.string(),
      projectNumber: z.string().nullable(),
      skipped: z.enum(["not-budgetark", "unreadable", "duplicate", "import-errors", "empty"]).nullable(),
      issues: z.array(IssueJson),
    }),
  ),
});
export type IntegrationsJson = z.infer<typeof IntegrationsJson>;

// Importing a Budgetark (IMP-002): a preview of what was read and what importing it would change, before
// anything is. A sheet's figures are shown as the sheet has them, so they can be checked against it.
export const ImportColumnJson = z.enum(["sold", "project", "adjustment", "revised", "toDate", "beforeStart"]);

export const LayoutProblemJson = z.object({
  code: z.enum(["no-header", "missing-columns", "no-title", "missing-rows"]),
  params: z.record(z.string(), z.string()),
});

const ProjectLinkJson = z.object({ id: z.string(), number: z.string(), name: z.string() });

export const ImportStatusJson = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new") }),
  // Replacing starts the project over from the new sheet; `decisions` says how many demo decisions that undoes.
  z.object({ kind: z.literal("replace"), project: ProjectLinkJson, decisions: z.number().int() }),
  z.object({ kind: z.literal("unchanged"), project: ProjectLinkJson }),
  z.object({ kind: z.literal("blocked"), project: ProjectLinkJson, reason: z.enum(["closed", "approved-forecast"]) }),
  z.object({ kind: z.literal("rejected"), reason: z.enum(["not-budgetark", "unreadable", "import-errors", "empty"]) }),
  // Committed: the preview stays readable until it expires, and can't be committed again.
  z.object({ kind: z.literal("imported"), project: ProjectLinkJson, replaced: z.boolean() }),
]);
export type ImportStatusJson = z.infer<typeof ImportStatusJson>;

const SheetTotalsJson = z.object({ revenue: M.nullable(), cost: M.nullable(), db: M.nullable(), dg: P });
const MonthSpanJson = z.object({ first: PeriodJson.nullable(), last: PeriodJson.nullable(), count: z.number().int() });

export const ImportPreviewJson = z.object({
  id: z.string(),
  file: z.string(),
  bytes: z.number().int(),
  sha256: z.string(),
  expiresAt: z.iso.datetime(),
  status: ImportStatusJson,
  // Every sheet in the workbook, which one was used, and why the others weren't.
  sheets: z.array(
    z.object({ name: z.string(), hidden: z.boolean(), used: z.boolean(), unreadable: z.boolean(), problem: LayoutProblemJson.nullable() }),
  ),
  // For a file without a Budgetark: why the sheet that came closest isn't one.
  problem: LayoutProblemJson.nullable(),
  project: z
    .object({
      number: z.string(),
      name: z.string(),
      description: z.string(),
      months: MonthSpanJson,
      // The sheet's totals per column: Indtægter i alt and Omkostninger i alt.
      columns: z.object({ sold: SheetTotalsJson, project: SheetTotalsJson, revised: SheetTotalsJson, toDate: SheetTotalsJson }),
      categories: z.number().int(),
      changes: z.number().int(),
      unsignedChanges: z.number().int(),
      hasSales: z.boolean(),
    })
    .nullable(),
  layout: z
    .object({
      sheet: z.string(),
      headerRow: z.number().int(),
      labelColumn: z.string(),
      columns: z.array(z.object({ role: ImportColumnJson, cell: z.string(), header: z.string(), variant: z.boolean() })),
      missing: z.array(ImportColumnJson),
      months: z.array(z.object({ cell: z.string(), header: z.string(), month: PeriodJson.nullable() })),
      ignored: z.array(z.object({ cell: z.string(), header: z.string() })),
    })
    .nullable(),
  checks: z
    .object({
      totals: z.array(
        z.object({
          what: z.string(), // "revenue", "costs" or a cost group's label
          field: z.enum(["project", "revised", "toDate"]),
          cell: z.string(),
          parts: z.number().int(),
          sum: M,
          total: M,
          ok: z.boolean(),
        }),
      ),
      months: z.object({ lines: z.number().int(), mismatched: z.number().int() }),
    })
    .nullable(),
  issues: z.array(IssueJson),
  // Against the project as it is now, when there is one: totals, months and the lines that changed most.
  diff: z
    .object({
      totals: z.array(
        z.object({
          field: z.enum(["revenue", "cost"]),
          column: z.enum(["sold", "project", "revised", "toDate"]),
          before: M.nullable(),
          after: M.nullable(),
          difference: M, // after − before, a blank cell counting as 0
        }),
      ),
      months: z.object({ before: MonthSpanJson, after: MonthSpanJson }).nullable(),
      lines: z.array(
        z.object({
          label: z.string(),
          column: z.enum(["project", "revised", "toDate"]),
          before: M.nullable(),
          after: M.nullable(),
          difference: M,
        }),
      ),
      moreLines: z.number().int(),
    })
    .nullable(),
});
export type ImportPreviewJson = z.infer<typeof ImportPreviewJson>;

export const ImportsJson = z.object({
  // Importing is available (the demo); elsewhere it arrives with Connect's import pipeline (IMP-001).
  enabled: z.boolean(),
  maxBytes: z.number().int(),
  files: z.array(
    z.object({
      file: z.string(),
      origin: z.enum(["startup", "upload"]),
      at: z.iso.datetime().nullable(),
      by: z.string().nullable(),
      projectNumber: z.string().nullable(),
      // The project, when its figures now come from this file.
      project: ProjectLinkJson.nullable(),
      skipped: z.enum(["not-budgetark", "unreadable", "duplicate", "import-errors", "empty"]).nullable(),
      replaced: z.boolean(),
      sheet: z.string().nullable(),
      problem: LayoutProblemJson.nullable(),
      issues: z.array(IssueJson),
    }),
  ),
});
export type ImportsJson = z.infer<typeof ImportsJson>;

export const ImportCommitJson = z.object({ projectId: z.string(), replaced: z.boolean() });

// Requests.
// A change takes effect from `period` (the month being worked in) and is refused if that period or a later
// one already has an approved forecast or close.
export const TransitionRequest = z.object({
  to: ChangeOrderStatusJson,
  expectedVersion: z.number().int().positive(),
  rationale: z.string().max(2000).nullable(),
  period: PeriodJson,
});
export const ForecastRequest = z.object({
  period: PeriodJson,
  lines: z
    .array(
      z.object({
        categoryId: z.string().max(64),
        incurredUnbooked: AmountString,
        openCommitments: AmountString,
        uncommittedRemaining: AmountString,
      }),
    )
    .max(500),
  note: z.string().max(2000),
  approve: z.boolean(),
  rationale: z.string().max(2000).nullable(),
  basedOn: z.number().int().positive().nullable(),
});
export const DecideAssumptionRequest = z.object({
  to: z.enum(["approved", "rejected"]),
  expectedVersion: z.number().int().positive(),
  rationale: z.string().min(1).max(2000),
  period: PeriodJson,
});
export const SignOffRequest = z.object({ projectId: z.string().max(64), role: z.enum(["pm", "finance"]) });
export const ApproveCloseRequest = z.object({ rationale: z.string().min(1).max(2000) });
export const DemoSourceRequest = z.object({ online: z.boolean() });
// The status the person saw in the preview: a commit is refused if it has changed since.
export const ImportCommitRequest = z.object({ expected: z.enum(["new", "replace"]) });

// Live e-conomic through Omnie Connect (INT-002): the organization's e-conomic projects with their figures
// to date, each paired by hand with a workbook project, and shown next to that project's own figures. Read
// when a page asks, never stored. An e-conomic figure the source has none of is unknown ("not-provided"), and
// one in another currency than the organization's is unknown ("source-mismatch").
const SourceRefJson = z.object({ connectionId: z.string().max(64), sourceProjectId: z.string().max(64) });
export const LiveFiguresJson = z.object({ cost: FM, invoiced: FM, agreedPrice: FM });
const ProjectNumberJson = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);

// Why a connection's projects couldn't be read: reconnecting in Omnie Connect, waiting, or nothing (the
// connection can't list projects) fixes it.
export const LiveProblemJson = z.enum(["needs-reconnect", "unavailable", "capability-missing"]);

export const LiveJson = z.object({
  // False when this server has no live connection configured; nothing else is filled in then.
  enabled: z.boolean(),
  connections: figureOf(
    z.array(
      z.object({
        id: z.string(),
        displayName: z.string(),
        status: z.string(),
        lastSuccessfulReadAt: z.iso.datetime().nullable(),
        // Null when its projects were read; the other connections' projects are listed either way.
        problem: LiveProblemJson.nullable(),
      }),
    ),
  ),
  projects: figureOf(
    z.array(
      SourceRefJson.extend({
        number: z.string(),
        name: z.string(),
        closed: z.boolean(),
        // Null when the connection can't give figures to date.
        toDate: LiveFiguresJson.nullable(),
        linkedProject: ProjectLinkJson.nullable(),
        // How it was paired: by a person, or automatically because the numbers match (001 is 1).
        pairedBy: z.enum(["hand", "number"]).nullable(),
      }),
    ),
  ),
  retrievedAt: z.iso.datetime().nullable(),
  // The workbook projects that can be paired, and what each is paired with now.
  candidates: z.array(ProjectLinkJson.extend({ linkedTo: SourceRefJson.nullable() })),
  // Pairings that point at nothing shown: a workbook project that isn't loaded, an e-conomic project its
  // (readable) connection no longer lists, or a connection the organization no longer has. They can be removed.
  stale: z.array(
    SourceRefJson.extend({ projectNumber: ProjectNumberJson, reason: z.enum(["project-not-loaded", "source-gone", "connection-gone"]) }),
  ),
});
export type LiveJson = z.infer<typeof LiveJson>;

export const ProjectLiveJson = z.object({
  enabled: z.boolean(),
  link: SourceRefJson.nullable(),
  pairedBy: z.enum(["hand", "number"]).nullable(),
  // Why the paired e-conomic project couldn't be read, when it couldn't.
  problem: LiveProblemJson.nullable(),
  // The paired e-conomic project as read now; unknown when it can't be read or no longer exists.
  source: figureOf(
    z.object({
      number: z.string(),
      name: z.string(),
      closed: z.boolean(),
      toDate: LiveFiguresJson.nullable(),
      retrievedAt: z.iso.datetime(),
    }),
  ),
  // The workbook's side, to date: through its latest month. Null unless the project is paired.
  sheet: z.object({ through: PeriodJson, cost: FM, invoiced: FM, approvedRevenue: M }).nullable(),
  // e-conomic minus the workbook; unknown where either side is. Null unless the project is paired.
  difference: LiveFiguresJson.nullable(),
});
export type ProjectLiveJson = z.infer<typeof ProjectLiveJson>;

// Pairs a workbook project with an e-conomic project, or (null) removes its pairing. `replaces` is the
// project number the page saw holding that e-conomic project (null: none): the pairing moves from it in one
// step, and if another project holds it by now, nothing changes (409). Without `replaces`, an e-conomic
// project another workbook project holds is a 409.
export const LiveLinkRequest = z.object({
  link: z
    .object({ connectionId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), sourceProjectId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) })
    .nullable(),
  replaces: ProjectNumberJson.nullable().optional(),
});
// Removes a pairing by project number, also for a project that isn't loaded.
export const LiveUnlinkRequest = z.object({ link: z.null() });
export const LiveLinkResultJson = z.object({ projectNumber: ProjectNumberJson, link: SourceRefJson.nullable() });
