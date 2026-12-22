import type { Figure } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// How far a job is, drawn under its answer where nothing moves its DB and there is no bridge to draw (views/ending.tsx):
// what it is sold for, split into what is spent, what is still to be spent by the forecast (lib/forecast.ts) and what is
// left of it, and what is invoiced on the same scale. In whole kroner, rounded where each part ends so that the parts add up
// to the whole as shown (as the bridge's, lib/forecast.ts `wholeKroner`); the figures under it have the øre.
// Null where a figure is missing or the parts aren't parts of the whole (a loss, spent past the expected cost), FIN-011:
// the figures under it say what there is to say.

export interface Standing {
  readonly sold: string;
  readonly spent: string;
  readonly toSpend: string;
  readonly left: string;
  readonly invoiced: string;
  /** In percent of the longest bar: the sold amount, or what is invoiced where that is more. */
  readonly share: {
    readonly spent: number;
    readonly toSpend: number;
    readonly left: number;
    readonly invoiced: number;
    readonly sold: number;
  };
}

const KRONE = 10n ** 12n;
/** Rounded to whole kroner, half up (never below nothing here). */
const krone = (units: bigint) => ((units + KRONE / 2n) / KRONE) * KRONE;

export function standing(revenue: Figure, invoiced: Figure, costToDate: Figure, expectedCost: Figure): Standing | null {
  if (revenue.state !== "known" || invoiced.state !== "known" || costToDate.state !== "known" || expectedCost.state !== "known") {
    return null;
  }
  const [sold, billed, spent, cost] = [revenue, invoiced, costToDate, expectedCost].map((f) => scaled(f.amount));
  if (sold == null || billed == null || spent == null || cost == null) return null;
  if (sold <= 0n || billed < 0n || spent < 0n || spent > cost || cost > sold) return null;
  let longest = sold;
  if (billed > sold) longest = billed;
  const share = (units: bigint) => Number((units * 100_000n) / longest) / 1000;
  return {
    sold: decimal(krone(sold)),
    spent: decimal(krone(spent)),
    toSpend: decimal(krone(cost) - krone(spent)),
    left: decimal(krone(sold) - krone(cost)),
    invoiced: decimal(krone(billed)),
    share: { spent: share(spent), toSpend: share(cost - spent), left: share(sold - cost), invoiced: share(billed), sold: share(sold) },
  };
}
