import { packed, readWorkbookAbout, unpacked } from "@omnie/finance";
import { signedInFor } from "../sign-in-again.ts";
import {
  type ErasedBook,
  keptFrom,
  type OpenedShared,
  type SavedBook,
  type SentBook,
  type SharedBooks,
  type SharedFailure,
  type SharedHead,
  type SharedResult,
  type SharedVersion,
} from "../workbooks/shared.ts";

// The organization's workbooks on the portal (ADR-0012 step 3), from the web build's page: /api/workbooks, same origin, with
// the session's cookie. A file and what is said of it are one body, so its name is in no address. As with the records
// (web/records.ts), every request names the organization the page shows, and what is answered is read as strictly as the
// portal reads what is sent: a colleague wrote it.

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
const ID = /^[0-9a-f-]{36}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const PATH = "/api/workbooks";

type Said = Record<string, unknown>;
const said = (v: unknown): Said => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Said) : {});
const text = (v: unknown): v is string => typeof v === "string";
const count = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1;

function head(v: unknown): SharedHead | null {
  const { id, version, createdAt, createdByName, updatedAt, updatedByName, ...rest } = said(v);
  const about = readWorkbookAbout(rest);
  if (!about.ok || !text(id) || !ID.test(id) || !count(version)) return null;
  if (!text(createdAt) || !text(createdByName) || !text(updatedAt) || !text(updatedByName)) return null;
  return { ...about.about, id, version, createdAt, createdByName, updatedAt, updatedByName };
}
function version(v: unknown): SharedVersion | null {
  const { version: n, at, by, byName, note, sha256 } = said(v);
  return count(n) && text(at) && text(by) && text(byName) && (note === null || text(note)) && text(sha256)
    ? { version: n, at, by, byName, note, sha256 }
    : null;
}
const erasedBook = (v: unknown): ErasedBook[] => {
  const { id, at, byName, note } = said(v);
  return text(id) && text(at) && text(byName) && text(note) ? [{ id, at, byName, note }] : [];
};
function opened(body: Uint8Array): OpenedShared | null {
  const read = unpacked(body);
  if (!read) return null;
  const [h, shown] = [head(read.said.workbook), version(read.said.shown)];
  const { file } = read.said;
  const kept = keptFrom(read.said.changes, read.file);
  return h && shown && kept && text(file) && SHA256.test(file) ? { head: h, shown, file, bytes: read.file, kept } : null;
}

function why(status: number, error: unknown): SharedFailure {
  if (status === 409 && error === "organization_changed") return "organization-changed";
  if (status === 401) return "signed-out";
  if (status === 403) return "forbidden";
  if (status === 404) return "gone";
  if (status === 413) return error === "workbook_store_full" ? "full" : "too-large";
  if (status === 503) return "unavailable";
  return "unexpected";
}

/** The portal's workbooks for the page showing organization `orgId`. */
export function webSharedBooks(orgId: string, fetcher: Fetch = (url, init) => fetch(url, init)): SharedBooks {
  const sent = signedInFor(fetcher);
  const failed = <T>(reason: SharedFailure): SharedResult<T> => ({ ok: false, why: reason });
  /** `also` takes a refusal that is an answer: a colleague's save in between. */
  async function call<T>(
    url: string,
    init: RequestInit,
    read: (response: Response) => Promise<T | null>,
    also?: (status: number, body: Said) => T | null,
  ): Promise<SharedResult<T>> {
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
      if (!response.ok) {
        const body = said(await response.json().catch(() => null));
        const taken = also?.(response.status, body) ?? null;
        return taken === null ? failed(why(response.status, body.error)) : { ok: true, value: taken };
      }
      const value = await read(response);
      return value === null ? failed("unexpected") : { ok: true, value };
    } catch {
      return failed("network");
    }
  }
  const body = ({ about, changes, file }: SentBook, more: Said = {}): BodyInit =>
    typeof file === "string" ? packed({ about, changes, file, ...more }) : packed({ about, changes, ...more }, file);
  const saved = async (response: Response): Promise<SavedBook | null> => {
    const { workbook, file } = said(await response.json());
    const h = head(workbook);
    return h && text(file) && SHA256.test(file) ? { head: h, file } : null;
  };
  const bytes = { "content-type": "application/octet-stream" };
  return {
    list: () =>
      call(PATH, {}, async (response) => {
        const { workbooks, erased } = said(await response.json());
        if (!Array.isArray(workbooks)) return null;
        return {
          books: workbooks.flatMap((w) => head(w) ?? []),
          erased: Array.isArray(erased) ? erased.flatMap(erasedBook) : [],
        };
      }),
    open: (id, n) =>
      ID.test(id)
        ? call(`${PATH}/${id}${n === undefined ? "" : `?version=${n}`}`, {}, async (r) => opened(new Uint8Array(await r.arrayBuffer())))
        : Promise.resolve(failed("gone")),
    history: (id) =>
      ID.test(id)
        ? call(`${PATH}/${id}/history`, {}, async (r) => {
            const { versions } = said(await r.json());
            return Array.isArray(versions) ? versions.flatMap((v) => version(v) ?? []) : null;
          })
        : Promise.resolve(failed("gone")),
    add: (book) => call(PATH, { method: "POST", headers: bytes, body: body(book) }, saved),
    save: (id, n, book) =>
      ID.test(id)
        ? call<{ kept: true; saved: SavedBook } | { kept: false; head: SharedHead }>(
            `${PATH}/${id}`,
            { method: "PUT", headers: bytes, body: body(book, { version: n }) },
            async (r) => {
              const it = await saved(r);
              return it && { kept: true, saved: it };
            },
            (status, b) => {
              const theirs = status === 409 && b.error === "workbook_conflict" ? head(b.workbook) : null;
              return theirs && { kept: false, head: theirs };
            },
          )
        : Promise.resolve(failed("gone")),
    erase: async (id, note) => {
      if (!ID.test(id)) return failed("gone");
      const init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note }) };
      const got = await call(`${PATH}/${id}/erase`, init, async () => true);
      return got.ok ? { ok: true, value: null } : got;
    },
  };
}
