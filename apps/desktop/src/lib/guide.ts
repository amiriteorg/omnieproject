import { createContext, useContext } from "react";

/** The ways on from a page with nothing on it yet, where this person has them: to invite a colleague (an administrator on
 * the portal), to add the Budgetarks, and to the offers. */
export interface Guide {
  readonly invite: (() => void) | null;
  /** For an administrator on the portal with no office role: to choose one for themselves. Null for everyone else. */
  readonly role: (() => void) | null;
  readonly files: (() => void) | null;
  readonly quotes: (() => void) | null;
}

export const GuideContext = createContext<Guide>({ invite: null, role: null, files: null, quotes: null });
export const useGuide = (): Guide => useContext(GuideContext);

/** The way to one's own role ends in the choice itself, open: asked for here, taken once by Brugere (views/portal-people.tsx) when
 * its list is there. */
let ownRole = false;
export const askOwnRole = (): void => {
  ownRole = true;
};
export const ownRoleAsked = (): boolean => {
  const asked = ownRole;
  ownRole = false;
  return asked;
};
