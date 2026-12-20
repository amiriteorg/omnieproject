import { BASIS_PROBLEMS, CHANGE_ORDER_PROBLEMS, HOURS_PROBLEMS, PAYMENT_PLAN_PROBLEMS, STADE_PROBLEMS } from "@omnie/finance";
import type {
  Draft,
  Names,
  RecordHead,
  RecordRule,
  Records,
  RecordsFailure,
  Result,
  StoredRecord,
  VersionInfo,
  Written,
} from "../records.ts";

// The organization's records on the portal (ADR-0010), from the web build's page: /api/records, same origin, with the
// session's cookie. The browser adds the portal's Origin to every write, which the portal requires. Every request names the
// organization the page shows; if another tab has switched the session since, the portal refuses it before anything is read
// or written ("organization-changed"), and an answer for another organization is not taken. Nothing is kept here.

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const base: RequestInit = { credentials: "same-origin", cache: "no-store", redirect: "error" };
const KIND = /^[a-z-]{1,40}$/;
const ID = /^[0-9a-f-]{36}$/;
/** Every rule the page can say in words; one it doesn't know is unexpected. */
const RULES: readonly RecordRule[] = [
  ...BASIS_PROBLEMS,
  ...CHANGE_ORDER_PROBLEMS,
  ...HOURS_PROBLEMS,
  ...PAYMENT_PLAN_PROBLEMS,
  ...STADE_PROBLEMS,
];

/** What the portal's answer means for the page. */
function failure(status: number, body: Record<string, unknown>): RecordsFailure {
  const error = body.error;
  if (status === 409 && error === "organization_changed") return { code: "organization-changed" };
  if (status === 409 && (error === "version_conflict" || error === "record_approved") && typeof body.record === "object" && body.record) {
    const names = (typeof body.names === "object" && body.names ? body.names : {}) as Names;
    return { code: error === "version_conflict" ? "conflict" : "approved", head: body.record as RecordHead, names };
  }
  if (status === 409 && error === "bad_basis" && typeof body.problem === "string" && RULES.includes(body.problem as RecordRule)) {
    return { code: "bad-basis", problem: body.problem as RecordRule };
  }
  if (status === 400 && error === "bad_record" && Array.isArray(body.problems)) {
    return { code: "bad-record", problems: body.problems as { path: string; problem: string }[] };
  }
  if (status === 401) return { code: "signed-out" };
  if (status === 403) return { code: "forbidden" };
  if (status === 404) return { code: "not-found" };
  if (status === 400) return { code: "bad-input" };
  if (status === 503) return { code: "unavailable" };
  return { code: "unexpected" };
}

async function call<T>(
  fetcher: Fetch,
  orgId: string,
  url: string,
  init: RequestInit,
  read: (body: Record<string, unknown>) => T,
): Promise<Result<T>> {
  let response: Response;
  try {
    response = await fetcher(url, {
      ...base,
      ...init,
      headers: { ...(init.headers as Record<string, string>), "omnie-organization": orgId },
    });
  } catch {
    return { ok: false, failure: { code: "network" } };
  }
  const answered = response.headers.get("omnie-organization");
  if (answered !== null && answered !== orgId) return { ok: false, failure: { code: "organization-changed" } };
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await response.json();
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {}
  if (!response.ok) return { ok: false, failure: failure(response.status, body) };
  return { ok: true, value: read(body) };
}

const json = (method: string, payload: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(payload),
});

const names = (body: Record<string, unknown>): Names => (typeof body.names === "object" && body.names ? (body.names as Names) : {});
const written = (body: Record<string, unknown>): Written => ({ record: body.record as RecordHead, names: names(body) });

/** The portal's records for the page showing organization `orgId`. A kind or ID the portal wouldn't take is refused here,
 * before any request. */
export function webRecords(orgId: string, fetcher: Fetch = (url, init) => fetch(url, init)): Records {
  const path = (kind: string, id?: string, action?: string) => {
    if (!KIND.test(kind) || (id !== undefined && !ID.test(id))) return null;
    return `/api/records/${kind}${id ? `/${id}` : ""}${action ? `/${action}` : ""}`;
  };
  const refused = <T>(): Result<T> => ({ ok: false, failure: { code: "bad-input" } });
  return {
    list(kind, project) {
      const at = path(kind);
      if (!at) return Promise.resolve(refused());
      const query = project === undefined ? "" : `?project=${encodeURIComponent(project)}`;
      return call(fetcher, orgId, `${at}${query}`, {}, (b) => ({ records: (b.records ?? []) as RecordHead[], names: names(b) }));
    },
    get(kind, id, version) {
      const at = path(kind, id);
      if (!at) return Promise.resolve(refused());
      const query = version === undefined ? "" : `?version=${version}`;
      return call(fetcher, orgId, `${at}${query}`, {}, (b) => ({
        head: b.head as RecordHead,
        shown: b.shown as VersionInfo,
        body: b.body,
        names: names(b),
      })) as Promise<Result<StoredRecord>>;
    },
    history(kind, id) {
      const at = path(kind, id, "history");
      if (!at) return Promise.resolve(refused());
      return call(fetcher, orgId, at, {}, (b) => (b.versions ?? []) as VersionInfo[]);
    },
    create(kind, draft: Draft) {
      const at = path(kind);
      if (!at) return Promise.resolve(refused());
      return call(fetcher, orgId, at, json("POST", draft), written);
    },
    save(kind, id, version, draft) {
      const at = path(kind, id);
      if (!at) return Promise.resolve(refused());
      return call(fetcher, orgId, at, json("PUT", { ...draft, version }), written);
    },
    approve(kind, id, version, note) {
      const at = path(kind, id, "approve");
      if (!at) return Promise.resolve(refused());
      return call(fetcher, orgId, at, json("POST", { version, note }), written);
    },
  };
}
