// The one thing the organization's store needs from SQLite (ADR-0010): run a statement, and run a closure as one transaction.
// In the Worker it is the Durable Object's own SQLite (store/object.ts); in the tests, Node's (test/store-sqlite.ts). Both are
// SQLite, so the schema's triggers are the same in both.

/** Bytes are an ArrayBuffer, as a Durable Object gives and takes them. */
export type SqlValue = string | number | null | ArrayBuffer;

export interface Sql {
  /** Runs one statement with its values bound in order, and answers the rows it returns. */
  all<T extends Record<string, SqlValue>>(query: string, ...bindings: SqlValue[]): T[];
  /** Runs `body` as one transaction: all of it, or none of it if it throws. */
  transaction<T>(body: () => T): T;
}
