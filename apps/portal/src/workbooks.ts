// The organization's workbooks over HTTP (ADR-0012 step 3), under /api/workbooks. A workbook is seen whole or not at all:
// the office's four roles read and change one, an auditor reads, and an administrator, who is none of them, is told only
// which there are, so that they can erase one. A fitter is never told of any, not even a name.
//
// A file and what is said of it travel as one body (`packed` in @omnie/finance), so a customer's name is in no address and
// no log. Nothing here opens the file: a macro in it is never run, and it is never served as a page.

import {
  isExcelFile,
  packed,
  readWorkbookAbout,
  readWorkbookChanges,
  unpacked,
  WORKBOOK_LIMITS,
  type WorkbookAbout,
  type WorkbookChanges,
} from "@omnie/finance";
import type { Role } from "./constants.ts";
import { badRequest, boundedBytes, type Ctx, forbidden, notFound, readJson } from "./ctx.ts";
import type { Session } from "./session.ts";
import type { OrgWorkbooks, WorkbookWritten } from "./store/workbooks.ts";
import { json } from "./util.ts";

const WRITERS: readonly Role[] = ["management", "finance", "project-manager", "sales"];
const READERS: readonly Role[] = [...WRITERS, "auditor"];
const ERASER: Role = "organization-admin";
/** Who is told what stays of the erased. */
const TRAIL_READERS: readonly Role[] = [ERASER, "auditor"];

const PATH = /^\/api\/workbooks(?:\/([0-9a-f-]{36})(?:\/(history|erase))?)?$/;
export const isWorkbooksPath = (path: string): boolean => PATH.test(path);

const SHA256 = /^[0-9a-f]{64}$/;
/** What is said of a file may take beside the file itself. */
const BESIDE = WORKBOOK_LIMITS.changes + 100_000;

const note = (v: unknown): string | null | undefined => {
  if (v === undefined || v === null) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  if (typeof v !== "string" || v.length > WORKBOOK_LIMITS.note || /[\u0000-\u0009\u000b-\u001f\u007f]/.test(v)) return undefined;
  return v.trim() === "" ? null : v.trim();
};

interface Sent {
  readonly about: WorkbookAbout;
  readonly changes: WorkbookChanges;
  readonly note: string | null;
  readonly bytes: Uint8Array | null;
  /** For a save: the version it was made from, and the file it lies on where none goes along. */
  readonly version: unknown;
  readonly file: unknown;
}
/** A workbook as a page sends one, or why it isn't taken. */
async function sent(ctx: Ctx): Promise<Sent | Response> {
  const body = await boundedBytes(ctx.request, WORKBOOK_LIMITS.file + BESIDE);
  if (!body) return json({ error: "workbook_too_large" }, 413);
  const read = unpacked(body, BESIDE);
  if (!read) return badRequest("bad_body");
  const { about, changes, note: typed, version, file, ...rest } = read.said;
  if (Object.keys(rest).length > 0) return badRequest("bad_body");
  const said = readWorkbookAbout(about);
  if (!said.ok) return json({ error: "bad_workbook", problems: said.problems }, 400);
  const beside = readWorkbookChanges(changes);
  if (!beside.ok) return json({ error: "bad_workbook", problems: beside.problems.slice(0, 20) }, 400);
  const why = note(typed);
  if (why === undefined) return badRequest("bad_note");
  if (read.file.length > 0 && !isExcelFile(read.file)) return badRequest("not_excel");
  return { about: said.about, changes: beside.changes, note: why, bytes: read.file.length > 0 ? read.file : null, version, file };
}

function written(got: WorkbookWritten, status = 200): Response {
  if (got.ok) return json({ workbook: got.head, file: got.file }, status);
  switch (got.error) {
    case "not-found":
      return notFound();
    case "conflict":
      return json({ error: "workbook_conflict", workbook: got.head }, 409);
    case "no-such-file":
      return badRequest("bad_file");
    case "too-large":
      return json({ error: "workbook_too_large" }, 413);
    case "store-full":
      return json({ error: "workbook_store_full" }, 413);
  }
}

export async function workbooksAnswer(ctx: Ctx, session: Session, store: OrgWorkbooks): Promise<Response> {
  const method = ctx.request.method;
  const [, id, action] = PATH.exec(ctx.url.pathname) ?? [];
  const may = (roles: readonly Role[]) => roles.includes(session.role);
  const actor = { id: session.userId, name: session.displayName };
  const at = new Date(ctx.deps.now()).toISOString();
  if (!may(READERS) && session.role !== ERASER) return forbidden();

  if (!id) {
    if (method === "GET") {
      const { workbooks, erased } = await store.workbooks();
      return json({ workbooks, ...(may(TRAIL_READERS) ? { erased } : {}) });
    }
    if (method !== "POST") return notFound();
    if (!may(WRITERS)) return forbidden();
    const it = await sent(ctx);
    if (it instanceof Response) return it;
    if (!it.bytes) return badRequest("not_excel");
    return written(await store.createWorkbook({ about: it.about, bytes: it.bytes, changes: it.changes, note: it.note, actor, at }), 201);
  }

  if (action === "erase") {
    if (method !== "POST") return notFound();
    if (session.role !== ERASER) return forbidden();
    const why = note((await readJson(ctx.request))?.note);
    if (!why) return badRequest("bad_note");
    return (await store.eraseWorkbook({ id, note: why, actor, at })) ? json({ erased: true }) : notFound();
  }
  // From here on it is what the workbook holds.
  if (!may(READERS)) return forbidden();
  if (action === "history") {
    if (method !== "GET") return notFound();
    const versions = await store.workbookHistory(id);
    return versions ? json({ versions }) : notFound();
  }
  if (method === "GET") {
    const asked = ctx.url.searchParams.get("version");
    const n = asked === null ? undefined : Number(asked);
    if (n !== undefined && !(Number.isInteger(n) && n >= 1)) return badRequest("bad_version");
    const found = await store.workbook(id, n);
    if (!found) return notFound();
    const { bytes, head, ...rest } = found;
    return new Response(packed({ workbook: head, ...rest }, bytes), { headers: { "content-type": "application/octet-stream" } });
  }
  if (method !== "PUT") return notFound();
  if (!may(WRITERS)) return forbidden();
  const it = await sent(ctx);
  if (it instanceof Response) return it;
  if (!Number.isInteger(it.version) || (it.version as number) < 1) return badRequest("bad_version");
  const file = it.bytes ?? (typeof it.file === "string" && SHA256.test(it.file) ? it.file : null);
  if (!file) return badRequest("bad_file");
  const { about, changes } = it;
  return written(await store.saveWorkbook({ id, expected: it.version as number, about, changes, file, note: it.note, actor, at }));
}
