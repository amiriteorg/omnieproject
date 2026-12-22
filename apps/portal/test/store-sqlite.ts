// The organization store on Node's own SQLite, for the tests (ADR-0010): the same RecordStore and schema as the Durable Object
// runs, as the Workers runtime's `cloudflare:workers` can't be loaded here. Both are SQLite, so the triggers are the same.
import { DatabaseSync } from "node:sqlite";
import type { OrgRecords } from "../src/store/records.ts";
import { RecordStore } from "../src/store/records.ts";
import type { Sql, SqlValue } from "../src/store/sql.ts";

export function nodeSql(db = new DatabaseSync(":memory:")): Sql & { db: DatabaseSync } {
  return {
    db,
    all: <T extends Record<string, SqlValue>>(query: string, ...bindings: SqlValue[]) =>
      db
        .prepare(query)
        .all(...bindings.map((b) => (b instanceof ArrayBuffer ? new Uint8Array(b) : b)))
        // Bytes as a Durable Object gives them.
        .map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? v.slice().buffer : v]))) as T[],
    transaction<T>(body: () => T): T {
      db.exec("BEGIN");
      try {
        const result = body();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

/** A fresh, migrated store. */
export async function memoryStore(): Promise<{ store: RecordStore; sql: ReturnType<typeof nodeSql> }> {
  const sql = nodeSql();
  const store = new RecordStore(sql);
  await store.migrate("2026-12-14T09:00:00.000Z");
  return { store, sql };
}

/** What the ORG_STORE binding is in the tests: one store per organization name, in the EU jurisdiction (any other refuses), and
 * the names it was asked for, so a test can see which organization's store a request reached. */
export class FakeNamespace {
  readonly stores = new Map<string, RecordStore>();
  readonly asked: string[] = [];
  jurisdiction(where: string) {
    if (where !== "eu") throw new Error(`the store must be in the EU jurisdiction, not ${where}`);
    return {
      idFromName: (name: string) => ({ name }),
      get: (id: { name: string }): OrgRecords => {
        this.asked.push(id.name);
        let store = this.stores.get(id.name);
        if (!store) {
          store = new RecordStore(nodeSql());
          this.stores.set(id.name, store);
        }
        const ready = store.migrate("2026-12-14T09:00:00.000Z");
        const s = store;
        // As a Durable Object does: nothing is answered before its schema is the code's.
        return new Proxy(s, {
          get: (target, key) => {
            const value = Reflect.get(target, key);
            return typeof value === "function" ? (...args: unknown[]) => ready.then(() => value.apply(target, args)) : value;
          },
        });
      },
    };
  }
  reset(): void {
    this.stores.clear();
    this.asked.length = 0;
  }
}
