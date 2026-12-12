import { PHASES, type Phase } from "@omnie/domain/workspace";
import { type Lang, shared } from "@omnie/localization";

// A project's phase (DESK-076): the default lifecycle of the master plan (§3.2), as the domain names it, with the
// web app's Danish and English names for each. Set on a project's page and kept on this computer only (phases.rs);
// here, what the webview works out of it: a project's phase and its history, the date a change may take, and the
// list's filter. Never sent anywhere.

export { PHASES, type Phase };

/** A project's phase from a date (phases.rs): `from` "YYYY-MM-DD", recorded at `at` (UTC). The project is its number,
 * with its name as it was then. */
export interface PhaseChange {
  readonly id: number;
  readonly project: string;
  readonly projectName: string;
  readonly phase: Phase;
  readonly from: string;
  readonly at: string;
}
export interface Phases {
  readonly changes: readonly PhaseChange[];
  /** The number the next change gets (phases.rs): never one given before. */
  readonly nextId?: number;
}

/** The earliest date a phase may take effect (phases.rs's EARLIEST). */
export const EARLIEST = "1990-01-01";

export function isPhase(value: string): value is Phase {
  return (PHASES as readonly string[]).includes(value);
}

/** A phase's name in the language, as the web app names it. */
export function phaseName(lang: Lang, phase: Phase): string {
  return shared(lang).phase[phase];
}

/** A project's changes, newest first: the later date first, and of two on one date the one recorded last. */
export function historyOf(changes: readonly PhaseChange[], project: string): PhaseChange[] {
  return changes.filter((c) => c.project === project).sort((a, b) => (a.from === b.from ? b.id - a.id : a.from < b.from ? 1 : -1));
}

/** A project's phase: its newest change, or null where none is set (never a guessed one). */
export function currentPhase(changes: readonly PhaseChange[], project: string): PhaseChange | null {
  return historyOf(changes, project)[0] ?? null;
}

/** Today on this computer, as "YYYY-MM-DD". */
export function localToday(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export type DateProblem = "empty" | "not-a-date" | "future" | "too-early";

/** The date a change takes effect, as the date field gives it ("YYYY-MM-DD"): a day there was, from EARLIEST, and never
 * after `today`. */
export function checkDate(input: string, today: string): { ok: true; date: string } | { ok: false; problem: DateProblem } {
  const text = input.trim();
  if (text === "") return { ok: false, problem: "empty" };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return { ok: false, problem: "not-a-date" };
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // Set on a Date whole, so a year under 100 is that year (Date.UTC would read it as 19xx).
  const day = new Date(0);
  day.setUTCFullYear(y, mo - 1, d);
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d) {
    return { ok: false, problem: "not-a-date" };
  }
  if (text < EARLIEST) return { ok: false, problem: "too-early" };
  if (text > today) return { ok: false, problem: "future" };
  return { ok: true, date: text };
}

/** The list's phase filter: every project, those with no phase, or those in one phase. */
export type PhaseFilter = "all" | "none" | Phase;
export const PHASE_FILTERS: readonly PhaseFilter[] = ["all", "none", ...PHASES];

/** Whether a project in `phase` (null: none set) is in the filter. */
export function inPhaseFilter(filter: PhaseFilter, phase: Phase | null): boolean {
  return filter === "all" || (filter === "none" ? phase === null : phase === filter);
}

/** How many of the projects (by number) each filter holds. */
export function phaseCounts(numbers: readonly string[], changes: readonly PhaseChange[]): Record<PhaseFilter, number> {
  const counts = Object.fromEntries(PHASE_FILTERS.map((f) => [f, 0])) as Record<PhaseFilter, number>;
  for (const number of numbers) {
    counts.all += 1;
    counts[currentPhase(changes, number)?.phase ?? "none"] += 1;
  }
  return counts;
}

/** Each project's phase as an export says it (DESK-076): its name now, by date, or `none`; null, and no column, until the
 * phases are read, when they can't be, and while no project has one (no column of "Ingen fase" for someone who doesn't
 * use phases). */
export function exportPhases(
  phases: { readonly ready: boolean; readonly problem: string | null; readonly changes: readonly PhaseChange[] },
  lang: Lang,
  none: string,
): ((number: string) => string) | null {
  if (!phases.ready || phases.problem || phases.changes.length === 0) return null;
  return (number) => {
    const current = currentPhase(phases.changes, number);
    return current ? phaseName(lang, current.phase) : none;
  };
}
