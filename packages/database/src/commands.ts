import {
  type BudgetKind,
  CHANGE_ORDER_DECISIONS,
  canTransition,
  IncompleteForecastError,
  InvalidInputError,
  NotFoundError,
  RationaleRequiredError,
  TransitionError,
  VersionConflictError,
} from "@omnie/domain";
import {
  amountString,
  assertCompatible,
  type ChangeOrderKind,
  type ChangeOrderStatus,
  type Currency,
  type Money,
  parseDecimal,
  type VatBasis,
} from "@omnie/finance";
import type { Sql, TransactionSql } from "postgres";
import { StorageError } from "./errors.ts";

// Writes to one organization's database. Each command runs in one transaction that names its actor,
// checks the row version it was given (FIN-013), and leaves approved and decided records alone. The
// database does the rest underneath (migrations/tenant.ts): it writes the audit event for every change,
// stamps approvals and decisions with the actor and its own clock (FIN-002), and refuses anything the
// rules don't allow (FIN-001).

export interface Actor {
  readonly id: string;
  readonly requestId?: string;
}

export interface VersionRef {
  readonly id: string;
  readonly version: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_TEXT = 2000;
const SOURCE_ID = /^[A-Za-z0-9_-]{1,64}$/;

type Tx = TransactionSql;
type Approvable = "budget_version" | "forecast_version";

function requireId(entity: string, id: string): void {
  if (!UUID.test(id)) throw new NotFoundError(entity, id);
}

function requireRationale(action: string, rationale: string | undefined): string {
  const r = rationale?.trim();
  if (!r) throw new RationaleRequiredError(action);
  if (r.length > MAX_TEXT) throw new InvalidInputError("rationale", `at most ${MAX_TEXT} characters`);
  return r;
}

function optionalText(field: string, value: string | undefined): string | null {
  if (value === undefined) return null;
  if (value.length > MAX_TEXT) throw new InvalidInputError(field, `at most ${MAX_TEXT} characters`);
  return value;
}

// The amount as stored: re-checked against the engine's limits (18 integer, 12 fraction digits), so a
// value computed with more precision is refused instead of being rounded by PostgreSQL.
function storable(m: Money): string {
  const text = amountString(m);
  parseDecimal(text);
  return text;
}

const storableOrNull = (m: Money | null): string | null => (m === null ? null : storable(m));

// Every amount must be in the project's currency and on one VAT basis (FIN-006).
function commonVat(currency: Currency, amounts: readonly (Money | null)[]): VatBasis {
  const present = amounts.filter((m): m is Money => m !== null);
  const first = present[0];
  if (!first) return "excl";
  for (const m of present) assertCompatible({ currency, vat: first.vat }, m);
  return first.vat;
}

// Locks the project row, so version numbers are handed out one at a time, and returns its currency.
async function lockProject(tx: Tx, projectId: string): Promise<Currency> {
  requireId("project", projectId);
  const [row] = await tx<{ currency: Currency }[]>`select currency from project where id = ${projectId} for update`;
  if (!row) throw new NotFoundError("project", projectId);
  return row.currency;
}

// A database error carries the failing row in its detail. Only its code and constraint go further.
function isPostgresError(err: unknown): err is { code: string; constraint_name?: string } {
  return typeof err === "object" && err !== null && (err as { name?: string }).name === "PostgresError";
}

export class ProjectCommands {
  readonly #sql: Sql;

  constructor(tenant: Sql) {
    this.#sql = tenant;
  }

  createProject(actor: Actor, input: { number: string; name: string; currency?: Currency }): Promise<VersionRef> {
    return this.#write(actor, async (tx) => {
      const [row] = await tx<VersionRef[]>`
        insert into project (number, name, currency, created_by)
        values (${input.number}, ${input.name}, ${input.currency ?? "DKK"}, ${actor.id})
        returning id, version`;
      if (!row) throw new Error("project insert returned nothing");
      return row;
    });
  }

  addBudgetVersion(
    actor: Actor,
    projectId: string,
    input: { kind: BudgetKind; revenue: Money; cost: Money; note?: string },
  ): Promise<VersionRef> {
    const note = optionalText("note", input.note);
    return this.#write(actor, async (tx) => {
      const currency = await lockProject(tx, projectId);
      const vat = commonVat(currency, [input.revenue, input.cost]);
      const [row] = await tx<VersionRef[]>`
        insert into budget_version (project_id, seq, kind, revenue, cost, vat, note, created_by)
        values (
          ${projectId},
          (select coalesce(max(seq), 0) + 1 from budget_version where project_id = ${projectId}),
          ${input.kind}, ${storable(input.revenue)}, ${storable(input.cost)}, ${vat}, ${note}, ${actor.id}
        )
        returning id, version`;
      if (!row) throw new Error("budget version insert returned nothing");
      return row;
    });
  }

  approveBudgetVersion(actor: Actor, id: string, input: { expectedVersion: number; rationale: string }): Promise<VersionRef> {
    return this.#approve(actor, "budget_version", id, input);
  }

  addChangeOrder(
    actor: Actor,
    projectId: string,
    input: { number: string; kind: ChangeOrderKind; description: string; revenue: Money; cost: Money },
  ): Promise<VersionRef> {
    return this.#write(actor, async (tx) => {
      const currency = await lockProject(tx, projectId);
      const vat = commonVat(currency, [input.revenue, input.cost]);
      const [row] = await tx<VersionRef[]>`
        insert into change_order (project_id, number, kind, description, revenue, cost, vat, created_by)
        values (${projectId}, ${input.number}, ${input.kind}, ${input.description},
                ${storable(input.revenue)}, ${storable(input.cost)}, ${vat}, ${actor.id})
        returning id, version`;
      if (!row) throw new Error("change order insert returned nothing");
      return row;
    });
  }

  // Moves a change order along its lifecycle. Approving or rejecting records who, when and why.
  async moveChangeOrder(
    actor: Actor,
    id: string,
    input: { to: ChangeOrderStatus; expectedVersion: number; rationale?: string },
  ): Promise<VersionRef> {
    requireId("change_order", id);
    const decision = CHANGE_ORDER_DECISIONS.includes(input.to);
    const rationale = decision ? requireRationale(`Changing a change order to ${input.to}`, input.rationale) : null;
    return this.#write(actor, async (tx) => {
      const [current] = await tx<{ status: ChangeOrderStatus; version: number }[]>`
        select status, version from change_order where id = ${id} for update`;
      if (!current) throw new NotFoundError("change_order", id);
      if (current.version !== input.expectedVersion) throw new VersionConflictError("change_order", id);
      if (!canTransition(current.status, input.to)) throw new TransitionError("change_order", current.status, input.to);
      const [row] = await tx<VersionRef[]>`
        update change_order set status = ${input.to}, decision_rationale = ${rationale}, version = version + 1
        where id = ${id}
        returning id, version`;
      if (!row) throw new NotFoundError("change_order", id);
      return row;
    });
  }

  // A forecast version. An input left out is stored as "not entered yet", never as zero (FIN-011).
  addForecastVersion(
    actor: Actor,
    projectId: string,
    input: { incurredUnbooked: Money | null; openCommitments: Money | null; uncommittedRemaining: Money | null; note?: string },
  ): Promise<VersionRef> {
    const note = optionalText("note", input.note);
    return this.#write(actor, async (tx) => {
      const currency = await lockProject(tx, projectId);
      const vat = commonVat(currency, [input.incurredUnbooked, input.openCommitments, input.uncommittedRemaining]);
      const [row] = await tx<VersionRef[]>`
        insert into forecast_version (project_id, seq, incurred_unbooked, open_commitments, uncommitted_remaining, vat, note, created_by)
        values (
          ${projectId},
          (select coalesce(max(seq), 0) + 1 from forecast_version where project_id = ${projectId}),
          ${storableOrNull(input.incurredUnbooked)}, ${storableOrNull(input.openCommitments)}, ${storableOrNull(input.uncommittedRemaining)},
          ${vat}, ${note}, ${actor.id}
        )
        returning id, version`;
      if (!row) throw new Error("forecast version insert returned nothing");
      return row;
    });
  }

  approveForecastVersion(actor: Actor, id: string, input: { expectedVersion: number; rationale: string }): Promise<VersionRef> {
    return this.#approve(actor, "forecast_version", id, input);
  }

  // Links an Omnie project to the source project it reads its figures from (only identifiers; ADR-0002).
  // Changing an existing link needs its current version, like any other update. A source project can
  // belong to one Omnie project only, so its actuals are never counted twice.
  async linkSource(
    actor: Actor,
    projectId: string,
    input: { connectionId: string; sourceProjectId: string; expectedVersion?: number },
  ): Promise<VersionRef> {
    if (!SOURCE_ID.test(input.connectionId)) throw new InvalidInputError("connectionId", "1 to 64 letters, digits, - or _");
    if (!SOURCE_ID.test(input.sourceProjectId)) throw new InvalidInputError("sourceProjectId", "1 to 64 letters, digits, - or _");
    try {
      return await this.#write(actor, async (tx) => {
        await lockProject(tx, projectId);
        const [current] = await tx<{ version: number }[]>`select version from source_link where project_id = ${projectId} for update`;
        if (!current) {
          if (input.expectedVersion !== undefined) throw new VersionConflictError("source_link", projectId);
          const [row] = await tx<{ version: number }[]>`
            insert into source_link (project_id, connection_id, source_project_id, created_by)
            values (${projectId}, ${input.connectionId}, ${input.sourceProjectId}, ${actor.id})
            returning version`;
          return { id: projectId, version: row?.version ?? 1 };
        }
        if (current.version !== input.expectedVersion) throw new VersionConflictError("source_link", projectId);
        const [row] = await tx<{ version: number }[]>`
          update source_link set connection_id = ${input.connectionId}, source_project_id = ${input.sourceProjectId}, version = version + 1
          where project_id = ${projectId}
          returning version`;
        if (!row) throw new NotFoundError("source_link", projectId);
        return { id: projectId, version: row.version };
      });
    } catch (err) {
      if (err instanceof StorageError && err.code === "23505") {
        throw new InvalidInputError("sourceProjectId", "already linked to another project");
      }
      throw err;
    }
  }

  async #approve(actor: Actor, table: Approvable, id: string, input: { expectedVersion: number; rationale: string }): Promise<VersionRef> {
    requireId(table, id);
    const rationale = requireRationale(`Approving a ${table.replace("_", " ")}`, input.rationale);
    return this.#write(actor, async (tx) => {
      const [current] = await tx<{ status: string; version: number; complete: boolean }[]>`
        select status, version,
          ${table === "forecast_version" ? tx`(incurred_unbooked is not null and open_commitments is not null and uncommitted_remaining is not null)` : tx`true`} as complete
        from ${tx(table)} where id = ${id} for update`;
      if (!current) throw new NotFoundError(table, id);
      if (current.version !== input.expectedVersion) throw new VersionConflictError(table, id);
      if (current.status !== "draft") throw new TransitionError(table, current.status, "approved");
      if (!current.complete) throw new IncompleteForecastError(id);
      const [row] = await tx<VersionRef[]>`
        update ${tx(table)} set status = 'approved', approval_rationale = ${rationale}, version = version + 1
        where id = ${id}
        returning id, version`;
      if (!row) throw new NotFoundError(table, id);
      return row;
    });
  }

  // One transaction that names its actor and request for the database's audit trigger. Database errors
  // leave without their row details.
  async #write<T>(actor: Actor, work: (tx: Tx) => Promise<T>): Promise<T> {
    if (!actor.id || actor.id.length > 200) throw new InvalidInputError("actor", "1 to 200 characters");
    try {
      return (await this.#sql.begin(async (tx) => {
        await tx`select set_config('omnie.actor', ${actor.id}, true), set_config('omnie.request_id', ${actor.requestId ?? ""}, true)`;
        return work(tx);
      })) as T;
    } catch (err) {
      if (isPostgresError(err)) throw new StorageError(err.code, err.constraint_name);
      throw err;
    }
  }
}
