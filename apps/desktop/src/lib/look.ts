import { useState } from "react";
import { useCompact } from "./compact.ts";
import { recall, remember } from "./remember.ts";

// How a place is looked at, as the person left it on this computer: as tiles, pictures first (the owner's choice of
// 2026-12-23), as the list with every figure, or, where there is room for one, as a grid worked in as a sheet is
// (components/grid.tsx): what a computer opens on (the owner, the same day: "a more advanced interface [...] on the
// desktop/laptop web version"), and a phone never does.

const LOOKS = ["tiles", "list", "grid"] as const;
export type Look = (typeof LOOKS)[number];

/** The places that have both. */
export type Place =
  | "projects"
  | "project"
  | "payment-plans"
  | "stade"
  | "key-figures"
  | "subcontracts"
  | "change-orders"
  | "calculations"
  | "hours";

/** What a place with a grid opens on until the person has chosen: a mouse or a trackpad, and room for one. */
export const gridFirst = () => typeof matchMedia === "function" && matchMedia("(min-width: 1000px) and (pointer: fine)").matches;

/** `grid`: the place has one. */
export function useLook(place: Place, grid = false): readonly [Look, (next: Look) => void] {
  const key = `omnie.look.${place}`;
  const compact = useCompact();
  const [look, setLook] = useState<Look>(() => recall(key, LOOKS, grid && gridFirst() ? "grid" : "tiles"));
  return [
    look === "grid" && (!grid || compact) ? "tiles" : look,
    (next) => {
      setLook(next);
      remember(key, next);
    },
  ];
}

/** Whether a look is offered: the grid where there is room for one. There it says all the list does, and is worked in, so the
 * list is offered only to who came with it chosen (`listed`). */
export const shownLook = (look: string, listed: boolean, compact: boolean): boolean =>
  look === "grid" ? !compact : look !== "list" || compact || listed;

/** Whether the list has been the look since the page was opened: another look tried is one press from it again. */
export function useListed(now: string): boolean {
  const [listed, setListed] = useState(now === "list");
  if (now === "list" && !listed) setListed(true);
  return listed;
}
