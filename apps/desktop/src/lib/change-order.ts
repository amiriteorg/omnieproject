import {
  CHANGE_ORDER_FORMAT,
  CHANGE_ORDER_LIMITS,
  type ChangeOrderFigures,
  type ChangeOrderLine,
  type ChangeOrderState,
  changeOrderFigures,
  type Dec,
  type ProjectChangeOrder,
  readChangeOrder,
  sameNumber,
} from "@omnie/finance";
import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { paragraphs, plain } from "./calculation.ts";
import { headlineMoney } from "./finances.ts";
import type { RecordHead, Records, RecordsFailure } from "./records.ts";

// A project's change orders on the page (module 4): what the person works on, each change a step Undo takes back; the
// organization's change orders as the store has them; where each stands, the signed one by its approval; and what to look
// at before one is saved or signed, each with its way to the fix. The rules a change order is kept by are @omnie/finance's,
// the portal's too.

export const CHANGE_ORDER_KIND = "change-order";

/** What the person is working on: the change order, and the record's project. */
export interface ChangeOrderWorking {
  readonly order: ProjectChangeOrder;
  readonly project: string | null;
}

/** A change order as the store keeps it, read. */
export interface KeptChangeOrder {
  readonly head: RecordHead;
  readonly order: ProjectChangeOrder;
  readonly figures: ChangeOrderFigures;
}

/** Where a change order stands as the page says it: signed (the store's approval), or its body's state. */
export type ChangeOrderStatus = "signed" | ChangeOrderState;

export const statusOf = (k: { readonly head: RecordHead; readonly order: ProjectChangeOrder }): ChangeOrderStatus =>
  k.head.state === "approved" ? "signed" : k.order.state;

/** The states a person sets, in the order they are offered: signing is approving, not a state. */
export const CHANGE_ORDER_STATES: readonly ChangeOrderState[] = ["draft", "submitted", "disputed", "rejected", "withdrawn"];

/** The list's filters: what needs the customer's answer, what is sold, what is still being written, what was decided
 * against. */
export type ChangeOrderFilter = "all" | "pending" | "signed" | "draft" | "closed";

export function inChangeOrderFilter(filter: ChangeOrderFilter, status: ChangeOrderStatus): boolean {
  switch (filter) {
    case "all":
      return true;
    case "pending":
      return status === "submitted" || status === "disputed";
    case "signed":
      return status === "signed";
    case "draft":
      return status === "draft";
    case "closed":
      return status === "rejected" || status === "withdrawn";
  }
}

/** What needs attention first: a disputed one, then those with the customer, being written, signed, decided against. */
const ORDER: readonly ChangeOrderStatus[] = ["disputed", "submitted", "draft", "signed", "rejected", "withdrawn"];

/** Numbers as people read them: "AS-2" before "AS-10". */
const byNumber = (a: string, b: string): number => a.localeCompare(b, "da", { numeric: true, sensitivity: "base" });

/** The list's order: what needs attention first, then by project and number. */
export const compareChangeOrders = (
  a: { readonly status: ChangeOrderStatus; readonly project: string | null; readonly number: string },
  b: { readonly status: ChangeOrderStatus; readonly project: string | null; readonly number: string },
): number =>
  ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || byNumber(a.project ?? "", b.project ?? "") || byNumber(a.number, b.number);

/** A record's body read as a change order, or null where it isn't one. */
export function changeOrderOf(body: unknown): { readonly order: ProjectChangeOrder; readonly figures: ChangeOrderFigures } | null {
  const read = readChangeOrder(body);
  return read.ok ? { order: read.order, figures: read.figures } : null;
}

/** A new change order: nothing agreed yet, being written. */
export const newChangeOrder = (number: string): ProjectChangeOrder => ({
  format: CHANGE_ORDER_FORMAT,
  currency: "DKK",
  number,
  state: "draft",
  description: "",
  revenue: "0",
  lines: [],
});

/** The number after the project's others, in their way: "AS-2" after "AS-1", "7" after "6", "1" for the first. The
 * highest number ending in digits is counted on, its zeros kept ("T-09" to "T-10"); being above every one of them, it is
 * none of theirs. Empty where it would be longer than a number may be. */
export function nextNumber(numbers: readonly string[]): string {
  let best: { readonly prefix: string; readonly n: bigint; readonly width: number } | null = null;
  for (const raw of numbers) {
    const m = /^(.*?)(\d+)$/u.exec(raw.trim());
    if (!m?.[2] || m[2].length > 15) continue;
    const n = BigInt(m[2]);
    if (best === null || n > best.n) best = { prefix: m[1] ?? "", n, width: m[2].length };
  }
  const at = best ?? { prefix: "", n: 0n, width: 1 };
  const next = `${at.prefix}${(at.n + 1n).toString().padStart(at.width, "0")}`;
  return next.length > CHANGE_ORDER_LIMITS.number ? "" : next;
}

/** Every text trimmed, as it is saved, in the order the store keeps its fields. */
export function tidyChangeOrder(o: ProjectChangeOrder): ProjectChangeOrder {
  return {
    format: o.format,
    currency: o.currency,
    number: o.number.trim(),
    state: o.state,
    description: o.description.trim(),
    revenue: o.revenue,
    lines: o.lines.map((l) => ({ number: l.number, name: l.name.trim(), cost: l.cost })),
  };
}

/** Whether two change orders are the same, as they would be saved: amounts by value ("1.50" is "1.5"). */
export function sameChangeOrder(a: ProjectChangeOrder, b: ProjectChangeOrder): boolean {
  const key = (x: ProjectChangeOrder) => {
    const t = tidyChangeOrder(x);
    return JSON.stringify({ ...t, revenue: Number(t.revenue), lines: t.lines.map((l) => ({ ...l, cost: Number(l.cost) })) });
  };
  return key(a) === key(b);
}

// ── Changing it ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const setNumber = (o: ProjectChangeOrder, text: string): ProjectChangeOrder => {
  const number = plain(text, CHANGE_ORDER_LIMITS.number);
  return number === o.number ? o : { ...o, number };
};
export const setState = (o: ProjectChangeOrder, state: ChangeOrderState): ProjectChangeOrder => (o.state === state ? o : { ...o, state });
export const setDescription = (o: ProjectChangeOrder, text: string): ProjectChangeOrder => {
  const description = paragraphs(text, CHANGE_ORDER_LIMITS.description);
  return description === o.description ? o : { ...o, description };
};
export const setRevenue = (o: ProjectChangeOrder, revenue: string): ProjectChangeOrder => (o.revenue === revenue ? o : { ...o, revenue });

export function setLine(o: ProjectChangeOrder, number: string, patch: Partial<Omit<ChangeOrderLine, "number">>): ProjectChangeOrder {
  const at = o.lines.findIndex((l) => l.number === number);
  const line = o.lines[at];
  if (!line) return o;
  const next = { ...line, ...patch, ...(patch.name !== undefined ? { name: plain(patch.name, CHANGE_ORDER_LIMITS.name) } : {}) };
  if (next.name === line.name && next.cost === line.cost) return o;
  return { ...o, lines: o.lines.map((l, i) => (i === at ? next : l)) };
}

/** A line added at the end, costing nothing yet; refused (the change order as it is) where its number is taken or there
 * is no room. */
export function addLine(o: ProjectChangeOrder, number: string, name: string): ProjectChangeOrder {
  if (o.lines.length >= CHANGE_ORDER_LIMITS.lines || o.lines.some((l) => l.number === number)) return o;
  return { ...o, lines: [...o.lines, { number, name: plain(name, CHANGE_ORDER_LIMITS.name).trim(), cost: "0" }] };
}

export const removeLine = (o: ProjectChangeOrder, number: string): ProjectChangeOrder =>
  o.lines.some((l) => l.number === number) ? { ...o, lines: o.lines.filter((l) => l.number !== number) } : o;

// ── Read from the store ───────────────────────────────────────────────────────────────────────────────────────────────

/** The change orders read whole: the organization's, or one project's. */
export type ChangeOrdersRead =
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | {
      readonly state: "ready";
      readonly kept: readonly KeptChangeOrder[];
      /** Change orders whose body can't be read: left out, and said. */
      readonly unreadable: number;
    };

export async function readChangeOrders(records: Records, project?: string): Promise<ChangeOrdersRead> {
  const heads = await records.list(CHANGE_ORDER_KIND, project);
  if (!heads.ok) return { state: "failed", failure: heads.failure };
  const bodies = await Promise.all(heads.value.records.map((h) => records.get(CHANGE_ORDER_KIND, h.id)));
  const kept: KeptChangeOrder[] = [];
  let unreadable = 0;
  for (const got of bodies) {
    if (!got.ok) {
      // One deleted since the list was read is no longer there.
      if (got.failure.code !== "not-found") return { state: "failed", failure: got.failure };
      continue;
    }
    const read = changeOrderOf(got.value.body);
    if (read) kept.push({ head: got.value.head, ...read });
    else unreadable += 1;
  }
  return { state: "ready", kept, unreadable };
}

// ── What to look at ───────────────────────────────────────────────────────────────────────────────────────────────────

export type ChangeOrderFlaw =
  /** No project: the store keeps a change order only for one. */
  | { readonly kind: "no-project" }
  /** No number: the parties have nothing to name it by. */
  | { readonly kind: "no-number" }
  /** Another of the project's change orders has its number; `next` is the first free one in their way. */
  | { readonly kind: "number-taken"; readonly next: string }
  /** The project's Budgetark has a change order of that number: the customer would have two papers with it. */
  | { readonly kind: "number-in-sheet"; readonly next: string }
  /** Rejected or withdrawn: it can't be signed as it is. */
  | { readonly kind: "closed" }
  /** A line without a name. */
  | { readonly kind: "unnamed"; readonly number: string }
  /** A price but no cost: all of it would be DB. */
  | { readonly kind: "no-cost" }
  /** A line that costs nothing, on a change order with a price: its margin is too large. */
  | { readonly kind: "zero-cost"; readonly number: string }
  /** It costs more than the customer pays. */
  | { readonly kind: "loss" }
  /** A line the project's budget in force doesn't have: the revision that takes the change order in adds it. */
  | { readonly kind: "not-in-budget"; readonly number: string };

/** "2", "02" and "Aftaleseddel nr. 02" are one number: a sheet writes it as it likes. */
function sameSheetNumber(a: string, b: string): boolean {
  const digits = (text: string) => /(\d+)\D*$/.exec(text)?.[1]?.replace(/^0+(?=\d)/, "") ?? null;
  return sameNumber(a, b) || (digits(a) !== null && digits(a) === digits(b));
}

/** What to look at in a change order being worked on, the ones the portal would refuse first. `others` are the project's
 * other change orders (its own left out by `id`); `budgetLines`, the numbers of the project's budget in force, or null
 * where it has none; `inSheet`, the numbers of the change orders in its Budgetark. */
export function changeOrderFlaws(
  working: ChangeOrderWorking,
  id: string | null,
  others: readonly KeptChangeOrder[],
  budgetLines: readonly string[] | null,
  inSheet: readonly string[] = [],
): ChangeOrderFlaw[] {
  const o = working.order;
  const flaws: ChangeOrderFlaw[] = [];
  if (working.project === null) flaws.push({ kind: "no-project" });
  const mine = others.filter((k) => k.head.id !== id && k.head.project === working.project);
  if (o.number.trim() === "") flaws.push({ kind: "no-number" });
  else if (working.project !== null && mine.some((k) => sameNumber(k.order.number, o.number))) {
    flaws.push({ kind: "number-taken", next: nextNumber([...mine.map((k) => k.order.number), ...inSheet]) });
  } else if (inSheet.some((n) => sameSheetNumber(n, o.number))) {
    flaws.push({ kind: "number-in-sheet", next: nextNumber([...mine.map((k) => k.order.number), ...inSheet]) });
  }
  if (o.state === "rejected" || o.state === "withdrawn") flaws.push({ kind: "closed" });
  for (const l of o.lines) if (l.name.trim() === "") flaws.push({ kind: "unnamed", number: l.number });
  if (budgetLines !== null) {
    for (const l of o.lines) if (!budgetLines.includes(l.number)) flaws.push({ kind: "not-in-budget", number: l.number });
  }
  const figures = changeOrderFigures(o);
  const revenue = figures.cost.plus(figures.margin);
  if (o.lines.length === 0 && !revenue.isZero()) flaws.push({ kind: "no-cost" });
  // A line's cost forgotten: put on, and never written.
  if (!revenue.isZero()) for (const l of o.lines) if (Number(l.cost) === 0) flaws.push({ kind: "zero-cost", number: l.number });
  // A deduction lowers DB by its nature; only a price that doesn't pay its cost is a loss.
  if (figures.margin.isNegative() && !revenue.isNegative()) flaws.push({ kind: "loss" });
  return flaws;
}

/** The list's one sentence: what waits for the customer; else what is signed and not in a budget yet; else what isn't
 * sent; else that nothing waits. The amount is short (headlineMoney), the exact one in the figures under it. */
export function changeOrderListSays(
  t: DesktopUi,
  lang: Lang,
  of: { readonly pending: { readonly count: number; readonly revenue: Dec }; readonly notInBudget: number; readonly drafts: number },
): string {
  const w = t.changeOrderRecords.says;
  const said = (count: number, one: string, many: string, more: Record<string, string> = {}) =>
    fill(count === 1 ? one : many, { count, ...more });
  if (of.pending.count > 0)
    return said(of.pending.count, w.pendingOne, w.pending, {
      amount: headlineMoney(lang, of.pending.revenue, of.pending.revenue),
    });
  if (of.notInBudget > 0) return said(of.notInBudget, w.notInBudgetOne, w.notInBudget);
  if (of.drafts > 0) return said(of.drafts, w.draftOne, w.draft);
  return w.none;
}
