// A database error without the failing row: PostgreSQL's detail can contain figures, names and
// rationales, so only the SQLSTATE and the constraint travel further (and into logs).
export class StorageError extends Error {
  readonly code: string;
  readonly constraint: string | undefined;
  constructor(code: string, constraint: string | undefined) {
    super(`Database refused the write (SQLSTATE ${code}${constraint ? `, ${constraint}` : ""})`);
    this.name = "StorageError";
    this.code = code;
    this.constraint = constraint;
  }
}
