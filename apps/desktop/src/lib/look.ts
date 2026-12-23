import { useState } from "react";
import { recall, remember } from "./remember.ts";

// How a place is looked at, as the person left it on this computer: as tiles, pictures first (the owner's choice of
// 2026-12-23), or as the list with every figure, for those who read a sheet faster.

const LOOKS = ["tiles", "list"] as const;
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

export function useLook(place: Place): readonly [Look, (next: Look) => void] {
  const key = `omnie.look.${place}`;
  const [look, setLook] = useState<Look>(() => recall(key, LOOKS, "tiles"));
  return [
    look,
    (next) => {
      setLook(next);
      remember(key, next);
    },
  ];
}
