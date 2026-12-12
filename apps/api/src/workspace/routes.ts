import { ALL_TIME_FROM, type ConnectClient } from "@omnie/connect-client";
import {
  type AnalysisJson,
  ApproveCloseRequest,
  type ChangeOrderJson,
  type ChangeOrderListJson,
  type CloseJson,
  DecideAssumptionRequest,
  DemoSourceRequest,
  type EntriesJson,
  ForecastRequest,
  type IntegrationsJson,
  type IssueJson,
  PeriodJson,
  type PortfolioJson,
  type ProjectWorkspaceJson,
  SignOffRequest,
  TransitionRequest,
  type WorkspaceInfoJson,
} from "@omnie/contracts";
import {
  type Actor,
  CHANGE_ORDER_TRANSITIONS,
  type ChangeOrderRecord,
  InvalidInputError,
  NotFoundError,
  type Phase,
  RationaleRequiredError,
  type RevenueAssumption,
  TransitionError,
  VersionConflictError,
  type WorkspaceProject,
  type WorkspaceStore,
} from "@omnie/domain";
import {
  add,
  CALCULATION_VERSION,
  compare,
  contributionMargin,
  contributionRatio,
  type Figure,
  flatMapFigure,
  known,
  type Money,
  mapFigure,
  money,
  portfolioMargin,
  subtract,
  sum,
  unknown,
  zero,
} from "@omnie/finance";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import { type Env, problem, unexpectedQuery } from "../http.ts";
import {
  type Actuals,
  budgetCost,
  eacOf,
  evaluate,
  fm,
  forecastFor,
  forecastLinesJson,
  fp,
  lastDay,
  latestApproved,
  mj,
  monthsBetween,
  readActuals,
  viewAt,
} from "./compute.ts";
import { importRoutes, type WorkspaceImporter, XLSX_TYPE } from "./imports.ts";
import { type LiveSource, liveRoutes, sheetReader } from "./live.ts";

export type { WorkspaceImporter } from "./imports.ts";

export interface ImportReportItem {
  readonly file: string;
  readonly projectNumber: string | null;
  readonly skipped: "not-budgetark" | "unreadable" | "duplicate" | "import-errors" | "empty" | null;
  readonly exceptions: readonly {
    code: string;
    severity: "info" | "warning" | "error";
    cell?: string;
    params: Readonly<Record<string, string>>;
  }[];
}

export interface WorkspaceDeps {
  readonly store: WorkspaceStore;
  readonly client: ConnectClient;
  readonly source: { readonly kind: "synthetic" | "workbooks"; readonly files: number };
  // The months there are figures for, and the one the app opens on; an import can add months.
  readonly periods: () => { readonly list: readonly string[]; readonly default: string };
  readonly imports: () => readonly ImportReportItem[];
  // Importing sheets while running (the demo's importer); absent where uploads aren't taken.
  readonly importer?: WorkspaceImporter;
  readonly onImported?: () => Promise<void>;
  // Who acts, until sign-in exists (ID-001).
  readonly actor: string;
  // The organization's live e-conomic through Omnie Connect, beside the workbooks (INT-002); absent when
  // this server has none configured.
  readonly live?: LiveSource;
  // Someone opened the live list (user activity); the organization run may try pairing by number again.
  readonly onLiveRead?: () => void;
  // Where booked cost and invoicing come from (WorkspaceInfoJson.actuals); e-conomic unless said otherwise.
  readonly actuals?: "economic" | "workbooks";
  // Demo-only controls; absent outside the demo.
  readonly demo?: { readonly sourceOnline: () => boolean; setSourceOnline(online: boolean): void; reset(): void };
}

const DKK = { currency: "DKK", vat: "excl" } as const;

// The host of an Origin header; "null" or anything unreadable counts as foreign.
function hostOf(origin: string): string | null {
  try {
    return new URL(origin).host || null;
  } catch {
    return null;
  }
}

const assumptionJson = (a: RevenueAssumption) => ({
  id: a.id,
  label: a.label,
  status: a.status,
  revenue: mj(a.revenue),
  decision: a.decision,
  version: a.version,
  provenance: a.provenance,
});

function changeOrderJson(c: ChangeOrderRecord): ChangeOrderJson {
  return {
    id: c.id,
    number: c.number,
    title: c.title,
    kind: c.kind,
    origin: c.origin,
    status: c.status,
    revenue: mj(c.revenue),
    costTracked: c.costTracked,
    version: c.version,
    decision: c.decision,
    provenance: c.provenance,
    transitions: [...CHANGE_ORDER_TRANSITIONS[c.status]],
  };
}

const sumFigures = (figures: readonly Figure<Money>[], unit: typeof DKK) =>
  figures.reduce<Figure<Money>>(
    (acc, f) => flatMapFigure(acc, (a) => (f.known ? known(add(a, f.value)) : unknown("incomplete"))),
    known(zero(unit)),
  );

const oldest = (times: readonly (string | null)[]) =>
  times.reduce<string | null>((a, b) => (b === null ? a : a === null || Date.parse(b) < Date.parse(a) ? b : a), null);

export function workspaceRoutes(deps: WorkspaceDeps, now: () => Date): Hono<Env> {
  const app = new Hono<Env>();
  const actor = (c: Context<Env>): Actor => ({ id: deps.actor, requestId: c.get("requestId") });

  // Writes take JSON only, an upload only a workbook, and a browser's Origin must match the host: a cross-site
  // form can do none of these (neither type is one a form can send without the browser asking first).
  app.use(async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const type = c.req.header("Content-Type") ?? "";
      const upload = c.req.method === "POST" && /\/imports$/.test(c.req.path);
      if (!(upload ? type === XLSX_TYPE : type.startsWith("application/json"))) return problem(c, 415, "badRequest");
      const origin = c.req.header("Origin");
      if (origin && hostOf(origin) !== c.req.header("Host")) return problem(c, 403, "forbidden");
    }
    await next();
  });

  const period = (c: Context<Env>): string | null => {
    const raw = c.req.query("period") ?? deps.periods().default;
    return PeriodJson.safeParse(raw).success ? raw : null;
  };

  async function body<S extends z.ZodType>(c: Context<Env>, schema: S): Promise<z.infer<S> | null> {
    try {
      const parsed = schema.safeParse(await c.req.json());
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  // Domain errors as responses; anything else is a 500 from the app's error handler.
  async function guarded(c: Context<Env>, fn: () => Promise<Response>): Promise<Response> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof NotFoundError) return problem(c, 404, "notFound");
      if (err instanceof VersionConflictError) return problem(c, 409, "versionConflict");
      if (err instanceof TransitionError) return problem(c, 409, "transitionNotAllowed");
      if (err instanceof RationaleRequiredError) return problem(c, 422, "rationaleRequired");
      if (err instanceof InvalidInputError) return problem(c, 400, "badRequest");
      throw err;
    }
  }

  async function evaluated(p: WorkspaceProject, at: string) {
    const actuals = await readActuals(deps.client, p, at);
    return { p, actuals, e: evaluate(p, actuals, at) };
  }

  app.get("/workspace", async (c) => {
    if (unexpectedQuery(c, ["lang"])) return problem(c, 400, "unsupportedParameter");
    const org = await deps.store.organization();
    const body: WorkspaceInfoJson = {
      organization: org,
      source: { kind: deps.source.kind, files: deps.source.files, projects: (await deps.store.list()).length },
      periods: [...deps.periods().list],
      defaultPeriod: deps.periods().default,
      demo: { enabled: deps.demo !== undefined, sourceOnline: deps.demo?.sourceOnline() ?? true },
      user: { id: deps.actor },
      imports: deps.importer !== undefined,
      actuals: deps.actuals ?? "economic",
    };
    return c.json(body);
  });

  app.get("/portfolio", async (c) => {
    if (unexpectedQuery(c, ["lang", "period"])) return problem(c, 400, "unsupportedParameter");
    const at = period(c);
    if (!at) return problem(c, 400, "badRequest");
    const all = await Promise.all((await deps.store.list()).map((p) => evaluated(p, at)));
    const rows = all.map(({ p, e }) => ({
      id: p.ref.id,
      number: p.ref.number,
      name: p.ref.name,
      description: p.description,
      currency: p.ref.currency,
      phase: e.phase,
      activity: p.activity,
      figures: e.figures,
      issues: e.issues,
    }));
    const margin = portfolioMargin(
      all.map(({ p, e }) => ({
        projectId: p.ref.id,
        revenue: mapFigure(e.summary.forecast, (f) => f.revenue),
        db: mapFigure(e.summary.forecast, (f) => f.db),
      })),
      DKK,
    );
    const budgetRevenue = sum(
      all.map(({ e }) => e.budgetBaseline.revenue),
      DKK,
    );
    const budgetDb = sum(
      all.map(({ e }) => contributionMargin(e.budgetBaseline.revenue, e.budgetBaseline.cost)),
      DKK,
    );
    // Totals against the sale cover only projects with a sales calculation: a stand-in isn't a sale, and
    // adding them would mix two different comparisons (counts.withSales says how many).
    const withSales = all.filter(({ e }) => !e.sales.fromBudget);
    const soldRevenue = sum(
      withSales.map(({ e }) => e.sales.revenue),
      DKK,
    );
    const soldDb = sum(
      withSales.map(({ e }) => contributionMargin(e.sales.revenue, e.sales.cost)),
      DKK,
    );
    const backlog = sumFigures(
      all.map(({ e }) => flatMapFigure(e.summary.forecast, (f) => mapFigure(e.wip, (w) => subtract(f.revenue, w.recognizedRevenue)))),
      DKK,
    );
    const body: PortfolioJson = {
      period: at,
      computedAt: now().toISOString(),
      totals: {
        approvedRevenue: mj(
          sum(
            all.map(({ e }) => e.summary.approved.revenue),
            DKK,
          ),
        ),
        budgetDb: mj(budgetDb),
        budgetDg: fp(contributionRatio(budgetDb, budgetRevenue)),
        forecastRevenue: fm(margin.revenue),
        forecastDb: fm(margin.db),
        forecastDg: fp(margin.dg),
        dbVariance: fm(
          sumFigures(
            all.map(({ e }) => mapFigure(e.budgetSummary.variance, (v) => v.db)),
            DKK,
          ),
        ),
        salesDbVariance: fm(
          sumFigures(
            withSales.map(({ e }) => mapFigure(e.salesSummary.variance, (v) => v.db)),
            DKK,
          ),
        ),
        soldDb: mj(soldDb),
        soldDg: fp(contributionRatio(soldDb, soldRevenue)),
        booked: fm(
          sumFigures(
            all.map(({ e }) => e.inputs.booked),
            DKK,
          ),
        ),
        invoiced: fm(
          sumFigures(
            all.map(({ e }) => e.inputs.netInvoiced),
            DKK,
          ),
        ),
        overUnderInvoiced: fm(
          sumFigures(
            all.map(({ e }) => mapFigure(e.wip, (w) => w.overUnderInvoiced)),
            DKK,
          ),
        ),
        backlog: fm(backlog),
        missing: [...margin.missing],
      },
      counts: {
        notStarted: rows.filter((r) => r.phase === "solgt").length,
        // A phase unknown while the source is down counts as under way: it has started (activity), finished unknown.
        active: rows.filter((r) => r.phase === null || ["opstart", "udfoerelse", "aflevering"].includes(r.phase)).length,
        finished: rows.filter((r) => r.phase === "afsluttet").length,
        withWarnings: rows.filter((r) => r.issues.some((i) => i.severity !== "info")).length,
        withSales: withSales.length,
      },
      projects: rows,
      source: {
        status: all.every(({ actuals }) => actuals.source.status === "available")
          ? "available"
          : all.some(({ actuals }) => actuals.source.status !== "unavailable")
            ? "partial"
            : "unavailable",
        retrievedAt: oldest(all.map(({ actuals }) => actuals.source.retrievedAt)),
      },
    };
    return c.json(body);
  });

  app.get("/projects/:id/workspace", async (c) => {
    if (unexpectedQuery(c, ["lang", "period"])) return problem(c, 400, "unsupportedParameter");
    const at = period(c);
    if (!at) return problem(c, 400, "badRequest");
    const p = await deps.store.get(c.req.param("id"));
    if (!p) return problem(c, 404, "projectNotFound");
    const actuals = await readActuals(deps.client, p, at);

    // The estimate change in the bridge is against the latest approved forecast of an earlier period, at
    // that period's actuals.
    const previous = p.forecasts
      .filter((f) => f.status === "approved" && f.period < at)
      .sort((a, b) => (a.period === b.period ? b.seq - a.seq : a.period < b.period ? 1 : -1))[0];
    let lastApprovedEac: Money | null = null;
    if (previous) {
      const then: Actuals = await readActuals(deps.client, p, previous.period);
      if (then.costs.known) lastApprovedEac = eacOf(p, previous, then.costs.value.total);
    }
    const current = forecastFor(p, at);
    if (current?.status === "approved") lastApprovedEac = null;
    const e = evaluate(p, actuals, at, lastApprovedEac);

    const unit = { currency: p.ref.currency, vat: "excl" } as const;
    const months = await monthlySeries(deps.client, p, at, unit);
    const budgets = p.budgets.map((b) => {
      const cost = budgetCost(b, unit);
      const db = contributionMargin(b.revenue, cost);
      return {
        id: b.id,
        seq: b.seq,
        kind: b.kind,
        status: b.status,
        revenue: mj(b.revenue),
        cost: mj(cost),
        db: mj(db),
        dg: fp(contributionRatio(db, b.revenue)),
        hours: b.hours,
        approval: b.approval,
        provenance: b.provenance,
      };
    });
    const forecastLines = forecastLinesJson(e.lines);
    const body: ProjectWorkspaceJson = {
      project: {
        id: p.ref.id,
        number: p.ref.number,
        name: p.ref.name,
        description: p.description,
        currency: p.ref.currency,
        phase: e.phase,
        activity: p.activity,
        link: p.link,
      },
      period: at,
      computedAt: now().toISOString(),
      calculationVersion: CALCULATION_VERSION,
      figures: e.figures,
      categories: e.categories,
      unmapped: e.unmapped.map((l) => ({ costTypeNumber: l.costTypeNumber, costTypeName: l.costTypeName, booked: mj(l.amount) })),
      bridge: fmBridge(e.bridge),
      months,
      budgets,
      // As they stood in the period shown.
      changeOrders: viewAt(p, at).changeOrders.map(changeOrderJson),
      assumptions: viewAt(p, at).assumptions.map(assumptionJson),
      forecast: {
        period: at,
        status: e.forecastStatus,
        seq: latestFor(p, at)?.seq ?? null,
        note: current?.note ?? "",
        approval: current?.approval ?? null,
        lines: forecastLines ?? [],
        versions: p.forecasts.map((f) => ({
          id: f.id,
          seq: f.seq,
          period: f.period,
          status: f.status,
          createdBy: f.createdBy,
          createdAt: f.createdAt,
          approval: f.approval,
        })),
      },
      history: [...p.history].reverse().map((h) => ({ ...h, details: { ...h.details } })),
      issues: e.issues,
    };
    return c.json(body);
  });

  app.get("/projects/:id/entries", async (c) => {
    if (unexpectedQuery(c, ["lang", "period", "category"])) return problem(c, 400, "unsupportedParameter");
    const at = period(c);
    if (!at) return problem(c, 400, "badRequest");
    const p = await deps.store.get(c.req.param("id"));
    if (!p) return problem(c, 404, "projectNotFound");
    const category = c.req.query("category");
    if (category !== undefined && !p.categories.some((x) => x.id === category)) return problem(c, 400, "badRequest");
    const unit = { currency: p.ref.currency, vat: "excl" } as const;
    const typeOf = (id: string) => p.mappings.find((m) => m.categoryId === id)?.costTypeNumber;
    const categoryOf = (costType: string | null) => p.mappings.find((m) => m.costTypeNumber === costType)?.categoryId ?? null;

    const items: EntriesJson["items"] = [];
    let cursor: string | undefined;
    let truncated = false;
    let retrievedAt: string | null = null;
    for (let page = 0; ; page++) {
      if (page === 10) {
        truncated = true;
        break;
      }
      const r = await deps.client.projectEntries(p.link.connectionId, p.link.sourceProjectId, {
        from: ALL_TIME_FROM,
        to: lastDay(at),
        ...(cursor ? { cursor } : {}),
      });
      if (!r.ok) {
        const empty: EntriesJson = {
          period: at,
          items: [],
          total: { known: false, reason: "source-unavailable" },
          truncated: false,
          source: { status: "unavailable", retrievedAt: null },
        };
        return c.json(empty);
      }
      retrievedAt = oldest([retrievedAt, r.value.retrievedAt]);
      for (const it of r.value.items) {
        if (category !== undefined && it.costTypeNumber !== typeOf(category)) continue;
        items.push({ ...it, categoryId: categoryOf(it.costTypeNumber), amount: mj(money(it.amount, unit)) });
      }
      if (!r.value.nextCursor) break;
      cursor = r.value.nextCursor;
    }
    items.sort((a, b) => (a.date === b.date ? a.entryNumber - b.entryNumber : a.date < b.date ? 1 : -1));
    const body: EntriesJson = {
      period: at,
      items,
      // The total of a cut-off listing isn't the total: unknown, said so, rather than understated.
      total: truncated
        ? { known: false, reason: "incomplete" }
        : {
            known: true,
            value: mj(
              sum(
                items.map((i) => money(i.amount.amount, unit)),
                unit,
              ),
            ),
          },
      truncated,
      source: { status: "available", retrievedAt },
    };
    return c.json(body);
  });

  app.post("/projects/:id/change-orders/:co/transition", (c) =>
    guarded(c, async () => {
      const req = await body(c, TransitionRequest);
      if (!req) return problem(c, 400, "badRequest");
      const moved = await deps.store.moveChangeOrder(c.req.param("id"), c.req.param("co"), req.to, req, actor(c));
      return c.json(changeOrderJson(moved));
    }),
  );

  app.post("/projects/:id/assumptions/:assumption/decide", (c) =>
    guarded(c, async () => {
      const req = await body(c, DecideAssumptionRequest);
      if (!req) return problem(c, 400, "badRequest");
      const decided = await deps.store.decideAssumption(c.req.param("id"), c.req.param("assumption"), req.to, req, actor(c));
      return c.json(assumptionJson(decided));
    }),
  );

  app.post("/projects/:id/forecasts", (c) =>
    guarded(c, async () => {
      const req = await body(c, ForecastRequest);
      if (!req) return problem(c, 400, "badRequest");
      const p = await deps.store.get(c.req.param("id"));
      if (!p) return problem(c, 404, "projectNotFound");
      const unit = { currency: p.ref.currency, vat: "excl" } as const;
      const lines = req.lines.map((l) => ({
        categoryId: l.categoryId,
        incurredUnbooked: money(l.incurredUnbooked, unit),
        openCommitments: money(l.openCommitments, unit),
        uncommittedRemaining: money(l.uncommittedRemaining, unit),
      }));
      if (lines.some((l) => [l.incurredUnbooked, l.openCommitments, l.uncommittedRemaining].some((m) => compare(m, zero(unit)) < 0))) {
        return problem(c, 400, "badRequest");
      }
      const saved = await deps.store.saveForecast(
        p.ref.id,
        {
          period: req.period,
          lines,
          note: req.note,
          approve: req.approve ? { rationale: req.rationale ?? "" } : null,
          basedOn: req.basedOn,
        },
        actor(c),
      );
      return c.json({ id: saved.id, status: saved.status }, 201);
    }),
  );

  app.get("/change-orders", async (c) => {
    if (unexpectedQuery(c, ["lang"])) return problem(c, 400, "unsupportedParameter");
    const items: ChangeOrderListJson["items"] = (await deps.store.list()).flatMap((p) =>
      p.changeOrders.map((co) => ({ ...changeOrderJson(co), project: { id: p.ref.id, number: p.ref.number, name: p.ref.name } })),
    );
    const assumptions: ChangeOrderListJson["assumptions"] = (await deps.store.list()).flatMap((p) =>
      p.assumptions.map((a) => ({ ...assumptionJson(a), project: { id: p.ref.id, number: p.ref.number, name: p.ref.name } })),
    );
    return c.json({ items, assumptions } satisfies ChangeOrderListJson);
  });

  // The close for a period: every project under way in it, with its checks and sign-offs.
  // Which projects a period's close covers: those started by then and not finished before it. Once the
  // close is approved, the projects it covered are fixed, whatever the source says later.
  function inClose(p: WorkspaceProject, phase: Phase | null, at: string): boolean {
    if (p.activity.first === null || p.activity.first > at) return false;
    const quietBefore = p.activity.last !== null && p.activity.last < at;
    // Phase unknown (source down): no activity before the period counts as finished, as it would with figures.
    // Left out only when known to be finished. A project whose source can't be read stays in, and its error
    // keeps the close from being approved without it.
    return !(quietBefore && phase === "afsluttet");
  }

  async function closeView(at: string): Promise<CloseJson> {
    const record = (await deps.store.closes()).find((x) => x.period === at) ?? null;
    const projects = await deps.store.list();
    const candidates = record?.scope ? projects.filter((p) => record.scope?.includes(p.ref.id)) : projects;
    const all = await Promise.all(candidates.map((p) => evaluated(p, at)));
    const rows = all
      .filter(({ p, e }) => record?.scope || inClose(p, e.phase, at))
      .map(({ p, e }) => {
        const sign = (role: "pm" | "finance") => {
          const s = record?.signOffs.find((x) => x.projectId === p.ref.id && x.role === role);
          return s ? { by: s.by, at: s.at } : null;
        };
        const checks: IssueJson[] = e.issues.filter((i) => i.severity !== "info" || i.code.startsWith("forecast-"));
        return {
          id: p.ref.id,
          number: p.ref.number,
          name: p.ref.name,
          phase: e.phase,
          forecastStatus: e.forecastStatus,
          eac: fm(e.eac),
          forecastDb: fm(mapFigure(e.summary.forecast, (f) => f.db)),
          checks,
          pm: sign("pm"),
          finance: sign("finance"),
        };
      });
    return {
      period: at,
      approval: record?.approval ?? null,
      projects: rows,
      // Every project needs its approved forecast, both sign-offs and no error (such as an unreadable source).
      ready:
        rows.length > 0 &&
        rows.every((p) => p.pm && p.finance && p.forecastStatus === "approved" && !p.checks.some((i) => i.severity === "error")),
    };
  }

  app.get("/close", async (c) => {
    if (unexpectedQuery(c, ["lang", "period"])) return problem(c, 400, "unsupportedParameter");
    const at = period(c);
    if (!at) return problem(c, 400, "badRequest");
    return c.json(await closeView(at));
  });

  // A sign-off confirms an approved forecast for the period, so there must be one, and no error.
  app.post("/close/:period/sign-off", (c) =>
    guarded(c, async () => {
      const at = c.req.param("period");
      const req = await body(c, SignOffRequest);
      if (!req || !PeriodJson.safeParse(at).success) return problem(c, 400, "badRequest");
      const p = await deps.store.get(req.projectId);
      if (!p) return problem(c, 404, "projectNotFound");
      const { e } = await evaluated(p, at);
      if (e.forecastStatus !== "approved" || e.issues.some((i) => i.severity === "error")) return problem(c, 409, "transitionNotAllowed");
      await deps.store.signOff(at, req.projectId, req.role, actor(c));
      return c.json({ ok: true });
    }),
  );

  app.post("/close/:period/approve", (c) =>
    guarded(c, async () => {
      const at = c.req.param("period");
      const req = await body(c, ApproveCloseRequest);
      if (!req || !PeriodJson.safeParse(at).success) return problem(c, 400, "badRequest");
      const view = await closeView(at);
      if (!view.ready) return problem(c, 409, "transitionNotAllowed");
      await deps.store.approveClose(
        at,
        req.rationale,
        view.projects.map((p) => p.id),
        actor(c),
      );
      return c.json({ ok: true });
    }),
  );

  // Estimate accuracy (plan §3.1, Historical analysis): finished projects' original budget against what
  // they actually cost, per category.
  app.get("/analysis", async (c) => {
    if (unexpectedQuery(c, ["lang"])) return problem(c, 400, "unsupportedParameter");
    const at = deps.periods().list.at(-1) ?? deps.periods().default;
    const all = await Promise.all((await deps.store.list()).map((p) => evaluated(p, at)));
    const finished = all.filter(({ e }) => e.phase === "afsluttet");
    const unit = DKK;
    const projects: AnalysisJson["projects"] = [];
    const categories = new Map<
      string,
      {
        number: string | null;
        name: string;
        projects: number;
        original: Money;
        revised: Money;
        actual: Money;
        // The same, over the projects with a sales calculation only.
        sales: { projects: number; sold: Money; actual: Money };
      }
    >();
    const salesTotals = { projects: 0, soldRevenue: zero(DKK), soldCost: zero(DKK), revenue: zero(DKK), finalCost: zero(DKK) };
    let complete = true;
    for (const { p, e, actuals } of finished) {
      const original = p.budgets.find((b) => b.kind === "original") ?? latestApproved(p.budgets);
      if (!actuals.costs.known || !actuals.invoiced.known) {
        complete = false;
        continue;
      }
      const originalCost = budgetCost(original, unit);
      const originalRevenue = original?.revenue ?? zero(unit);
      const finalCost = actuals.costs.value.total;
      const revenue = actuals.invoiced.value;
      const originalDg = contributionRatio(contributionMargin(originalRevenue, originalCost), originalRevenue);
      const finalDg = contributionRatio(contributionMargin(revenue, finalCost), revenue);
      const hasSales = !e.sales.fromBudget;
      const soldDg = contributionRatio(contributionMargin(e.sales.revenue, e.sales.cost), e.sales.revenue);
      if (hasSales) {
        salesTotals.projects += 1;
        salesTotals.soldRevenue = add(salesTotals.soldRevenue, e.sales.revenue);
        salesTotals.soldCost = add(salesTotals.soldCost, e.sales.cost);
        salesTotals.revenue = add(salesTotals.revenue, revenue);
        salesTotals.finalCost = add(salesTotals.finalCost, finalCost);
      }
      projects.push({
        id: p.ref.id,
        number: p.ref.number,
        name: p.ref.name,
        revenue: mj(revenue),
        originalCost: mj(originalCost),
        finalCost: mj(finalCost),
        costVariance: mj(subtract(finalCost, originalCost)),
        originalDg: fp(originalDg),
        finalDg: fp(finalDg),
        dgPoints: fp(flatMapFigure(finalDg, (f) => mapFigure(originalDg, (o) => f.minus(o)))),
        sales: hasSales
          ? {
              cost: mj(e.sales.cost),
              dg: fp(soldDg),
              costVariance: mj(subtract(finalCost, e.sales.cost)),
              dgPoints: fp(flatMapFigure(finalDg, (f) => mapFigure(soldDg, (s) => f.minus(s)))),
            }
          : null,
      });
      for (const row of e.categories) {
        if (!row.booked.known) continue;
        // By cost number, in-house labour, or the name of a line without a number, across projects.
        const key = row.number ?? (row.labour ? "labour" : `x:${row.name.toLowerCase()}`);
        const prev = categories.get(key) ?? {
          number: row.number,
          name: row.name,
          projects: 0,
          original: zero(unit),
          revised: zero(unit),
          actual: zero(unit),
          sales: { projects: 0, sold: zero(unit), actual: zero(unit) },
        };
        const booked = money(row.booked.value.amount, unit);
        categories.set(key, {
          ...prev,
          projects: prev.projects + 1,
          original: add(prev.original, money(row.original.amount, unit)),
          // The regulated estimate where the sheet has one, else the approved budget.
          revised: add(prev.revised, money((row.revised ?? row.approved).amount, unit)),
          actual: add(prev.actual, booked),
          sales:
            hasSales && row.sold
              ? {
                  projects: prev.sales.projects + 1,
                  sold: add(prev.sales.sold, money(row.sold.amount, unit)),
                  actual: add(prev.sales.actual, booked),
                }
              : prev.sales,
        });
      }
    }
    const totalRevenue = sum(
      projects.map((x) => money(x.revenue.amount, unit)),
      unit,
    );
    const totalOriginal = sum(
      projects.map((x) => money(x.originalCost.amount, unit)),
      unit,
    );
    const totalFinal = sum(
      projects.map((x) => money(x.finalCost.amount, unit)),
      unit,
    );
    const originalRevenueTotal = sum(
      finished.map(({ p }) => (p.budgets.find((b) => b.kind === "original") ?? latestApproved(p.budgets))?.revenue ?? zero(unit)),
      unit,
    );
    const body: AnalysisJson = {
      period: at,
      projects,
      categories: [...categories.entries()]
        .map(([key, v]) => {
          const variance = subtract(v.actual, v.original);
          return {
            key,
            number: v.number,
            name: v.name,
            projects: v.projects,
            original: mj(v.original),
            revised: mj(v.revised),
            actual: mj(v.actual),
            variance: mj(variance),
            variancePercent: fp(contributionRatio(variance, v.original)),
            sales:
              v.sales.projects > 0
                ? {
                    projects: v.sales.projects,
                    sold: mj(v.sales.sold),
                    actual: mj(v.sales.actual),
                    variance: mj(subtract(v.sales.actual, v.sales.sold)),
                    variancePercent: fp(contributionRatio(subtract(v.sales.actual, v.sales.sold), v.sales.sold)),
                  }
                : null,
          };
        })
        .sort((a, b) => compare(money(b.variance.amount, unit), money(a.variance.amount, unit))),
      totals: {
        revenue: mj(totalRevenue),
        originalCost: mj(totalOriginal),
        finalCost: mj(totalFinal),
        originalDg: fp(contributionRatio(contributionMargin(originalRevenueTotal, totalOriginal), originalRevenueTotal)),
        finalDg: fp(contributionRatio(contributionMargin(totalRevenue, totalFinal), totalRevenue)),
        // Revenue-weighted over the same projects on both sides: those with a sales calculation.
        sales:
          salesTotals.projects > 0
            ? {
                projects: salesTotals.projects,
                soldCost: mj(salesTotals.soldCost),
                finalCost: mj(salesTotals.finalCost),
                soldDg: fp(contributionRatio(contributionMargin(salesTotals.soldRevenue, salesTotals.soldCost), salesTotals.soldRevenue)),
                finalDg: fp(contributionRatio(contributionMargin(salesTotals.revenue, salesTotals.finalCost), salesTotals.revenue)),
              }
            : null,
      },
      // Over every project: a project whose figures can't be read may be a finished one missing here.
      source: {
        status:
          complete && all.every(({ actuals }) => actuals.source.status === "available")
            ? "available"
            : all.some(({ actuals }) => actuals.source.status === "available")
              ? "partial"
              : "unavailable",
        retrievedAt: oldest(all.map(({ actuals }) => actuals.source.retrievedAt)),
      },
    };
    return c.json(body);
  });

  app.get("/integrations", async (c) => {
    if (unexpectedQuery(c, ["lang"])) return problem(c, 400, "unsupportedParameter");
    const projects = await deps.store.list();
    const connections = await deps.client.listConnections();
    const first = connections.ok ? connections.value.items[0] : undefined;
    const sources = first ? await deps.client.listSourceProjects(first.id) : null;
    const mappings = new Map<string, { costTypeNumber: string | null; names: Set<string>; projects: number; categoryId: string }>();
    for (const p of projects) {
      for (const m of p.mappings) {
        const cat = p.categories.find((x) => x.id === m.categoryId);
        const key = m.costTypeNumber ?? "";
        const prev = mappings.get(key) ?? {
          costTypeNumber: m.costTypeNumber,
          names: new Set<string>(),
          projects: 0,
          categoryId: m.categoryId,
        };
        if (cat) prev.names.add(cat.name);
        prev.projects += 1;
        mappings.set(key, prev);
      }
    }
    const body: IntegrationsJson = {
      connections: connections.ok
        ? {
            known: true,
            value: connections.value.items.map((x) => ({
              id: x.id,
              provider: x.provider,
              displayName: x.displayName,
              status: x.status,
              capabilities: x.capabilities,
              connectedAt: x.connectedAt,
              lastSuccessfulReadAt: x.lastSuccessfulReadAt,
            })),
          }
        : { known: false, reason: "source-unavailable" },
      sourceProjects:
        sources?.ok && first
          ? {
              known: true,
              value: sources.value.items.map((s) => ({
                sourceProjectId: s.sourceProjectId,
                number: s.number,
                name: s.name,
                linkedProjectId:
                  projects.find((p) => p.link.connectionId === first.id && p.link.sourceProjectId === s.sourceProjectId)?.ref.id ?? null,
              })),
            }
          : { known: false, reason: "source-unavailable" },
      mappings: [...mappings.values()]
        .map((m) => ({ costTypeNumber: m.costTypeNumber, names: [...m.names], projects: m.projects, categoryId: m.categoryId }))
        .sort((a, b) => Number(a.costTypeNumber ?? 9999) - Number(b.costTypeNumber ?? 9999)),
      imports: deps.imports().map((f) => ({
        file: f.file,
        projectNumber: f.projectNumber,
        skipped: f.skipped,
        issues: f.exceptions.map((x) => ({
          code: x.code,
          severity: x.severity,
          params: { ...x.params },
          cell: x.cell ?? null,
          file: f.file,
        })),
      })),
    };
    return c.json(body);
  });

  app.route("/", importRoutes(deps, actor));
  app.route(
    "/",
    liveRoutes({
      store: deps.store,
      live: deps.live,
      ...(deps.onLiveRead ? { onRead: deps.onLiveRead } : {}),
      latest: () => deps.periods().list.at(-1) ?? deps.periods().default,
      sheet: sheetReader(deps.client),
    }),
  );

  app.post("/demo/source", async (c) => {
    if (!deps.demo) return problem(c, 404, "notFound");
    const req = await body(c, DemoSourceRequest);
    if (!req) return problem(c, 400, "badRequest");
    deps.demo.setSourceOnline(req.online);
    return c.json({ ok: true });
  });

  app.post("/demo/reset", async (c) => {
    if (!deps.demo) return problem(c, 404, "notFound");
    deps.demo.reset();
    return c.json({ ok: true });
  });

  return app;
}

// The newest forecast version for a period, draft or approved: what a save must be based on.
function latestFor(p: WorkspaceProject, period: string) {
  return p.forecasts
    .filter((f) => f.period === period)
    .reduce<WorkspaceProject["forecasts"][number] | null>((a, f) => (!a || f.seq > a.seq ? f : a), null);
}

function fmBridge(b: ReturnType<typeof evaluate>["bridge"]): ProjectWorkspaceJson["bridge"] {
  if (!b.known) return b;
  return {
    known: true,
    value: { start: mj(b.value.start), steps: b.value.steps.map((s) => ({ step: s.step, amount: mj(s.amount) })), end: mj(b.value.end) },
  };
}

// Cost and invoicing per month, from the first month with activity to the period: costs from the source's
// entries, invoicing from its net-invoiced figure per month. Unknown as a whole if any read fails.
async function monthlySeries(
  client: ConnectClient,
  p: WorkspaceProject,
  at: string,
  unit: { currency: WorkspaceProject["ref"]["currency"]; vat: "excl" },
): Promise<ProjectWorkspaceJson["months"]> {
  if (!p.activity.first || p.activity.first > at) return { known: true, value: [] };
  const months = monthsBetween(p.activity.first, at < (p.activity.last ?? at) ? at : (p.activity.last ?? at));
  const costByMonth = new Map<string, Money>();
  let cursor: string | undefined;
  let complete = false;
  for (let page = 0; page < 10 && !complete; page++) {
    const r = await client.projectEntries(p.link.connectionId, p.link.sourceProjectId, {
      from: ALL_TIME_FROM,
      to: lastDay(at),
      ...(cursor ? { cursor } : {}),
    });
    if (!r.ok) return { known: false, reason: "source-unavailable" };
    for (const e of r.value.items) {
      const m = e.date.slice(0, 7);
      costByMonth.set(m, add(costByMonth.get(m) ?? zero(unit), money(e.amount, unit)));
    }
    if (r.value.nextCursor) cursor = r.value.nextCursor;
    else complete = true;
  }
  // More entries than ten pages: the curve would understate the cost, so it is incomplete instead.
  if (!complete) return { known: false, reason: "incomplete" };
  const invoiced = await Promise.all(
    months.map((m) => client.projectInvoiced(p.link.connectionId, p.link.sourceProjectId, { from: `${m}-01`, to: lastDay(m) })),
  );
  if (invoiced.some((r) => !r.ok)) return { known: false, reason: "source-unavailable" };
  // Anything before the first month (e.g. invoiced on signing) counts towards the first month's to-date.
  const before = await client.projectInvoiced(p.link.connectionId, p.link.sourceProjectId, {
    from: ALL_TIME_FROM,
    to: lastDay(monthsBefore(months[0] ?? at)),
  });
  if (!before.ok) return { known: false, reason: "source-unavailable" };
  let bookedToDate = sum(
    [...costByMonth.entries()].filter(([m]) => m < (months[0] ?? at)).map(([, v]) => v),
    unit,
  );
  let invoicedToDate = money(before.value.netInvoiced, unit);
  const points = months.map((m, i) => {
    const booked = costByMonth.get(m) ?? zero(unit);
    const r = invoiced[i];
    const inv = r?.ok ? money(r.value.netInvoiced, unit) : zero(unit);
    bookedToDate = add(bookedToDate, booked);
    invoicedToDate = add(invoicedToDate, inv);
    return { month: m, booked: mj(booked), invoiced: mj(inv), bookedToDate: mj(bookedToDate), invoicedToDate: mj(invoicedToDate) };
  });
  return { known: true, value: points };
}

function monthsBefore(period: string): string {
  const [y = 0, m = 1] = period.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
