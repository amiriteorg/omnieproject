import type { Place } from "../components/shell/sidebar.tsx";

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
  sources: "datakilder",
  settings: "indstillinger",
};
const PLACES = new Map(Object.entries(WORDS).map(([place, word]) => [word, place as Place]));

/** The address of a place, or of a project by its number; a project whose number isn't known has its list's. */
export const addressOf = (place: Place, project: string | null = null): string =>
  project === null ? `#/${WORDS[place]}` : `#/${WORDS.projects}/${encodeURIComponent(project)}`;

/** What an address names, or null where it is none of Omnie's. */
export function atAddress(hash: string): { readonly place: Place; readonly project: string | null } | null {
  const parts = /^#\/([a-z-]+)(?:\/([^/]+))?\/?$/.exec(hash);
  const place = parts?.[1] ? PLACES.get(parts[1]) : undefined;
  if (!place) return null;
  if (!parts?.[2]) return { place, project: null };
  if (place !== "projects") return null;
  try {
    return { place, project: decodeURIComponent(parts[2]) };
  } catch {
    return null;
  }
}
