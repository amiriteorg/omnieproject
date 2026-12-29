// A project's documents (ADR-0013), in the store and over HTTP: a file comes back as it came, an erased one is gone whole, a
// fitter sees only what is shared on the projects they are on, and with the switch off there is nothing. Invented data only;
// the "files" are a PDF's first bytes and noise, as nothing here opens one.
import { DOCUMENT_LIMITS, type DocumentAbout, packed, unpacked } from "@omnie/finance";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DocumentStore, PROJECT_DOCUMENTS } from "../src/store/documents.ts";
import { memoryStore } from "./store-sqlite.ts";
import { createWorld, type Person, type World } from "./world.ts";

const anna = { id: "user-anna", name: "Anna Invented" };
const AT = "2026-12-14T09:00:00.000Z";
const LATER = "2026-12-14T10:00:00.000Z";
const ABOUT: DocumentAbout = { name: "Facade Prøvevej.pdf", project: "036", kind: "drawing", crew: false, link: null };
const LINK = "https://prove.sharepoint.example/036/Kontrakt.pdf";
function pdf(size: number, seed = 1): Uint8Array<ArrayBuffer> {
  const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 31 + (i >> 8) + seed) % 256);
  bytes.set(new TextEncoder().encode("%PDF-1.7"));
  return bytes;
}

describe("the store", () => {
  const input = (over: Partial<DocumentAbout> = {}, bytes: Uint8Array | null = pdf(50)) => ({
    about: { ...ABOUT, ...over },
    file: bytes ? { type: "pdf" as const, bytes } : null,
    actor: anna,
    at: AT,
  });
  async function kept(bytes = pdf(50)) {
    const { store, sql } = await memoryStore();
    const made = await store.createDocument(input({}, bytes));
    if (!made.ok) throw new Error(made.error);
    return { store, sql, id: made.head.id, head: made.head };
  }

  it("gives a file back byte for byte, whatever it weighs", async () => {
    for (const size of [8, 999_999, 1_000_000, 1_000_001, 2_500_001]) {
      const bytes = pdf(size);
      const { store, id, head } = await kept(bytes);
      expect(head).toMatchObject({ ...ABOUT, type: "pdf", size, createdByName: anna.name });
      expect(Buffer.compare(Buffer.from((await store.documentFile(id)) ?? []), Buffer.from(bytes))).toBe(0);
    }
  });

  it("keeps a link as a link, with no file", async () => {
    const { store } = await kept();
    const made = await store.createDocument(input({ link: LINK, kind: "contract" }, null));
    expect(made).toMatchObject({ ok: true, head: { link: LINK, type: null, size: null } });
    expect(await store.documentFile(made.ok ? made.head.id : "")).toBeNull();
  });

  it("lists one project's, or every one's, the newest first", async () => {
    const { store, id } = await kept();
    const other = await store.createDocument({ ...input({ project: "038" }), at: LATER });
    expect((await store.documents()).documents.map((x) => x.id)).toEqual([other.ok ? other.head.id : "", id]);
    expect((await store.documents("036")).documents.map((x) => x.id)).toEqual([id]);
  });

  it("takes no more than there is room for, in all and on a project", async () => {
    const { store, sql } = await memoryStore();
    const small = new DocumentStore(sql, 100);
    expect(await small.createDocument(input({}, pdf(60)))).toMatchObject({ ok: true });
    expect(await small.createDocument(input({}, pdf(60)))).toEqual({ ok: false, error: "store-full" });
    expect(await store.createDocument(input({}, pdf(DOCUMENT_LIMITS.file + 1)))).toEqual({ ok: false, error: "too-large" });
    for (let n = 1; n < PROJECT_DOCUMENTS; n++) await store.createDocument(input({ link: LINK }, null));
    expect(await store.createDocument(input({ link: LINK }, null))).toEqual({ ok: false, error: "too-many" });
    expect(await store.createDocument(input({ link: LINK, project: "038" }, null))).toMatchObject({ ok: true });
  });

  it("is shared with the crew and taken back, each time in the trail", async () => {
    const { store, sql, id } = await kept();
    expect(await store.shareDocument({ id, crew: true, actor: anna, at: LATER })).toMatchObject({ crew: true });
    expect(await store.shareDocument({ id, crew: true, actor: anna, at: LATER })).toMatchObject({ crew: true });
    expect(await store.shareDocument({ id, crew: false, actor: anna, at: LATER })).toMatchObject({ crew: false });
    expect(await store.shareDocument({ id: crypto.randomUUID(), crew: true, actor: anna, at: LATER })).toBeNull();
    expect(sql.all("SELECT action FROM document_event ORDER BY seq").map((r) => r.action)).toEqual(["create", "share", "unshare"]);
  });

  it("erases one whole: its file, its name and its link; what stays is who, when and why", async () => {
    const { store, sql, id } = await kept(pdf(1_500_000));
    const other = await store.createDocument(input({}, pdf(70)));
    expect(await store.eraseDocument({ id, note: "Kunden bad om det", actor: anna, at: LATER })).toBe(true);
    expect(await store.documentHead(id)).toBeNull();
    expect(await store.documentFile(id)).toBeNull();
    expect(await store.eraseDocument({ id, note: "Igen", actor: anna, at: LATER })).toBe(false);
    expect(await store.shareDocument({ id, crew: true, actor: anna, at: LATER })).toBeNull();
    const { documents, erased } = await store.documents("036");
    expect(documents.map((x) => x.id)).toEqual([other.ok ? other.head.id : ""]);
    expect(erased).toEqual([{ id, project: "036", at: LATER, byName: anna.name, note: "Kunden bad om det" }]);
    expect(sql.all("SELECT 1 AS x FROM document_piece WHERE document = ?", id)).toEqual([]);
    const left = JSON.stringify([sql.all("SELECT * FROM document WHERE id = ?", id), sql.all("SELECT * FROM document_event")]);
    expect(left).not.toMatch(/Prøve|sharepoint/);
  });

  it("holds the rules against SQL that goes around the code (OMN13)", async () => {
    const { store, sql, id } = await kept();
    const refused = (statement: string, code: RegExp) => expect(() => sql.db.exec(statement), statement).toThrow(code);
    refused("DELETE FROM document", /OMN13/);
    refused("DELETE FROM document_piece", /OMN13/);
    refused("UPDATE document_piece SET bytes = x'00'", /OMN13/);
    refused("UPDATE document SET name = 'x'", /OMN13/);
    refused("UPDATE document SET project = '038'", /OMN13/);
    refused("UPDATE document SET created_by = 'x'", /OMN13/);
    refused("UPDATE document SET link = 'https://x.example'", /CHECK|OMN13/);
    refused("DELETE FROM document_event", /OMN04/);
    refused("UPDATE document_event SET actor = 'x'", /OMN04/);
    refused("INSERT OR REPLACE INTO document_piece SELECT document, n, x'00' FROM document_piece", /OMN13/);
    const erase =
      "UPDATE document SET name = NULL, type = NULL, size = NULL, sha256 = NULL, erased_at = 'x', erased_by = 'x', erased_by_name = 'x'";
    refused(erase, /CHECK/);
    refused(`${erase}, erased_note = ' '`, /CHECK/);
    refused("UPDATE document SET erased_at = 'x', erased_by = 'x', erased_by_name = 'x', erased_note = 'x'", /CHECK/);
    await store.eraseDocument({ id, note: "Slut", actor: anna, at: LATER });
    refused("UPDATE document SET erased_at = NULL, name = 'x', link = 'https://x.example'", /OMN13/);
    refused(`INSERT INTO document_piece (document, n, bytes) VALUES ('${id}', 0, x'00')`, /OMN13/);
  });
});

describe("over HTTP", () => {
  let world: World;
  beforeAll(async () => {
    world = await createWorld();
  });
  afterAll(() => world.close());
  beforeEach(async () => {
    await world.reset();
    world.env.DOCUMENTS = "on";
  });

  async function office() {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const join = (role: string, name: string) => world.join(admin, orgId, `${role}@alpha.test`, role as "sales", name);
    return {
      admin,
      sales: await join("sales", "Sara Sales"),
      manager: await join("project-manager", "Pia Projekt"),
      auditor: await join("auditor", "Rie Revisor"),
      fitter: await join("fitter", "Ada Montør"),
    };
  }
  const add = (person: Person, over: object = {}, bytes: Uint8Array = pdf(1_200_000)) =>
    person.client.request("/api/documents", { method: "POST", body: packed({ ...ABOUT, ...over }, bytes) });
  const crew = (person: Person, project: string, user: string, from: string, to: string | null) =>
    person.client.post("/api/records/crew", {
      project,
      title: "Hold",
      body: { format: 1, projectName: "Prøvevej", people: [{ user, name: "Ada Montør", from, to }] },
    });
  const names = async (person: Person, project = "036") =>
    (await person.client.get(`/api/documents?project=${project}`)).json.documents.map((x: { name: string }) => x.name);

  it("is added by one and opened by another as it came, never as a page", async () => {
    const { sales, manager, auditor } = await office();
    const bytes = pdf(1_200_000);
    const made = await add(sales, {}, bytes);
    expect(made).toMatchObject({ status: 201, json: { document: { ...ABOUT, type: "pdf", mine: true, createdByName: "Sara Sales" } } });
    expect(made.json.document.createdBy).toBeUndefined();
    const got = await manager.client.get(`/api/documents/${made.json.document.id}`);
    expect(got.headers.get("content-type")).toBe("application/octet-stream");
    expect(got.headers.get("cache-control")).toBe("no-store");
    expect(got.headers.get("x-content-type-options")).toBe("nosniff");
    expect(unpacked(got.bytes)).toEqual({ said: { type: "pdf" }, file: bytes });
    expect((await auditor.client.get(`/api/documents/${made.json.document.id}`)).status).toBe(200);
    expect((await add(auditor)).status).toBe(403);
    expect((await manager.client.get("/api/documents?project=036")).json).toMatchObject({ documents: [{ name: ABOUT.name, mine: false }] });
  });

  it("a fitter sees only what is shared, on the projects they are on now or are to be", async () => {
    const { sales, manager, fitter } = await office();
    const ids: Record<string, string> = {};
    for (const [project, shared] of [
      ["036", true],
      ["036", false],
      ["038", true],
      ["039", true],
      ["041", true],
    ] as const)
      ids[`${project}-${shared}`] = (await add(sales, { project, crew: shared, name: `${project}-${shared}` }, pdf(90))).json.document.id;
    const today = new Date(world.time).toISOString().slice(0, 10);
    const day = (n: number) => new Date(world.time + n * 86_400_000).toISOString().slice(0, 10);
    for (const [project, from, to] of [
      ["036", day(-9), null],
      ["038", day(-30), day(-1)],
      ["039", day(20), null],
    ] as const)
      expect((await crew(manager, project, fitter.userId, from, to)).status, `${project} ${today}`).toBe(201);
    const list = (await fitter.client.get("/api/documents")).json;
    expect(list.documents.map((x: { name: string }) => x.name).sort()).toEqual(["036-true", "039-true"]);
    expect(list.erased).toBeUndefined();
    // Not who put it there, and nothing of the ones that aren't theirs.
    // The random ids are looked for by themselves: one can hold "038" by chance.
    const said = JSON.stringify(list, (key, value) => (key === "id" ? undefined : value));
    expect(said).not.toMatch(/Sara|036-false|038|041/);
    expect(list.documents.map((x: { id: string }) => x.id).sort()).toEqual([ids["036-true"], ids["039-true"]].sort());
    expect(await names(fitter, "038")).toEqual([]);
    for (const [key, status] of [
      ["036-true", 200],
      ["039-true", 200],
      ["036-false", 404],
      ["038-true", 404],
      ["041-true", 404],
    ] as const)
      expect((await fitter.client.get(`/api/documents/${ids[key]}`)).status, key).toBe(status);
    // Taken back, it is gone from them at once.
    expect(
      (await sales.client.request(`/api/documents/${ids["036-true"]}/crew`, { method: "PUT", json: { crew: false } })).json.document.crew,
    ).toBe(false);
    expect((await fitter.client.get(`/api/documents/${ids["036-true"]}`)).status).toBe(404);
    // And they change nothing.
    expect((await add(fitter)).status).toBe(403);
    expect((await fitter.client.request(`/api/documents/${ids["039-true"]}/crew`, { method: "PUT", json: { crew: false } })).status).toBe(
      403,
    );
    expect((await fitter.client.post(`/api/documents/${ids["039-true"]}/erase`, { note: "Væk" })).status).toBe(403);
  });

  it("is erased by who put it there or an administrator, with a reason; the administrator never opens it", async () => {
    const { admin, sales, manager, auditor } = await office();
    const { id } = (await add(sales)).json.document;
    const second = (await add(sales)).json.document.id;
    const erase = (person: Person, of: string, note: unknown) => person.client.post(`/api/documents/${of}/erase`, { note });
    expect((await admin.client.get(`/api/documents/${id}`)).status).toBe(403);
    expect((await admin.client.get("/api/documents")).json).toMatchObject({ documents: [{}, {}], erased: [] });
    expect((await erase(manager, id, "Væk")).status).toBe(403);
    expect((await erase(auditor, id, "Væk")).status).toBe(403);
    expect((await erase(sales, id, " ")).json.error).toBe("bad_note");
    expect((await erase(sales, id, "Forkert fil")).status).toBe(200);
    expect((await erase(admin, second, "Kunden bad om det")).status).toBe(200);
    expect((await sales.client.get(`/api/documents/${id}`)).status).toBe(404);
    expect((await sales.client.get("/api/documents")).json).toEqual({ documents: [] });
    expect((await auditor.client.get("/api/documents")).json.erased.map((x: { note: string }) => x.note).sort()).toEqual([
      "Forkert fil",
      "Kunden bad om det",
    ]);
  });

  it("is one organization's own", async () => {
    const { sales } = await office();
    const path = `/api/documents/${(await add(sales)).json.document.id}`;
    const beta = await world.organization("Beta", "admin@beta.test");
    const boss = await world.join(beta.admin, beta.orgId, "boss@beta.test", "management", "Bo Beta");
    expect(await names(boss)).toEqual([]);
    expect((await boss.client.get(path)).status).toBe(404);
    expect((await boss.client.request(`${path}/crew`, { method: "PUT", json: { crew: true } })).status).toBe(404);
    expect((await beta.admin.client.post(`${path}/erase`, { note: "Væk" })).status).toBe(404);
    expect((await sales.client.get(path)).status).toBe(200);
  });

  it("takes a file that is what it says, or a link, and never both or neither", async () => {
    const { sales } = await office();
    const refused = async (got: ReturnType<typeof add>, status: number, error: string) =>
      expect(await got).toMatchObject({ status, json: { error } });
    await refused(add(sales, {}, new TextEncoder().encode("<script>alert(1)</script>")), 400, "document_type");
    await refused(add(sales, { name: "tegning.pdf" }, new TextEncoder().encode("MZ not a pdf")), 400, "document_type");
    await refused(add(sales, {}, new Uint8Array(0)), 400, "bad_body");
    await refused(add(sales, { link: LINK }), 400, "bad_body");
    await refused(add(sales, { link: "javascript:alert(1)" }, new Uint8Array(0)), 400, "bad_document");
    await refused(add(sales, { kind: "invoice" }), 400, "bad_document");
    await refused(add(sales, { more: 1 }), 400, "bad_document");
    await refused(add(sales, {}, pdf(DOCUMENT_LIMITS.file + 1)), 413, "document_too_large");
    await refused(add(sales, {}, pdf(DOCUMENT_LIMITS.file + 100_000)), 413, "document_too_large");
    expect(await add(sales, { link: LINK }, new Uint8Array(0))).toMatchObject({
      status: 201,
      json: { document: { link: LINK, type: null } },
    });
    expect(await names(sales)).toEqual([ABOUT.name]);
  });

  it("isn't there with the switch off, whoever asks, and the page isn't told of it", async () => {
    const { admin, sales } = await office();
    const { id } = (await add(sales)).json.document;
    expect((await sales.client.get("/api/session")).json.documents).toBe(true);
    delete world.env.DOCUMENTS;
    for (const person of [admin, sales]) {
      expect((await person.client.get("/api/documents")).status).toBe(404);
      expect((await person.client.get(`/api/documents/${id}`)).status).toBe(404);
      expect((await person.client.post(`/api/documents/${id}/erase`, { note: "Væk" })).status).toBe(404);
      expect((await person.client.get("/api/session")).json.documents).toBeUndefined();
    }
    expect((await add(sales)).status).toBe(404);
  });
});
