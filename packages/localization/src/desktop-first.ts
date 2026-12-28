import type { DesktopUi } from "./desktop-en.ts";

/** The areas of the catalogue the first screen says: Projekter, the shell around it and Gå til. What draws there takes a
 * `FirstUi`, so a sentence from another area is a type error rather than one that isn't there yet. */
export type FirstArea =
  | "app"
  | "listSays"
  | "kpi"
  | "filter"
  | "list"
  | "columns"
  | "bar"
  | "status"
  | "source"
  | "missing"
  | "export"
  | "palette"
  | "toFix"
  | "update"
  | "phases"
  | "liveProblem"
  | "readProblem";

/** And the few sentences it says of areas that load with their own place. */
type FirstOf = {
  readonly tiles:
    | "asGrid"
    | "look"
    | "asTiles"
    | "asList"
    | "everyProject"
    | "chip"
    | "clear"
    | "ofSpent"
    | "ofDone"
    | "ofSold"
    | "spentAll"
    | "invoicedAll"
    | "budget"
    | "month"
    | "monthSaid"
    | "monthSpent"
    | "without"
    | "withoutMany";
  readonly portal: "consentsWaitingOne" | "consentsWaiting" | "consentsWaitingOpen" | "roles" | "signOut" | "signOutFailed";
  readonly project:
    | "economic"
    | "moreProblemsOne"
    | "moreProblems"
    | "unsignedOneUnknown"
    | "unsignedManyUnknown"
    | "unsignedOne"
    | "unsignedMany"
    | "overBudgetBy"
    | "budgetLeftIs";
  readonly settings: "about";
  readonly adjust: "otherProjectNote" | "unnamed" | "projectsOne" | "projects" | "tag" | "both";
  readonly calculation: "newEstimate";
  readonly closes: "close" | "listWorse" | "laterUnreadable";
  readonly sources: "economicNotConnected" | "economicNeedsCare" | "economicNotRead";
  readonly ai: "ask";
  readonly commitments: "listUnknown";
};

export type FirstUi = Pick<DesktopUi, FirstArea> & {
  readonly [A in keyof FirstOf]: Pick<DesktopUi[A], FirstOf[A] & keyof DesktopUi[A]>;
};
