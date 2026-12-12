import type { SourceLink } from "@omnie/domain";
import type { Sql } from "postgres";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Which source project each Omnie project reads from. ConnectAccountingSource asks this before every read.
export class PostgresSourceLinks {
  readonly #sql: Sql;

  constructor(tenant: Sql) {
    this.#sql = tenant;
  }

  async get(projectId: string): Promise<SourceLink | null> {
    if (!UUID.test(projectId)) return null;
    const [row] = await this.#sql<SourceLink[]>`
      select connection_id as "connectionId", source_project_id as "sourceProjectId" from source_link where project_id = ${projectId}`;
    return row ?? null;
  }
}
