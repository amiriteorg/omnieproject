import { type Currency, type Figure, type Money, type ProjectInputs, unknown } from "@omnie/finance";

// The seams between Omnie Project's parts: the API reads projects through ProjectRepository, and source
// figures arrive through AccountingSource, which Omnie Connect implements (ADR-0001, ADR-0002).

export interface ProjectRef {
  readonly id: string;
  readonly number: string;
  readonly name: string;
  // Every amount of the project is in this currency; source figures in another are refused.
  readonly currency: Currency;
}

export interface ProjectRecord {
  readonly ref: ProjectRef;
  readonly inputs: ProjectInputs;
  // When the accounting figures were read from the source, or null if they couldn't be (ADR-0002).
  readonly accountingRetrievedAt: string | null;
}

export interface ProjectRepository {
  list(): Promise<readonly ProjectRef[]>;
  // Null if the project doesn't exist. Throws NoSoldBaselineError if it has no approved sold baseline.
  get(id: string): Promise<ProjectRecord | null>;
}

// One project's figures from the accounting system, read live (ADR-0002). Never stored by Project.
export interface AccountingFigures {
  readonly booked: Figure<Money>;
  readonly netInvoiced: Figure<Money>;
  readonly retrievedAt: string | null;
}

// Which source project, in which Connect connection, an Omnie project reads its figures from.
export interface SourceLink {
  readonly connectionId: string;
  readonly sourceProjectId: string;
}

export interface AccountingSource {
  forProject(project: ProjectRef): Promise<AccountingFigures>;
}

// Until the Connect client exists (CONTRACT-002) there is no source, and every source figure says so.
export const NO_ACCOUNTING_SOURCE: AccountingSource = {
  async forProject() {
    return { booked: unknown("source-unavailable"), netInvoiced: unknown("source-unavailable"), retrievedAt: null };
  },
};
