import type { AccountingFigures, AccountingSource, ProjectRef, SourceLink } from "@omnie/domain";
import { type Currency, type Figure, known, type Money, money, unknown } from "@omnie/finance";
import type { ConnectClient, ConnectResult } from "./client.ts";

// Project's source figures, read live through Omnie Connect (ADR-0001, ADR-0002). Nothing read here is
// stored, and nothing missing becomes zero:
//   - a figure Connect can't deliver is "source unavailable";
//   - a figure in another currency than the project's is "source mismatch";
//   - a project not linked to a source project yet is "not entered yet", and Connect isn't asked.

// Entries are filtered by source project, so "from the beginning" is simply a date before any of them.
export const ALL_TIME_FROM = "1970-01-01";

export interface ConnectAccountingSourceOptions {
  readonly client: ConnectClient;
  // Which source project an Omnie project reads from, or null if none is linked yet.
  readonly link: (project: ProjectRef) => Promise<SourceLink | null>;
  // The business dates to read, inclusive: usually the project's start to today.
  readonly period: (project: ProjectRef) => { readonly from: string; readonly to: string };
}

interface Read {
  readonly figure: Figure<Money>;
  readonly retrievedAt: string | null;
}

function read<T extends { readonly currency: Currency; readonly retrievedAt: string }>(
  result: ConnectResult<T>,
  amount: (value: T) => string,
  currency: Currency,
): Read {
  if (!result.ok) return { figure: unknown("source-unavailable"), retrievedAt: null };
  if (result.value.currency !== currency) return { figure: unknown("source-mismatch"), retrievedAt: null };
  return { figure: known(money(amount(result.value), { currency, vat: "excl" })), retrievedAt: result.value.retrievedAt };
}

// The older retrieval time, compared as times: the page never claims to be fresher than its oldest figure.
function oldest(times: readonly (string | null)[]): string | null {
  const present = times.filter((t): t is string => t !== null);
  if (present.length === 0) return null;
  return present.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a));
}

export class ConnectAccountingSource implements AccountingSource {
  readonly #options: ConnectAccountingSourceOptions;

  constructor(options: ConnectAccountingSourceOptions) {
    this.#options = options;
  }

  async forProject(project: ProjectRef): Promise<AccountingFigures> {
    const link = await this.#options.link(project);
    if (!link) return { booked: unknown("not-provided"), netInvoiced: unknown("not-provided"), retrievedAt: null };

    const period = this.#options.period(project);
    const { client } = this.#options;
    const [costs, invoiced] = await Promise.all([
      client.projectCostTotals(link.connectionId, link.sourceProjectId, period),
      client.projectInvoiced(link.connectionId, link.sourceProjectId, period),
    ]);
    const booked = read(costs, (v) => v.total, project.currency);
    const netInvoiced = read(invoiced, (v) => v.netInvoiced, project.currency);
    return { booked: booked.figure, netInvoiced: netInvoiced.figure, retrievedAt: oldest([booked.retrievedAt, netInvoiced.retrievedAt]) };
  }
}
