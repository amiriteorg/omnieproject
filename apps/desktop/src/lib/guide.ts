import { createContext, useContext } from "react";

/** The ways on from a page with nothing on it yet, where this person has them: to invite a colleague (an administrator on
 * the portal), to add the Budgetarks, and to the offers. */
export interface Guide {
  readonly invite: (() => void) | null;
  readonly files: (() => void) | null;
  readonly quotes: (() => void) | null;
}

export const GuideContext = createContext<Guide>({ invite: null, files: null, quotes: null });
export const useGuide = (): Guide => useContext(GuideContext);
