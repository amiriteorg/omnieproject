import { parseDecimal } from "@omnie/finance";
import { type FirstUi, fill, type Lang } from "@omnie/localization";
import { headlineMoney } from "./finances.ts";
import type { Figure, ProjectRow, Status } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";
import { awaitsSignature, portfolioUnsigned } from "./unsigned.ts";

// Projekter's status filter and the sentence that answers it (DESIGN.md, "How Omnie thinks out loud": the Answer First
// Rule). The tabs take hold of the list; the sentence above them says what the projects a tab holds come to.

export const FILTERS = ["all", "over-budget", "needs-attention", "on-track", "missing-data", "unsigned"] as const;
export type Filter = (typeof FILTERS)[number];

// Projects whose figures are incomplete: e-conomic not read, no Budgetark, or not paired.
const MISSING_DATA = ["no-budgetark", "not-in-economic", "economic-not-read"] as const satisfies readonly Status[];
type MissingData = (typeof MISSING_DATA)[number];
const missingData = (s: Status): s is MissingData => (MISSING_DATA as readonly Status[]).includes(s);

// Every filter but one is a status; Til underskrift is the projects whose Solgt leaves unsigned changes out, whatever
// their status, so they can be chased for a signature.
export function inFilter(filter: Filter, row: ProjectRow): boolean {
  if (filter === "all") return true;
  if (filter === "missing-data") return missingData(row.status);
  if (filter === "unsigned") return awaitsSignature(row);
  return row.status === filter;
}

/** What the sentence says of the projects a filter holds, from the rows' own statuses and exact budget figures: it counts
 * what the tabs count, and its amounts add up what the bars show. Amounts are decimal strings, or null where one row's
 * isn't known (then the sentence says the count alone, never a sum short of the whole). */
export type ProjectsSays =
  | { readonly kind: "over"; readonly count: number; readonly by: string | null; readonly attention: number }
  | { readonly kind: "attention"; readonly count: number }
  | { readonly kind: "on-track"; readonly count: number; readonly every: boolean; readonly left: string | null }
  | { readonly kind: "on-track-missing"; readonly onTrack: number; readonly missing: number }
  | { readonly kind: "missing"; readonly reasons: readonly { readonly reason: MissingData; readonly count: number }[] }
  | { readonly kind: "unsigned"; readonly count: number; readonly sum: string | null }
  /** Budgets alone, nothing known of what is spent: what they are sold for. */
  | { readonly kind: "sold"; readonly count: number; readonly amount: string | null }
  | { readonly kind: "calm" };

/** The answer for `filter` over `rows` (the projects the phase filter leaves; the search is a lookup, with its own count).
 * What needs someone comes first: over budget, then needing attention, then missing data; null where the filter holds
 * none, so the list's own empty line speaks. */
export function projectsSays(filter: Filter, rows: readonly ProjectRow[]): ProjectsSays | null {
  const held = rows.filter((r) => inFilter(filter, r));
  if (held.length === 0) return null;
  if (filter === "unsigned") {
    const unsigned = portfolioUnsigned(held);
    return unsigned === null ? null : { kind: "unsigned", count: unsigned.count, sum: unsigned.sum };
  }
  const of = (s: Status) => held.filter((r) => r.status === s);
  const over = of("over-budget");
  const attention = of("needs-attention").length;
  // An over-budget project's budget left is known and below 0 (omnie-core's status rule); by how much is what is below.
  if (over.length > 0) return { kind: "over", count: over.length, by: sumLeft(over, (left) => (left < 0n ? -left : null)), attention };
  if (attention > 0) return { kind: "attention", count: attention };
  const missing = held.filter((r) => missingData(r.status));
  const onTrack = of("on-track");
  if (missing.length > 0) {
    if (onTrack.length > 0) return { kind: "on-track-missing", onTrack: onTrack.length, missing: missing.length };
    const reasons = MISSING_DATA.map((reason) => ({ reason, count: missing.filter((r) => r.status === reason).length }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count);
    return { kind: "missing", reasons };
  }
  if (onTrack.length > 0) {
    return {
      kind: "on-track",
      count: onTrack.length,
      every: filter === "all" && onTrack.length === held.length,
      left: sumLeft(onTrack, (left) => left),
    };
  }
  const budgets = of("budget-only");
  if (budgets.length > 0) return { kind: "sold", count: budgets.length, amount: sumOf(budgets.map((r) => r.revenue)) };
  // Only closed projects: none of them over budget or needing attention, and nothing more to say of them.
  return { kind: "calm" };
}

// The rows' budget left, each through `pick`, added up exactly; null where one isn't known or `pick` refuses it.
function sumLeft(rows: readonly ProjectRow[], pick: (left: bigint) => bigint | null): string | null {
  let total = 0n;
  for (const r of rows) {
    const left = r.budgetLeft.state === "known" ? scaled(r.budgetLeft.amount) : null;
    const part = left === null ? null : pick(left);
    if (part === null) return null;
    total += part;
  }
  return decimal(total);
}

const sumOf = (figures: readonly Figure[]): string | null => {
  let total = 0n;
  for (const f of figures) {
    const amount = f.state === "known" ? scaled(f.amount) : null;
    if (amount === null) return null;
    total += amount;
  }
  return decimal(total);
};

/** The sentence, in the person's language, with its amounts short (headlineMoney); the exact ones are in the figures under it. */
export function projectsSaysText(t: FirstUi, lang: Lang, says: ProjectsSays): string {
  const s = t.listSays;
  const kr = (amount: string) => headlineMoney(lang, parseDecimal(amount));
  switch (says.kind) {
    case "over": {
      const one = says.count === 1;
      const head =
        says.by === null
          ? fill(one ? s.overOneUnknown : s.overUnknown, { count: says.count })
          : fill(one ? s.overOne : s.over, { count: says.count, amount: kr(says.by) });
      if (says.attention === 0) return head;
      return head + fill(says.attention === 1 ? s.andAttentionOne : s.andAttention, { count: says.attention });
    }
    case "attention":
      return fill(says.count === 1 ? s.attentionOne : s.attention, { count: says.count });
    case "on-track": {
      const one = says.count === 1;
      const head = fill(says.every ? (one ? s.everyOne : s.every) : one ? s.onTrackOne : s.onTrack, { count: says.count });
      return says.left === null ? head : head + fill(s.left, { amount: kr(says.left) });
    }
    case "on-track-missing":
      return fill(says.onTrack === 1 ? s.onTrackMissingOne : s.onTrackMissing, { onTrack: says.onTrack, missing: says.missing });
    case "missing":
      return fill(s.missing, { reasons: says.reasons.map((r) => fill(s[r.reason], { count: r.count })).join(", ") });
    case "unsigned": {
      const one = says.count === 1;
      return says.sum === null
        ? fill(one ? s.unsignedOneUnknown : s.unsignedUnknown, { count: says.count })
        : fill(one ? s.unsignedOne : s.unsigned, { count: says.count, amount: kr(says.sum) });
    }
    case "sold":
      return says.amount === null ? fill(s.soldUnknown, { count: says.count }) : fill(s.sold, { amount: kr(says.amount) });
    case "calm":
      return s.calm;
  }
}
