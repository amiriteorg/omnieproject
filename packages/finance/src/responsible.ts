import { type CalculationProblem, isObject, Reader } from "./calculation.ts";

// Who runs each project and who sold it, and who has each quote (ADR-0010 amendment 6): one record of the organization, so
// Projekter and Tilbud read it once for every row. It names people by their portal user IDs alone: a version is kept for
// good, and a name isn't kept in one. A project's salesperson, where none is said, is its sold quote's.

export const RESPONSIBLE_FORMAT = 1;

export interface ProjectResponsible {
  readonly project: string;
  /** A portal user ID, or null where no one is said. */
  readonly manager: string | null;
  readonly seller: string | null;
}
export interface QuoteResponsible {
  readonly calculation: string;
  readonly seller: string;
}
export interface Responsible {
  readonly format: typeof RESPONSIBLE_FORMAT;
  readonly projects: readonly ProjectResponsible[];
  readonly quotes: readonly QuoteResponsible[];
}

export const NO_RESPONSIBLE: Responsible = { format: RESPONSIBLE_FORMAT, projects: [], quotes: [] };

/** More than a firm has; the record's own size is the real bound. */
const MOST = 5000;
const PERSON = /^[A-Za-z0-9_-]{1,64}$/;
const CALCULATION = /^[0-9a-f-]{36}$/;

export type ResponsibleProblem = "responsible-exists";
export const RESPONSIBLE_PROBLEMS: readonly ResponsibleProblem[] = ["responsible-exists"];
/** Why it can't be kept: the organization has its one already (`others`, the kind's IDs; `id`, the one saved, null for a
 * new one). */
export const responsibleProblem = (id: string | null, others: readonly string[]): ResponsibleProblem | null =>
  others.some((other) => other !== id) ? "responsible-exists" : null;

export type ReadResponsible =
  | { readonly ok: true; readonly responsible: Responsible }
  | { readonly ok: false; readonly problems: readonly CalculationProblem[] };

/** Reads it from a record's body (parsed JSON). */
export function readResponsible(body: unknown): ReadResponsible {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "projects", "quotes"], "");
  if (body.format !== RESPONSIBLE_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const person = (value: unknown, path: string): string | null => {
    if (value === null) return null;
    if (typeof value === "string" && PERSON.test(value)) return value;
    r.fail(path, value === undefined ? "missing" : "not-text");
    return null;
  };

  const projects: ProjectResponsible[] = [];
  const numbers = new Set<string>();
  for (const [i, raw] of r.list(body, "projects", "", MOST).entries()) {
    const path = `projects[${i}].`;
    if (!isObject(raw)) {
      r.fail(`projects[${i}]`, "unknown");
      continue;
    }
    r.only(raw, ["project", "manager", "seller"], path);
    const project = r.text(raw, "project", path, 40);
    if (project === "") r.fail(`${path}project`, "missing");
    else if (numbers.has(project)) r.fail(`${path}project`, "duplicate");
    numbers.add(project);
    projects.push({ project, manager: person(raw.manager, `${path}manager`), seller: person(raw.seller, `${path}seller`) });
  }

  const quotes: QuoteResponsible[] = [];
  const calculations = new Set<string>();
  for (const [i, raw] of r.list(body, "quotes", "", MOST).entries()) {
    const path = `quotes[${i}].`;
    if (!isObject(raw)) {
      r.fail(`quotes[${i}]`, "unknown");
      continue;
    }
    r.only(raw, ["calculation", "seller"], path);
    const { calculation } = raw;
    if (typeof calculation !== "string" || !CALCULATION.test(calculation)) {
      r.fail(`${path}calculation`, calculation === undefined ? "missing" : "not-text");
      continue;
    }
    if (calculations.has(calculation)) r.fail(`${path}calculation`, "duplicate");
    calculations.add(calculation);
    const seller = person(raw.seller, `${path}seller`);
    if (seller === null) {
      if (raw.seller === null) r.fail(`${path}seller`, "missing");
      continue;
    }
    quotes.push({ calculation, seller });
  }
  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  return { ok: true, responsible: { format: RESPONSIBLE_FORMAT, projects, quotes } };
}

/** What a change says: a project's manager or salesperson, or a quote's salesperson; null for no one. */
export type ResponsibleChange =
  | { readonly of: "project"; readonly project: string; readonly role: "manager" | "seller"; readonly person: string | null }
  | { readonly of: "quote"; readonly calculation: string; readonly person: string | null };

/** `was` with one thing changed, everyone else's as it was: so a change made on an older copy goes into the newest. */
export function withResponsible(was: Responsible, change: ResponsibleChange): Responsible {
  if (change.of === "quote") {
    const others = was.quotes.filter((q) => q.calculation !== change.calculation);
    return {
      ...was,
      quotes: change.person === null ? others : [...others, { calculation: change.calculation, seller: change.person }],
    };
  }
  const now = was.projects.find((p) => p.project === change.project) ?? { project: change.project, manager: null, seller: null };
  const next = { ...now, [change.role]: change.person };
  const others = was.projects.filter((p) => p.project !== change.project);
  return { ...was, projects: next.manager === null && next.seller === null ? others : [...others, next] };
}

/** Who has what a change is of now, as it is said itself. */
export function saidOf(was: Responsible, change: ResponsibleChange): string | null {
  if (change.of === "quote") return was.quotes.find((q) => q.calculation === change.calculation)?.seller ?? null;
  return was.projects.find((p) => p.project === change.project)?.[change.role] ?? null;
}
