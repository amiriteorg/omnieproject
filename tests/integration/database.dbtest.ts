import { randomUUID } from "node:crypto";
import { createApp } from "@omnie/api";
import { ALL_TIME_FROM, ConnectAccountingSource, ConnectClient, type FetchLike } from "@omnie/connect-client";
import { ApiErrorJson, FinancialSummaryJson } from "@omnie/contracts";
import {
  Cluster,
  MigrationError,
  migrate,
  PostgresProjects,
  PostgresSourceLinks,
  ProjectCommands,
  type Provisioned,
  StorageError,
  TENANT_MIGRATIONS,
  tenantDatabaseName,
  UnknownTenantError,
} from "@omnie/database";
import {
  type AccountingSource,
  CHANGE_ORDER_STATUSES,
  canTransition,
  IncompleteForecastError,
  InvalidInputError,
  NO_ACCOUNTING_SOURCE,
  NoSoldBaselineError,
  RationaleRequiredError,
  TransitionError,
  VersionConflictError,
} from "@omnie/domain";
import { amountString, type ChangeOrderStatus, IncompatibleMoneyError, known, money, parseDecimal, projectSummary } from "@omnie/finance";
import postgres, { type Sql, type TransactionSql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs against a real PostgreSQL (ADR-0005). Every run creates its own control database and tenant
// databases with random names and drops them afterwards.
const URL = process.env.OMNIE_TEST_DATABASE_URL;
if (!URL) throw new Error("OMNIE_TEST_DATABASE_URL is not set. Start a database with `bun run db:start`.");

const RUN = randomUUID().replaceAll("-", "").slice(0, 12);
const CONTROL_DB = `omnie_test_${RUN}`;
const admin = postgres(URL, { database: "postgres", max: 1, onnotice: () => {} });
const scratchDatabases: string[] = [];
let cluster: Cluster;
let tenantA: Provisioned;
let tenantB: Provisioned;
let a: Sql;
let b: Sql;

const actor = { id: "test-user", requestId: "req-test-0001" };
const RETRIEVED = "2026-11-26T09:00:00.000Z";
const fixtureSource: AccountingSource = {
  async forProject() {
    return { booked: known(money("2100000")), netInvoiced: known(money("2000000")), retrievedAt: RETRIEVED };
  },
};

async function sqlState(work: Promise<unknown>): Promise<string | undefined> {
  try {
    await work;
    return undefined;
  } catch (err) {
    return (err as { code?: string }).code ?? "no-code";
  }
}

// Raw SQL as a named actor: the database refuses writes that don't name one (OMN06).
function asTester<T>(sql: Sql, work: (tx: TransactionSql) => Promise<T>, actorId = "raw-sql-tester"): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`select set_config('omnie.actor', ${actorId}, true)`;
    return work(tx);
  }) as Promise<T>;
}

const uniqueNumber = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;

// The synthetic reference project from plan §2.3, entered through the commands.
async function referenceProject(sql: Sql): Promise<string> {
  const cmd = new ProjectCommands(sql);
  const project = await cmd.createProject(actor, { number: uniqueNumber("REF"), name: "Reference project (synthetic)" });
  const sold = await cmd.addBudgetVersion(actor, project.id, { kind: "sold", revenue: money("5000000"), cost: money("3750000") });
  await cmd.approveBudgetVersion(actor, sold.id, { expectedVersion: sold.version, rationale: "Contract signed" });
  const t1 = await cmd.addChangeOrder(actor, project.id, {
    number: "T1",
    kind: "tillaeg",
    description: "Two more balconies",
    revenue: money("500000"),
    cost: money("0"),
  });
  const t1s = await cmd.moveChangeOrder(actor, t1.id, { to: "submitted", expectedVersion: t1.version });
  await cmd.moveChangeOrder(actor, t1.id, { to: "approved", expectedVersion: t1s.version, rationale: "Signed by the customer" });
  const t2 = await cmd.addChangeOrder(actor, project.id, {
    number: "T2",
    kind: "aftaleseddel",
    description: "Glass upgrade",
    revenue: money("200000"),
    cost: money("0"),
  });
  await cmd.moveChangeOrder(actor, t2.id, { to: "submitted", expectedVersion: t2.version });
  const fc = await cmd.addForecastVersion(actor, project.id, {
    incurredUnbooked: money("100000"),
    openCommitments: money("1300000"),
    uncommittedRemaining: money("800000"),
  });
  await cmd.approveForecastVersion(actor, fc.id, { expectedVersion: fc.version, rationale: "October forecast" });
  return project.id;
}

async function projectWithApprovedSold(sql: Sql): Promise<{ projectId: string; soldId: string }> {
  const cmd = new ProjectCommands(sql);
  const project = await cmd.createProject(actor, { number: uniqueNumber("P"), name: "Test project" });
  const sold = await cmd.addBudgetVersion(actor, project.id, { kind: "sold", revenue: money("1000"), cost: money("800") });
  await cmd.approveBudgetVersion(actor, sold.id, { expectedVersion: sold.version, rationale: "Signed" });
  return { projectId: project.id, soldId: sold.id };
}

beforeAll(async () => {
  await admin.unsafe(`create database ${CONTROL_DB}`);
  cluster = new Cluster({ url: URL, controlDatabase: CONTROL_DB });
  await cluster.migrateControl();
  tenantA = await cluster.provision({ slug: `a-${RUN}`, name: "Tenant A (test)" });
  tenantB = await cluster.provision({ slug: `b-${RUN}`, name: "Tenant B (test)" });
  a = await cluster.tenant(tenantA.organizationId);
  b = await cluster.tenant(tenantB.organizationId);
});

afterAll(async () => {
  await cluster?.close();
  for (const db of [tenantA?.databaseName, tenantB?.databaseName, ...scratchDatabases]) {
    if (db) await admin.unsafe(`drop database if exists ${db} with (force)`);
  }
  await admin.unsafe(`drop database if exists ${CONTROL_DB} with (force)`);
  await admin.end();
});

describe("migrations", () => {
  async function scratch(): Promise<Sql> {
    const name = `omnie_test_${RUN}_m${scratchDatabases.length}`;
    scratchDatabases.push(name);
    await admin.unsafe(`create database ${name}`);
    return postgres(URL as string, { database: name, max: 1, onnotice: () => {} });
  }

  it("applies each migration once, refuses a changed or unknown one, and checks the order", async () => {
    const sql = await scratch();
    try {
      expect(await migrate(sql, TENANT_MIGRATIONS)).toEqual(TENANT_MIGRATIONS.map((m) => m.id));
      expect(await migrate(sql, TENANT_MIGRATIONS)).toEqual([]);
      const first = TENANT_MIGRATIONS[0];
      if (!first) throw new Error("no tenant migrations");
      await expect(migrate(sql, [{ id: first.id, sql: `${first.sql}\n-- edited` }])).rejects.toThrow(MigrationError);
      await expect(migrate(sql, [])).rejects.toThrow(MigrationError);
      await expect(
        migrate(sql, [
          { id: "0002_b", sql: "select 1" },
          { id: "0001_a", sql: "select 1" },
        ]),
      ).rejects.toThrow(MigrationError);
    } finally {
      await sql.end();
    }
  });
});

describe("tenants", () => {
  it("gives each organization its own ready database at the current schema", async () => {
    const rows = await cluster.control<{ database_name: string; status: string; schema_version: string }[]>`
      select database_name, status, schema_version from tenant_database order by created_at`;
    expect(rows.map((r) => r.database_name)).toEqual([tenantA.databaseName, tenantB.databaseName]);
    for (const r of rows) {
      expect(r.status).toBe("ready");
      expect(r.schema_version).toBe(TENANT_MIGRATIONS.at(-1)?.id);
      expect(r.database_name).toMatch(/^omnie_t_[0-9a-f]{32}$/);
    }
  });

  it("keeps each organization's projects in its own database", async () => {
    const id = await referenceProject(a);
    expect((await new PostgresProjects(a, NO_ACCOUNTING_SOURCE).list()).map((p) => p.id)).toContain(id);
    expect((await new PostgresProjects(b, NO_ACCOUNTING_SOURCE).list()).map((p) => p.id)).not.toContain(id);
    expect(await new PostgresProjects(b, NO_ACCOUNTING_SOURCE).get(id)).toBeNull();
  });

  it("refuses malformed, unknown and suspended organizations", async () => {
    await expect(cluster.tenant("omnie_t_x; drop database x")).rejects.toThrow(UnknownTenantError);
    await expect(cluster.tenant(randomUUID())).rejects.toThrow(UnknownTenantError);
    await cluster.control`update organization set status = 'suspended' where id = ${tenantB.organizationId}`;
    await expect(cluster.tenant(tenantB.organizationId)).rejects.toThrow(UnknownTenantError);
    await cluster.control`update organization set status = 'active' where id = ${tenantB.organizationId}`;
    await expect(cluster.tenant(tenantB.organizationId)).resolves.toBeDefined();
  });

  it("migrates every ready tenant, and a second run has nothing to do", async () => {
    const result = await cluster.migrateTenants();
    expect([...result.keys()].sort()).toEqual([tenantA.organizationId, tenantB.organizationId].sort());
    for (const applied of result.values()) expect(applied).toEqual([]);
  });
});

describe("financial summary from stored data", () => {
  it("reproduces the reference fixture (plan §2.3) from the database", async () => {
    const id = await referenceProject(a);
    const record = await new PostgresProjects(a, fixtureSource).get(id);
    if (!record) throw new Error("project not found");
    const s = projectSummary(record.inputs);
    if (!s.forecast.known || !s.variance.known || !s.forecast.value.dg.known) throw new Error("expected a known forecast");
    expect(amountString(s.approved.revenue)).toBe("5500000");
    expect(amountString(s.approved.pendingChangeRevenue)).toBe("200000");
    expect(amountString(s.forecast.value.eac)).toBe("4300000");
    expect(amountString(s.forecast.value.db)).toBe("1200000");
    expect(s.forecast.value.dg.value.toFixed(10)).toBe("21.8181818182");
    expect(amountString(s.variance.value.db)).toBe("-50000");
  });

  it("serves it through the API with the source's retrieval time", async () => {
    const id = await referenceProject(a);
    const app = createApp({ projects: new PostgresProjects(a, fixtureSource) });
    const res = await app.request(`/v1/projects/${id}/financial-summary`);
    expect(res.status).toBe(200);
    const s = FinancialSummaryJson.parse(await res.json());
    expect(s.forecast.known && s.forecast.value.eac.amount).toBe("4300000");
    expect(s.sources.accounting).toEqual({ status: "available", retrievedAt: RETRIEVED });
    expect((await app.request("/v1/projects")).status).toBe(200);
    expect((await app.request("/v1/projects/not-a-uuid/financial-summary")).status).toBe(404);
  });

  it("refuses a summary while the sold baseline isn't approved (409 in the API)", async () => {
    const cmd = new ProjectCommands(a);
    const project = await cmd.createProject(actor, { number: uniqueNumber("D"), name: "Draft only" });
    await cmd.addBudgetVersion(actor, project.id, { kind: "sold", revenue: money("1000"), cost: money("900") });
    await expect(new PostgresProjects(a, NO_ACCOUNTING_SOURCE).get(project.id)).rejects.toThrow(NoSoldBaselineError);
    const res = await createApp({ projects: new PostgresProjects(a, NO_ACCOUNTING_SOURCE) }).request(
      `/v1/projects/${project.id}/financial-summary`,
    );
    expect(res.status).toBe(409);
    expect(ApiErrorJson.parse(await res.json()).error.code).toBe("noSoldBaseline");
  });

  it("treats a missing or only drafted forecast as not entered yet", async () => {
    const { projectId } = await projectWithApprovedSold(a);
    const repo = new PostgresProjects(a, fixtureSource);
    const before = await repo.get(projectId);
    expect(before?.inputs.openCommitments).toEqual({ known: false, reason: "not-provided" });
    await new ProjectCommands(a).addForecastVersion(actor, projectId, {
      incurredUnbooked: money("1"),
      openCommitments: null,
      uncommittedRemaining: money("2"),
    });
    const after = await repo.get(projectId);
    expect(after?.inputs.incurredUnbooked).toEqual({ known: false, reason: "not-provided" });
    if (!after) throw new Error("project not found");
    expect(projectSummary(after.inputs).forecast).toEqual({ known: false, reason: "not-provided" });
  });

  it("stores amounts at the engine's limits exactly", async () => {
    const cmd = new ProjectCommands(a);
    const project = await cmd.createProject(actor, { number: uniqueNumber("BIG"), name: "Limits" });
    const sold = await cmd.addBudgetVersion(actor, project.id, {
      kind: "sold",
      revenue: money("999999999999999999.999999999999"),
      cost: money("-0.000000000001"),
    });
    await cmd.approveBudgetVersion(actor, sold.id, { expectedVersion: sold.version, rationale: "Limits" });
    const record = await new PostgresProjects(a, NO_ACCOUNTING_SOURCE).get(project.id);
    expect(record && amountString(record.inputs.sold.revenue)).toBe("999999999999999999.999999999999");
    expect(record && amountString(record.inputs.sold.cost)).toBe("-0.000000000001");
  });
});

describe("the database refuses to rewrite history (FIN-001)", () => {
  it("keeps approved budget versions unchanged, undeleted and untruncated", async () => {
    const { soldId } = await projectWithApprovedSold(a);
    expect(await sqlState(a`update budget_version set revenue = 1, version = version + 1 where id = ${soldId}`)).toBe("OMN01");
    expect(await sqlState(a`delete from budget_version where id = ${soldId}`)).toBe("OMN01");
    expect(await sqlState(a`truncate budget_version cascade`)).toBe("OMN05");
  });

  it("requires every update to raise the version by one", async () => {
    const cmd = new ProjectCommands(a);
    const project = await cmd.createProject(actor, { number: uniqueNumber("V"), name: "Versions" });
    const draft = await cmd.addBudgetVersion(actor, project.id, { kind: "original", revenue: money("10"), cost: money("5") });
    expect(await sqlState(a`update budget_version set revenue = 11 where id = ${draft.id}`)).toBe("OMN03");
    expect(
      await sqlState(asTester(a, (tx) => tx`update budget_version set revenue = 11, version = version + 1 where id = ${draft.id}`)),
    ).toBeUndefined();
  });

  it("keeps approved forecasts unchanged, and approval can't change the figures", async () => {
    const { projectId } = await projectWithApprovedSold(a);
    const cmd = new ProjectCommands(a);
    const fc = await cmd.addForecastVersion(actor, projectId, {
      incurredUnbooked: money("1"),
      openCommitments: money("2"),
      uncommittedRemaining: money("3"),
    });
    expect(
      await sqlState(a`
        update forecast_version set status = 'approved', approved_by = 'x', approved_at = now(), approval_rationale = 'r',
          open_commitments = 99, version = version + 1
        where id = ${fc.id}`),
    ).toBe("OMN01");
    await cmd.approveForecastVersion(actor, fc.id, { expectedVersion: fc.version, rationale: "ok" });
    expect(await sqlState(a`update forecast_version set note = 'x', version = version + 1 where id = ${fc.id}`)).toBe("OMN01");
  });

  it("allows exactly the change-order transitions the domain allows", async () => {
    const { projectId } = await projectWithApprovedSold(a);
    const cmd = new ProjectCommands(a);
    const pathTo: Record<ChangeOrderStatus, ChangeOrderStatus[]> = {
      draft: [],
      submitted: ["submitted"],
      disputed: ["submitted", "disputed"],
      approved: ["submitted", "approved"],
      rejected: ["submitted", "rejected"],
      withdrawn: ["withdrawn"],
    };
    const move = (id: string, to: ChangeOrderStatus) =>
      asTester(
        a,
        (tx) => tx`
      update change_order set
        status = ${to},
        version = version + 1,
        decided_by = case when ${to} in ('approved', 'rejected') then 'tester' else null end,
        decided_at = case when ${to} in ('approved', 'rejected') then now() else null end,
        decision_rationale = case when ${to} in ('approved', 'rejected') then 'test' else null end
      where id = ${id}`,
      );
    for (const from of CHANGE_ORDER_STATUSES) {
      for (const to of CHANGE_ORDER_STATUSES) {
        if (from === to) continue;
        const co = await cmd.addChangeOrder(actor, projectId, {
          number: uniqueNumber("CO"),
          kind: "tilvalg",
          description: `${from} to ${to}`,
          revenue: money("1"),
          cost: money("1"),
        });
        for (const step of pathTo[from]) await move(co.id, step);
        const state = await sqlState(move(co.id, to));
        expect({ from, to, allowed: state === undefined }).toEqual({ from, to, allowed: canTransition(from, to) });
      }
    }
  });

  it("keeps the figures of a submitted change order fixed", async () => {
    const { projectId } = await projectWithApprovedSold(a);
    const cmd = new ProjectCommands(a);
    const co = await cmd.addChangeOrder(actor, projectId, {
      number: "F1",
      kind: "tillaeg",
      description: "x",
      revenue: money("5"),
      cost: money("1"),
    });
    await cmd.moveChangeOrder(actor, co.id, { to: "submitted", expectedVersion: co.version });
    expect(await sqlState(a`update change_order set revenue = 50, version = version + 1 where id = ${co.id}`)).toBe("OMN01");
  });
});

describe("commands", () => {
  it("need a rationale for decisions and record who decided, when and why (FIN-002)", async () => {
    const { projectId } = await projectWithApprovedSold(a);
    const cmd = new ProjectCommands(a);
    const co = await cmd.addChangeOrder(actor, projectId, {
      number: "R1",
      kind: "tillaeg",
      description: "x",
      revenue: money("5"),
      cost: money("1"),
    });
    const submitted = await cmd.moveChangeOrder(actor, co.id, { to: "submitted", expectedVersion: co.version });
    await expect(
      cmd.moveChangeOrder(actor, co.id, { to: "approved", expectedVersion: submitted.version, rationale: "  " }),
    ).rejects.toThrow(RationaleRequiredError);
    await cmd.moveChangeOrder(actor, co.id, { to: "rejected", expectedVersion: submitted.version, rationale: "Not agreed" });
    const [row] = await a<{ decided_by: string; decision_rationale: string; decided_at: Date }[]>`
      select decided_by, decision_rationale, decided_at from change_order where id = ${co.id}`;
    expect(row?.decided_by).toBe(actor.id);
    expect(row?.decision_rationale).toBe("Not agreed");
    expect(row?.decided_at).toBeInstanceOf(Date);
  });

  it("reject stale versions and transitions the lifecycle doesn't allow (FIN-013)", async () => {
    const cmd = new ProjectCommands(a);
    const project = await cmd.createProject(actor, { number: uniqueNumber("C"), name: "Conflicts" });
    const draft = await cmd.addBudgetVersion(actor, project.id, { kind: "sold", revenue: money("10"), cost: money("5") });
    await expect(cmd.approveBudgetVersion(actor, draft.id, { expectedVersion: draft.version + 1, rationale: "x" })).rejects.toThrow(
      VersionConflictError,
    );
    const approved = await cmd.approveBudgetVersion(actor, draft.id, { expectedVersion: draft.version, rationale: "x" });
    await expect(cmd.approveBudgetVersion(actor, draft.id, { expectedVersion: approved.version, rationale: "again" })).rejects.toThrow(
      TransitionError,
    );
    const co = await cmd.addChangeOrder(actor, project.id, {
      number: "X1",
      kind: "tillaeg",
      description: "x",
      revenue: money("1"),
      cost: money("1"),
    });
    await expect(cmd.moveChangeOrder(actor, co.id, { to: "approved", expectedVersion: co.version, rationale: "skip" })).rejects.toThrow(
      TransitionError,
    );
  });

  it("let exactly one of two concurrent approvals win", async () => {
    const cmd = new ProjectCommands(a);
    const project = await cmd.createProject(actor, { number: uniqueNumber("RACE"), name: "Race" });
    const draft = await cmd.addBudgetVersion(actor, project.id, { kind: "sold", revenue: money("10"), cost: money("5") });
    const results = await Promise.allSettled([
      cmd.approveBudgetVersion({ id: "first" }, draft.id, { expectedVersion: draft.version, rationale: "one" }),
      cmd.approveBudgetVersion({ id: "second" }, draft.id, { expectedVersion: draft.version, rationale: "two" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected && (rejected as PromiseRejectedResult).reason).toBeInstanceOf(VersionConflictError);
  });

  it("refuse amounts in another currency or on a mixed VAT basis (FIN-006)", async () => {
    const cmd = new ProjectCommands(a);
    const project = await cmd.createProject(actor, { number: uniqueNumber("U"), name: "Units" });
    await expect(
      cmd.addBudgetVersion(actor, project.id, {
        kind: "sold",
        revenue: money("1", { currency: "EUR", vat: "excl" }),
        cost: money("1", { currency: "EUR", vat: "excl" }),
      }),
    ).rejects.toThrow(IncompatibleMoneyError);
    await expect(
      cmd.addBudgetVersion(actor, project.id, { kind: "sold", revenue: money("1"), cost: money("1", { currency: "DKK", vat: "incl" }) }),
    ).rejects.toThrow(IncompatibleMoneyError);
  });

  it("write an append-only audit trail with every change, its actor and its request ID", async () => {
    const id = await referenceProject(b);
    const events = await b<{ action: string; actor: string; request_id: string; occurred_at: Date }[]>`
      select action, actor, request_id, occurred_at from audit_event where project_id = ${id} order by id`;
    expect(events.map((e) => e.action)).toEqual([
      "project.created",
      "budget_version.created",
      "budget_version.approved",
      "change_order.created",
      "change_order.submitted",
      "change_order.approved",
      "change_order.created",
      "change_order.submitted",
      "forecast_version.created",
      "forecast_version.approved",
    ]);
    expect(events.every((e) => e.actor === actor.id && e.request_id === actor.requestId)).toBe(true);
    expect(await sqlState(b`update audit_event set actor = 'someone else'`)).toBe("OMN04");
    expect(await sqlState(b`delete from audit_event`)).toBe("OMN04");
    expect(await sqlState(b`truncate audit_event`)).toBe("OMN04");
  });
});

describe("the database's own guards (review findings)", () => {
  it("fixes a project's currency and version steps, and keeps records on their project", async () => {
    const { projectId } = await projectWithApprovedSold(a);
    expect(
      await sqlState(asTester(a, (tx) => tx`update project set currency = 'EUR', version = version + 1 where id = ${projectId}`)),
    ).toBe("OMN01");
    expect(await sqlState(asTester(a, (tx) => tx`update project set name = 'Renamed' where id = ${projectId}`))).toBe("OMN03");
    expect(
      await sqlState(asTester(a, (tx) => tx`update project set name = 'Renamed', version = version + 1 where id = ${projectId}`)),
    ).toBeUndefined();
    const other = await projectWithApprovedSold(a);
    const draft = await new ProjectCommands(a).addBudgetVersion(actor, projectId, {
      kind: "revision",
      revenue: money("1"),
      cost: money("1"),
    });
    expect(
      await sqlState(
        asTester(a, (tx) => tx`update budget_version set project_id = ${other.projectId}, version = version + 1 where id = ${draft.id}`),
      ),
    ).toBe("OMN01");
  });

  it("makes every new record a draft, and every write name its actor", async () => {
    const { projectId } = await projectWithApprovedSold(a);
    expect(
      await sqlState(
        asTester(
          a,
          (tx) => tx`
        insert into change_order (project_id, number, kind, description, revenue, cost, status, decided_by, decided_at, decision_rationale, created_by)
        values (${projectId}, 'SNEAK', 'tillaeg', 'x', 1000000, 0, 'approved', 'x', now(), 'x', 'x')`,
        ),
      ),
    ).toBe("OMN07");
    expect(
      await sqlState(
        asTester(
          a,
          (tx) => tx`
        insert into budget_version (project_id, seq, kind, revenue, cost, status, approved_by, approved_at, approval_rationale, created_by)
        values (${projectId}, 99, 'revision', 1, 1, 'approved', 'x', now(), 'x', 'x')`,
        ),
      ),
    ).toBe("OMN07");
    expect(await sqlState(a`insert into project (number, name, created_by) values (${uniqueNumber("NOACTOR")}, 'x', 'x')`)).toBe("OMN06");
  });

  it("stamps approvals with the acting user and the database's clock, whatever the SQL says", async () => {
    const cmd = new ProjectCommands(a);
    const project = await cmd.createProject(actor, { number: uniqueNumber("STAMP"), name: "Stamps" });
    const draft = await cmd.addBudgetVersion(actor, project.id, { kind: "sold", revenue: money("10"), cost: money("5") });
    await asTester(
      a,
      (tx) => tx`
        update budget_version set status = 'approved', approved_by = 'someone else', approved_at = '2001-01-01',
          approval_rationale = 'backdated', version = version + 1
        where id = ${draft.id}`,
      "real-approver",
    );
    const [row] = await a<{ approved_by: string; recent: boolean }[]>`
      select approved_by, approved_at > now() - interval '1 minute' as recent from budget_version where id = ${draft.id}`;
    expect(row).toEqual({ approved_by: "real-approver", recent: true });
  });

  it("refuses to approve an incomplete forecast, and long rationales, with domain errors", async () => {
    const { projectId } = await projectWithApprovedSold(a);
    const cmd = new ProjectCommands(a);
    const fc = await cmd.addForecastVersion(actor, projectId, {
      incurredUnbooked: money("1"),
      openCommitments: null,
      uncommittedRemaining: money("2"),
    });
    await expect(cmd.approveForecastVersion(actor, fc.id, { expectedVersion: fc.version, rationale: "month end" })).rejects.toThrow(
      IncompleteForecastError,
    );
    const full = await cmd.addForecastVersion(actor, projectId, {
      incurredUnbooked: money("1"),
      openCommitments: money("1"),
      uncommittedRemaining: money("1"),
    });
    await expect(
      cmd.approveForecastVersion(actor, full.id, { expectedVersion: full.version, rationale: "x".repeat(2001) }),
    ).rejects.toThrow(InvalidInputError);
  });

  it("passes database errors on without the failing row", async () => {
    const cmd = new ProjectCommands(a);
    const number = uniqueNumber("DUP");
    await cmd.createProject(actor, { number, name: "First" });
    const err = await cmd.createProject(actor, { number, name: "Secret name 4711" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StorageError);
    expect((err as StorageError).code).toBe("23505");
    expect(JSON.stringify(err) + String(err)).not.toContain("4711");
  });

  it("refuses NaN and amounts with more precision than can be stored", async () => {
    const { projectId } = await projectWithApprovedSold(a);
    const cmd = new ProjectCommands(a);
    const draft = await cmd.addBudgetVersion(actor, projectId, { kind: "revision", revenue: money("1"), cost: money("1") });
    expect(
      await sqlState(asTester(a, (tx) => tx`update budget_version set revenue = 'NaN', version = version + 1 where id = ${draft.id}`)),
    ).toBe("23514");
    const third = { amount: parseDecimal("1").div(3), currency: "DKK", vat: "excl" } as const;
    await expect(cmd.addBudgetVersion(actor, projectId, { kind: "revision", revenue: third, cost: money("0") })).rejects.toThrow(
      /decimal/i,
    );
  });

  it("refuses a migration missing below an applied one", async () => {
    const name = `omnie_test_${RUN}_order`;
    scratchDatabases.push(name);
    await admin.unsafe(`create database ${name}`);
    const sql = postgres(URL as string, { database: name, max: 1, onnotice: () => {} });
    try {
      await migrate(sql, [
        { id: "0001_a", sql: "select 1" },
        { id: "0003_c", sql: "select 1" },
      ]);
      await expect(
        migrate(sql, [
          { id: "0001_a", sql: "select 1" },
          { id: "0002_b", sql: "select 1" },
          { id: "0003_c", sql: "select 1" },
        ]),
      ).rejects.toThrow(MigrationError);
    } finally {
      await sql.end();
    }
  });

  it("finishes a provisioning that stopped half-way, even if the database already exists", async () => {
    const [org] = await cluster.control<
      { id: string }[]
    >`insert into organization (slug, name) values (${`c-${RUN}`}, 'Tenant C (test)') returning id`;
    if (!org) throw new Error("no organization");
    const databaseName = tenantDatabaseName(org.id);
    scratchDatabases.push(databaseName);
    await cluster.control`insert into tenant_database (organization_id, database_name) values (${org.id}, ${databaseName})`;
    await admin.unsafe(`create database ${databaseName}`);
    await expect(cluster.tenant(org.id)).rejects.toThrow(UnknownTenantError);
    await cluster.resumeProvisioning(org.id);
    const tenant = await cluster.tenant(org.id);
    expect((await new PostgresProjects(tenant, NO_ACCOUNTING_SOURCE).list()).length).toBe(0);
    expect(await cluster.resumeProvisioning(org.id)).toEqual({ organizationId: org.id, databaseName });
  });

  it("ties each registry row to its organization's database and closes tenant databases to PUBLIC", async () => {
    expect(
      await sqlState(
        cluster.control`update tenant_database set database_name = ${tenantB.databaseName} where organization_id = ${tenantA.organizationId}`,
      ),
    ).toBe("23514");
    const [row] = await admin<
      { allowed: boolean }[]
    >`select has_database_privilege('public', ${tenantA.databaseName}, 'CONNECT') as allowed`;
    expect(row?.allowed).toBe(false);
  });
});

describe("reading actuals through Omnie Connect", () => {
  const ORG = "11111111-2222-4333-8444-555555555555";
  const connectFetch =
    (calls: string[]): FetchLike =>
    async (url) => {
      calls.push(url);
      const base = {
        connectionId: "c_1",
        sourceProjectId: "1001",
        period: { from: ALL_TIME_FROM, to: "2026-11-26" },
        currency: "DKK",
        vat: "excl",
      };
      const body = url.includes("/cost-totals")
        ? {
            ...base,
            lines: [{ costTypeNumber: "1", costTypeName: "Beton", amount: "2100000" }],
            total: "2100000",
            fingerprint: { entryCount: 3, highestEntryNumber: 42, sha256: "c".repeat(64) },
            retrievedAt: RETRIEVED,
          }
        : { ...base, netInvoiced: "2000000", invoiceCount: 2, retrievedAt: RETRIEVED };
      return { status: 200, headers: { get: () => null }, json: async () => body };
    };
  const connectSource = (sql: Sql, calls: string[]) => {
    const links = new PostgresSourceLinks(sql);
    return new ConnectAccountingSource({
      client: new ConnectClient({
        baseUrl: "https://connect.example.test",
        token: "svc",
        organizationId: ORG,
        fetch: connectFetch(calls),
        now: () => new Date("2026-11-26T10:00:00.000Z"),
      }),
      link: (project) => links.get(project.id),
      period: () => ({ from: ALL_TIME_FROM, to: "2026-11-26" }),
    });
  };

  it("builds the reference summary from stored data and Connect's figures, through the API", async () => {
    const id = await referenceProject(a);
    await new ProjectCommands(a).linkSource(actor, id, { connectionId: "c_1", sourceProjectId: "1001" });
    const calls: string[] = [];
    const app = createApp({ projects: new PostgresProjects(a, connectSource(a, calls)) });
    const s = FinancialSummaryJson.parse(await (await app.request(`/v1/projects/${id}/financial-summary`)).json());
    expect(s.forecast.known && s.forecast.value.eac.amount).toBe("4300000");
    expect(s.uninvoiced.known && s.uninvoiced.value.amount.amount).toBe("3500000");
    expect(s.sources.accounting).toEqual({ status: "available", retrievedAt: RETRIEVED });
    expect(calls.map((c) => c.replace("https://connect.example.test", "").split("?")[0]).sort()).toEqual([
      "/v1/connections/c_1/projects/1001/cost-totals",
      "/v1/connections/c_1/projects/1001/invoiced",
    ]);
  });

  it("asks Connect nothing for a project that isn't linked, and says so", async () => {
    const { projectId } = await projectWithApprovedSold(a);
    const calls: string[] = [];
    const record = await new PostgresProjects(a, connectSource(a, calls)).get(projectId);
    expect(record?.inputs.booked).toEqual({ known: false, reason: "not-provided" });
    expect(calls).toHaveLength(0);
  });

  it("links a source project to one Omnie project only, and re-links with the current version", async () => {
    const cmd = new ProjectCommands(a);
    const first = await projectWithApprovedSold(a);
    const second = await projectWithApprovedSold(a);
    const sourceProjectId = `src-${RUN}`;
    const link = await cmd.linkSource(actor, first.projectId, { connectionId: "c_1", sourceProjectId });
    await expect(cmd.linkSource(actor, second.projectId, { connectionId: "c_1", sourceProjectId })).rejects.toThrow(InvalidInputError);
    await expect(cmd.linkSource(actor, first.projectId, { connectionId: "c_1", sourceProjectId: "other" })).rejects.toThrow(
      VersionConflictError,
    );
    await cmd.linkSource(actor, first.projectId, { connectionId: "c_1", sourceProjectId: "other", expectedVersion: link.version });
    expect(await new PostgresSourceLinks(a).get(first.projectId)).toEqual({ connectionId: "c_1", sourceProjectId: "other" });
    await expect(cmd.linkSource(actor, first.projectId, { connectionId: "c/1", sourceProjectId: "x" })).rejects.toThrow(InvalidInputError);
    const actions = await a<{ action: string }[]>`
      select action from audit_event where project_id = ${first.projectId} and entity = 'source_link' order by id`;
    expect(actions.map((r) => r.action)).toEqual(["source_link.created", "source_link.updated"]);
    const [relink] = await a<{ details: { changed: Record<string, { from: unknown; to: unknown }> } }[]>`
      select details from audit_event where project_id = ${first.projectId} and action = 'source_link.updated'`;
    expect(relink?.details.changed.source_project_id).toEqual({ from: sourceProjectId, to: "other" });
    expect(await sqlState(asTester(a, (tx) => tx`delete from source_link where project_id = ${first.projectId}`))).toBe("OMN01");
    expect(await sqlState(a`truncate source_link`)).toBe("OMN05");
    expect(
      await sqlState(
        a`insert into source_link (project_id, connection_id, source_project_id, created_by) values (${second.projectId}, 'c_1', 'zz', 'x')`,
      ),
    ).toBe("OMN06");
  });
});
