import type { BudgetEdit, Close, Commitment } from "./ipc.ts";
import type { Placing } from "./kalkyle.ts";
import type { PhaseChange } from "./phases.ts";

// What this computer kept for itself before the office shared it (ADR-0010 amendments 7 and 8), and the office doesn't have: what
// the person is offered to put in once (views/own-kept.tsx). Nothing here is taken from this computer's own files.

export interface Whole {
  readonly orders: Readonly<Record<string, readonly Commitment[]>>;
  readonly phases: readonly PhaseChange[];
  readonly closes: readonly Close[];
  /** Every month closed, where `closes` has only the last ones'. */
  readonly months?: readonly string[] | undefined;
  readonly placing: Placing;
  readonly edits: readonly BudgetEdit[];
}

export interface Missing {
  /** By the project's key: only the orders the office hasn't. */
  readonly orders: Readonly<Record<string, readonly Commitment[]>>;
  /** Of projects the office has no phase of, each project's oldest first. */
  readonly phases: readonly PhaseChange[];
  /** The last close of each month the office hasn't closed, as that month's first. */
  readonly closes: readonly Close[];
  /** Where the office has put none on a line. */
  readonly placing: Placing;
  /** On lines the office hasn't given another budget. */
  readonly edits: readonly BudgetEdit[];
  readonly count: { readonly orders: number; readonly phases: number; readonly closes: number; readonly edits: number };
}

const lineOf = (e: BudgetEdit) => JSON.stringify([e.project, e.line.number, e.line.name]);

export function missingFrom(
  office: Whole,
  own: Whole,
  may: { readonly orders: boolean; readonly phases: boolean; readonly closes: boolean; readonly placing: boolean; readonly edits: boolean },
): Missing {
  const there = new Set(Object.values(office.orders).flatMap((list) => list.map((c) => c.id)));
  const orders: Record<string, readonly Commitment[]> = {};
  if (may.orders) {
    for (const [key, list] of Object.entries(own.orders)) {
      const more = list.filter((c) => !there.has(c.id));
      if (more.length > 0) orders[key] = more;
    }
  }
  const phased = new Set(office.phases.map((c) => c.project));
  const phases = may.phases
    ? own.phases.filter((c) => !phased.has(c.project)).sort((a, b) => (a.from === b.from ? a.id - b.id : a.from < b.from ? -1 : 1))
    : [];
  const closed = new Set(office.months ?? office.closes.map((c) => c.period));
  const months = [...new Set(own.closes.map((c) => c.period))].filter((m) => !closed.has(m)).sort();
  const closes = may.closes ? months.flatMap((m) => own.closes.findLast((c) => c.period === m) ?? []) : [];
  const revised = new Set(office.edits.map(lineOf));
  const edits = may.edits ? own.edits.filter((e) => !revised.has(lineOf(e))) : [];
  return {
    orders,
    phases,
    closes,
    placing: may.placing && office.placing.size === 0 ? own.placing : new Map(),
    edits,
    count: {
      orders: Object.values(orders).reduce((n, list) => n + list.length, 0),
      phases: new Set(phases.map((c) => c.project)).size,
      closes: closes.length,
      edits: edits.length,
    },
  };
}
