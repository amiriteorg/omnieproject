import { COST_LINES } from "./folds.ts";

// What a project's tiles lead to: its sections in seven short parts, each a page of its own, in place of one long one (the
// owner's choice of 2026-12-23). "Alt" is still all of them, one under the other (lib/folds.ts).

export const PARTS = ["ending", "costs", "months", "money", "stade", "crew", "sources"] as const;
export type Part = (typeof PARTS)[number];

/** The sections of each part, by their headings' ids. */
export const SECTIONS_OF: Readonly<Record<Part, readonly string[]>> = {
  ending: ["ending-title", "since-close-title", "figures-title"],
  costs: [COST_LINES, "project-budget-title", "to-sign", "commitments-title"],
  months: ["months-title"],
  money: ["project-payment-plan", "payments-title", "economic-costs"],
  stade: ["project-stade", "project-subcontracts"],
  crew: ["crew-on", "fitters-title", "hours-title", "phase-title"],
  sources: ["to-fix", "sources-title", "offer-title"],
};

/** Each part's word in the project's address (lib/address.ts), Danish whatever the language. */
export const PART_WORDS: Readonly<Record<Part, string>> = {
  ending: "resultat",
  costs: "omkostninger",
  months: "maaneder",
  money: "betaling",
  stade: "stade",
  crew: "hold",
  sources: "kilder",
};

/** The part a section is in; null for one that is in none. */
export const partOf = (section: string): Part | null => PARTS.find((p) => SECTIONS_OF[p].includes(section)) ?? null;

export const partAt = (word: string | undefined): Part | null => PARTS.find((p) => PART_WORDS[p] === word) ?? null;
