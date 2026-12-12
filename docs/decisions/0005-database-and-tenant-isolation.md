# ADR-0005: Database, tenant isolation and immutability

- **Status:** Accepted, 2026-11-26. The product owner delegated the choice ("you decide").
- **Covers:** DB-001 (plan §11.1): the tenant schema and isolation tests, and the database part of
  SPIKE-001.
- **Depends on:** [ADR-0002](0002-live-reads-no-parallel-database.md) (no source data is stored) and
  [ADR-0004](0004-runtime-tooling-and-layout.md) (Bun with a Node fallback, no build step).

## Decision

1. **PostgreSQL 18.** Version 18.7 is pinned by digest in CI and `scripts/dev-db.sh`. PostgreSQL 19 is
   two months old; we move once it has a few minor releases.
2. **One database per organization, on a shared cluster.** This is the plan's default proposal (§5.4).
   - A control-plane database holds `organization` and `tenant_database`, and no financial data.
   - Each organization's data lives in its own database, `omnie_t_<organization id without dashes>`.
     Code and a check constraint both check the name.
   - `Cluster.tenant(organizationId)` is the only way to reach a tenant. It looks the database up in the
     registry and refuses unknown, suspended and half-provisioned organizations. A database name never
     comes from a request.
   - Provisioning registers the organization and its database in one transaction, creates and
     migrates the database, and only then marks it `ready`. If a step fails,
     `resumeProvisioning(organizationId)` finishes the job, even when the database already exists.
   - The registry's check constraint ties each database name to its organization ID, and `tenant()`
     compares them again. A swapped registry row can't route one organization to another's data.
   - Each tenant database is closed to `PUBLIC` when it is created.
   - A dedicated instance for one customer is the same code with its own cluster URL.
3. **postgres.js, SQL migrations, no ORM.** The plan's §5.1 selects Drizzle; we don't adopt it yet.
   - The rules that matter most are SQL anyway: check constraints, a partial unique index, and
     triggers for immutability, transitions and the append-only audit trail.
   - One schema source (the migrations) avoids drift between SQL and an ORM model.
   - postgres.js returns NUMERIC as strings, which go straight into the finance engine's decimal
     parser, and it runs on Bun and Node alike.
   - Queries are tagged templates, so every value is a parameter. Identifiers are fixed in code.

   Revisit Drizzle when queries get complex enough that a query builder saves more than it costs.
4. **Migrations are TypeScript modules holding SQL.** That keeps `packages/database` free of
   file-system access, so it stays runtime-neutral (ADR-0004).
   - `migrate()` applies pending migrations in one transaction, under an advisory lock.
   - Each migration is recorded with a SHA-256 of its SQL, computed by PostgreSQL.
   - It refuses to run if an applied migration changed, if the database has a migration the code
     doesn't know, or if a migration is missing below one already applied. That last case happens when
     branches merge in another order than they were deployed.
5. **Amounts are `numeric(30,12)`,** the finance engine's limit of 18 integer and 12 fraction digits.
   NaN is refused. Every write re-checks the limit, so a value computed with more precision is refused
   instead of being rounded by PostgreSQL.
6. **The database enforces immutability, and so does the code.**

   | Code | Rule |
   |---|---|
   | OMN01 | Approved budget and forecast versions, and decided change orders, can't be changed or deleted. Approving can't change figures (FIN-001). |
   | OMN02 | Change orders follow `CHANGE_ORDER_TRANSITIONS` from `@omnie/domain`. A test runs all 30 status pairs against the trigger. |
   | OMN03 | Every update raises the row version by exactly one (FIN-013). |
   | OMN04 | `audit_event` is append-only (FIN-002). |
   | OMN05 | Tables of financial history can't be truncated. |
   | OMN06 | Every write names its actor (`set_config('omnie.actor', …, true)`), or it is refused. |
   | OMN07 | A new record starts as a draft at version 1, with no approval or decision. |

   OMN01 also covers two more cases: a project's currency is fixed, because every stored amount takes
   its currency from the project, and no record moves to another project.

   **The audit trail is the database's job.**
   - A trigger writes the audit event for every insert, status change, update and delete, in the same
     transaction, with the actor and the request ID from the session.
   - Approvals and decisions are stamped with that actor and the database's clock. They can't be
     backdated or attributed to someone else, even by raw SQL.

   - There is one sold baseline per project.
   - An approved forecast has all three inputs. A draft may leave one out: null means "not entered
     yet", never zero (FIN-011).
   - A database superuser can still disable triggers. This guards against the application and its
     users, not the infrastructure (plan §5.4).
7. **Commands.** `ProjectCommands` writes, `PostgresProjects` reads.
   - Every command runs in one transaction that names its actor and request ID. The database writes
     the audit event.
   - Errors leave as domain errors (for example `IncompleteForecastError` or `InvalidInputError`), or
     as `StorageError` with only the SQLSTATE and the constraint. PostgreSQL's detail carries the
     failing row, figures included, so it never leaves the package.
   - Every command checks the version it was given. Of two concurrent approvals, exactly one wins
     and the other gets `VersionConflictError`.
   - Decisions need a rationale.
   - Amounts must be in the project's currency and on a single VAT basis.
   - Reads take one repeatable-read snapshot.
8. **Source figures still come from Connect.** Migration 0002 adds `source_link`: which Connect connection
   and source project an Omnie project reads from. It holds identifiers only, and each source project
   links to one Omnie project, so actuals are never counted twice. Links are versioned and audited
   like everything else. `PostgresProjects` takes an `AccountingSource`.
   Until the Connect client exists (CONTRACT-002) that is `NO_ACCOUNTING_SOURCE`, and every source
   figure is "source unavailable". Nothing from e-conomic is stored (ADR-0002).
9. **Tests.**
   - `tests/integration/database.dbtest.ts` runs against a real PostgreSQL, on Node (`bun run test:db`)
     and on Bun (`bun run test:db:bun`).
   - Each run creates and drops its own databases with random names.
   - Without `OMNIE_TEST_DATABASE_URL` the tests fail; they never skip.
   - CI starts PostgreSQL as a service. Locally, `bun run db:start` starts it in Docker.

## Consequences

- **Not yet built:**
  - Roles. The application role should have DML only, and migrations should run under another.
  - Backups and restore per tenant (OPS-003).
  - Connection limits across many tenants.

  They come with OPS-002 and OPS-003.
- **Migrating many tenants.** `Cluster.migrateTenants()` migrates the tenants one at a time. A failure
  stops the run and leaves the remaining tenants on the old schema; the code must support both until
  they're done.
- **No API writes yet.** The API serves stored projects only once sign-in tells it which organization
  a request belongs to (ID-001). Until then the server still serves the synthetic reference projects.

## Rollback

The package is new and nothing deployed depends on it. Removing `packages/database`,
`tests/integration` and the CI service returns to ADR-0004's state.
