import type { Place } from "../components/shell/sidebar.tsx";
import { PART_WORDS, partAt, type Shown } from "./project-parts.ts";

// Each place's own address, so one can be bookmarked, reloaded and sent to a colleague (the audit of 2026-12-22). It is
// the part after "#", which a browser never sends to a server. A project is there by its number alone, never its name, as
// an address stays in the browser's history. The words are Danish whatever the language, so a link works for everyone.

const WORDS: Readonly<Record<Place, string>> = {
  today: "i-dag",
  projects: "projekter",
  timeline: "tidslinje",
  keyFigures: "noegletal",
  toFix: "fejl-i-budgetark",
  crew: "bemanding",
  changeOrders: "tillaeg",
  workbooks: "regneark",
  quotes: "tilbud",
  calculations: "kalkulationer",
  budgets: "budgetter",
  paymentPlans: "betalingsplaner",
  stade: "stade",
  hours: "timer",
  subcontracts: "underentreprenoerer",
  history: "historik",
  sources: "datakilder",
  settings: "indstillinger",
};
const PLACES = new Map(Object.entries(WORDS).map(([place, word]) => [word, place as Place]));

/** The address of a place, or of a project by its number, or of a part of one; a project whose number isn't known has its
 * list's. */
export const addressOf = (place: Place, project: string | null = null, part: Shown | null = null): string =>
  project === null ? `#/${WORDS[place]}` : `#/${WORDS.projects}/${encodeURIComponent(project)}${part ? `/${PART_WORDS[part]}` : ""}`;

/** The places whose records open on a page of their own. */
export type RecordPlace = "calculations" | "budgets" | "paymentPlans" | "stade" | "changeOrders";
const WITH_RECORDS: ReadonlySet<Place> = new Set<RecordPlace>(["calculations", "budgets", "paymentPlans", "stade", "changeOrders"]);
/** A record's id as Omnie makes them: random, so an address says nothing of whose it is. */
const RECORD = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The address of a record, or of its place's list for one with no id of its own yet. */
export const recordAddress = (place: RecordPlace, id: string | null): string =>
  id !== null && RECORD.test(id) ? `${addressOf(place)}/${id}` : addressOf(place);

/** What an address names, or null where it is none of Omnie's. */
export function atAddress(
  hash: string,
): { readonly place: Place; readonly project: string | null; readonly part?: Shown; readonly record?: string } | null {
  const parts = /^#\/([a-z-]+)(?:\/([^/]+)(?:\/([a-z]+))?)?\/?$/.exec(hash);
  const place = parts?.[1] ? PLACES.get(parts[1]) : undefined;
  if (!place) return null;
  if (!parts?.[2]) return { place, project: null };
  if (WITH_RECORDS.has(place) && !parts[3] && RECORD.test(parts[2])) return { place, project: null, record: parts[2] };
  if (place !== "projects") return null;
  // A part this Omnie doesn't have opens the project itself.
  const part = partAt(parts[3]);
  try {
    return { place, project: decodeURIComponent(parts[2]), ...(part ? { part } : {}) };
  } catch {
    return null;
  }
}
