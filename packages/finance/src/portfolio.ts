import type { Dec } from "./decimal.ts";
import { type Figure, known, unknown } from "./figure.ts";
import { contributionRatio } from "./margin.ts";
import { type Money, sum, type Unit } from "./money.ts";

export interface ProjectMargin {
  readonly projectId: string;
  readonly revenue: Figure<Money>;
  readonly db: Figure<Money>;
}

export interface PortfolioMargin {
  readonly revenue: Figure<Money>;
  readonly db: Figure<Money>;
  readonly dg: Figure<Dec>;
  // Projects whose figures are unknown. They make the totals unknown instead of counting as zero.
  readonly missing: readonly string[];
}

// Portfolio DG = sum(DB) / sum(revenue): revenue-weighted, never the mean of project DGs (FIN-010).
// If any project's revenue or DB is unknown, the totals are unknown ("incomplete") and those
// projects are listed (FIN-011).
export function portfolioMargin(projects: readonly ProjectMargin[], unit: Unit): PortfolioMargin {
  const revenues: Money[] = [];
  const margins: Money[] = [];
  const missing: string[] = [];
  for (const p of projects) {
    if (p.revenue.known && p.db.known) {
      revenues.push(p.revenue.value);
      margins.push(p.db.value);
    } else {
      missing.push(p.projectId);
    }
  }
  if (missing.length > 0) {
    return { revenue: unknown("incomplete"), db: unknown("incomplete"), dg: unknown("incomplete"), missing };
  }
  const revenue = sum(revenues, unit);
  const db = sum(margins, unit);
  return { revenue: known(revenue), db: known(db), dg: contributionRatio(db, revenue), missing };
}
