import type { ProjectRecord, ProjectRef, ProjectRepository } from "@omnie/domain";
import { type ChangeOrder, known, money, unknown } from "@omnie/finance";

// The interfaces live in @omnie/domain; PostgresProjects (@omnie/database) is the real implementation.
// This in-memory one serves the synthetic reference projects until sign-in picks a tenant (ID-001).
export type { ProjectRecord, ProjectRef, ProjectRepository };

export class InMemoryProjects implements ProjectRepository {
  readonly #byId: ReadonlyMap<string, ProjectRecord>;

  constructor(records: readonly ProjectRecord[]) {
    this.#byId = new Map(records.map((r) => [r.ref.id, r]));
  }

  async list(): Promise<readonly ProjectRef[]> {
    return [...this.#byId.values()].map((r) => r.ref);
  }

  async get(id: string): Promise<ProjectRecord | null> {
    return this.#byId.get(id) ?? null;
  }
}

const tillaeg = (id: string, status: ChangeOrder["status"], revenue: string): ChangeOrder => ({
  id,
  kind: "tillaeg",
  status,
  revenue: money(revenue),
  cost: money("0"),
});

// The synthetic reference project from plan §2.3 (DKK excluding VAT). Not client data.
export const REFERENCE_PROJECT: ProjectRecord = {
  ref: { id: "reference", number: "REF-001", name: "Reference project (synthetic)", currency: "DKK" },
  inputs: {
    sold: { revenue: money("5000000"), cost: money("3750000") },
    changeOrders: [tillaeg("T1", "approved", "500000"), tillaeg("T2", "submitted", "200000")],
    assumptions: [],
    booked: known(money("2100000")),
    netInvoiced: known(money("2000000")),
    incurredUnbooked: known(money("100000")),
    openCommitments: known(money("1300000")),
    uncommittedRemaining: known(money("800000")),
  },
  accountingRetrievedAt: "2026-11-26T09:00:00.000Z",
};

// The same project while its accounting source can't be reached.
export const REFERENCE_PROJECT_OFFLINE: ProjectRecord = {
  ref: { id: "reference-offline", number: "REF-002", name: "Reference project, source offline (synthetic)", currency: "DKK" },
  inputs: { ...REFERENCE_PROJECT.inputs, booked: unknown("source-unavailable"), netInvoiced: unknown("source-unavailable") },
  accountingRetrievedAt: null,
};
