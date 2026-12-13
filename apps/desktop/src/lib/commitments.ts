import type { Lang } from "@omnie/localization";
import { parseAmountInput } from "./adjust.ts";
import type { Commitment, CostLine, LineRef, Plan, Portfolio } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Disponeret on a project's page (commitments.rs): what has been ordered and not yet invoiced, which the project's forecast
// counts (lib/forecast.ts). Here: the commitments put on the rows they are for, so every place that works out a forecast
// (Hvor ender vi?, the list's expected loss, Penge pr. uge) counts them alike; their total; and what the panel's form
// takes. Kept on this computer only and never sent anywhere: nothing here sends, and the rows they are put on are the
// webview's own (the AI and MCP read the Budgetarks' figures in Rust).

/** The portfolio with each project's open commitments on its row, by its key; a project with none is left as it is. */
export function withCommitments(portfolio: Portfolio, projects: Readonly<Record<string, readonly Commitment[]>>): Portfolio {
  if (Object.keys(projects).length === 0) return portfolio;
  return {
    ...portfolio,
    projects: portfolio.projects.map((row) => {
      const list = Object.hasOwn(projects, row.key) ? projects[row.key] : undefined;
      return list && list.length > 0 ? { ...row, commitments: list } : row;
    }),
  };
}

/** The commitments added up exactly, as a decimal string; null where an amount isn't one (never counted as 0). */
export function commitmentsTotal(list: readonly Commitment[]): string | null {
  let sum = 0n;
  for (const c of list) {
    const u = scaled(c.amount);
    if (u === null) return null;
    sum += u;
  }
  return decimal(sum);
}

/** What is wrong with an amount typed into the panel, in a word the page says in full. */
export type AmountProblem = "empty" | "not-a-number" | "negative" | "zero" | "decimals" | "too-large";

/** An amount as a person types it, in the language's own way, as the exact decimal Rust keeps: as a budget edit's
 * (lib/adjust.ts), and more than nothing, since nothing ordered costs nothing. */
export function parseCommitmentAmount(
  text: string,
  lang: Lang,
): { readonly ok: true; readonly amount: string } | { readonly ok: false; readonly problem: AmountProblem } {
  const parsed = parseAmountInput(text, lang);
  if (!parsed.ok) return parsed;
  return scaled(parsed.amount) === 0n ? { ok: false, problem: "zero" } : parsed;
}

/** The cost lines a commitment can be put on: each line of the sheet once, by its number and name (lib/forecast.ts finds
 * it by them), in the sheet's order. A line there twice can't be told apart, so it is offered once. */
export function lineChoices(plan: Plan | null): readonly LineRef[] {
  if (!plan) return [];
  const seen = new Set<string>();
  return plan.finances.groups
    .flatMap((g) => g.lines)
    .filter((l: CostLine) => {
      const key = lineKey(l);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((l) => ({ number: l.number, name: l.name }));
}

/** A line as a choice's value: its number (or none) and its name. */
export const lineKey = (line: { readonly number: string | null; readonly name: string }): string =>
  `${line.number ?? ""}\u0000${line.name}`;

/** The months a commitment may be expected to be invoiced in ("YYYY-MM"): from three months before `now` to two years after,
 * and `kept`, the one it has, wherever that is. */
export function monthChoices(now: Date, kept: string | null): readonly string[] {
  const at = now.getFullYear() * 12 + now.getMonth();
  const months = Array.from({ length: 28 }, (_, i) => {
    const m = at - 3 + i;
    return `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
  });
  if (kept !== null && !months.includes(kept)) months.push(kept);
  return months.sort();
}

/** A new commitment's id: 1 to 64 of a–z, A–Z, 0–9 and '-' (commitments.rs). */
export function newCommitmentId(): string {
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `c-${random}`;
}
