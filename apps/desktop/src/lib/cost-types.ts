import { useEffect, useRef, useState } from "react";
import { numberKey } from "./commitments.ts";
import { errorCode } from "./ipc.ts";
import { LABOUR, type Placing } from "./kalkyle.ts";
import type { Kept } from "./kept.ts";
import { remember } from "./remember.ts";

// Which of the Budgetark's lines an e-conomic cost type is counted on, where they don't have the same number: chosen once,
// and used on every project, since a firm's lines and its cost types are the same from job to job. The whole office's where
// someone is signed in (lib/shared-kept.ts), as it moves the figures on a project's lines. Else kept on this computer, as two
// numbers, or a number and "labour": never a name or a figure.

const KEY = "omnie.kalkyle.types";
const PAIR = /^([0-9A-Za-z.-]{1,20})>([0-9A-Za-z.-]{1,20})$/;

export function readPlacing(kept: string | null): Placing {
  const placing = new Map<string, string>();
  for (const pair of (kept ?? "").split(",")) {
    const m = PAIR.exec(pair);
    if (m?.[1] && m[2]) placing.set(m[1], m[2]);
  }
  return placing;
}

export function recallPlacing(): Placing {
  try {
    return readPlacing(localStorage.getItem(KEY));
  } catch {
    return new Map();
  }
}
const rememberPlacing = (placing: Placing) => remember(KEY, [...placing].map(([a, b]) => `${a}>${b}`).join(","));

/** With one cost type put on a line, or back by its own number (null, or a line with no number to know it by). */
export function placed(placing: Placing, type: string, line: { readonly number: string | null; readonly labour: boolean } | null): Placing {
  const next = new Map(placing);
  const from = numberKey(type.trim());
  const to = line === null ? null : line.number ? numberKey(line.number.trim()) : line.labour ? LABOUR : null;
  if (to === null || !PAIR.test(`${from}>${to}`)) next.delete(from);
  else next.set(from, to);
  return next;
}

export interface CostTypes {
  readonly placing: Placing;
  /** The person's role may put them on lines. */
  readonly may: boolean;
  /** Keeps it: the code it failed with, or null. */
  readonly place: (type: string, line: { readonly number: string | null; readonly labour: boolean } | null) => Promise<string | null>;
}

/** The lines the cost types are on, as the office or this computer keeps them. */
export function useCostTypes(kept: Kept | null): CostTypes {
  const shared = kept?.placing ?? null;
  const [placing, setPlacing] = useState<Placing>(() => (shared ? new Map() : recallPlacing()));
  const now = useRef(placing);
  const take = useRef((next: Placing) => {
    now.current = next;
    setPlacing(next);
  }).current;
  useEffect(() => {
    if (!shared) return;
    let live = true;
    // Not to be read: each is by its own number, as where none was put on a line.
    shared.read().then(
      (p) => live && take(p),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [shared, take]);
  return {
    placing,
    may: kept?.may("cost-types") ?? false,
    place: async (type, line) => {
      const next = placed(now.current, type, line);
      if (!shared) {
        rememberPlacing(next);
        take(next);
        return null;
      }
      const from = numberKey(type.trim());
      try {
        take(await shared.place(from, next.get(from) ?? null));
        return null;
      } catch (e) {
        return errorCode(e);
      }
    },
  };
}
