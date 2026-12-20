import {
  BUDGET_LIMITS,
  type BudgetFigures,
  budgetFigures,
  type Dec,
  newestApproved,
  type ProjectBudget,
  type ProjectBudgetLine,
  readBudget,
} from "@omnie/finance";
import { type DesktopUi, fill, formatAmount, type Lang } from "@omnie/localization";
import { paragraphs, plain } from "./calculation.ts";
import type { RecordHead, RecordKind, Records, RecordsFailure } from "./records.ts";

// A project's budget on the page (module 3): what the person works on, each change a step Undo takes back; the project's
// chain of budgets as the store has it (the original, each revision of the one before, drafts); the sold calculations
// still waiting for a budget; and what to look at before one is approved, each with its way to the fix. The rules a
// budget is kept by are @omnie/finance's, the portal's too.

export const BUDGET_KIND = "budget";

/** What the person is working on: the budget, and the record's project. Its title is the chain's to give. */
export interface BudgetWorking {
  readonly budget: ProjectBudget;
  readonly project: string | null;
}

/** A step of a project's budget as people name it: "Oprindeligt budget", "Revision 2". */
export const stageName = (t: DesktopUi, step: number): string =>
  step === 0 ? t.budgets.stage.original : fill(t.budgets.stage.revision, { n: step });

/** A change in DG, in points to one decimal, with its sign: "+1,5", "−3,2", "0,0". */
export const ratioPoints = (lang: Lang, d: Dec): string => {
  const r = d.toDecimalPlaces(1);
  const text = formatAmount(lang, r.abs().toFixed(1), 1);
  return r.isZero() ? text : `${r.isNegative() ? "−" : "+"}${text}`;
};

/** A budget as the store keeps it, read. */
export interface KeptBudget {
  readonly head: RecordHead;
  readonly budget: ProjectBudget;
  readonly figures: BudgetFigures;
}

/** A record's body read as a budget, or null where it isn't one. */
export function budgetOf(body: unknown): { readonly budget: ProjectBudget; readonly figures: BudgetFigures } | null {
  const read = readBudget(body);
  return read.ok ? { budget: read.budget, figures: read.figures } : null;
}

/** Every text trimmed, as it is saved, in the order the store keeps its fields. */
export function tidyBudget(b: ProjectBudget): ProjectBudget {
  return {
    format: b.format,
    currency: b.currency,
    stage: b.stage,
    basis: { kind: b.basis.kind, id: b.basis.id, version: b.basis.version },
    revenue: b.revenue,
    lines: b.lines.map((l) => ({ number: l.number, name: l.name.trim(), cost: l.cost })),
    reason: b.reason.trim(),
  };
}

/** Whether two budgets are the same, as they would be saved: amounts by value ("1.50" is "1.5"). */
export function sameBudget(a: ProjectBudget, b: ProjectBudget): boolean {
  const key = (x: ProjectBudget) => {
    const t = tidyBudget(x);
    return JSON.stringify({ ...t, revenue: Number(t.revenue), lines: t.lines.map((l) => ({ ...l, cost: Number(l.cost) })) });
  };
  return key(a) === key(b);
}

/** Whether a revision's revenue and lines are its basis's: nothing to approve but its reason. */
export function sameFigures(a: ProjectBudget, b: ProjectBudget): boolean {
  return sameBudget({ ...a, stage: b.stage, basis: b.basis, reason: b.reason }, b);
}

// ── Changing it ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const setRevenue = (b: ProjectBudget, revenue: string): ProjectBudget => (b.revenue === revenue ? b : { ...b, revenue });

export const setReason = (b: ProjectBudget, text: string): ProjectBudget => ({ ...b, reason: paragraphs(text, BUDGET_LIMITS.reason) });

export function setLine(b: ProjectBudget, number: string, patch: Partial<Omit<ProjectBudgetLine, "number">>): ProjectBudget {
  const at = b.lines.findIndex((l) => l.number === number);
  const line = b.lines[at];
  if (!line) return b;
  const next = { ...line, ...patch, ...(patch.name !== undefined ? { name: plain(patch.name, BUDGET_LIMITS.name) } : {}) };
  if (next.name === line.name && next.cost === line.cost) return b;
  return { ...b, lines: b.lines.map((l, i) => (i === at ? next : l)) };
}

/** A line added at the end, costing nothing yet; refused (the budget as it is) where its number is taken or there is no
 * room. */
export function addLine(b: ProjectBudget, number: string, name: string): ProjectBudget {
  if (b.lines.length >= BUDGET_LIMITS.lines || b.lines.some((l) => l.number === number)) return b;
  return { ...b, lines: [...b.lines, { number, name: plain(name, BUDGET_LIMITS.name).trim(), cost: "0" }] };
}

export const removeLine = (b: ProjectBudget, number: string): ProjectBudget =>
  b.lines.some((l) => l.number === number) ? { ...b, lines: b.lines.filter((l) => l.number !== number) } : b;

/** The budgets read whole (a chain is by what each is made from), and the calculations by head: the organization's, or
 * one project's. */
export type BudgetsRead =
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | {
      readonly state: "ready";
      readonly kept: readonly KeptBudget[];
      readonly calculations: readonly RecordHead[];
      /** Budgets whose body can't be read: left out, and said. */
      readonly unreadable: number;
    };

export async function readBudgets(records: Records, project?: string): Promise<BudgetsRead> {
  const heads = await records.list(BUDGET_KIND, project);
  if (!heads.ok) return { state: "failed", failure: heads.failure };
  const bodies = await Promise.all(heads.value.records.map((h) => records.get(BUDGET_KIND, h.id)));
  const kept: KeptBudget[] = [];
  let unreadable = 0;
  for (const got of bodies) {
    if (!got.ok) {
      // One deleted since the list was read is no longer there.
      if (got.failure.code !== "not-found") return { state: "failed", failure: got.failure };
      continue;
    }
    const read = budgetOf(got.value.body);
    if (read) kept.push({ head: got.value.head, ...read });
    else unreadable += 1;
  }
  const calculations = await records.list("calculation" satisfies RecordKind, project);
  if (!calculations.ok) return { state: "failed", failure: calculations.failure };
  return { state: "ready", kept, calculations: calculations.value.records, unreadable };
}

// ── The project's chain ───────────────────────────────────────────────────────────────────────────────────────────────

/** A budget in its project's chain: 0 for the original, n for the nth revision. */
export interface Step extends KeptBudget {
  readonly step: number;
}

export interface Chain {
  readonly project: string;
  /** The approved budgets from the original on, each revising the one before. */
  readonly approved: readonly Step[];
  /** The newest approved: the project's budget now. */
  readonly current: Step | null;
  /** Drafts, numbered as the step they would be; `stale` where what it is made from isn't the project's budget now. */
  readonly drafts: readonly (Step & { readonly stale: boolean })[];
  /** Approved budgets beside the chain: a second original, or a second revision of one budget. The portal refuses
   * them; a store is read as it is, and the page says so. */
  readonly forked: readonly KeptBudget[];
}

const revises = (k: KeptBudget): string | null => (k.budget.stage === "revision" ? k.budget.basis.id : null);

/** The chains of the budgets given, by project; budgets without a project (which the portal refuses) are left out. */
export function budgetChains(kept: readonly KeptBudget[]): Map<string, Chain> {
  const byProject = new Map<string, KeptBudget[]>();
  for (const k of kept) {
    if (k.head.project === null) continue;
    byProject.set(k.head.project, [...(byProject.get(k.head.project) ?? []), k]);
  }
  const chains = new Map<string, Chain>();
  for (const [project, all] of byProject) {
    const approved = all.filter((k) => k.head.state === "approved");
    const byId = new Map(approved.map((k) => [k.head.id, k]));
    const end = newestApproved(approved.map((k) => ({ id: k.head.id, approvedAt: k.head.approvedAt, revises: revises(k) })));
    // From the end back to the original, by what each revises.
    const back: KeptBudget[] = [];
    const seen = new Set<string>();
    for (let at = end ? byId.get(end.id) : undefined; at && !seen.has(at.head.id); ) {
      seen.add(at.head.id);
      back.push(at);
      const before = revises(at);
      at = before ? byId.get(before) : undefined;
    }
    const chain = back.reverse().map((k, step) => ({ ...k, step }));
    const current = chain.at(-1) ?? null;
    const stepOf = new Map(chain.map((s) => [s.head.id, s.step]));
    const drafts = all
      .filter((k) => k.head.state !== "approved")
      .map((k) => {
        const before = revises(k);
        const step = before === null ? 0 : (stepOf.get(before) ?? chain.length - 1) + 1;
        const stale = before === null ? current !== null : before !== current?.head.id;
        return { ...k, step, stale };
      });
    chains.set(project, { project, approved: chain, current, drafts, forked: approved.filter((k) => !seen.has(k.head.id)) });
  }
  return chains;
}

/** The sold calculations still waiting for a budget: approved, made into none yet, and for a project with no approved
 * budget (or none named, the project chosen as the budget is made). Newest first, as given. */
export function readyForBudget(calculations: readonly RecordHead[], kept: readonly KeptBudget[]): RecordHead[] {
  const used = new Set(kept.filter((k) => k.budget.basis.kind === "calculation").map((k) => k.budget.basis.id));
  const budgeted = new Set(kept.filter((k) => k.head.state === "approved").map((k) => k.head.project));
  return calculations.filter((c) => c.state === "approved" && !used.has(c.id) && (c.project === null || !budgeted.has(c.project)));
}

// ── What to look at before it is approved ─────────────────────────────────────────────────────────────────────────────

export type BudgetFlaw =
  /** No project chosen: a budget is a project's. Fix: choose one. */
  | { readonly kind: "no-project" }
  /** A revision that doesn't say why. Fix: write it. */
  | { readonly kind: "no-reason" }
  /** A line with no name. Fix: go to it. */
  | { readonly kind: "unnamed"; readonly number: string }
  /** A revenue below 0 (a revision moved onto another can make one). Fix: go to it. */
  | { readonly kind: "negative-revenue" }
  /** It costs more than it is sold for. Said, not fixed: it may be so. */
  | { readonly kind: "loss" }
  /** A revision whose revenue and lines are its basis's. Said: there is nothing to approve. */
  | { readonly kind: "unchanged" }
  /** An original for a project that has an approved budget now. Fix: open that one, and revise it. */
  | { readonly kind: "exists"; readonly current: Step }
  /** A revision of a budget that has been revised since. Fix: move its changes onto the newest. */
  | { readonly kind: "stale"; readonly current: Step };

/** What a budget being worked on should have looked at, in the order it is on the page: chain first, then fields. */
export function budgetFlaws(working: BudgetWorking, basis: ProjectBudget | null, chain: Chain | null): BudgetFlaw[] {
  const { budget } = working;
  const flaws: BudgetFlaw[] = [];
  const current = chain?.current ?? null;
  if (current && budget.stage === "original") flaws.push({ kind: "exists", current });
  if (current && budget.stage === "revision" && budget.basis.id !== current.head.id) flaws.push({ kind: "stale", current });
  if (working.project === null) flaws.push({ kind: "no-project" });
  if (budget.stage === "revision" && budget.reason.trim() === "") flaws.push({ kind: "no-reason" });
  if (Number(budget.revenue) < 0) flaws.push({ kind: "negative-revenue" });
  for (const l of budget.lines) if (l.name.trim() === "") flaws.push({ kind: "unnamed", number: l.number });
  if (budget.stage === "revision" && basis && sameFigures(budget, basis)) flaws.push({ kind: "unchanged" });
  if (Number(budget.revenue) >= 0 && budgetFigures(budget).margin.isNegative()) flaws.push({ kind: "loss" });
  return flaws;
}
