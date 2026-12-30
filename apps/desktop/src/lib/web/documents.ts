import { DOCUMENT_TYPES, type DocumentAbout, type DocumentType, packed, readDocumentAbout, unpacked } from "@omnie/finance";
import type { DocumentFailure, DocumentResult, Documents, ErasedDocument, ProjectDocument } from "../documents.ts";
import { signedInFor } from "../sign-in-again.ts";

// The organization's documents on the portal (ADR-0013), from the web build's page: /api/documents, same origin, with the
// session's cookie. As with the workbooks (web/workbooks.ts), a file and what is said of it are one body, so its name is in
// no address, every request names the organization the page shows, and what is answered is read as strictly as it is sent.

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
const ID = /^[0-9a-f-]{36}$/;
const PATH = "/api/documents";

type Said = Record<string, unknown>;
const said = (v: unknown): Said => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Said) : {});
const text = (v: unknown): v is string => typeof v === "string";
const isType = (v: unknown): v is DocumentType => DOCUMENT_TYPES.includes(v as DocumentType);

function head(v: unknown): ProjectDocument | null {
  const { id, type, size, createdAt, createdByName, mine, ...rest } = said(v);
  const read = readDocumentAbout(rest);
  if (!read.ok || !text(id) || !ID.test(id) || !text(createdAt) || !text(createdByName) || typeof mine !== "boolean") return null;
  const also = { id, createdAt, createdByName, mine };
  // A link has neither type nor weight; a file has both.
  if (read.about.link !== null) return type === null && size === null ? { ...read.about, ...also, type, size } : null;
  return isType(type) && Number.isInteger(size) ? { ...read.about, ...also, type, size: size as number } : null;
}
const erasedOne = (v: unknown): ErasedDocument[] => {
  const { id, project, at, byName, note } = said(v);
  return text(id) && text(project) && text(at) && text(byName) && text(note) ? [{ id, project, at, byName, note }] : [];
};

function why(status: number, error: unknown): DocumentFailure {
  if (status === 409 && error === "organization_changed") return "organization-changed";
  if (status === 401) return "signed-out";
  if (status === 403) return "forbidden";
  if (status === 404) return "gone";
  if (status === 413) return error === "document_store_full" ? "full" : error === "document_too_many" ? "too-many" : "too-large";
  if (status === 400 && error === "document_type") return "type";
  if (status === 503) return "unavailable";
  return "unexpected";
}

/** The portal's documents for the page showing organization `orgId`. */
export function webDocuments(orgId: string, fetcher: Fetch = (url, init) => fetch(url, init)): Documents {
  const sent = signedInFor(fetcher);
  const failed = <T>(reason: DocumentFailure): DocumentResult<T> => ({ ok: false, why: reason });
  async function call<T>(url: string, init: RequestInit, read: (response: Response) => Promise<T | null>): Promise<DocumentResult<T>> {
    try {
      const response = await sent(url, {
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        ...init,
        headers: { ...(init.headers as Record<string, string>), "omnie-organization": orgId },
      });
      const answered = response.headers.get("omnie-organization");
      if (answered !== null && answered !== orgId) return failed("organization-changed");
      if (!response.ok) return failed(why(response.status, said(await response.json().catch(() => null)).error));
      const value = await read(response);
      return value === null ? failed("unexpected") : { ok: true, value };
    } catch {
      return failed("network");
    }
  }
  const json = (method: string, body: Said): RequestInit => ({
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const kept = async (response: Response) => head(said(await response.json()).document);
  return {
    list: (project) =>
      call(`${PATH}${project === undefined ? "" : `?${new URLSearchParams({ project })}`}`, {}, async (response) => {
        const { documents, erased } = said(await response.json());
        if (!Array.isArray(documents)) return null;
        return { documents: documents.flatMap((d) => head(d) ?? []), erased: Array.isArray(erased) ? erased.flatMap(erasedOne) : [] };
      }),
    file: (id) =>
      ID.test(id)
        ? call(`${PATH}/${id}`, {}, async (r) => {
            const read = unpacked(new Uint8Array(await r.arrayBuffer()));
            return read && isType(read.said.type) ? read.file : null;
          })
        : Promise.resolve(failed("gone")),
    add: ({ name, project, kind, crew, link }: DocumentAbout, file) => {
      const about = { name, project, kind, crew, link };
      const body = file ? packed(about, file) : packed(about);
      return call(PATH, { method: "POST", headers: { "content-type": "application/octet-stream" }, body }, kept);
    },
    share: (id, crew) => (ID.test(id) ? call(`${PATH}/${id}/crew`, json("PUT", { crew }), kept) : Promise.resolve(failed("gone"))),
    erase: async (id, note) => {
      if (!ID.test(id)) return failed("gone");
      const got = await call(`${PATH}/${id}/erase`, json("POST", { note }), async () => true);
      return got.ok ? { ok: true, value: null } : got;
    },
  };
}
