import type { Sql } from "postgres";

export interface Migration {
  readonly id: string;
  readonly sql: string;
}

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationError";
  }
}

const MIGRATION_ID = /^\d{4}_[a-z0-9_]+$/;
// Any fixed number; it makes concurrent migration runs on the same database wait for each other.
const MIGRATION_LOCK = 72_436_011;

// Applies the pending migrations in one transaction, in order. Each applied migration is recorded with
// a SHA-256 of its SQL, computed by PostgreSQL. A migration that changed after it was applied, or one
// the database has but the code doesn't, stops the run: the database and the code disagree.
export async function migrate(sql: Sql, migrations: readonly Migration[]): Promise<readonly string[]> {
  for (const [i, m] of migrations.entries()) {
    if (!MIGRATION_ID.test(m.id)) throw new MigrationError(`invalid migration id ${JSON.stringify(m.id)}`);
    const prev = migrations[i - 1];
    if (prev && prev.id >= m.id) throw new MigrationError(`migrations out of order: ${prev.id} before ${m.id}`);
  }

  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${MIGRATION_LOCK})`;
    await tx`create table if not exists schema_migration (
      id text primary key,
      checksum text not null,
      applied_at timestamptz not null default now()
    )`;
    const rows = await tx<{ id: string; checksum: string }[]>`select id, checksum from schema_migration`;
    const applied = new Map(rows.map((r) => [r.id, r.checksum]));
    const known = new Set(migrations.map((m) => m.id));
    for (const id of applied.keys()) {
      if (!known.has(id)) throw new MigrationError(`the database has migration ${id}, which this code doesn't know`);
    }
    // Applied migrations must be a prefix of the code's list. A missing one below an applied one means
    // branches merged in a different order than they were deployed; applying it now could be wrong.
    const lastApplied = migrations.reduce((last, m, i) => (applied.has(m.id) ? i : last), -1);
    for (const m of migrations.slice(0, Math.max(lastApplied, 0))) {
      if (!applied.has(m.id)) {
        throw new MigrationError(
          `migration ${m.id} is missing although a later one is applied; the code and the database disagree on order`,
        );
      }
    }

    const done: string[] = [];
    for (const m of migrations) {
      const [row] = await tx<{ checksum: string }[]>`select encode(sha256(convert_to(${m.sql}, 'UTF8')), 'hex') as checksum`;
      const checksum = row?.checksum ?? "";
      const prior = applied.get(m.id);
      if (prior !== undefined) {
        if (prior !== checksum) throw new MigrationError(`migration ${m.id} changed after it was applied`);
        continue;
      }
      await tx.unsafe(m.sql);
      await tx`insert into schema_migration (id, checksum) values (${m.id}, ${checksum})`;
      done.push(m.id);
    }
    return done;
  });
}
