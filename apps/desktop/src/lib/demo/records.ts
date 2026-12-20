import {
  type BasisProblem,
  basisProblem,
  changeOrderProblem,
  changeOrdersProblem,
  newestApproved,
  paymentPlanProblem,
  readBudget,
  readCalculation,
  readChangeOrder,
  readPaymentPlan,
  readStade,
  stadeProblem,
  storedBudgetFigures,
  storedChangeOrderFigures,
  storedFigures,
  storedPaymentPlanFigures,
  storedStadeFigures,
} from "@omnie/finance";
import type { Draft, Names, RecordHead, Records, RecordsFailure, Result, StoredRecord, VersionInfo, Written } from "../records.ts";

// The demo's records (vite --mode demo): the organization's store as the portal keeps it (ADR-0010), in the page's
// memory only, with the portal's rules: a save names the version it was made from and is refused as a conflict if that is
// no longer the newest, an approval freezes a record, nothing is deleted, and a calculation is read and its figures worked
// out by @omnie/finance as the portal does; a budget belongs to a project and is made only from what it may be (module 3,
// `basisProblem`); a change order belongs to a project, has the project's one number, and isn't signed once decided
// against (module 4, `changeOrderProblem`). Two invented calculations to start from. Gone when the page is closed.

const DEMO_PERSON = { id: "demo", name: "Demo" };
const NAMES: Names = { [DEMO_PERSON.id]: DEMO_PERSON.name };

interface Kept {
  head: RecordHead;
  readonly versions: { readonly info: VersionInfo; readonly body: unknown }[];
}

/** What the portal keeps of a body: for a calculation, the calculation as read with its figures; problems otherwise. */
function prepare(
  kind: string,
  body: unknown,
): { readonly ok: true; readonly body: unknown } | { readonly ok: false; readonly problems: { path: string; problem: string }[] } {
  if (kind === "budget") {
    const read = readBudget(body);
    if (!read.ok) return { ok: false, problems: [...read.problems] };
    return { ok: true, body: { ...read.budget, figures: storedBudgetFigures(read.figures) } };
  }
  if (kind === "change-order") {
    const read = readChangeOrder(body);
    if (!read.ok) return { ok: false, problems: [...read.problems] };
    return { ok: true, body: { ...read.order, figures: storedChangeOrderFigures(read.figures) } };
  }
  if (kind === "payment-plan") {
    const read = readPaymentPlan(body);
    if (!read.ok) return { ok: false, problems: [...read.problems] };
    return { ok: true, body: { ...read.plan, figures: storedPaymentPlanFigures(read.figures) } };
  }
  if (kind === "stade") {
    const read = readStade(body);
    if (!read.ok) return { ok: false, problems: [...read.problems] };
    return { ok: true, body: { ...read.stade, figures: storedStadeFigures(read.figures) } };
  }
  if (kind !== "calculation") return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  const read = readCalculation(body);
  if (!read.ok) return { ok: false, problems: [...read.problems] };
  return { ok: true, body: { ...read.calculation, figures: storedFigures(read.figures) } };
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- The invented stades (module 6) -----------------------------------------------------------------------------------

// The demo firm's projects under way (demo/portfolio.ts): their parts at the approved revenue there (the contract and its
// signed changes), and how far the work got, month by month, from the sheet's first month to the month just ended. The
// pace differs, so the list shows a project invoiced behind its work and one ahead of it.
interface StadeSpec {
  readonly project: string;
  readonly name: string;
  /** Months from this one to the first measured (-8: eight months ago). */
  readonly start: number;
  /** How far the work has got by the month just ended, 0–1, and how it got there: below 1 early, above 1 late. */
  readonly done: number;
  readonly pace: number;
  readonly parts: readonly { readonly id: string; readonly name: string; readonly value: string; readonly from?: number }[];
}

const STADES: readonly StadeSpec[] = [
  {
    project: "036",
    name: "Strandvejen 12",
    start: -8,
    done: 0.95,
    pace: 0.75,
    parts: [
      { id: "a", name: "Opgang A", value: "1040000" },
      { id: "b", name: "Opgang B", value: "800000" },
      { id: "t1", name: "Tillægsaftale nr. 1 Ekstra gelænder", value: "44000", from: 4 },
    ],
  },
  {
    project: "038",
    name: "Østerbrogade 88",
    start: -5,
    done: 0.52,
    pace: 1.4,
    parts: [{ id: "whole", name: "Hele projektet", value: "2360900" }],
  },
  {
    project: "041",
    name: "Frederiksberg Allé 3, bagbygning",
    start: -11,
    done: 1,
    pace: 1,
    parts: [{ id: "whole", name: "Hele projektet", value: "1486000" }],
  },
  {
    project: "046",
    name: "Valby Langgade 60",
    start: -6,
    done: 0.74,
    pace: 0.9,
    parts: [{ id: "whole", name: "Hele projektet", value: "1786000" }],
  },
];

/** A spec's stade as of `today`: each month from its first to the one just ended, each part's completion on the curve. */
function demoStade(spec: StadeSpec, today: Date): unknown {
  const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + spec.start, 1));
  const count = -spec.start;
  const months = Array.from({ length: count }, (_, k) => {
    const at = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + k, 1));
    const month = `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, "0")}`;
    const share = spec.done * ((k + 1) / count) ** spec.pace;
    const percents: Record<string, string> = {};
    for (const part of spec.parts) {
      const from = part.from ?? 0;
      if (k < from) continue;
      const own = from === 0 ? share : Math.min(1, ((k - from + 1) / (count - from)) * spec.done);
      percents[part.id] = String(Math.min(100, Math.round(own * 1000) / 10));
    }
    return { month, percents, note: "" };
  });
  return { format: 1, currency: "DKK", parts: spec.parts.map(({ from: _, ...p }) => p), months, note: "" };
}

// ---- The invented calculations ---------------------------------------------------------------------------------------

// The demo firm's numbered Budgetark lines (demo/portfolio.ts), and its labour line, which the template leaves unnumbered:
// a calculation's budget lines are its own, so it numbers it.
const BUDGET_LINES = [
  { number: "1", name: "Montage altaner (Timeløn)" },
  { number: "2", name: "Stål" },
  { number: "4", name: "Stillads og platform" },
  { number: "8", name: "Container/Byggeplads/Skurvogn/Transport/Kran" },
  { number: "9", name: "Øvrige (statik, landmåler, gebyr, parkering)" },
  { number: "12", name: "Hårdtræ" },
  { number: "13", name: "Håndliste" },
  { number: "14", name: "Glas" },
];

// Project 048's sold calculation agrees with the demo portfolio's figures for it (a cost budget of about 2.08 million, a
// contract of about 2.54 million); the other is an offer not yet tied to a project.
let n = 0;
const line = (text: string, quantity: string, unit: string, unitCost: string, budgetLine: string) => ({
  id: `demo-${++n}`,
  kind: "item" as const,
  text,
  quantity,
  unit,
  unitCost,
  budgetLine,
});

function balconies(typeCount: string, glass: string, dg: string) {
  return {
    format: 1,
    currency: "DKK",
    pricing: { rule: "margin", percent: dg, roundTo: "100" },
    budgetLines: BUDGET_LINES,
    groups: [
      {
        id: `demo-${++n}`,
        name: "Type A",
        count: typeCount,
        lines: [
          line("Stålkonstruktion, galvaniseret", "1", "stk", "18500", "2"),
          line("Glasværn", glass, "m²", "1450", "14"),
          line("Bund, hårdtræ", "3.1", "m²", "890", "12"),
          line("Håndliste", "3.2", "m", "320", "13"),
          line("Montage", "14", "timer", "425", "1"),
          { id: `demo-${++n}`, kind: "percent" as const, text: "Uforudsete udgifter", percent: "5", budgetLine: "9" },
        ],
      },
      {
        id: `demo-${++n}`,
        name: "Fælles",
        count: "1",
        lines: [line("Stillads og platform", "1", "stk", "24000", "4"), line("Container og kran", "1", "stk", "18000", "8")],
      },
    ],
  };
}

export function demoRecords(now: () => Date = () => new Date()): Records {
  const kept = new Map<string, Kept>();
  const key = (kind: string, id: string) => `${kind}/${id}`;
  const stamp = () => now().toISOString();

  /** A record as a rule reads it: its head, and its body at the head's version; null where the store hasn't it. */
  const named = (kind: string, id: string) => {
    const it = kept.get(key(kind, id));
    return it ? { head: it.head, body: it.versions[it.head.version - 1]?.body } : null;
  };

  /** Why a budget, change order or payment plan can't be kept for its project, or signed (`approving`), as the portal
   * checks it (apps/portal/src/records.ts), or null; any other kind, null. `id` is the record's own, null for a new one. */
  function refused(kind: string, body: unknown, project: string | null, id: string | null, approving = false): RecordsFailure | null {
    if (kind === "stade") {
      if (project === null) return { code: "bad-input" };
      const others = [...kept.values()].filter((r) => r.head.kind === "stade" && r.head.project === project).map((r) => r.head.id);
      const problem = stadeProblem(id, others);
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (kind === "payment-plan") {
      if (project === null) return { code: "bad-input" };
      const read = readPaymentPlan(body);
      if (!read.ok) return null;
      const { contract, milestones } = read.plan;
      const others = [...kept.values()].filter((r) => r.head.kind === "payment-plan" && r.head.project === project).map((r) => r.head.id);
      const orders = new Map(
        milestones.flatMap((m) => (m.changeOrder ? [[m.changeOrder, named("change-order", m.changeOrder)] as const] : [])),
      );
      const sold = contract.kind === "calculation" ? named("calculation", contract.id) : null;
      const problem = paymentPlanProblem(read.plan, project, id, others, sold, orders);
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (kind === "change-order") {
      if (project === null) return { code: "bad-input" };
      const read = readChangeOrder(body);
      if (!read.ok) return null;
      const others = [...kept.values()]
        .filter((r) => r.head.kind === "change-order" && r.head.project === project && r.head.id !== id)
        .map((r) => {
          const o = readChangeOrder(r.versions.at(-1)?.body);
          return { id: r.head.id, number: o.ok ? o.order.number : "" };
        });
      const problem = changeOrderProblem(read.order, id, others, approving);
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (kind !== "budget") return null;
    if (project === null) return { code: "bad-input" };
    const read = readBudget(body);
    if (!read.ok) return null;
    const found = kept.get(key(read.budget.basis.kind, read.budget.basis.id));
    const approved = [...kept.values()]
      .filter((r) => r.head.kind === "budget" && r.head.project === project && r.head.state === "approved")
      .map((r) => {
        const b = readBudget(r.versions.at(-1)?.body);
        return { id: r.head.id, approvedAt: r.head.approvedAt, revises: b.ok && b.budget.stage === "revision" ? b.budget.basis.id : null };
      });
    const takes = new Map((read.budget.changeOrders ?? []).map((ref) => [ref.id, named("change-order", ref.id)] as const));
    const problem: BasisProblem | null =
      basisProblem(read.budget, project, found ? found.head : null, newestApproved(approved)) ??
      changeOrdersProblem(read.budget, project, takes);
    return problem ? { code: "bad-basis", problem } : null;
  }

  async function put(kind: string, draft: Draft, at: string, approve?: string): Promise<Kept> {
    const prepared = prepare(kind, draft.body);
    if (!prepared.ok) throw new Error("demo record");
    const id = crypto.randomUUID();
    const head: RecordHead = {
      kind,
      id,
      project: draft.project,
      title: draft.title,
      version: 1,
      state: approve ? "approved" : "draft",
      createdAt: at,
      createdBy: DEMO_PERSON.id,
      updatedAt: at,
      updatedBy: DEMO_PERSON.id,
      approvedAt: approve ? at : null,
      approvedBy: approve ? DEMO_PERSON.id : null,
      approvedRole: approve ? "finance" : null,
      approvedNote: approve ?? null,
    };
    const info: VersionInfo = {
      version: 1,
      at,
      by: DEMO_PERSON.id,
      byName: DEMO_PERSON.name,
      note: draft.note,
      sha256: await sha256(JSON.stringify(prepared.body)),
    };
    const record = { head, versions: [{ info, body: prepared.body }] };
    kept.set(key(kind, id), record);
    return record;
  }

  const ready = (async () => {
    const day = 86_400_000;
    await put(
      "calculation",
      { title: "Lyngby Hovedgade 22, solgt", project: "048", body: balconies("52", "6.4", "18"), note: null },
      new Date(now().getTime() - 40 * day).toISOString(),
      "Solgt til kunden efter møde",
    );
    await put(
      "calculation",
      { title: "Eksempelvej 7, tilbud", project: null, body: balconies("6", "6.2", "30"), note: null },
      new Date(now().getTime() - 2 * day).toISOString(),
    );
    // Four projects under way with a stade each (module 6), measured to the month just ended; the rest have none yet.
    for (const spec of STADES) {
      await put(
        "stade",
        { title: `${spec.project} ${spec.name}, stade`, project: spec.project, body: demoStade(spec, now()), note: null },
        new Date(now().getTime() - 3 * day).toISOString(),
      );
    }
  })();

  const ok = <T>(value: T): Result<T> => ({ ok: true, value });
  const missing = <T>(): Result<T> => ({ ok: false, failure: { code: "not-found" } });

  return {
    async list(kind, project) {
      await ready;
      const records = [...kept.values()]
        .map((r) => r.head)
        .filter((h) => h.kind === kind && (project === undefined || h.project === project))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return ok({ records, names: NAMES });
    },
    async get(kind, id, version) {
      await ready;
      const record = kept.get(key(kind, id));
      const at = record?.versions[(version ?? record.head.version) - 1];
      if (!record || !at) return missing();
      return ok<StoredRecord>({ head: record.head, shown: at.info, body: structuredClone(at.body), names: NAMES });
    },
    async history(kind, id) {
      await ready;
      const record = kept.get(key(kind, id));
      return record ? ok([...record.versions].reverse().map((v) => v.info)) : missing();
    },
    async create(kind, draft) {
      await ready;
      const prepared = prepare(kind, draft.body);
      if (!prepared.ok) return { ok: false, failure: { code: "bad-record", problems: prepared.problems } };
      const no = refused(kind, prepared.body, draft.project, null);
      if (no) return { ok: false, failure: no };
      const record = await put(kind, draft, stamp());
      return ok<Written>({ record: record.head, names: NAMES });
    },
    async save(kind, id, version, draft) {
      await ready;
      const record = kept.get(key(kind, id));
      if (!record) return missing();
      if (record.head.state === "approved") return { ok: false, failure: { code: "approved", head: record.head, names: NAMES } };
      if (record.head.version !== version) return { ok: false, failure: { code: "conflict", head: record.head, names: NAMES } };
      const prepared = prepare(kind, draft.body);
      if (!prepared.ok) return { ok: false, failure: { code: "bad-record", problems: prepared.problems } };
      const no = refused(kind, prepared.body, draft.project, id);
      if (no) return { ok: false, failure: no };
      const at = stamp();
      const next = version + 1;
      record.versions.push({
        info: {
          version: next,
          at,
          by: DEMO_PERSON.id,
          byName: DEMO_PERSON.name,
          note: draft.note,
          sha256: await sha256(JSON.stringify(prepared.body)),
        },
        body: prepared.body,
      });
      record.head = { ...record.head, version: next, title: draft.title, project: draft.project, updatedAt: at, updatedBy: DEMO_PERSON.id };
      return ok<Written>({ record: record.head, names: NAMES });
    },
    async approve(kind, id, version, note) {
      await ready;
      // No one approves a payment plan (module 5): the portal answers 403 before it looks for the record.
      // Nor a stade (module 6).
      if (kind === "payment-plan" || kind === "stade") return { ok: false, failure: { code: "forbidden" } };
      const record = kept.get(key(kind, id));
      if (!record) return missing();
      if (record.head.state === "approved") return { ok: false, failure: { code: "approved", head: record.head, names: NAMES } };
      if (record.head.version !== version) return { ok: false, failure: { code: "conflict", head: record.head, names: NAMES } };
      if (note.trim() === "") return { ok: false, failure: { code: "bad-input" } };
      // Checked again as it is approved: another budget may have been approved since it was saved, and a change order
      // decided against isn't signed.
      const no = refused(kind, record.versions.at(-1)?.body, record.head.project, id, true);
      if (no) return { ok: false, failure: no };
      record.head = {
        ...record.head,
        state: "approved",
        approvedAt: stamp(),
        approvedBy: DEMO_PERSON.id,
        approvedRole: "finance",
        approvedNote: note.trim(),
      };
      return ok<Written>({ record: record.head, names: NAMES });
    },
  };
}

/** The demo person's role: finance, who may change and approve calculations. */
export const DEMO_ROLE = "finance";
