// The organization's records over HTTP (ADR-0010), for a signed-in session:
//
//   GET  /api/records/<kind>[?project=<number>]        the records of a kind, newest first
//   POST /api/records/<kind>                           a new record: { title, project, body, note? }
//   GET  /api/records/<kind>/<id>[?version=<n>]        a record, at its head or at version n
//   PUT  /api/records/<kind>/<id>                      a save: { version, title, project, body, note? }; 409 if not from the head
//   GET  /api/records/<kind>/<id>/history              its versions, newest first
//   POST /api/records/<kind>/<id>/approve              { version, note }: freezes it at that version, saying why
//   GET  /api/records-audit[?limit=<n>]                the organization's audit trail, newest first
//
// The store is the session's organization's and no other: its name comes from the session, never from the request, so no path,
// query or body can reach another organization's records. What each role may do is said per kind below; a kind not listed is
// not found.
//
// The session's organization is the one last switched to, perhaps in another tab. So the page names the organization it shows
// (header omnie-organization), and if that is no longer the session's the request is answered 409 `organization_changed`
// before the store is reached: a calculation is never saved into an organization the person isn't looking at. Every answer
// says whose records it is (the same header). A request that names none (not the page's) is answered for the session's.

import { readCalculation, storedFigures } from "@omnie/finance";
import type { Role } from "./constants.ts";
import { badRequest, type Ctx, forbidden, notFound, readJson } from "./ctx.ts";
import type { Env } from "./env.ts";
import type { Session } from "./session.ts";
import type { Actor, OrgRecords, RecordHead, Written } from "./store/records.ts";
import { json } from "./util.ts";

/** A record's body is bounded: a calculation with every type and line fits well inside. */
export const RECORD_BODY_BYTES = 256 * 1024;
/** And so is its nesting, so a body can't be made to cost the parser more than its size. */
const MAX_DEPTH = 24;

interface Kind {
  readonly read: readonly Role[];
  readonly write: readonly Role[];
  /** Approving freezes a record (a sold calculation, a signed change order), with who approved it, in which role and why
   * (FIN-002). It is a person's act: no integration or agent role is ever given it (FIN-014). */
  readonly approve: readonly Role[];
  /** Checks a body of the kind and gives what is kept: the body as read, with what the server works out itself (a
   * calculation's figures, so a frozen one carries the figures the server worked out, never the client's). Problems
   * are answered 400 `bad_record`. A kind without it keeps any JSON object. */
  readonly prepare?: (body: Record<string, unknown>) => Prepared;
}

type Prepared =
  | { readonly ok: true; readonly body: Record<string, unknown> }
  | { readonly ok: false; readonly problems: readonly unknown[] };

/** A calculation (module 1): read in full, and its figures worked out by the engine in @omnie/finance. */
function prepareCalculation(body: Record<string, unknown>): Prepared {
  const read = readCalculation(body);
  if (!read.ok) return read;
  return { ok: true, body: { ...read.calculation, figures: storedFigures(read.figures) } };
}

const EVERYONE_BUT_INTEGRATION: readonly Role[] = ["organization-admin", "management", "finance", "project-manager", "sales", "auditor"];

export const KINDS: Readonly<Record<string, Kind>> = {
  // The sales calculation and its offer (module 1).
  calculation: {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager", "sales"],
    approve: ["management", "finance"],
    prepare: prepareCalculation,
  },
};

const AUDIT_READERS: readonly Role[] = ["organization-admin", "management", "finance", "auditor"];

/** The session's organization's store, or null where the Worker has none bound (a portal without ADR-0010's binding). */
export function storeOf(env: Env, orgId: string): OrgRecords | null {
  const namespace = env.ORG_STORE;
  if (!namespace) return null;
  const eu = namespace.jurisdiction("eu");
  return eu.get(eu.idFromName(orgId)) as unknown as OrgRecords;
}

const RECORD_PATH = /^\/api\/records\/([a-z-]{1,40})(?:\/([0-9a-f-]{36})(?:\/(history|approve))?)?$/;

export function isRecordsPath(path: string): boolean {
  return path === "/api/records-audit" || RECORD_PATH.test(path);
}

export async function recordsRoute(ctx: Ctx): Promise<Response> {
  const session = ctx.session;
  if (!session) return forbidden();
  const response = await answer(ctx, session);
  response.headers.set("omnie-organization", session.orgId);
  return response;
}

async function answer(ctx: Ctx, session: Session): Promise<Response> {
  const named = ctx.request.headers.get("omnie-organization");
  if (named !== null && named !== session.orgId) return json({ error: "organization_changed" }, 409);
  const store = storeOf(ctx.env, session.orgId);
  if (!store) return json({ error: "store_unavailable" }, 503);
  const method = ctx.request.method;
  const path = ctx.url.pathname;

  if (path === "/api/records-audit") {
    if (method !== "GET") return notFound();
    if (!AUDIT_READERS.includes(session.role)) return forbidden();
    const limit = Number(ctx.url.searchParams.get("limit") ?? "100");
    const events = await store.audit(Number.isFinite(limit) ? limit : 100);
    return json({ events });
  }

  const match = RECORD_PATH.exec(path);
  const kindName = match?.[1];
  const kind = kindName ? KINDS[kindName] : undefined;
  if (!match || !kindName || !kind) return notFound();
  const id = match[2];
  const action = match[3];
  const may = (roles: readonly Role[]) => roles.includes(session.role);
  if (!may(kind.read)) return forbidden();
  const actor: Actor = { id: session.userId, name: session.displayName };
  const at = new Date(ctx.deps.now()).toISOString();

  if (!id) {
    if (method === "GET") {
      const project = ctx.url.searchParams.get("project");
      const records = await store.list(kindName, project === null ? undefined : project);
      return json({ records, names: await names(ctx, records) });
    }
    if (method === "POST") {
      if (!may(kind.write)) return forbidden();
      const input = await recordInput(ctx);
      if (typeof input === "string") return badRequest(input);
      const prepared = kind.prepare ? kind.prepare(input.body) : { ok: true as const, body: input.body };
      if (!prepared.ok) return json({ error: "bad_record", problems: prepared.problems.slice(0, 20) }, 400);
      return written(ctx, await store.create({ kind: kindName, ...input, body: prepared.body, actor, at }), 201);
    }
    return notFound();
  }

  if (!action) {
    if (method === "GET") {
      const asked = ctx.url.searchParams.get("version");
      const n = asked === null ? undefined : Number(asked);
      if (n !== undefined && !(Number.isInteger(n) && n >= 1)) return badRequest("bad_version");
      const found = await store.get(kindName, id, n);
      if (!found) return notFound();
      return json({ ...found, names: await names(ctx, [found.head]) });
    }
    if (method === "PUT") {
      if (!may(kind.write)) return forbidden();
      const input = await recordInput(ctx, true);
      if (typeof input === "string") return badRequest(input);
      const prepared = kind.prepare ? kind.prepare(input.body) : { ok: true as const, body: input.body };
      if (!prepared.ok) return json({ error: "bad_record", problems: prepared.problems.slice(0, 20) }, 400);
      const { expected, ...rest } = input;
      return written(ctx, await store.save({ kind: kindName, id, expected: expected ?? 0, ...rest, body: prepared.body, actor, at }));
    }
    return notFound();
  }

  if (action === "history" && method === "GET") {
    const versions = await store.history(kindName, id);
    return versions ? json({ versions }) : notFound();
  }
  if (action === "approve" && method === "POST") {
    if (!may(kind.approve)) return forbidden();
    const body = await readJson(ctx.request);
    const expected = body?.version;
    if (!Number.isInteger(expected) || (expected as number) < 1) return badRequest("bad_version");
    const note = body?.note;
    if (typeof note !== "string" || !plainText(note, 500) || note.trim() === "") return badRequest("bad_note");
    const approval = { kind: kindName, id, expected: expected as number, actor, role: session.role, note: note.trim(), at };
    return written(ctx, await store.approve(approval));
  }
  return notFound();
}

async function written(ctx: Ctx, result: Written, status = 200): Promise<Response> {
  if (result.ok) return json({ record: result.head, names: await names(ctx, [result.head]) }, status);
  if (result.error === "not-found") return notFound();
  // The head as it is now, so the page can say who saved in between, and offer theirs.
  const error = result.error === "conflict" ? "version_conflict" : "record_approved";
  return json({ error, record: result.head, names: await names(ctx, [result.head]) }, 409);
}

/** The display names of the people a list of records names, from the portal's own users: the store keeps their IDs. */
async function names(ctx: Ctx, records: readonly RecordHead[]): Promise<Record<string, string>> {
  const ids = [...new Set(records.flatMap((r) => [r.createdBy, r.updatedBy, ...(r.approvedBy ? [r.approvedBy] : [])]))];
  if (ids.length === 0) return {};
  const rows = await ctx.env.DB.prepare("SELECT id, display_name FROM users WHERE id IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(ids))
    .all<{ id: string; display_name: string }>();
  return Object.fromEntries(rows.results.map((r) => [r.id, r.display_name]));
}

interface RecordInput {
  readonly title: string;
  readonly project: string | null;
  readonly body: Record<string, unknown>;
  readonly note: string | null;
  readonly expected?: number;
}

/** A create's or save's body, checked: a title, a project number or null, the record's own body (a JSON object within the
 * bounds), a note, and for a save the version it was made from. A string is the error code. */
async function recordInput(ctx: Ctx, save = false): Promise<RecordInput | string> {
  const raw = await readJson(ctx.request, RECORD_BODY_BYTES);
  if (!raw) return "bad_body";
  const { title, project, body, note, version } = raw;
  if (typeof title !== "string" || !plainText(title, 200) || title.trim() === "") return "bad_title";
  if (!(project === null || (typeof project === "string" && plainText(project, 40) && project.trim() !== ""))) return "bad_project";
  if (body === null || typeof body !== "object" || Array.isArray(body) || depth(body) > MAX_DEPTH) return "bad_body";
  if (!(note === undefined || note === null || (typeof note === "string" && plainText(note, 500)))) return "bad_note";
  if (save && !(Number.isInteger(version) && (version as number) >= 1)) return "bad_version";
  return {
    title: title.trim(),
    project: project === null ? null : project.trim(),
    body: body as Record<string, unknown>,
    note: typeof note === "string" && note.trim() !== "" ? note.trim() : null,
    ...(save ? { expected: version as number } : {}),
  };
}

/** Text a person typed: at most `max` characters, and no control characters (a line break in a note is allowed). */
function plainText(value: string, max: number): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  return value.length <= max && !/[\u0000-\u0009\u000b-\u001f\u007f]/.test(value);
}

function depth(value: unknown, at = 0): number {
  if (at > MAX_DEPTH || value === null || typeof value !== "object") return at;
  let deepest = at;
  for (const child of Object.values(value)) deepest = Math.max(deepest, depth(child, at + 1));
  return deepest;
}
