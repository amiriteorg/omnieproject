// A project's documents (ADR-0013): files kept as they came, byte for byte, and links to files that are kept elsewhere. A
// document never changes but in whether the project's fitters see it: another drawing is another document. It can be erased,
// whole and with a reason; the schema (store/schema.ts, OMN13) then takes the file, its name and its link.
//
// Nothing here reads a file. In the same database as the records (ADR-0010), so an organization is one thing to back up or erase.

import { DOCUMENT_LIMITS, type DocumentAbout, type DocumentType } from "@omnie/finance";
import { bytesSha256Hex } from "../util.ts";
import type { Actor } from "./records.ts";
import type { Sql, SqlValue } from "./sql.ts";
import { WorkbookStore } from "./workbooks.ts";

export interface DocumentHead extends DocumentAbout {
  readonly id: string;
  /** What the file is, and its weight; null of a link. */
  readonly type: DocumentType | null;
  readonly size: number | null;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly createdByName: string;
}
/** What stays of an erased document. */
export interface ErasedDocument {
  readonly id: string;
  readonly project: string;
  readonly at: string;
  readonly byName: string;
  readonly note: string;
}
export interface CreateDocumentInput {
  readonly about: DocumentAbout;
  readonly file: { readonly type: DocumentType; readonly bytes: Uint8Array } | null;
  readonly actor: Actor;
  readonly at: string;
}
export type DocumentWritten =
  | { readonly ok: true; readonly head: DocumentHead }
  | { readonly ok: false; readonly error: "too-large" | "store-full" | "too-many" };

/** What the Worker may ask of an organization's documents. */
export interface OrgDocuments {
  /** The newest first; `project` for one project's alone. */
  documents(project?: string): Promise<{ readonly documents: DocumentHead[]; readonly erased: ErasedDocument[] }>;
  documentHead(id: string): Promise<DocumentHead | null>;
  /** The file; null where there is none, or the document is a link. */
  documentFile(id: string): Promise<Uint8Array | null>;
  createDocument(input: CreateDocumentInput): Promise<DocumentWritten>;
  /** Whether the project's fitters see it. Null where there is no such document. */
  shareDocument(input: { id: string; crew: boolean; actor: Actor; at: string }): Promise<DocumentHead | null>;
  /** False where there is none, or it is erased already. */
  eraseDocument(input: { id: string; note: string; actor: Actor; at: string }): Promise<boolean>;
}

/** A piece of a file: a row holds 2 MB at most. */
const PIECE = 1_000_000;
/** The most an organization's documents may weigh together, beside its workbooks' 5 GB: a Durable Object holds 10 GB in all. */
export const DOCUMENT_STORE_BYTES = 3 * 1024 * 1024 * 1024;
/** The most documents a project may have, so that a list is always whole. */
export const PROJECT_DOCUMENTS = 500;
const LISTED = 5_000;

type Row = Record<string, SqlValue>;
const HEAD = `SELECT id, name, project, kind, crew, link, type, size, created_at, created_by, created_by_name
  FROM document WHERE erased_at IS NULL`;
const head = (r: Row): DocumentHead => ({
  id: String(r.id),
  name: String(r.name),
  project: String(r.project),
  kind: String(r.kind) as DocumentHead["kind"],
  crew: r.crew === 1,
  link: r.link === null ? null : String(r.link),
  type: r.type === null ? null : (String(r.type) as DocumentType),
  size: r.size === null ? null : Number(r.size),
  createdAt: String(r.created_at),
  createdBy: String(r.created_by),
  createdByName: String(r.created_by_name),
});

export class DocumentStore extends WorkbookStore implements OrgDocuments {
  readonly #sql: Sql;
  readonly #most: number;
  constructor(sql: Sql, most = DOCUMENT_STORE_BYTES) {
    super(sql);
    this.#sql = sql;
    this.#most = most;
  }

  #doc(id: string): DocumentHead | null {
    const [row] = this.#sql.all(`${HEAD} AND id = ?`, id);
    return row ? head(row) : null;
  }

  async documents(project?: string): Promise<{ readonly documents: DocumentHead[]; readonly erased: ErasedDocument[] }> {
    const of = project === undefined ? [] : [project];
    const which = project === undefined ? "" : "AND project = ?";
    return {
      documents: this.#sql.all(`${HEAD} ${which} ORDER BY created_at DESC, id LIMIT ${LISTED}`, ...of).map(head),
      erased: this.#sql
        .all(
          `SELECT id, project, erased_at, erased_by_name, erased_note FROM document WHERE erased_at IS NOT NULL ${which}
            ORDER BY erased_at DESC, id LIMIT ${LISTED}`,
          ...of,
        )
        .map((r) => ({
          id: String(r.id),
          project: String(r.project),
          at: String(r.erased_at),
          byName: String(r.erased_by_name),
          note: String(r.erased_note),
        })),
    };
  }

  async documentHead(id: string): Promise<DocumentHead | null> {
    return this.#doc(id);
  }

  async documentFile(id: string): Promise<Uint8Array | null> {
    const [row] = this.#sql.all("SELECT sha256, size FROM document WHERE id = ? AND erased_at IS NULL AND sha256 IS NOT NULL", id);
    if (!row) return null;
    const bytes = new Uint8Array(Number(row.size));
    let end = 0;
    for (const p of this.#sql.all("SELECT bytes FROM document_piece WHERE document = ? ORDER BY n", id)) {
      const part = new Uint8Array(p.bytes as ArrayBuffer);
      bytes.set(part, end);
      end += part.length;
    }
    // As it came, or not at all.
    if ((await bytesSha256Hex(bytes)) !== row.sha256) throw new Error("a document's file isn't as it was kept");
    return bytes;
  }

  async createDocument({ about, file, actor, at }: CreateDocumentInput): Promise<DocumentWritten> {
    const size = file?.bytes.length ?? 0;
    if (size > DOCUMENT_LIMITS.file) return { ok: false, error: "too-large" };
    const sum = file ? await bytesSha256Hex(file.bytes) : null;
    const id = crypto.randomUUID();
    return this.#sql.transaction((): DocumentWritten => {
      const [kept] = this.#sql.all("SELECT ifnull(sum(size), 0) AS size FROM document WHERE erased_at IS NULL");
      if (Number(kept?.size ?? 0) + size > this.#most) return { ok: false, error: "store-full" };
      const [here] = this.#sql.all("SELECT count(*) AS n FROM document WHERE project = ? AND erased_at IS NULL", about.project);
      if (Number(here?.n ?? 0) >= PROJECT_DOCUMENTS) return { ok: false, error: "too-many" };
      this.#sql.all(
        `INSERT INTO document (id, name, project, kind, crew, link, type, size, sha256, created_at, created_by, created_by_name)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        about.name,
        about.project,
        about.kind,
        about.crew ? 1 : 0,
        about.link,
        file?.type ?? null,
        file ? size : null,
        sum,
        at,
        actor.id,
        actor.name,
      );
      for (let n = 0; file && n * PIECE < size; n++)
        this.#sql.all(
          "INSERT INTO document_piece (document, n, bytes) VALUES (?, ?, ?)",
          id,
          n,
          file.bytes.slice(n * PIECE, (n + 1) * PIECE).buffer as ArrayBuffer,
        );
      return { ok: true, head: this.#doc(id) as DocumentHead };
    });
  }

  async shareDocument({ id, crew, actor, at }: { id: string; crew: boolean; actor: Actor; at: string }): Promise<DocumentHead | null> {
    return this.#sql.transaction(() => {
      const now = this.#doc(id);
      if (!now || now.crew === crew) return now;
      this.#sql.all("UPDATE document SET crew = ? WHERE id = ?", crew ? 1 : 0, id);
      this.#sql.all(
        "INSERT INTO document_event (at, actor, actor_name, action, document) VALUES (?, ?, ?, ?, ?)",
        at,
        actor.id,
        actor.name,
        crew ? "share" : "unshare",
        id,
      );
      return this.#doc(id);
    });
  }

  async eraseDocument({ id, note, actor, at }: { id: string; note: string; actor: Actor; at: string }): Promise<boolean> {
    return this.#sql.transaction(() => {
      if (!this.#doc(id)) return false;
      // The schema does the rest: the file, and what stays in the trail.
      this.#sql.all(
        `UPDATE document SET name = NULL, link = NULL, sha256 = NULL, type = NULL, size = NULL, erased_at = ?, erased_by = ?,
           erased_by_name = ?, erased_note = ? WHERE id = ?`,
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
