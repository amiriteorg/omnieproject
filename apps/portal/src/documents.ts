// A project's documents over HTTP (ADR-0013), under /api/documents. Off until DOCUMENTS is "on" (src/env.ts): then nothing here
// answers and nothing is kept.
//
//   GET  /api/documents?project=036      what there is, never the files
//   POST /api/documents                  a file with what is said of it, or a link; 201 with what was kept
//   GET  /api/documents/<id>             the file
//   PUT  /api/documents/<id>/crew        {crew}: whether the project's fitters see it
//   POST /api/documents/<id>/erase       {note}: whole and for good, by who put it there or an administrator
//
// The office's four roles read, add and share them, and an auditor reads. An administrator who is none of them is told only
// which there are, to erase one. A fitter reads those shared with the crew, on the projects they are on now or are to be; one
// that isn't theirs to see answers as one that isn't there.
//
// A file and what is said of it travel as one body, so a name is in no address and no log. What a file is, is read from its
// bytes; it is answered as bytes and never as a page. Nothing here opens it, and no one has looked for malware in it.

import { DOCUMENT_LIMITS, documentType, packed, readDocumentAbout, unpacked } from "@omnie/finance";
import type { Role } from "./constants.ts";
import { badRequest, boundedBytes, type Ctx, forbidden, notFound, readJson } from "./ctx.ts";
import { holds, type Session } from "./session.ts";
import type { DocumentHead, OrgDocuments } from "./store/documents.ts";
import { json } from "./util.ts";

const WRITERS: readonly Role[] = ["management", "finance", "project-manager", "sales"];
const READERS: readonly Role[] = [...WRITERS, "auditor"];
const ERASER: Role = "organization-admin";
const TRAIL_READERS: readonly Role[] = [ERASER, "auditor"];
const FITTER: Role = "fitter";

const PATH = /^\/api\/documents(?:\/([0-9a-f-]{36})(?:\/(crew|erase))?)?$/;
export const isDocumentsPath = (path: string): boolean => PATH.test(path);

/** What is said of a file may take beside the file itself. */
const BESIDE = 20_000;

const reason = (v: unknown): string | null =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  typeof v === "string" && v.length <= DOCUMENT_LIMITS.note && !/[\u0000-\u001f\u007f]/.test(v) && v.trim() !== "" ? v.trim() : null;

/** A document as a person is told of it: whether they may erase it, and not who by ID put it there. */
const told = (session: Session, { createdBy, ...rest }: DocumentHead) => ({ ...rest, mine: createdBy === session.userId });

/** `projects`: those the signed-in person is on, now or later. Asked for a fitter only. */
export async function documentsAnswer(
  ctx: Ctx,
  session: Session,
  store: OrgDocuments,
  projects: () => Promise<ReadonlySet<string>>,
): Promise<Response> {
  const method = ctx.request.method;
  const [, id, action] = PATH.exec(ctx.url.pathname) ?? [];
  const may = (roles: readonly Role[]) => holds(session, roles);
  const fitter = session.role === FITTER;
  const actor = { id: session.userId, name: session.displayName };
  const at = new Date(ctx.deps.now()).toISOString();
  if (!may(READERS) && session.role !== ERASER && !fitter) return forbidden();

  if (!id) {
    if (method === "GET") {
      const project = ctx.url.searchParams.get("project") ?? undefined;
      const { documents, erased } = await store.documents(project);
      if (fitter) {
        const on = await projects();
        // Without who put it there, and without what isn't theirs: not that it is there either.
        const seen = documents.filter((d) => d.crew && on.has(d.project));
        return json({ documents: seen.map((d) => ({ ...told(session, d), createdByName: "" })) });
      }
      return json({ documents: documents.map((d) => told(session, d)), ...(may(TRAIL_READERS) ? { erased } : {}) });
    }
    if (method !== "POST") return notFound();
    if (!may(WRITERS)) return forbidden();
    const body = await boundedBytes(ctx.request, DOCUMENT_LIMITS.file + BESIDE);
    if (!body) return json({ error: "document_too_large" }, 413);
    const read = unpacked(body, BESIDE);
    if (!read) return badRequest("bad_body");
    const said = readDocumentAbout(read.said);
    if (!said.ok) return json({ error: "bad_document", problems: said.problems }, 400);
    const { about } = said;
    // A file or a link: both, or neither, is neither.
    if ((about.link === null) !== read.file.length > 0) return badRequest("bad_body");
    const type = about.link === null ? documentType(read.file) : null;
    if (about.link === null && type === null) return badRequest("document_type");
    const got = await store.createDocument({ about, file: type ? { type, bytes: read.file } : null, actor, at });
    if (got.ok) return json({ document: told(session, got.head) }, 201);
    return json({ error: `document_${got.error.replaceAll("-", "_")}` }, 413);
  }

  const found = await store.documentHead(id);
  if (action === "erase") {
    if (method !== "POST") return notFound();
    if (fitter || !(session.role === ERASER || may(WRITERS))) return forbidden();
    if (!found) return notFound();
    if (session.role !== ERASER && found.createdBy !== session.userId) return forbidden();
    const note = reason((await readJson(ctx.request))?.note);
    if (!note) return badRequest("bad_note");
    return (await store.eraseDocument({ id, note, actor, at })) ? json({ erased: true }) : notFound();
  }
  if (action === "crew") {
    if (method !== "PUT") return notFound();
    if (!may(WRITERS)) return forbidden();
    const crew = (await readJson(ctx.request))?.crew;
    if (typeof crew !== "boolean") return badRequest();
    const head = await store.shareDocument({ id, crew, actor, at });
    return head ? json({ document: told(session, head) }) : notFound();
  }
  if (method !== "GET") return notFound();
  if (fitter) {
    if (!found?.crew || !(await projects()).has(found.project)) return notFound();
  } else if (!may(READERS)) return forbidden();
  const file = found ? await store.documentFile(id) : null;
  if (!found || !file) return notFound();
  return new Response(packed({ type: found.type }, file), { headers: { "content-type": "application/octet-stream" } });
}
