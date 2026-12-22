// An organization's workbooks (ADR-0012 step 3): each customer's Excel file as it came, byte for byte, and a version for
// every save, which is the cells changed since. A save names the version it was made from, so one made from an older is
// refused, never laid over a colleague's; the page puts the two together. A workbook can be erased, whole, by an
// administrator with a reason: the schema (store/schema.ts, OMN11) takes the file, every version and the name.
//
// Nothing here reads a file: what is in it is the page's to work out.

import { WORKBOOK_LIMITS, type WorkbookAbout, type WorkbookChanges } from "@omnie/finance";
import { bytesSha256Hex, sha256Hex } from "../util.ts";
import type { Actor, VersionInfo } from "./records.ts";
import type { Sql, SqlValue } from "./sql.ts";

export interface WorkbookHead extends WorkbookAbout {
  readonly id: string;
  readonly version: number;
  readonly createdAt: string;
  readonly createdByName: string;
  readonly updatedAt: string;
  readonly updatedByName: string;
}
/** What stays of an erased workbook. */
export interface ErasedWorkbook {
  readonly id: string;
  readonly at: string;
  readonly byName: string;
  readonly note: string;
}
/** A workbook as it was at one version, with the file that version's changes lie on. */
export interface StoredWorkbook {
  readonly head: WorkbookHead;
  readonly shown: VersionInfo;
  /** The file's SHA-256: a save without a new file names it. */
  readonly file: string;
  readonly changes: WorkbookChanges;
  readonly bytes: Uint8Array;
}
export interface CreateWorkbookInput {
  readonly about: WorkbookAbout;
  readonly bytes: Uint8Array;
  readonly changes: WorkbookChanges;
  readonly note: string | null;
  readonly actor: Actor;
  readonly at: string;
}
export interface SaveWorkbookInput extends Omit<CreateWorkbookInput, "bytes"> {
  readonly id: string;
  /** The version the changes were made from: the newest, or the save is refused as a conflict. */
  readonly expected: number;
  /** A new file, where the workbook has another shape; else the SHA-256 of one it has. */
  readonly file: Uint8Array | string;
}
export interface EraseWorkbookInput {
  readonly id: string;
  readonly note: string;
  readonly actor: Actor;
  readonly at: string;
}
export type WorkbookWritten =
  | { readonly ok: true; readonly head: WorkbookHead; readonly file: string }
  | { readonly ok: false; readonly error: "not-found" | "too-large" | "store-full" | "no-such-file" }
  /** Someone saved in between: the newest is said, for the page to put the two together. */
  | { readonly ok: false; readonly error: "conflict"; readonly head: WorkbookHead };

/** What the Worker may ask of an organization's workbooks. */
export interface OrgWorkbooks {
  /** The newest changed first, at most 500, and what stays of those erased. */
  workbooks(): Promise<{ readonly workbooks: WorkbookHead[]; readonly erased: ErasedWorkbook[] }>;
  workbook(id: string, version?: number): Promise<StoredWorkbook | null>;
  workbookHistory(id: string): Promise<VersionInfo[] | null>;
  createWorkbook(input: CreateWorkbookInput): Promise<WorkbookWritten>;
  saveWorkbook(input: SaveWorkbookInput): Promise<WorkbookWritten>;
  /** False where there is none, or it is erased already. */
  eraseWorkbook(input: EraseWorkbookInput): Promise<boolean>;
}

/** A piece of a file: a row holds 2 MB at most. */
const PIECE = 1_000_000;
/** The most an organization's files may weigh together: a Durable Object holds 10 GB in all. */
export const WORKBOOK_STORE_BYTES = 5 * 1024 * 1024 * 1024;

type Row = Record<string, SqlValue>;
const HEAD = `SELECT id, name, project, version, sheets, formulas, same, created_at, created_by_name, updated_at, updated_by_name
  FROM workbook WHERE erased_at IS NULL`;
const head = (r: Row): WorkbookHead => ({
  id: String(r.id),
  name: String(r.name),
  project: r.project === null ? null : String(r.project),
  version: Number(r.version),
  sheets: Number(r.sheets),
  formulas: Number(r.formulas),
  same: Number(r.same),
  createdAt: String(r.created_at),
  createdByName: String(r.created_by_name),
  updatedAt: String(r.updated_at),
  updatedByName: String(r.updated_by_name),
});
const VERSION = "SELECT version, at, by, by_name, note, sha256";
const version = (r: Row): VersionInfo => ({
  version: Number(r.version),
  at: String(r.at),
  by: String(r.by),
  byName: String(r.by_name),
  note: r.note === null ? null : String(r.note),
  sha256: String(r.sha256),
});

export class WorkbookStore implements OrgWorkbooks {
  readonly #sql: Sql;
  readonly #most: number;
  constructor(sql: Sql, most = WORKBOOK_STORE_BYTES) {
    this.#sql = sql;
    this.#most = most;
  }

  #head(id: string): WorkbookHead | null {
    const [row] = this.#sql.all(`${HEAD} AND id = ?`, id);
    return row ? head(row) : null;
  }

  async workbooks(): Promise<{ readonly workbooks: WorkbookHead[]; readonly erased: ErasedWorkbook[] }> {
    return {
      workbooks: this.#sql.all(`${HEAD} ORDER BY updated_at DESC, id LIMIT 500`).map(head),
      erased: this.#sql
        .all(
          `SELECT id, erased_at, erased_by_name, erased_note FROM workbook WHERE erased_at IS NOT NULL
            ORDER BY erased_at DESC, id LIMIT 500`,
        )
        .map((r) => ({ id: String(r.id), at: String(r.erased_at), byName: String(r.erased_by_name), note: String(r.erased_note) })),
    };
  }

  async workbook(id: string, at?: number): Promise<StoredWorkbook | null> {
    const found = this.#head(id);
    if (!found) return null;
    const [row] = this.#sql.all(
      `${VERSION}, file, changes FROM workbook_version WHERE workbook = ? AND version = ?`,
      id,
      at ?? found.version,
    );
    if (!row) return null;
    const file = String(row.file);
    const pieces = this.#sql.all("SELECT bytes FROM workbook_piece WHERE workbook = ? AND sha256 = ? ORDER BY n", id, file);
    const parts = pieces.map((p) => new Uint8Array(p.bytes as ArrayBuffer));
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let end = 0;
    for (const p of parts) {
      bytes.set(p, end);
      end += p.length;
    }
    // The customer's own file: as it came, or not at all.
    if ((await bytesSha256Hex(bytes)) !== file) throw new Error("a workbook's file isn't as it was kept");
    return { head: found, shown: version(row), file, changes: JSON.parse(String(row.changes)) as WorkbookChanges, bytes };
  }

  async workbookHistory(id: string): Promise<VersionInfo[] | null> {
    if (!this.#head(id)) return null;
    return this.#sql.all(`${VERSION} FROM workbook_version WHERE workbook = ? ORDER BY version DESC`, id).map(version);
  }

  /** Room for a file, or why there is none. */
  #room(size: number): "too-large" | "store-full" | null {
    if (size > WORKBOOK_LIMITS.file) return "too-large";
    const [row] = this.#sql.all<{ size: number }>("SELECT ifnull(sum(size), 0) AS size FROM workbook_file");
    return Number(row?.size ?? 0) + size > this.#most ? "store-full" : null;
  }
  #keepFile(id: string, sha256: string, bytes: Uint8Array): void {
    this.#sql.all("INSERT INTO workbook_file (workbook, sha256, size) VALUES (?, ?, ?)", id, sha256, bytes.length);
    for (let n = 0; n * PIECE < bytes.length; n++)
      this.#sql.all(
        "INSERT INTO workbook_piece (workbook, sha256, n, bytes) VALUES (?, ?, ?, ?)",
        id,
        sha256,
        n,
        bytes.slice(n * PIECE, (n + 1) * PIECE).buffer as ArrayBuffer,
      );
  }
  #keepVersion(id: string, n: number, file: string, changes: string, sum: string, input: Omit<CreateWorkbookInput, "bytes">): void {
    this.#sql.all(
      "INSERT INTO workbook_version (workbook, version, file, changes, sha256, at, by, by_name, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      n,
      file,
      changes,
      sum,
      input.at,
      input.actor.id,
      input.actor.name,
      input.note,
    );
  }

  async createWorkbook(input: CreateWorkbookInput): Promise<WorkbookWritten> {
    const changes = JSON.stringify(input.changes);
    if (new TextEncoder().encode(changes).length > WORKBOOK_LIMITS.changes) return { ok: false, error: "too-large" };
    const [sum, file] = await Promise.all([sha256Hex(changes), bytesSha256Hex(input.bytes)]);
    const id = crypto.randomUUID();
    return this.#sql.transaction((): WorkbookWritten => {
      const refused = this.#room(input.bytes.length);
      if (refused) return { ok: false, error: refused };
      const { about, actor, at } = input;
      this.#sql.all(
        `INSERT INTO workbook (id, name, project, version, sheets, formulas, same, created_at, created_by, created_by_name, updated_at,
           updated_by, updated_by_name) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        about.name,
        about.project,
        about.sheets,
        about.formulas,
        about.same,
        at,
        actor.id,
        actor.name,
        at,
        actor.id,
        actor.name,
      );
      this.#keepFile(id, file, input.bytes);
      this.#keepVersion(id, 1, file, changes, sum, input);
      return { ok: true, head: this.#head(id) as WorkbookHead, file };
    });
  }

  async saveWorkbook(input: SaveWorkbookInput): Promise<WorkbookWritten> {
    const changes = JSON.stringify(input.changes);
    if (new TextEncoder().encode(changes).length > WORKBOOK_LIMITS.changes) return { ok: false, error: "too-large" };
    const sum = await sha256Hex(changes);
    const fresh = typeof input.file === "string" ? null : input.file;
    const file = typeof input.file === "string" ? input.file : await bytesSha256Hex(input.file);
    return this.#sql.transaction((): WorkbookWritten => {
      const { id, expected, about, actor, at } = input;
      const now = this.#head(id);
      if (!now) return { ok: false, error: "not-found" };
      if (now.version !== expected) return { ok: false, error: "conflict", head: now };
      const has = this.#sql.all("SELECT 1 AS x FROM workbook_file WHERE workbook = ? AND sha256 = ?", id, file).length > 0;
      if (!has) {
        if (!fresh) return { ok: false, error: "no-such-file" };
        const refused = this.#room(fresh.length);
        if (refused) return { ok: false, error: refused };
        this.#keepFile(id, file, fresh);
      }
      this.#sql.all(
        `UPDATE workbook SET name = ?, project = ?, version = ?, sheets = ?, formulas = ?, same = ?, updated_at = ?, updated_by = ?,
           updated_by_name = ? WHERE id = ?`,
        about.name,
        about.project,
        expected + 1,
        about.sheets,
        about.formulas,
        about.same,
        at,
        actor.id,
        actor.name,
        id,
      );
      this.#keepVersion(id, expected + 1, file, changes, sum, input);
      return { ok: true, head: this.#head(id) as WorkbookHead, file };
    });
  }

  async eraseWorkbook({ id, note, actor, at }: EraseWorkbookInput): Promise<boolean> {
    return this.#sql.transaction(() => {
      if (!this.#head(id)) return false;
      // The schema does the rest: every version, the files and what stays in the trail.
      this.#sql.all(
        "UPDATE workbook SET name = NULL, erased_at = ?, erased_by = ?, erased_by_name = ?, erased_note = ? WHERE id = ?",
        at,
        actor.id,
        actor.name,
        note,
        id,
      );
      return true;
    });
  }
}
