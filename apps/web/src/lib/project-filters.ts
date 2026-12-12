import type { PortfolioJson } from "@omnie/contracts";
import { amountString, compare, money, sum } from "@omnie/finance";

// What the project list can be narrowed to. Everything lives in the URL (?q=…&phase=…&flags=…), so a filtered
// list can be shared, bookmarked, saved as a view, and is still there on the way back from a project.

export type Row = PortfolioJson["projects"][number];
export type PhaseGroup = "notStarted" | "active" | "finished";
export type VarianceBase = "budget" | "sales";
export type SortKey = "number" | "revenue" | "db" | "dg" | "variance" | "salesVariance" | "progress" | "wip";

export const PHASE_GROUPS: readonly PhaseGroup[] = ["active", "finished", "notStarted"];

// Things that need a look. A project can have several; selected flags must all hold.
export const FLAGS = [
  "below-budget", // forecast DB under the approved budget's
  "below-sale", // forecast (or final) DB under what was sold, where there is a sales calculation
  "overrun", // a cost category booked beyond its budget
  "forecast-open", // under way without an approved forecast for the period
  "overbilled", // invoiced beyond the contract plus regulation
  "warnings", // any warning or error
  "with-sales", // has its own sales calculation
  "unknown", // figures unknown (the source can't be read)
] as const;
export type Flag = (typeof FLAGS)[number];

const DKK = { currency: "DKK", vat: "excl" } as const;
// Below zero as the screens show it, in whole kroner: −0.40 kr shows as 0 and isn't "under" anything.
const isBelow = (amount: string) => compare(money(amount, DKK), money("-0.5", DKK)) <= 0;
const total = (amounts: readonly string[]) =>
  amountString(
    sum(
      amounts.map((a) => money(a, DKK)),
      DKK,
    ),
  );

const SORT_KEYS: readonly SortKey[] = ["number", "revenue", "db", "dg", "variance", "salesVariance", "progress", "wip"];

// A phase unknown while the source is down counts as under way: the project has started, its end is unknown.
export const phaseGroup = (phase: Row["phase"]): PhaseGroup =>
  phase === null || ["opstart", "udfoerelse", "aflevering"].includes(phase)
    ? "active"
    : phase === "afsluttet" || phase === "garanti"
      ? "finished"
      : "notStarted";

export function flagsOf(r: Row): ReadonlySet<Flag> {
  const g = r.figures;
  const out = new Set<Flag>();
  if (g.variance.known && isBelow(g.variance.value.db.amount)) out.add("below-budget");
  if (!g.sold.fromBudget && g.salesVariance.known && isBelow(g.salesVariance.value.db.amount)) out.add("below-sale");
  if (r.issues.some((i) => i.code === "category-overrun")) out.add("overrun");
  if (phaseGroup(r.phase) === "active" && g.forecastStatus !== "approved") out.add("forecast-open");
  if (g.uninvoiced.known && g.uninvoiced.value.overbilled) out.add("overbilled");
  if (r.issues.some((i) => i.severity !== "info")) out.add("warnings");
  if (!g.sold.fromBudget) out.add("with-sales");
  if (!g.forecast.known) out.add("unknown");
  return out;
}

// The list's state as the URL holds it: plain strings, lists comma-separated.
export interface ProjectSearch {
  readonly q?: string;
  readonly phase?: string;
  readonly flags?: string;
  readonly base?: VarianceBase;
  readonly sort?: SortKey;
  readonly dir?: "asc" | "desc";
}

export interface ProjectFilter {
  readonly q: string;
  readonly phases: readonly PhaseGroup[];
  readonly flags: readonly Flag[];
  readonly base: VarianceBase;
  readonly sort: { readonly key: SortKey; readonly dir: 1 | -1 };
}

// In the allowed list's order, so the same choices always give the same URL and match a saved view.
const listOf = <T extends string>(raw: unknown, allowed: readonly T[]): T[] => {
  const chosen = typeof raw === "string" ? raw.split(",") : [];
  return allowed.filter((x) => chosen.includes(x));
};

// Only what it understands is kept: a link with an unknown filter shows the list without it, never an error.
export function validateProjectSearch(raw: Record<string, unknown>): ProjectSearch {
  const out: { -readonly [K in keyof ProjectSearch]: ProjectSearch[K] } = {};
  // The router reads ?q=811 as the number 811: a project number is still a search.
  const q = typeof raw.q === "number" && Number.isFinite(raw.q) ? String(raw.q) : raw.q;
  if (typeof q === "string" && q.trim()) out.q = q.slice(0, 100);
  const phases = listOf(raw.phase, PHASE_GROUPS);
  if (phases.length) out.phase = phases.join(",");
  const flags = listOf(raw.flags, FLAGS);
  if (flags.length) out.flags = flags.join(",");
  if (raw.base === "sales") out.base = "sales";
  if (typeof raw.sort === "string" && (SORT_KEYS as readonly string[]).includes(raw.sort)) out.sort = raw.sort as SortKey;
  if (raw.dir === "asc" || raw.dir === "desc") out.dir = raw.dir;
  return out;
}

export function filterOf(s: ProjectSearch): ProjectFilter {
  const key = s.sort ?? "number";
  return {
    q: s.q ?? "",
    phases: listOf(s.phase, PHASE_GROUPS),
    flags: listOf(s.flags, FLAGS),
    base: s.base ?? "budget",
    sort: { key, dir: s.dir ? (s.dir === "asc" ? 1 : -1) : key === "number" ? 1 : -1 },
  };
}

export function searchOf(f: ProjectFilter): ProjectSearch {
  const defaultDir = f.sort.key === "number" ? 1 : -1;
  return {
    ...(f.q.trim() ? { q: f.q } : {}),
    ...(f.phases.length ? { phase: PHASE_GROUPS.filter((p) => f.phases.includes(p)).join(",") } : {}),
    ...(f.flags.length ? { flags: FLAGS.filter((x) => f.flags.includes(x)).join(",") } : {}),
    ...(f.base === "sales" ? { base: "sales" as const } : {}),
    ...(f.sort.key !== "number" ? { sort: f.sort.key } : {}),
    ...(f.sort.dir !== defaultDir ? { dir: f.sort.dir === 1 ? ("asc" as const) : ("desc" as const) } : {}),
  };
}

// The list's last search, for the way back from a project: a link to the list returns to it as it was.
let lastSearch: ProjectSearch = {};
export const rememberProjectSearch = (s: ProjectSearch) => {
  lastSearch = s;
};
export const lastProjectSearch = (): ProjectSearch => lastSearch;

export const isFiltered = (f: ProjectFilter) => f.q.trim() !== "" || f.phases.length > 0 || f.flags.length > 0;

const matchesText = (r: Row, q: string) => {
  const needle = q.trim().toLowerCase();
  return !needle || `${r.number} ${r.name} ${r.description}`.toLowerCase().includes(needle);
};

export function applyFilter(rows: readonly Row[], f: ProjectFilter, except?: "phase" | Flag): Row[] {
  return rows.filter((r) => {
    if (!matchesText(r, f.q)) return false;
    if (except !== "phase" && f.phases.length > 0 && !f.phases.includes(phaseGroup(r.phase))) return false;
    const flags = flagsOf(r);
    return f.flags.every((x) => x === except || flags.has(x));
  });
}

// How many rows a chip would show if chosen alongside everything else chosen.
export function facetCounts(rows: readonly Row[], f: ProjectFilter): { phases: Record<PhaseGroup, number>; flags: Record<Flag, number> } {
  const base = applyFilter(rows, f, "phase");
  const phases = Object.fromEntries(PHASE_GROUPS.map((p) => [p, base.filter((r) => phaseGroup(r.phase) === p).length])) as Record<
    PhaseGroup,
    number
  >;
  const flags = Object.fromEntries(
    FLAGS.map((x) => [x, applyFilter(rows, { ...f, flags: f.flags.filter((y) => y !== x) }).filter((r) => flagsOf(r).has(x)).length]),
  ) as Record<Flag, number>;
  return { phases, flags };
}

// Totals over the rows shown, exact. A total that depends on an unknown figure is null (unknown). Against the
// sale, only projects with their own sales calculation count, as in the API's portfolio total: a stand-in
// isn't a sale.
export interface Totals {
  readonly revenue: string;
  readonly db: string | null;
  readonly variance: { readonly amount: string | null; readonly projects: number };
  readonly wip: string | null;
}

export function totalsOf(rows: readonly Row[], base: VarianceBase): Totals {
  const all = <T>(values: readonly ({ known: true; value: T } | { known: false })[], pick: (v: T) => string) =>
    values.every((v) => v.known) ? total(values.map((v) => pick((v as { value: T }).value))) : null;
  const counted = base === "sales" ? rows.filter((r) => !r.figures.sold.fromBudget) : rows;
  return {
    revenue: total(rows.map((r) => r.figures.approvedRevenue.amount)),
    db: all(
      rows.map((r) => r.figures.forecast),
      (v) => v.db.amount,
    ),
    variance: {
      amount:
        counted.length === 0
          ? null
          : all(
              counted.map((r) => (base === "sales" ? r.figures.salesVariance : r.figures.variance)),
              (v) => v.db.amount,
            ),
      projects: counted.length,
    },
    wip: all(
      rows.map((r) => r.figures.wip),
      (v) => v.overUnderInvoiced.amount,
    ),
  };
}

// Sorting uses numbers only to order rows; the figures shown are the exact decimal strings. Unknown sorts last.
export function sortValue(r: Row, key: SortKey): number {
  const g = r.figures;
  const n = (v: string | undefined) => (v === undefined ? Number.NEGATIVE_INFINITY : Number(v));
  switch (key) {
    case "number":
      return Number(r.number);
    case "revenue":
      return Number(g.approvedRevenue.amount);
    case "db":
      return n(g.forecast.known ? g.forecast.value.db.amount : undefined);
    case "dg":
      return n(g.forecast.known && g.forecast.value.dg.known ? g.forecast.value.dg.value : undefined);
    case "variance":
      return n(g.variance.known ? g.variance.value.db.amount : undefined);
    case "salesVariance":
      return n(g.salesVariance.known ? g.salesVariance.value.db.amount : undefined);
    case "progress":
      return n(g.costProgress.known ? g.costProgress.value : undefined);
    case "wip":
      return n(g.wip.known ? g.wip.value.overUnderInvoiced.amount : undefined);
  }
}

export function sortRows(rows: readonly Row[], sort: ProjectFilter["sort"]): Row[] {
  return [...rows].sort((a, b) => {
    const x = sortValue(a, sort.key);
    const y = sortValue(b, sort.key);
    // Unknown last in either direction.
    if (x === y) return Number(a.number) - Number(b.number);
    if (x === Number.NEGATIVE_INFINITY) return 1;
    if (y === Number.NEGATIVE_INFINITY) return -1;
    return (x - y) * sort.dir;
  });
}
