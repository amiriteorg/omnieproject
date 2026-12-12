import { type BudgetarkProject, type Category, type Line, sumAmounts } from "@omnie/budgetark";
import {
  type Actor,
  type BudgetVersion,
  CHANGE_ORDER_DECISIONS,
  type ChangeOrderRecord,
  type CloseRecord,
  type CostCategory,
  canTransition,
  type ForecastInput,
  type ForecastVersion,
  InvalidInputError,
  NotFoundError,
  type Organization,
  RationaleRequiredError,
  type RevenueAssumption,
  type SignOffRole,
  TransitionError,
  VersionConflictError,
  type WorkspaceProject,
  type WorkspaceStore,
} from "@omnie/domain";
import { type ChangeOrderStatus, isZero, type Money, money, subtract } from "@omnie/finance";
import { DEMO_CONNECTION_ID, previousMonth } from "./connect.ts";
import { uncodedCostType } from "./cost-types.ts";
import type { LoadedProject } from "./source.ts";

// The demo organization's workspace, in memory: built from Budgetark sheets, changed only through the same
// rules the database enforces (packages/database): decisions need a rationale, versions must match, approved
// forecasts and closes are final, and every change is in the project's history.

export const IMPORT_ACTOR = "import";

const m = (a: string | null): Money => money(a ?? "0");

// Revideret projekt, or where that cell is blank, Budget PROJEKT plus Budget reg.: a blank cell next to a
// budget is a missing formula, not a regulation down to zero.
const revisedOf = (l: Line): string | null =>
  l.revised ?? (l.project === null && l.adjustment === null ? null : sumAmounts([l.project, l.adjustment]));

// Revideret projekt − Budget PROJEKT: the regulation on a line.
const regulation = (l: Line): Money => subtract(m(revisedOf(l)), m(l.project));

// Ids: the cost number, "labour", or the label of a line without a number; unique within the project.
function categoryIds(categories: readonly Category[]): Map<Category, string> {
  const ids = new Map<Category, string>();
  const used = new Set<string>();
  for (const c of categories) {
    const base =
      c.number !== null
        ? `c${c.number}`
        : c.labour
          ? "labour"
          : `x-${c.name
              .toLowerCase()
              .replace(/æ/g, "ae")
              .replace(/ø/g, "oe")
              .replace(/å/g, "aa")
              .normalize("NFKD")
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "")
              .slice(0, 40)}`;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    ids.set(c, id);
  }
  return ids;
}

function changeNumber(label: string, index: number): string {
  const n = /(?:nr\.?\s*|^aftal+e\s*seddel\s+)(\d{1,3})/i.exec(label)?.[1];
  return n ? n.padStart(2, "0") : String(index + 1).padStart(2, "0");
}

function activity(p: BudgetarkProject, currentMonth: string) {
  const lines: Line[] = [p.contract, ...p.changes, ...p.categories];
  const before = lines.some((l) => (l.beforeStart ?? "0") !== "0");
  // No months yet (a new case): amounts before start are dated in the current month (connect.ts).
  if (p.months.length === 0) return before ? { first: currentMonth, last: currentMonth } : { first: null, last: null };
  const months = p.months.map((x) => x.month);
  if (months.some((x) => x === null)) return { first: null, last: null };
  const used = months.filter((_, i) => lines.some((l) => (l.months[i] ?? "0") !== "0"));
  const beforeMonth = before ? previousMonth(months[0] ?? "") : null;
  return { first: beforeMonth ?? used[0] ?? null, last: (used.at(-1) as string | undefined) ?? beforeMonth };
}

export function buildProject(loaded: LoadedProject, importedAt: string): WorkspaceProject {
  const p = loaded.project;
  const id = `p${p.number}`;
  const ref = { id, number: p.number, name: p.name || p.number, currency: "DKK" as const };
  const ids = categoryIds(p.categories);
  const idOf = (c: Category) => ids.get(c) ?? "";
  const categories: CostCategory[] = p.categories.map((c) => ({
    id: idOf(c),
    number: c.number,
    name: c.name,
    group: c.group,
    labour: c.labour,
  }));
  const provenance = `${loaded.file} · ${p.sheet}`;
  const approval = (rationale: string) => ({ by: IMPORT_ACTOR, at: importedAt, rationale });
  // Budget PROJEKT is the approved budget; Budget SALG, where filled in, the sold estimate before it.
  // Budget reg. / Revideret projekt is the project manager's regulation: a draft revision, not approved,
  // which the forecast proposal uses (compute.ts).
  const version = (
    seq: number,
    kind: BudgetVersion["kind"],
    pick: (l: Line) => string | null,
    rationale: string | null,
  ): BudgetVersion => ({
    id: `${id}-b${seq}`,
    seq,
    kind,
    status: rationale ? "approved" : "draft",
    // Revenue from the contract and signed changes only: a change the sheet marks unsigned is undecided and
    // isn't approved scope (FIN-007), even though the sheet's own total counts it.
    revenue: m(sumAmounts([pick(p.contract), ...p.changes.filter((c) => c.signed).map(pick)])),
    lines: p.categories.map((c) => ({ categoryId: idOf(c), cost: m(pick(c)) })),
    hours: p.hours ? pick(p.hours) : null,
    createdBy: IMPORT_ACTOR,
    createdAt: importedAt,
    approval: rationale ? approval(rationale) : null,
    provenance,
  });

  // A whole sales calculation only (parse.ts): half of one would compare with zero revenue or zero cost.
  const hasSold = p.hasSales;
  const hasRevision = [p.contract, ...p.changes, ...p.categories].some((l) => !isZero(regulation(l)));
  const budgets: BudgetVersion[] = [];
  if (hasSold) budgets.push(version(budgets.length + 1, "sold", (l) => l.sold, "Budget SALG"));
  budgets.push(version(budgets.length + 1, "original", (l) => l.project, "Budget PROJEKT"));
  if (hasRevision) budgets.push(version(budgets.length + 1, "revision", revisedOf, null));

  // Each revenue line splits in two: what Budget PROJEKT holds is approved contract value (a change order),
  // and its regulation is forecast revenue on top of the contract (an assumption).
  const changeOrders: ChangeOrderRecord[] = [];
  const assumptions: RevenueAssumption[] = [];
  const contractRegulation = regulation(p.contract);
  if (!isZero(contractRegulation)) {
    assumptions.push({
      id: `${id}-a${assumptions.length + 1}`,
      label: p.contract.label,
      status: "approved",
      revenue: contractRegulation,
      decision: approval("Budget reg."),
      version: 1,
      effective: null,
      provenance: `${provenance} ${p.contract.cell}`,
    });
  }
  p.changes.forEach((c, i) => {
    const contracted = m(c.project);
    if (!isZero(contracted)) {
      changeOrders.push({
        id: `${id}-co${changeOrders.length + 1}`,
        number: changeNumber(c.label, i),
        title: c.label,
        kind: c.kind === "other" ? "tillaeg" : c.kind,
        origin: c.kind === "other" ? "other" : "change",
        status: c.signed ? "approved" : "submitted",
        revenue: contracted,
        cost: m("0"),
        costTracked: false,
        createdBy: IMPORT_ACTOR,
        createdAt: importedAt,
        decision: c.signed ? approval("Budget PROJEKT") : null,
        version: 1,
        effective: null,
        provenance: `${provenance} ${c.cell}`,
      });
    }
    const regulated = regulation(c);
    if (!isZero(regulated)) {
      assumptions.push({
        id: `${id}-a${assumptions.length + 1}`,
        label: c.label,
        // Unsigned in the sheet: proposed, so neither the contract nor the forecast counts it.
        status: c.signed ? "approved" : "proposed",
        revenue: regulated,
        decision: c.signed ? approval("Budget reg.") : null,
        version: 1,
        effective: null,
        provenance: `${provenance} ${c.cell}`,
      });
    }
  });

  return {
    ref,
    description: p.description,
    link: { connectionId: DEMO_CONNECTION_ID, sourceProjectId: p.number },
    contractSum: m(p.contract.project),
    categories,
    // A line without a number and not in-house labour has no source cost type: budget only.
    mappings: p.categories.map((c, i) => ({ categoryId: idOf(c), costTypeNumber: c.number ?? (c.labour ? null : uncodedCostType(i)) })),
    budgets,
    changeOrders,
    assumptions,
    forecasts: [],
    history: [{ seq: 1, at: importedAt, actor: IMPORT_ACTOR, action: "imported", details: { file: loaded.file, sheet: p.sheet } }],
    importIssues: p.exceptions.map((e) => ({
      code: e.code,
      severity: e.severity,
      file: loaded.file,
      cell: e.cell ?? null,
      params: e.params,
    })),
    activity: activity(p, importedAt.slice(0, 7)),
  };
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends readonly (infer U)[] ? U[] : T[K] };
type StoredProject = Mutable<WorkspaceProject> & { forecastSeq: number };

// Why a project can't be replaced by importing its sheet again: its figures are part of an approved close or
// an approved forecast, which a new sheet would change after the fact (FIN-008).
export type ReplaceBlocker = "closed" | "approved-forecast";

export class DemoWorkspace implements WorkspaceStore {
  readonly #org: Organization;
  readonly #build: () => WorkspaceProject[];
  readonly #now: () => Date;
  #projects = new Map<string, StoredProject>();
  #closes = new Map<string, Mutable<CloseRecord>>();

  constructor(org: Organization, projects: readonly LoadedProject[], now: () => Date) {
    this.#org = org;
    this.#now = now;
    const importedAt = now().toISOString();
    this.#build = () => projects.map((p) => buildProject(p, importedAt));
    this.reset();
  }

  // Adds a project from an imported sheet, or replaces the one with its number. A replaced project starts over
  // from the new sheet: its decisions in the demo are gone, and its history says so. Refused while the
  // project's figures are part of an approved close or forecast.
  async upsert(loaded: LoadedProject, actor: Actor): Promise<WorkspaceProject> {
    const built = buildProject(loaded, this.#now().toISOString());
    const existing = this.#projects.get(built.ref.id);
    if (existing) {
      const blocker = this.blocker(existing.ref.id);
      if (blocker) throw new TransitionError("project", blocker, "replaced");
    }
    const at = this.#now().toISOString();
    const details = { file: loaded.file, sheet: loaded.project.sheet };
    const history = existing
      ? [...existing.history, { seq: existing.history.length + 1, at, actor: actor.id, action: "reimported", details }]
      : [{ seq: 1, at, actor: actor.id, action: "imported", details }];
    const stored = structuredCloneProject({ ...built, history });
    this.#projects.set(built.ref.id, stored);
    return stored;
  }

  blocker(projectId: string): ReplaceBlocker | null {
    const p = this.#projects.get(projectId);
    if (!p) return null;
    if ([...this.#closes.values()].some((c) => c.approval !== null && (c.scope ?? []).includes(projectId))) return "closed";
    if (p.forecasts.some((f) => f.status === "approved")) return "approved-forecast";
    return null;
  }

  // Back to the data as imported at start-up: decisions and later imports are gone.
  reset(): void {
    this.#projects = new Map(this.#build().map((p) => [p.ref.id, structuredCloneProject(p)]));
    this.#closes = new Map();
  }

  async organization() {
    return this.#org;
  }

  async list() {
    return [...this.#projects.values()];
  }

  async get(id: string) {
    return this.#projects.get(id) ?? null;
  }

  #project(id: string) {
    const p = this.#projects.get(id);
    if (!p) throw new NotFoundError("project", id);
    return p;
  }

  #log(p: StoredProject, actor: Actor, action: string, details: Record<string, string>) {
    p.history.push({ seq: p.history.length + 1, at: this.#now().toISOString(), actor: actor.id, action, details });
  }

  async moveChangeOrder(
    projectId: string,
    changeOrderId: string,
    to: ChangeOrderStatus,
    options: { expectedVersion: number; rationale: string | null; period: string },
    actor: Actor,
  ): Promise<ChangeOrderRecord> {
    const p = this.#project(projectId);
    this.#openPeriod(p, options.period);
    const i = p.changeOrders.findIndex((c) => c.id === changeOrderId);
    const co = p.changeOrders[i];
    if (!co) throw new NotFoundError("change order", changeOrderId);
    if (co.version !== options.expectedVersion) throw new VersionConflictError("change order", changeOrderId);
    if (!canTransition(co.status, to)) throw new TransitionError("change order", co.status, to);
    const rationale = options.rationale?.trim() ?? "";
    const decided = CHANGE_ORDER_DECISIONS.includes(to);
    if (decided && !rationale) throw new RationaleRequiredError(`change order ${to}`);
    const next: ChangeOrderRecord = {
      ...co,
      status: to,
      version: co.version + 1,
      decision: decided ? { by: actor.id, at: this.#now().toISOString(), rationale } : co.decision,
      effective: { period: options.period, from: co.status },
    };
    p.changeOrders[i] = next;
    this.#log(p, actor, "change-order-moved", { number: co.number, from: co.status, to, ...(rationale ? { rationale } : {}) });
    return next;
  }

  // A change takes effect from a period whose forecast and close are still open, and every later one.
  // Otherwise it would change figures someone has already approved (FIN-008).
  #openPeriod(p: StoredProject, period: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new InvalidInputError("period", "must be YYYY-MM");
    const approvedForecast = p.forecasts.some((f) => f.status === "approved" && f.period >= period);
    const approvedClose = [...this.#closes.values()].some((c) => c.approval !== null && c.period >= period);
    if (approvedForecast || approvedClose) throw new TransitionError("period", "approved", "changed");
  }

  async decideAssumption(
    projectId: string,
    assumptionId: string,
    to: "approved" | "rejected",
    options: { expectedVersion: number; rationale: string; period: string },
    actor: Actor,
  ): Promise<RevenueAssumption> {
    const p = this.#project(projectId);
    this.#openPeriod(p, options.period);
    const i = p.assumptions.findIndex((a) => a.id === assumptionId);
    const a = p.assumptions[i];
    if (!a) throw new NotFoundError("assumption", assumptionId);
    if (a.version !== options.expectedVersion) throw new VersionConflictError("assumption", assumptionId);
    if (a.status !== "proposed") throw new TransitionError("assumption", a.status, to);
    const rationale = options.rationale.trim();
    if (!rationale) throw new RationaleRequiredError(`assumption ${to}`);
    const next: RevenueAssumption = {
      ...a,
      status: to,
      version: a.version + 1,
      decision: { by: actor.id, at: this.#now().toISOString(), rationale },
      effective: { period: options.period, from: a.status },
    };
    p.assumptions[i] = next;
    this.#log(p, actor, "assumption-decided", { label: a.label, to, rationale });
    return next;
  }

  async saveForecast(projectId: string, input: ForecastInput, actor: Actor): Promise<ForecastVersion> {
    const p = this.#project(projectId);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.period)) throw new InvalidInputError("period", "must be YYYY-MM");
    const known = new Set(p.categories.map((c) => c.id));
    const seen = new Set<string>();
    for (const l of input.lines) {
      if (!known.has(l.categoryId) || seen.has(l.categoryId))
        throw new InvalidInputError("lines", `unknown or repeated category ${l.categoryId}`);
      seen.add(l.categoryId);
      for (const v of [l.incurredUnbooked, l.openCommitments, l.uncommittedRemaining]) {
        if (v.currency !== p.ref.currency || v.vat !== "excl")
          throw new InvalidInputError("lines", "amounts must be in the project's currency, excl. VAT");
      }
    }
    if (seen.size !== known.size) throw new InvalidInputError("lines", "every category needs a line");
    const approved = p.forecasts.find((f) => f.period === input.period && f.status === "approved");
    if (approved) throw new TransitionError("forecast", "approved", "changed");
    const current = p.forecasts
      .filter((f) => f.period === input.period)
      .reduce<ForecastVersion | null>((a, f) => (!a || f.seq > a.seq ? f : a), null);
    if ((current?.seq ?? null) !== input.basedOn) throw new VersionConflictError("forecast", `${projectId}/${input.period}`);
    const rationale = input.approve?.rationale.trim() ?? "";
    if (input.approve && !rationale) throw new RationaleRequiredError("forecast approval");
    if (input.note.length > 2000 || rationale.length > 2000) throw new InvalidInputError("note", "at most 2000 characters");
    const at = this.#now().toISOString();
    // Numbers only grow, also when a draft is replaced, so an id is never reused.
    const seq = p.forecasts.reduce((max, f) => Math.max(max, f.seq), p.forecastSeq) + 1;
    p.forecastSeq = seq;
    const version: ForecastVersion = {
      id: `${projectId}-f${seq}`,
      seq,
      period: input.period,
      status: input.approve ? "approved" : "draft",
      lines: input.lines,
      note: input.note,
      createdBy: actor.id,
      createdAt: at,
      approval: input.approve ? { by: actor.id, at, rationale } : null,
    };
    // A period keeps one draft: saving again replaces it.
    p.forecasts = [...p.forecasts.filter((f) => !(f.period === input.period && f.status === "draft")), version];
    this.#log(p, actor, input.approve ? "forecast-approved" : "forecast-saved", {
      period: input.period,
      ...(rationale ? { rationale } : {}),
    });
    return version;
  }

  async closes() {
    return [...this.#closes.values()];
  }

  #close(period: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new InvalidInputError("period", "must be YYYY-MM");
    let c = this.#closes.get(period);
    if (!c) {
      c = { period, signOffs: [], approval: null, scope: null };
      this.#closes.set(period, c);
    }
    return c;
  }

  async signOff(period: string, projectId: string, role: SignOffRole, actor: Actor): Promise<CloseRecord> {
    const p = this.#project(projectId);
    const c = this.#close(period);
    if (c.approval) throw new TransitionError("close", "approved", "signed off");
    // Signing again replaces the earlier sign-off with a new time.
    c.signOffs = c.signOffs.filter((s) => !(s.projectId === projectId && s.role === role));
    c.signOffs.push({ projectId, role, by: actor.id, at: this.#now().toISOString() });
    this.#log(p, actor, "close-signed-off", { period, role });
    return { ...c, signOffs: [...c.signOffs] };
  }

  async approveClose(period: string, rationale: string, scope: readonly string[], actor: Actor): Promise<CloseRecord> {
    const c = this.#close(period);
    if (c.approval) throw new TransitionError("close", "approved", "approved");
    if (!rationale.trim()) throw new RationaleRequiredError("close approval");
    c.approval = { by: actor.id, at: this.#now().toISOString(), rationale: rationale.trim() };
    c.scope = [...scope];
    return { ...c, signOffs: [...c.signOffs] };
  }
}

function structuredCloneProject(p: WorkspaceProject): StoredProject {
  return {
    ...p,
    forecastSeq: 0,
    categories: [...p.categories],
    mappings: [...p.mappings],
    budgets: [...p.budgets],
    changeOrders: [...p.changeOrders],
    assumptions: [...p.assumptions],
    forecasts: [...p.forecasts],
    history: [...p.history],
    importIssues: [...p.importIssues],
  };
}
