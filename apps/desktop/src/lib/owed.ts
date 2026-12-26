import { type Dec, parseDecimal } from "@omnie/finance";
import type { EconomicInvoice } from "./ipc.ts";

// What the customers owe (Betalingsplaner's Kunderne skylder): the invoices e-conomic has as not paid in full, over all projects,
// by how long past their due date they are. Read when the page is opened, up to today; never kept (ADR-0002).

/** A project that may be asked for its invoices. */
export interface OwedProject {
  readonly key?: string;
  readonly number: string;
  readonly name: string;
  readonly economic?: { readonly connectionId: string; readonly sourceProjectId?: string } | null;
}

export interface OwedInvoice {
  readonly key: string;
  readonly project: string;
  readonly name: string;
  readonly invoice: string;
  readonly currency: string;
  readonly due: string | null;
  /** Whole days past the due date; 0 where it isn't due yet, is due today or has no due date. */
  readonly days: number;
  /** Still to be paid, incl. VAT. */
  readonly amount: Dec;
  /** Some of it is paid. */
  readonly partly: boolean;
}

/** What reading the projects gave: the invoices not paid, the credit notes not used, and the projects that couldn't be read. */
export interface OwedRead {
  readonly invoices: readonly OwedInvoice[];
  /** What the customers have to their credit, per currency: credit notes not set against an invoice, a figure above 0. */
  readonly credit: ReadonlyMap<string, Dec>;
  readonly failed: readonly string[];
}

const DAY = 86_400_000;
const NOTHING = parseDecimal("0");
const daysPast = (due: string | null, today: string): number =>
  due === null ? 0 : Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / DAY));

/** A project's invoices that aren't paid in full, and what is left of its credit notes. */
export function owedOf(project: OwedProject, currency: string, invoices: readonly EconomicInvoice[], today: string) {
  const owed: OwedInvoice[] = [];
  let credit = NOTHING;
  for (const i of invoices) {
    const left = parseDecimal(i.remainder);
    if (left.isZero()) continue;
    // Below nothing: a credit note not used, or an invoice paid with more than it asked for.
    if (left.isNegative()) {
      credit = credit.plus(left.abs());
      continue;
    }
    owed.push({
      key: `${project.number}/${i.number}`,
      project: project.number,
      name: project.name,
      invoice: i.number,
      currency,
      due: i.dueDate,
      days: daysPast(i.dueDate, today),
      amount: left,
      partly: left.lt(parseDecimal(i.grossAmount)),
    });
  }
  return { owed, credit };
}

/** The projects to ask: those whose connection gives invoices one by one, an e-conomic project two of them share asked for once,
 * so its invoices aren't counted twice. */
export function askable<P extends OwedProject>(
  projects: readonly P[],
  connections: readonly { readonly id: string; readonly canReadInvoices?: boolean }[],
): readonly (P & { readonly key: string })[] {
  const gives = new Set(connections.filter((c) => c.canReadInvoices === true).map((c) => c.id));
  const seen = new Set<string>();
  return projects.filter((p): p is P & { readonly key: string } => {
    if (p.key === undefined || !p.economic || !gives.has(p.economic.connectionId)) return false;
    const pair = `${p.economic.connectionId}/${p.economic.sourceProjectId ?? p.key}`;
    if (seen.has(pair)) return false;
    seen.add(pair);
    return true;
  });
}

type Answer = {
  readonly currency: string;
  readonly invoices?: readonly EconomicInvoice[] | null;
  readonly invoicesError?: string | null;
};

/** Asks each project for its invoices, `atOnce` at a time. One that can't be read is named, never counted as owing nothing. */
export async function readOwed(
  projects: readonly (OwedProject & { readonly key: string })[],
  read: (key: string) => Promise<Answer>,
  today: string,
  atOnce = 3,
): Promise<OwedRead> {
  const invoices: OwedInvoice[] = [];
  const credit = new Map<string, Dec>();
  const failed: string[] = [];
  const left = [...projects];
  const next = async (): Promise<void> => {
    for (let p = left.shift(); p; p = left.shift()) {
      try {
        const got = await read(p.key);
        if (!got.invoices) {
          failed.push(p.name || p.number);
          continue;
        }
        const one = owedOf(p, got.currency, got.invoices, today);
        invoices.push(...one.owed);
        if (!one.credit.isZero()) credit.set(got.currency, (credit.get(got.currency) ?? NOTHING).plus(one.credit));
      } catch {
        failed.push(p.name || p.number);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, projects.length) }, next));
  // The longest past its date first, then the largest.
  invoices.sort((a, b) => b.days - a.days || b.amount.cmp(a.amount) || a.key.localeCompare(b.key, "da", { numeric: true }));
  return { invoices, credit, failed: failed.sort((a, b) => a.localeCompare(b, "da", { numeric: true })) };
}

export type Age = "notDue" | "month" | "two" | "more";
export const AGES: readonly Age[] = ["notDue", "month", "two", "more"];
/** Not due, 1 to 30 days past, 31 to 60, or more. */
export const ageOf = (days: number): Age => (days <= 0 ? "notDue" : days <= 30 ? "month" : days <= 60 ? "two" : "more");

export interface OwedSums {
  readonly total: Dec;
  readonly late: Dec;
  readonly ages: Readonly<Record<Age, Dec>>;
}

/** The invoices in `currency` added up, in all, past their date, and by how long. */
export function owedSums(invoices: readonly OwedInvoice[], currency: string): OwedSums {
  const ages: Record<Age, Dec> = { notDue: NOTHING, month: NOTHING, two: NOTHING, more: NOTHING };
  for (const i of invoices) if (i.currency === currency) ages[ageOf(i.days)] = ages[ageOf(i.days)].plus(i.amount);
  const late = ages.month.plus(ages.two).plus(ages.more);
  return { total: late.plus(ages.notDue), late, ages };
}
