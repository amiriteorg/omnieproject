import { COST_LINES } from "./folds.ts";

// What a project's tabs lead to: its sections in six short parts, each a page of its own, in place of one long one (the
// owner's choice of 2026-12-23), Kalkyle first (2026-12-25). "Alt" is still all of them, one under the other (lib/folds.ts).

export const PARTS = ["costs", "ending", "money", "stade", "crew", "sources"] as const;
export type Part = (typeof PARTS)[number];

/** All of them on one page: "Alt". */
export const WHOLE = "all";
export type Shown = Part | typeof WHOLE;

/** The sections of each part, by their headings' ids. */
export const SECTIONS_OF: Readonly<Record<Part, readonly string[]>> = {
  costs: [COST_LINES, "kalkyle-title", "project-budget-title", "to-sign", "commitments-title"],
  ending: ["ending-title", "months-title", "since-close-title", "figures-title"],
  money: ["project-payment-plan", "payments-title", "economic-costs"],
  stade: ["project-stade", "project-subcontracts"],
  crew: ["crew-on", "fitters-title", "hours-title", "phase-title"],
  sources: ["to-fix", "documents-title", "sources-title", "offer-title"],
};

/** Each part's word in the project's address (lib/address.ts), Danish whatever the language. */
export const PART_WORDS: Readonly<Record<Shown, string>> = {
  all: "alt",
  costs: "kalkyle",
  ending: "resultat",
  money: "betaling",
  stade: "stade",
  crew: "hold",
  sources: "kilder",
};

/** Words an address had before, which links and bookmarks still have. */
const EARLIER: Readonly<Record<string, Part>> = { omkostninger: "costs", maaneder: "ending" };

/** The part a section is in; null for one that is in none. */
export const partOf = (section: string): Part | null => PARTS.find((p) => SECTIONS_OF[p].includes(section)) ?? null;

export const partAt = (word: string | undefined): Shown | null =>
  [...PARTS, WHOLE as Shown].find((p) => PART_WORDS[p] === word) ??
  (word !== undefined && Object.hasOwn(EARLIER, word) ? (EARLIER[word] ?? null) : null);
