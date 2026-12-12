import postgres, { type Sql } from "postgres";
import { migrate } from "./migrate.ts";
import { CONTROL_MIGRATIONS } from "./migrations/control.ts";
import { TENANT_MIGRATIONS } from "./migrations/tenant.ts";

// One PostgreSQL cluster holding the control-plane database and one database per organization
// (plan §5.4). A tenant database is reached only through tenant(organizationId), which looks the name
// up in the registry: a database name never comes from a request.

export interface ClusterOptions {
  // Connection URL for a role that may create databases. The database part of the URL is ignored.
  readonly url: string;
  readonly controlDatabase: string;
  readonly maxConnectionsPerTenant?: number;
}

export class UnknownTenantError extends Error {
  constructor(organizationId: string) {
    super(`No ready database for organization ${JSON.stringify(organizationId.slice(0, 40))}`);
    this.name = "UnknownTenantError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CONTROL_DATABASE = /^[a-z][a-z0-9_]{0,62}$/;

export function tenantDatabaseName(organizationId: string): string {
  if (!UUID.test(organizationId)) throw new UnknownTenantError(organizationId);
  return `omnie_t_${organizationId.replaceAll("-", "")}`;
}

function connect(url: string, database: string, max: number): Sql {
  return postgres(url, {
    database,
    max,
    idle_timeout: 30,
    connect_timeout: 10,
    onnotice: () => {},
    connection: { application_name: "omnie-project" },
  });
}

export interface Provisioned {
  readonly organizationId: string;
  readonly databaseName: string;
}

export class Cluster {
  readonly control: Sql;
  readonly #url: string;
  readonly #admin: Sql;
  readonly #maxPerTenant: number;
  readonly #tenants = new Map<string, Sql>();

  constructor(options: ClusterOptions) {
    if (!CONTROL_DATABASE.test(options.controlDatabase)) throw new Error("invalid control database name");
    this.#url = options.url;
    this.#maxPerTenant = options.maxConnectionsPerTenant ?? 5;
    this.control = connect(options.url, options.controlDatabase, 5);
    this.#admin = connect(options.url, "postgres", 1);
  }

  migrateControl(): Promise<readonly string[]> {
    return migrate(this.control, CONTROL_MIGRATIONS);
  }

  // Registers the organization, then creates and migrates its database. The registry row stays
  // "provisioning" until the database is ready, so a half-made tenant is never served; if a step fails,
  // resumeProvisioning() finishes it.
  async provision(input: { readonly slug: string; readonly name: string }): Promise<Provisioned> {
    const id = await this.control.begin(async (tx) => {
      const [org] = await tx<{ id: string }[]>`insert into organization (slug, name) values (${input.slug}, ${input.name}) returning id`;
      if (!org) throw new Error("organization insert returned nothing");
      await tx`insert into tenant_database (organization_id, database_name) values (${org.id}, ${tenantDatabaseName(org.id)})`;
      return org.id;
    });
    return this.resumeProvisioning(id);
  }

  // Finishes provisioning an organization whose database isn't ready: creates the database if it's
  // missing, migrates it and marks it ready. Safe to repeat; a ready organization is left as it is.
  async resumeProvisioning(organizationId: string): Promise<Provisioned> {
    const databaseName = tenantDatabaseName(organizationId);
    const [row] = await this.control<{ database_name: string; status: string }[]>`
      select database_name, status from tenant_database where organization_id = ${organizationId}`;
    if (!row || row.database_name !== databaseName) throw new UnknownTenantError(organizationId);
    if (row.status === "ready") return { organizationId, databaseName };

    const [exists] = await this.#admin<{ found: boolean }[]>`select true as found from pg_database where datname = ${databaseName}`;
    if (!exists) {
      // CREATE DATABASE takes no parameters; the name is derived from a UUID and checked above.
      await this.#admin.unsafe(`create database ${databaseName}`);
    }
    // Only roles granted access later may connect; a new database is otherwise open to PUBLIC.
    await this.#admin.unsafe(`revoke all on database ${databaseName} from public`);
    const applied = await migrate(this.#pool(databaseName), TENANT_MIGRATIONS);
    const schemaVersion = applied.at(-1) ?? TENANT_MIGRATIONS.at(-1)?.id ?? null;
    await this.control`
      update tenant_database set status = 'ready', schema_version = ${schemaVersion}, ready_at = now()
      where organization_id = ${organizationId}`;
    return { organizationId, databaseName };
  }

  // The only way to reach an organization's data. Unknown, suspended or unfinished tenants are refused,
  // and so is a registry row whose database name doesn't match its organization.
  async tenant(organizationId: string): Promise<Sql> {
    if (!UUID.test(organizationId)) throw new UnknownTenantError(organizationId);
    const [row] = await this.control<{ database_name: string; status: string }[]>`
      select t.database_name, t.status
      from tenant_database t join organization o on o.id = t.organization_id
      where t.organization_id = ${organizationId} and o.status = 'active'`;
    if (row?.status !== "ready" || row.database_name !== tenantDatabaseName(organizationId)) throw new UnknownTenantError(organizationId);
    return this.#pool(row.database_name);
  }

  // Brings every ready tenant database up to the code's schema.
  async migrateTenants(): Promise<ReadonlyMap<string, readonly string[]>> {
    const rows = await this.control<{ organization_id: string; database_name: string }[]>`
      select organization_id, database_name from tenant_database where status = 'ready' order by created_at`;
    const result = new Map<string, readonly string[]>();
    for (const row of rows) {
      if (row.database_name !== tenantDatabaseName(row.organization_id)) throw new UnknownTenantError(row.organization_id);
      const applied = await migrate(this.#pool(row.database_name), TENANT_MIGRATIONS);
      if (applied.length > 0) {
        await this
          .control`update tenant_database set schema_version = ${applied.at(-1) ?? null} where organization_id = ${row.organization_id}`;
      }
      result.set(row.organization_id, applied);
    }
    return result;
  }

  async close(): Promise<void> {
    const pools = [this.control, this.#admin, ...this.#tenants.values()];
    this.#tenants.clear();
    await Promise.all(pools.map((p) => p.end({ timeout: 5 })));
  }

  #pool(databaseName: string): Sql {
    let pool = this.#tenants.get(databaseName);
    if (!pool) {
      pool = connect(this.#url, databaseName, this.#maxPerTenant);
      this.#tenants.set(databaseName, pool);
    }
    return pool;
  }
}
