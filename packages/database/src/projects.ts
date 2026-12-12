import { type AccountingSource, NoSoldBaselineError, type ProjectRecord, type ProjectRef, type ProjectRepository } from "@omnie/domain";
import {
  type ChangeOrder,
  type ChangeOrderKind,
  type ChangeOrderStatus,
  type Currency,
  type Figure,
  known,
  type Money,
  money,
  unknown,
  type VatBasis,
} from "@omnie/finance";
import type { Sql } from "postgres";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type ProjectRow = { id: string; number: string; name: string; currency: Currency };
type FiguresRow = { revenue: string; cost: string; vat: VatBasis };
type ChangeRow = FiguresRow & { id: string; kind: ChangeOrderKind; status: ChangeOrderStatus };
type ForecastRow = {
  incurred_unbooked: string | null;
  open_commitments: string | null;
  uncommitted_remaining: string | null;
  vat: VatBasis;
};

// One organization's projects, read from its own database. Source figures come from the accounting
// source (Omnie Connect), never from this database (ADR-0002).
export class PostgresProjects implements ProjectRepository {
  readonly #sql: Sql;
  readonly #source: AccountingSource;

  constructor(tenant: Sql, source: AccountingSource) {
    this.#sql = tenant;
    this.#source = source;
  }

  async list(): Promise<readonly ProjectRef[]> {
    return this.#sql<ProjectRef[]>`select id, number, name, currency from project order by number`;
  }

  async get(id: string): Promise<ProjectRecord | null> {
    // An ID that can't exist is simply not found, rather than a database cast error.
    if (!UUID.test(id)) return null;

    // One consistent snapshot, so a concurrent approval can't produce a mixed view.
    const read = await this.#sql.begin("isolation level repeatable read read only", async (tx) => {
      const [project] = await tx<ProjectRow[]>`select id, number, name, currency from project where id = ${id}`;
      if (!project) return null;
      const [sold] = await tx<FiguresRow[]>`
        select revenue, cost, vat from budget_version where project_id = ${id} and kind = 'sold' and status = 'approved'`;
      const changes = await tx<ChangeRow[]>`
        select id, kind, status, revenue, cost, vat from change_order where project_id = ${id} order by number`;
      const [forecast] = await tx<ForecastRow[]>`
        select incurred_unbooked, open_commitments, uncommitted_remaining, vat from forecast_version
        where project_id = ${id} and status = 'approved' order by seq desc limit 1`;
      return { project, sold, changes: [...changes], forecast };
    });
    if (!read) return null;

    const { project, sold, changes, forecast } = read;
    if (!sold) throw new NoSoldBaselineError(id);
    const unit = (vat: VatBasis) => ({ currency: project.currency, vat });
    const amount = (value: string, vat: VatBasis) => money(value, unit(vat));
    // A forecast input that hasn't been entered, or no approved forecast at all, is "not entered yet".
    const input = (value: string | null | undefined, vat: VatBasis): Figure<Money> =>
      value === null || value === undefined ? unknown("not-provided") : known(amount(value, vat));

    const ref: ProjectRef = { id: project.id, number: project.number, name: project.name, currency: project.currency };
    const accounting = await this.#source.forProject(ref);
    const changeOrders: ChangeOrder[] = changes.map((c) => ({
      id: c.id,
      kind: c.kind,
      status: c.status,
      revenue: amount(c.revenue, c.vat),
      cost: amount(c.cost, c.vat),
    }));

    return {
      ref,
      inputs: {
        sold: { revenue: amount(sold.revenue, sold.vat), cost: amount(sold.cost, sold.vat) },
        changeOrders,
        assumptions: [],
        booked: accounting.booked,
        netInvoiced: accounting.netInvoiced,
        incurredUnbooked: input(forecast?.incurred_unbooked, forecast?.vat ?? "excl"),
        openCommitments: input(forecast?.open_commitments, forecast?.vat ?? "excl"),
        uncommittedRemaining: input(forecast?.uncommitted_remaining, forecast?.vat ?? "excl"),
      },
      accountingRetrievedAt: accounting.retrievedAt,
    };
  }
}
