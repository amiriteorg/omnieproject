import type { Lang } from "@omnie/localization";
import { parseAmountInput } from "./adjust.ts";
import { lineKey } from "./forecast.ts";
import type { Commitment, CommitmentsUnknown, CostLine, LineRef, Plan, Portfolio } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Disponeret on a project's page (commitments.rs): what has been ordered and not yet invoiced, which the project's forecast
// counts (lib/forecast.ts). Here: the commitments put on the rows they are for, so every place that works out a forecast
// (Hvor ender vi?, the list's expected loss, Penge pr. uge) counts them alike; their total; and what the panel's form
// takes. Kept on this computer only and never sent anywhere: nothing here sends, and the rows they are put on are the
// webview's own (the AI and MCP read the Budgetarks' figures in Rust).

/** The portfolio with each project's open commitments on its row, by its key; a project with none is left as it is. While the
 * commitments can't be read, or aren't read yet (`unknown`), every row says so instead, and its forecast is missing: never
 * one worked out without them (FIN-011, the review of #47). */
export function withCommitments(
  portfolio: Portfolio,
  projects: Readonly<Record<string, readonly Commitment[]>>,
  unknown: CommitmentsUnknown["unknown"] | null = null,
): Portfolio {
  if (unknown !== null) return { ...portfolio, projects: portfolio.projects.map((row) => ({ ...row, commitments: { unknown } })) };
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

/** The cost lines a commitment can be put on, by their number and name (lib/forecast.ts finds a line by them), in the sheet's
 * order: only those the sheet has once. A line there twice can't be told apart, so it isn't offered (the review of #47). */
export function lineChoices(plan: Plan | null): readonly LineRef[] {
  if (!plan) return [];
  const lines = plan.finances.groups.flatMap((g) => g.lines);
  const seen = new Map<string, number>();
  for (const l of lines) seen.set(lineKey(l), (seen.get(lineKey(l)) ?? 0) + 1);
  // A number "" is offered as none, as commitments.rs keeps it; the forecast finds the line either way (lineKey).
  return lines.filter((l: CostLine) => seen.get(lineKey(l)) === 1).map((l) => ({ number: l.number || null, name: l.name }));
}

/** Whether a commitment's line is in the sheet exactly once: where it isn't, the forecast adds it in full on top
 * (lib/forecast.ts), and the panel says so. */
export function lineFound(plan: Plan | null, line: LineRef): boolean {
  return lineChoices(plan).some((l) => lineKey(l) === lineKey(line));
}

/** Why it isn't certain that the project a commitment is kept for is gone: no Budgetark folder to read; a Budgetark that can't
 * be read now, or is set aside for a number another file has too (its project's key is plan:<number> only while it is read);
 * a file said not to be a Budgetark whose name has the project's number (the reader says so also of a file it couldn't read
 * whole: a sheet too large or corrupt, a header gone); a project in the list with the same number written otherwise ("36" for
 * "036": the sheet was renumbered); or, for a key from e-conomic, e-conomic not read. */
export type OrphanWhy = "no-folder" | "files" | "named-file" | "renumbered" | "economic-not-read";

/** Which project a number names, as pairing by number counts it (plans.rs's `number_key`, web/plans.ts's `numberKey`): "036" and
 * "36" are the same one. */
export const numberKey = (number: string): string => (/^[0-9]{1,12}$/.test(number) ? String(Number(number)) : number);

/** Whether a file's name has the project's number in it: one of its runs of digits is the number (by `numberKey`), or, for a
 * number that isn't digits alone, the name holds it as written. */
function namesNumber(file: string, number: string): boolean {
  const key = numberKey(number);
  if (!/^[0-9]{1,12}$/.test(number)) return file.includes(number);
  return (file.match(/[0-9]+/g) ?? []).some((run) => numberKey(run) === key);
}

export interface Orphan {
  readonly key: string;
  readonly count: number;
  readonly total: string | null;
  readonly certain: boolean;
  readonly why: OrphanWhy | null;
  /** For "named-file": the file. */
  readonly file?: string;
  /** For "renumbered": the project's number in the list now. */
  readonly now?: string;
}

/** The commitments kept under keys no project in the list has now (its Budgetark gone, renamed or not read), by key, with
 * how many and their total: never let go of silently. `certain` only where the project is known to be gone, and only then may
 * they be removed or said to be on no project; otherwise `why` it isn't known (the second and third reviews of #47). None while
 * the list isn't read. */
export function orphanCommitments(
  projects: Readonly<Record<string, readonly Commitment[]>>,
  portfolio: Pick<Portfolio, "projects" | "files" | "budgetFolder" | "liveProblem" | "readProblem"> | null,
): readonly Orphan[] {
  if (!portfolio) return [];
  const listed = new Set(portfolio.projects.map((p) => p.key));
  // The numbers of the projects with a Budgetark in the list now, by number_key.
  const numbers = new Map(
    portfolio.projects.flatMap((p) => (p.key.startsWith("plan:") ? [[numberKey(p.key.slice(5)), p.key.slice(5)]] : [])),
  );
  const sheetsWhy: OrphanWhy | null =
    portfolio.budgetFolder === null ? "no-folder" : portfolio.files.problems.some((p) => p.code !== "not-a-budgetark") ? "files" : null;
  const notOnes = portfolio.files.problems.filter((p) => p.code === "not-a-budgetark").map((p) => p.file);
  const economicWhy: OrphanWhy | null = portfolio.liveProblem !== null || portfolio.readProblem !== null ? "economic-not-read" : null;
  return Object.entries(projects)
    .filter(([key, list]) => !listed.has(key) && list.length > 0)
    .map(([key, list]): Orphan => {
      const base = { key, count: list.length, total: commitmentsTotal(list) };
      if (key.startsWith("economic:")) return { ...base, certain: economicWhy === null, why: economicWhy };
      const number = key.startsWith("plan:") ? key.slice(5) : null;
      const now = number === null ? undefined : numbers.get(numberKey(number));
      if (now !== undefined) return { ...base, certain: false, why: "renumbered", now };
      if (sheetsWhy !== null) return { ...base, certain: false, why: sheetsWhy };
      const file = number === null ? undefined : notOnes.find((f) => namesNumber(f, number));
      if (file !== undefined) return { ...base, certain: false, why: "named-file", file };
      return { ...base, certain: true, why: null };
    });
}

/** Whether the month a commitment is expected to be invoiced in ("YYYY-MM") is before the month of `now`: its invoice may be
 * booked by now, and then it is counted twice until it is removed. */
export function invoicePassed(month: string | null, now: Date): boolean {
  if (month === null) return false;
  const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  return month < current;
}

/** What a save asked for while another runs answers: not done, and not a success. */
export const BUSY = "commitments-busy";

/** `work`, one call at a time: a call made while another runs does nothing and answers its own code. */
export function oneAtATime<A extends unknown[]>(work: (...args: A) => Promise<string | null>): (...args: A) => Promise<string | null> {
  let running = false;
  return async (...args) => {
    if (running) return BUSY;
    running = true;
    try {
      return await work(...args);
    } finally {
      running = false;
    }
  };
}

/** A line as a choice's value: its number (or none) and its name, by the forecast's own key (lib/forecast.ts). */
export { lineKey };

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
