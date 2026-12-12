import { ALL_TIME_FROM, type ConnectClient } from "@omnie/connect-client";
import type {
  CategoryRowJson,
  ForecastStatusJson,
  IssueJson,
  MoneyJson,
  PhaseJson,
  ProjectFiguresJson,
  SourceStatus,
} from "@omnie/contracts";
import type { BudgetVersion, ForecastLine, ForecastVersion, WorkspaceProject } from "@omnie/domain";
import {
  add,
  amountString,
  type Bridge,
  compare,
  contributionMargin,
  contributionRatio,
  costProgress,
  type Dec,
  decimalString,
  type Figure,
  flatMapFigure,
  isZero,
  known,
  type Money,
  mapFigure,
  marginBridge,
  money,
  type ProjectInputs,
  type ProjectSummary,
  projectSummary,
  subtract,
  sum,
  type Unit,
  unknown,
  varianceToBaseline,
  type WorkInProgress,
  workInProgress,
  zero,
} from "@omnie/finance";
import type { z } from "zod";

// The workspace read model: a project's figures for a period, computed by the finance engine from the
// stored workspace and the source figures read live through Connect (ADR-0002). Nothing read from the
// source is stored, and anything the source can't give stays unknown with its reason.

type Status = z.infer<typeof SourceStatus>;

export const mj = (m: Money): MoneyJson => ({ amount: amountString(m), currency: m.currency, vat: m.vat });
export function fj<T, J>(
  f: Figure<T>,
  fn: (v: T) => J,
): { known: true; value: J } | { known: false; reason: Extract<Figure<T>, { known: false }>["reason"] } {
  return f.known ? { known: true, value: fn(f.value) } : { known: false, reason: f.reason };
}
export const fm = (f: Figure<Money>) => fj(f, mj);
export const fp = (f: Figure<Dec>) => fj(f, decimalString);

export function lastDay(period: string): string {
  const [y = 0, m = 1] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y = 0, m = 1] = from.split("-").map(Number);
  for (let guard = 0; guard < 600; guard++) {
    const p = `${y}-${String(m).padStart(2, "0")}`;
    if (p > to) break;
    out.push(p);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export interface CostLine {
  readonly costTypeNumber: string | null;
  readonly costTypeName: string | null;
  readonly amount: Money;
}

export interface Actuals {
  readonly costs: Figure<{ readonly lines: readonly CostLine[]; readonly total: Money }>;
  readonly invoiced: Figure<Money>;
  readonly source: Status;
}

const unitOf = (p: WorkspaceProject): Unit => ({ currency: p.ref.currency, vat: "excl" });

const oldest = (times: readonly (string | null)[]) =>
  times.filter((t): t is string => t !== null).reduce<string | null>((a, b) => (a === null || Date.parse(b) < Date.parse(a) ? b : a), null);

// Project-to-date cost by cost type and net invoiced, up to the end of the period.
export async function readActuals(client: ConnectClient, p: WorkspaceProject, period: string): Promise<Actuals> {
  const range = { from: ALL_TIME_FROM, to: lastDay(period) };
  const unit = unitOf(p);
  const [costs, invoiced] = await Promise.all([
    client.projectCostTotals(p.link.connectionId, p.link.sourceProjectId, range),
    client.projectInvoiced(p.link.connectionId, p.link.sourceProjectId, range),
  ]);
  const c: Actuals["costs"] = !costs.ok
    ? unknown("source-unavailable")
    : costs.value.currency !== unit.currency
      ? unknown("source-mismatch")
      : known({
          lines: costs.value.lines.map((l) => ({
            costTypeNumber: l.costTypeNumber,
            costTypeName: l.costTypeName,
            amount: money(l.amount, unit),
          })),
          total: money(costs.value.total, unit),
        });
  const i: Figure<Money> = !invoiced.ok
    ? unknown("source-unavailable")
    : invoiced.value.currency !== unit.currency
      ? unknown("source-mismatch")
      : known(money(invoiced.value.netInvoiced, unit));
  const read = [
    c.known ? (costs.ok ? costs.value.retrievedAt : null) : null,
    i.known ? (invoiced.ok ? invoiced.value.retrievedAt : null) : null,
  ];
  const count = read.filter((t) => t !== null).length;
  return {
    costs: c,
    invoiced: i,
    source: { status: count === 2 ? "available" : count === 1 ? "partial" : "unavailable", retrievedAt: oldest(read) },
  };
}

export const latestApproved = (budgets: readonly BudgetVersion[]) =>
  budgets.filter((b) => b.status === "approved").reduce<BudgetVersion | undefined>((a, b) => (!a || b.seq > a.seq ? b : a), undefined);

export const budgetCost = (b: BudgetVersion | undefined, unit: Unit) => sum(b?.lines.map((l) => l.cost) ?? [], unit);

const budgetLine = (b: BudgetVersion | undefined, categoryId: string, unit: Unit) =>
  b?.lines.find((l) => l.categoryId === categoryId)?.cost ?? zero(unit);

// The forecast that counts for a period: the approved one, else the draft, else none.
export function forecastFor(p: WorkspaceProject, period: string): ForecastVersion | null {
  const mine = p.forecasts.filter((f) => f.period === period);
  return mine.find((f) => f.status === "approved") ?? mine.filter((f) => f.status === "draft").at(-1) ?? null;
}

interface Line {
  readonly categoryId: string;
  readonly incurredUnbooked: Money;
  readonly openCommitments: Money;
  readonly remaining: Figure<Money>;
}

export interface Evaluation {
  readonly budgetBaseline: { readonly revenue: Money; readonly cost: Money };
  readonly summary: ProjectSummary;
  readonly budgetSummary: ProjectSummary;
  readonly sales: { readonly revenue: Money; readonly cost: Money; readonly fromBudget: boolean };
  readonly salesSummary: ProjectSummary;
  readonly inputs: ProjectInputs;
  readonly figures: ProjectFiguresJson;
  readonly categories: CategoryRowJson[];
  readonly unmapped: CostLine[];
  readonly bridge: Figure<Bridge>;
  readonly phase: z.infer<typeof PhaseJson> | null;
  readonly issues: IssueJson[];
  readonly forecastStatus: z.infer<typeof ForecastStatusJson>;
  readonly lines: readonly Line[];
  readonly eac: Figure<Money>;
  readonly wip: Figure<WorkInProgress>;
}

const issue = (code: string, severity: IssueJson["severity"], params: Record<string, string> = {}): IssueJson => ({
  code,
  severity,
  params,
  cell: null,
  file: null,
});

// Booked cost per category, by the cost-type mapping. A cost type with no entries is zero: Connect lists
// every cost type that has entries in the period.
function bookedByCategory(p: WorkspaceProject, actuals: Actuals) {
  const unit = unitOf(p);
  const byCategory = new Map<string, Figure<Money>>();
  for (const c of p.categories)
    byCategory.set(
      c.id,
      mapFigure(actuals.costs, () => zero(unit)),
    );
  const unmapped: CostLine[] = [];
  if (actuals.costs.known) {
    for (const l of actuals.costs.value.lines) {
      const mapping = p.mappings.find((x) => x.costTypeNumber === l.costTypeNumber);
      const current = mapping ? byCategory.get(mapping.categoryId) : undefined;
      if (mapping && current?.known) byCategory.set(mapping.categoryId, known(add(current.value, l.amount)));
      else unmapped.push(l);
    }
  }
  return { byCategory, unmapped };
}

// The project as it stood in a period: a change that took effect later still has its earlier status.
export function viewAt(p: WorkspaceProject, period: string): WorkspaceProject {
  const later = (e: { period: string } | null) => e !== null && e.period > period;
  return {
    ...p,
    changeOrders: p.changeOrders.map((c) => (later(c.effective) && c.effective ? { ...c, status: c.effective.from } : c)),
    assumptions: p.assumptions.map((a) => (later(a.effective) && a.effective ? { ...a, status: a.effective.from } : a)),
  };
}

export function evaluate(project: WorkspaceProject, actuals: Actuals, period: string, lastApprovedEac: Money | null = null): Evaluation {
  const p = viewAt(project, period);
  const unit = unitOf(p);
  const approvedBudget = latestApproved(p.budgets);
  const original = p.budgets.find((b) => b.kind === "original") ?? approvedBudget;
  const sold = p.budgets.find((b) => b.kind === "sold" && b.status === "approved");
  // The contract the finance engine builds approved revenue from: the signed sum, with the sold estimate's cost.
  const baseline = { revenue: p.contractSum, cost: sold ? budgetCost(sold, unit) : budgetCost(original, unit) };
  // What the project was sold for: the sales calculation (Budget SALG), revenue and cost from the same
  // version. Without one, the approved budget stands in, and every comparison says so.
  // Without one, the signed contract (before changes) and the approved budget's cost stand in, so approved
  // changes still show as changes.
  const sales = sold
    ? { revenue: sold.revenue, cost: budgetCost(sold, unit) }
    : { revenue: p.contractSum, cost: budgetCost(original, unit) };
  const { byCategory, unmapped } = bookedByCategory(p, actuals);

  // The project manager's latest estimate: the draft revision (Budget reg.) if there is one, else the approved budget.
  const estimate = p.budgets.reduce<BudgetVersion | undefined>((a, b) => (!a || b.seq > a.seq ? b : a), undefined);
  const revision = estimate && estimate.status === "draft" ? estimate : undefined;
  const stored = forecastFor(p, period);
  const forecastStatus = stored ? stored.status : "auto";
  // A project with nothing booked or invoiced after the period before and the contract fully invoiced is
  // done: the proposal then has no remaining cost, rather than whatever budget was left unspent.
  const done =
    p.activity.last !== null &&
    p.activity.last < period &&
    actuals.invoiced.known &&
    withinOneKrone(subtract(forecastRevenueOf(p), actuals.invoiced.value));
  // Without a forecast for the period, the remaining cost is what is left of the latest estimate (the
  // regulated budget), with nothing unbooked or committed: a proposal for the project manager to correct.
  const lines: Line[] = p.categories.map((c) => {
    const s = stored?.lines.find((l) => l.categoryId === c.id);
    if (s)
      return {
        categoryId: c.id,
        incurredUnbooked: s.incurredUnbooked,
        openCommitments: s.openCommitments,
        remaining: known(s.uncommittedRemaining),
      };
    const estimated = budgetLine(estimate, c.id, unit);
    const booked = byCategory.get(c.id) ?? unknown("source-unavailable");
    return {
      categoryId: c.id,
      incurredUnbooked: zero(unit),
      openCommitments: zero(unit),
      remaining: mapFigure(booked, (b) => (!done && compare(estimated, b) > 0 ? subtract(estimated, b) : zero(unit))),
    };
  });

  const remainingTotal = lines.reduce<Figure<Money>>(
    (acc, l) => flatMapFigure(acc, (a) => mapFigure(l.remaining, (r) => add(a, r))),
    known(zero(unit)),
  );
  const booked: Figure<Money> = mapFigure(actuals.costs, (c) => c.total);
  const inputs: ProjectInputs = {
    sold: baseline,
    changeOrders: p.changeOrders,
    assumptions: p.assumptions,
    booked,
    netInvoiced: actuals.invoiced,
    incurredUnbooked: known(
      sum(
        lines.map((l) => l.incurredUnbooked),
        unit,
      ),
    ),
    openCommitments: known(
      sum(
        lines.map((l) => l.openCommitments),
        unit,
      ),
    ),
    uncommittedRemaining: remainingTotal,
  };
  const summary = projectSummary(inputs);
  const budgetBaseline = { revenue: approvedBudget?.revenue ?? zero(unit), cost: budgetCost(approvedBudget, unit) };
  const budgetSummary = projectSummary(inputs, budgetBaseline);
  const salesSummary = projectSummary(inputs, sales);
  const eac = mapFigure(summary.forecast, (f) => f.eac);
  const wip = flatMapFigure(summary.forecast, (f) =>
    flatMapFigure(booked, (b) => flatMapFigure(actuals.invoiced, (i) => workInProgress(f.revenue, b, f.eac, i))),
  );

  const categories: CategoryRowJson[] = p.categories.map((c, idx) => {
    const l = lines[idx] as Line;
    const b = byCategory.get(c.id) ?? unknown("source-unavailable");
    const approved = budgetLine(approvedBudget, c.id, unit);
    const lineEac = flatMapFigure(b, (bv) => mapFigure(l.remaining, (r) => sum([bv, l.incurredUnbooked, l.openCommitments, r], unit)));
    return {
      id: c.id,
      number: c.number,
      name: c.name,
      group: c.group,
      labour: c.labour,
      sold: sold ? mj(budgetLine(sold, c.id, unit)) : null,
      original: mj(budgetLine(original, c.id, unit)),
      approved: mj(approved),
      revised: revision ? mj(budgetLine(revision, c.id, unit)) : null,
      booked: fm(b),
      incurredUnbooked: mj(l.incurredUnbooked),
      openCommitments: mj(l.openCommitments),
      remaining: fm(l.remaining),
      eac: fm(lineEac),
      variance: fm(mapFigure(lineEac, (e) => subtract(e, approved))),
      // Forecast (for a finished project, what it cost) against what was sold.
      soldVariance: sold ? fm(mapFigure(lineEac, (e) => subtract(e, budgetLine(sold, c.id, unit)))) : null,
      progress: fp(flatMapFigure(b, (bv) => flatMapFigure(lineEac, (e) => costProgress(bv, e)))),
      overrun: b.known && compare(b.value, approved) > 0 && !isZero(subtract(b.value, approved)),
    };
  });

  const bridge = flatMapFigure(summary.forecast, (f) =>
    known(
      marginBridge({
        soldRevenue: sales.revenue,
        soldCost: sales.cost,
        // With a sales calculation, the gap from the sale to the signed contract is a step of its own.
        ...(sold && !isZero(subtract(p.contractSum, sales.revenue)) ? { contractRevenue: p.contractSum } : {}),
        approvedRevenue: summary.approved.revenue,
        forecastRevenue: f.revenue,
        approvedBudgetCost: budgetBaseline.cost,
        lastApprovedEac,
        eac: f.eac,
      }),
    ),
  );

  const phase = derivePhase(p, period, summary, booked, actuals.invoiced);
  const issues = projectIssues(p, { summary, actuals, approvedBudget, categories, unmapped, phase, forecastStatus });

  const figures: ProjectFiguresJson = {
    sold: {
      revenue: mj(sales.revenue),
      cost: mj(sales.cost),
      db: mj(contributionMargin(sales.revenue, sales.cost)),
      dg: fp(contributionRatio(contributionMargin(sales.revenue, sales.cost), sales.revenue)),
      fromBudget: !sold,
    },
    budget: {
      revenue: mj(budgetBaseline.revenue),
      cost: mj(budgetBaseline.cost),
      db: mj(contributionMargin(budgetBaseline.revenue, budgetBaseline.cost)),
      dg: fp(contributionRatio(contributionMargin(budgetBaseline.revenue, budgetBaseline.cost), budgetBaseline.revenue)),
    },
    approvedRevenue: mj(summary.approved.revenue),
    // Undecided changes and unsigned regulation: in neither the contract nor the forecast until decided.
    pendingRevenue: mj(add(summary.approved.pendingChangeRevenue, proposedRevenue(p, unit))),
    regulatedRevenue: mj(
      sum(
        p.assumptions.filter((a) => a.status === "approved").map((a) => a.revenue),
        unit,
      ),
    ),
    booked: fm(booked),
    invoiced: fm(actuals.invoiced),
    eac: fm(eac),
    forecast: fj(summary.forecast, (f) => ({ revenue: mj(f.revenue), db: mj(f.db), dg: fp(f.dg) })),
    variance: fj(budgetSummary.variance, (v) => ({ db: mj(v.db), cost: mj(v.cost), dgPoints: fp(v.dgPoints) })),
    // From the sale to the forecast, which for a finished project is what it booked.
    salesVariance: fj(salesSummary.forecast, (f) => {
      const v = varianceToBaseline(f, sales);
      return { revenue: mj(subtract(f.revenue, sales.revenue)), cost: mj(v.cost), db: mj(v.db), dgPoints: fp(v.dgPoints) };
    }),
    costProgress: fp(summary.costProgress),
    // Against what the project expects to invoice in all (contract plus approved regulation), so a project
    // that has invoiced its aftalesedler isn't shown as overbilled; within a krone counts as even.
    uninvoiced: fj(actuals.invoiced, (inv) => {
      const amount = subtract(forecastRevenueOf(p), inv);
      return { amount: mj(amount), overbilled: compare(amount, zero(amount)) < 0 && !withinOneKrone(amount) };
    }),
    wip: fj(wip, (w) => ({ recognizedRevenue: mj(w.recognizedRevenue), overUnderInvoiced: mj(w.overUnderInvoiced) })),
    forecastStatus,
    source: actuals.source,
  };

  return {
    budgetBaseline,
    summary,
    budgetSummary,
    sales: { ...sales, fromBudget: !sold },
    salesSummary,
    inputs,
    figures,
    categories,
    unmapped,
    bridge,
    phase,
    issues,
    forecastStatus,
    lines,
    eac,
    wip,
  };
}

// The phase as the figures show it, for projects whose phase nobody has set yet (plan §3.2): not
// started, started (invoiced only), in execution, near handover, or finished and fully invoiced.
// Unknown (null) while the booked cost can't be read: a phase guessed from missing figures would move
// projects in and out of the close.
function derivePhase(
  p: WorkspaceProject,
  period: string,
  s: ProjectSummary,
  booked: Figure<Money>,
  invoiced: Figure<Money>,
): z.infer<typeof PhaseJson> | null {
  const first = p.activity.first;
  if (first === null || first > period) return "solgt";
  if (!booked.known) return null;
  if (isZero(booked.value)) return "opstart";
  const progress = s.costProgress.known ? Number(decimalString(s.costProgress.value)) : 0;
  // Within one krone of the expected revenue (contract plus regulations), either way, counts as fully
  // invoiced: sheets round.
  const fullyInvoiced = invoiced.known && withinOneKrone(subtract(forecastRevenueOf(p), invoiced.value));
  const quiet = p.activity.last !== null && p.activity.last < period;
  if (progress >= 99.5 && (fullyInvoiced || quiet)) return fullyInvoiced ? "afsluttet" : "aflevering";
  if (progress >= 95) return "aflevering";
  return "udfoerelse";
}

const withinOneKrone = (m: Money) => compare(m, money("1", m)) <= 0 && compare(m, money("-1", m)) >= 0;

// Regulation the sheet marks unsigned: awaiting a decision.
const proposedRevenue = (p: WorkspaceProject, unit: Unit) =>
  sum(
    p.assumptions.filter((a) => a.status === "proposed").map((a) => a.revenue),
    unit,
  );

// What the project is expected to invoice in all: the approved contract plus approved regulations.
const forecastRevenueOf = (p: WorkspaceProject) =>
  sum(
    [
      p.contractSum,
      ...p.changeOrders.filter((c) => c.status === "approved").map((c) => c.revenue),
      ...p.assumptions.filter((a) => a.status === "approved").map((a) => a.revenue),
    ],
    p.contractSum,
  );

function projectIssues(
  p: WorkspaceProject,
  x: {
    summary: ProjectSummary;
    actuals: Actuals;
    approvedBudget: BudgetVersion | undefined;
    categories: CategoryRowJson[];
    unmapped: CostLine[];
    phase: z.infer<typeof PhaseJson> | null;
    forecastStatus: z.infer<typeof ForecastStatusJson>;
  },
): IssueJson[] {
  const out: IssueJson[] = [];
  if (x.actuals.source.status !== "available") out.push(issue("source-unavailable", "error"));
  const pending =
    p.changeOrders.filter((c) => c.status === "submitted" || c.status === "disputed").length +
    p.assumptions.filter((a) => a.status === "proposed").length;
  if (pending > 0) {
    const amount = add(x.summary.approved.pendingChangeRevenue, proposedRevenue(p, x.summary.approved.pendingChangeRevenue));
    out.push(issue("pending-changes", "warning", { count: String(pending), amount: amountString(amount) }));
  }
  if (x.approvedBudget) {
    // Only when the budget counts more than is approved; approving a change before the budget is revised is normal.
    const gap = subtract(x.approvedBudget.revenue, x.summary.approved.revenue);
    if (compare(gap, zero(gap)) > 0) out.push(issue("budget-revenue-not-approved", "warning", { amount: amountString(gap) }));
  }
  const over = x.categories.filter((c) => c.overrun);
  if (over.length > 0) {
    const names = over.slice(0, 3).map((c) => c.name);
    if (over.length > 3) names.push(`+${over.length - 3}`);
    out.push(issue("category-overrun", "warning", { count: String(over.length), names: names.join(", ") }));
  }
  if (x.unmapped.length > 0) out.push(issue("unmapped-cost-types", "warning", { count: String(x.unmapped.length) }));
  // Invoiced beyond what the project expects to invoice at all (contract plus regulations).
  if (x.actuals.invoiced.known) {
    const beyond = subtract(x.actuals.invoiced.value, forecastRevenueOf(p));
    if (compare(beyond, zero(beyond)) > 0 && !withinOneKrone(beyond))
      out.push(issue("overbilled", "warning", { amount: amountString(beyond) }));
  }
  if ((x.phase === null || ["opstart", "udfoerelse", "aflevering"].includes(x.phase)) && x.forecastStatus !== "approved") {
    out.push(issue(x.forecastStatus === "auto" ? "forecast-missing" : "forecast-draft", "info"));
  }
  for (const i of p.importIssues) {
    // Info-level findings and unsigned changes (shown as undecided changes above) stay in the import report.
    if (i.severity === "info" || i.code === "unsigned-change") continue;
    // A missing sold column is a fact about the sheet, shown next to the sold figure; not a warning each month.
    const severity = i.code === "no-sold-baseline" ? "info" : i.severity;
    out.push({ code: `import-${i.code}`, severity, params: i.params, cell: i.cell, file: i.file });
  }
  return out;
}

// The forecast lines as entered or proposed, for the forecast editor.
export function forecastLinesJson(
  lines: readonly Line[],
): { categoryId: string; incurredUnbooked: MoneyJson; openCommitments: MoneyJson; uncommittedRemaining: MoneyJson }[] | null {
  if (!lines.every((l) => l.remaining.known)) return null;
  return lines.map((l) => ({
    categoryId: l.categoryId,
    incurredUnbooked: mj(l.incurredUnbooked),
    openCommitments: mj(l.openCommitments),
    uncommittedRemaining: mj((l.remaining as { known: true; value: Money }).value),
  }));
}

export function eacOf(p: WorkspaceProject, f: ForecastVersion, booked: Money): Money {
  const unit = unitOf(p);
  return sum([booked, ...f.lines.flatMap((l: ForecastLine) => [l.incurredUnbooked, l.openCommitments, l.uncommittedRemaining])], unit);
}
