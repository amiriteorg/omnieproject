import { numberKey } from "./commitments.ts";
import { LABOUR, type Placing } from "./kalkyle.ts";
import { remember } from "./remember.ts";

// Which of the Budgetark's lines an e-conomic cost type is counted on, where they don't have the same number: chosen by the
// person once, and used on every project, since a firm's lines and its cost types are the same from job to job. Kept on
// this computer as two numbers, or a number and "labour": how the page is laid out, never a name or a figure.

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

/** With one cost type put on a line, or back by its own number (null); remembered. */
export function placed(placing: Placing, type: string, line: { readonly number: string | null; readonly labour: boolean } | null): Placing {
  const next = new Map(placing);
  const from = numberKey(type.trim());
  const to = line === null ? null : line.number ? numberKey(line.number.trim()) : line.labour ? LABOUR : null;
  if (to === null || !PAIR.test(`${from}>${to}`)) next.delete(from);
  else next.set(from, to);
  remember(KEY, [...next].map(([a, b]) => `${a}>${b}`).join(","));
  return next;
}
