// The organization's workbooks (ADR-0012 step 3), in the store and over HTTP: the file comes back byte for byte, a save from an
// older version is refused with the newest, an erased one is gone whole, and who may do what. Invented data only; the "files"
// are a zip's first bytes and noise, as nothing here opens one.
import { packed, unpacked, WORKBOOK_LIMITS, type WorkbookAbout, type WorkbookChanges } from "@omnie/finance";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WorkbookStore } from "../src/store/workbooks.ts";
import { memoryStore } from "./store-sqlite.ts";
import { createWorld, type Person, type World } from "./world.ts";

const anna = { id: "user-anna", name: "Anna Invented" };
const bo = { id: "user-bo", name: "Bo Invented" };
const AT = "2026-12-14T09:00:00.000Z";
const LATER = "2026-12-14T10:00:00.000Z";
const ABOUT: WorkbookAbout = { name: "Tilbud Prøvevej 12.xlsx", project: "017", sheets: 3, formulas: 40, same: 39 };
const PLAIN: WorkbookChanges = { cells: [], looks: [] };
const changed = (v: number): WorkbookChanges => ({ cells: [{ s: 0, r: 2, c: 3, v, look: 1 }], looks: [] });
/** A file of `size` bytes, another for every `seed`. */
function file(size: number, seed = 1): Uint8Array<ArrayBuffer> {
  const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 31 + (i >> 8) + seed) % 256);
  bytes.set([0x50, 0x4b, 3, 4]);
  return bytes;
}

describe("the store", () => {
  async function kept(bytes = file(2_500_001)) {
    const { store, sql } = await memoryStore();
    const made = await store.createWorkbook({ about: ABOUT, bytes, changes: PLAIN, note: null, actor: anna, at: AT });
    if (!made.ok) throw new Error(made.error);
    const save = (expected: number, over: object = {}) =>
      store.saveWorkbook({
        id: made.head.id,
        expected,
        about: ABOUT,
        changes: changed(expected),
        file: made.file,
        note: null,
        actor: bo,
        at: LATER,
        ...over,
      });
    return { store, sql, bytes, id: made.head.id, sha: made.file, save };
  }
  const count = (sql: Awaited<ReturnType<typeof kept>>["sql"], table: string) => sql.all(`SELECT count(*) AS n FROM ${table}`)[0]?.n;

  it("gives a file back byte for byte, whatever it weighs, and keeps it once however often it is saved", async () => {
    for (const size of [5, 999_999, 1_000_000, 1_000_001, 2_500_001]) {
      const { store, id, bytes } = await kept(file(size));
      const got = await store.workbook(id);
      expect(got?.bytes.length).toBe(size);
      expect(Buffer.compare(Buffer.from(got?.bytes ?? []), Buffer.from(bytes))).toBe(0);
    }
    const { store, sql, id, sha, save } = await kept();
    expect(await save(1, { note: "Ny pris" })).toMatchObject({ ok: true, head: { version: 2, updatedByName: bo.name } });
    expect(count(sql, "workbook_piece")).toBe(3);
    expect(await store.workbook(id)).toMatchObject({ file: sha, changes: changed(1), shown: { version: 2, note: "Ny pris" } });
    expect(await store.workbook(id, 1)).toMatchObject({ changes: PLAIN, shown: { version: 1, byName: anna.name } });
    expect(await store.workbook(id, 3)).toBeNull();
    expect((await store.workbookHistory(id))?.map((v) => [v.version, v.byName])).toEqual([
      [2, bo.name],
      [1, anna.name],
    ]);
  });

  it("refuses a save from an older version, and one on a file it hasn't got", async () => {
    const { store, id, save } = await kept(file(50));
    await save(1);
    expect(await save(1)).toMatchObject({ ok: false, error: "conflict", head: { version: 2, updatedByName: bo.name } });
    expect(await save(2, { file: "0".repeat(64) })).toEqual({ ok: false, error: "no-such-file" });
    // Another workbook's file isn't this one's.
    const other = await store.createWorkbook({ about: ABOUT, bytes: file(60, 2), changes: PLAIN, note: null, actor: anna, at: AT });
    expect(await save(2, { file: other.ok ? other.file : "" })).toEqual({ ok: false, error: "no-such-file" });
    expect((await store.workbook(id))?.head.version).toBe(2);
  });

  it("keeps a new file for a new shape, and every version its own", async () => {
    const { store, id, bytes, save } = await kept(file(50));
    const shaped = file(70, 9);
    expect(await save(1, { file: shaped })).toMatchObject({ ok: true, head: { version: 2 } });
    expect((await store.workbook(id))?.bytes).toEqual(shaped);
    expect((await store.workbook(id, 1))?.bytes).toEqual(bytes);
  });

  it("takes no more than there is room for", async () => {
    const { sql } = await memoryStore();
    const small = new WorkbookStore(sql, 100);
    const put = (size: number, seed: number) =>
      small.createWorkbook({ about: ABOUT, bytes: file(size, seed), changes: PLAIN, note: null, actor: anna, at: AT });
    expect(await put(60, 1)).toMatchObject({ ok: true });
    expect(await put(60, 2)).toEqual({ ok: false, error: "store-full" });
    expect((await small.workbooks()).workbooks).toHaveLength(1);
    expect(await put(WORKBOOK_LIMITS.file + 1, 3)).toEqual({ ok: false, error: "too-large" });
  });

  it("erases a workbook whole: its file, every version, its name and its notes; what stays is who, when and why", async () => {
    const { store, sql, id, save } = await kept();
    const other = await store.createWorkbook({ about: ABOUT, bytes: file(50), changes: PLAIN, note: null, actor: anna, at: AT });
    await save(1, { note: "Til fru Prøve" });
    expect(await store.eraseWorkbook({ id, note: "Kunden bad om det", actor: anna, at: LATER })).toBe(true);
    expect(await store.workbook(id)).toBeNull();
    expect(await store.workbook(id, 1)).toBeNull();
    expect(await store.workbookHistory(id)).toBeNull();
    expect(await save(2)).toEqual({ ok: false, error: "not-found" });
    expect(await store.eraseWorkbook({ id, note: "Igen", actor: anna, at: LATER })).toBe(false);
    const { workbooks, erased } = await store.workbooks();
    // The other one is untouched.
    expect(workbooks.map((w) => w.id)).toEqual([other.ok ? other.head.id : ""]);
    expect(erased).toEqual([{ id, at: LATER, byName: anna.name, note: "Kunden bad om det" }]);
    for (const table of ["workbook_version", "workbook_piece", "workbook_file"])
      expect(sql.all(`SELECT 1 AS x FROM ${table} WHERE workbook = ?`, id)).toEqual([]);
    const left = JSON.stringify([sql.all("SELECT * FROM workbook WHERE id = ?", id), sql.all("SELECT * FROM workbook_event")]);
    expect(left).not.toMatch(/Prøve/);
    expect(sql.all("SELECT action, version FROM workbook_event WHERE workbook = ? ORDER BY seq", id)).toEqual([
      { action: "create", version: 1 },
      { action: "save", version: 2 },
      { action: "erase", version: 2 },
    ]);
  });

  it("holds the rules against SQL that goes around the code (OMN11)", async () => {
    const { store, sql, id, save } = await kept(file(50));
    await save(1);
    const refused = (statement: string, code: RegExp) => expect(() => sql.db.exec(statement), statement).toThrow(code);
    refused("DELETE FROM workbook", /OMN11/);
    refused("DELETE FROM workbook_version WHERE version = 1", /OMN11/);
    refused("DELETE FROM workbook_piece", /OMN11/);
    refused("DELETE FROM workbook_file", /OMN11/);
    refused("UPDATE workbook_piece SET bytes = x'00'", /OMN04/);
    refused("UPDATE workbook_version SET changes = '{}'", /OMN04/);
    refused("UPDATE workbook SET version = 4", /OMN03/);
    refused("UPDATE workbook SET version = 3, created_by = 'x'", /OMN01/);
    refused("DELETE FROM workbook_event", /OMN04/);
    refused("UPDATE workbook_event SET actor = 'x'", /OMN04/);
    const erase = "UPDATE workbook SET name = NULL, erased_at = 'x', erased_by = 'x', erased_by_name = 'x'";
    refused(erase, /CHECK/);
    refused(`${erase}, erased_note = '  '`, /CHECK/);
    refused(`${erase}, erased_note = 'x', project = '018'`, /OMN11/);
    refused("UPDATE workbook SET erased_at = 'x', erased_by = 'x', erased_by_name = 'x', erased_note = 'x'", /CHECK/);
    expect(count(sql, "workbook_version")).toBe(2);
    await store.eraseWorkbook({ id, note: "Slut", actor: anna, at: LATER });
    refused("UPDATE workbook SET name = 'x', erased_at = NULL, version = 3", /OMN11/);
    refused(`INSERT INTO workbook_file (workbook, sha256, size) VALUES ('${id}', '${"0".repeat(64)}', 5)`, /OMN11/);
  });
});

describe("over HTTP", () => {
  let world: World;
  beforeAll(async () => {
    world = await createWorld();
  });
  afterAll(() => world.close());
  beforeEach(() => world.reset());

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
  const send = (person: Person, method: "POST" | "PUT", path: string, said: object, bytes?: Uint8Array) =>
    person.client.request(path, { method, body: packed(said, bytes) });
  const share = (person: Person, over: object = {}, bytes: Uint8Array = file(1_200_000)) =>
    send(person, "POST", "/api/workbooks", { about: ABOUT, changes: PLAIN, ...over }, bytes);

  it("is shared by one, opened by another with the file as it came, and saved as a version", async () => {
    const { sales, manager, auditor } = await office();
    const bytes = file(1_200_000);
    const made = await share(sales, { note: " Første bud " }, bytes);
    expect(made).toMatchObject({ status: 201, json: { workbook: { ...ABOUT, version: 1, createdByName: "Sara Sales" } } });
    const path = `/api/workbooks/${made.json.workbook.id}`;
    const got = await manager.client.get(path);
    expect(got.headers.get("content-type")).toBe("application/octet-stream");
    expect(got.headers.get("cache-control")).toBe("no-store");
    const read = unpacked(got.bytes);
    expect(read?.said).toMatchObject({ workbook: ABOUT, shown: { version: 1, note: "Første bud" }, changes: PLAIN, file: made.json.file });
    expect(read?.file).toEqual(bytes);

    const save = (person: Person, version: number, v: number) =>
      send(person, "PUT", path, { about: ABOUT, changes: changed(v), version, file: made.json.file });
    expect(await save(manager, 1, 7)).toMatchObject({ status: 200, json: { workbook: { version: 2, updatedByName: "Pia Projekt" } } });
    // Sara's was made from the version before: refused, with who saved since.
    expect(await save(sales, 1, 8)).toMatchObject({
      status: 409,
      json: { error: "workbook_conflict", workbook: { version: 2, updatedByName: "Pia Projekt" } },
    });
    expect(unpacked((await auditor.client.get(path)).bytes)?.said).toMatchObject({ changes: changed(7) });
    expect(unpacked((await auditor.client.get(`${path}?version=1`)).bytes)?.said).toMatchObject({ changes: PLAIN });
    expect((await auditor.client.get(`${path}/history`)).json.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    expect((await save(auditor, 2, 9)).status).toBe(403);
    expect((await share(auditor)).status).toBe(403);
  });

  it("a fitter is never told of one, nor of its name; an administrator only which there are", async () => {
    const { admin, sales, fitter, auditor } = await office();
    const { id } = (await share(sales)).json.workbook;
    for (const path of ["/api/workbooks", `/api/workbooks/${id}`, `/api/workbooks/${id}/history`]) {
      const got = await fitter.client.get(path);
      expect(got.status, path).toBe(403);
      expect(got.text).not.toMatch(/Prøvevej/);
    }
    expect((await share(fitter)).status).toBe(403);
    expect((await admin.client.get("/api/workbooks")).json).toMatchObject({ workbooks: [{ id, name: ABOUT.name }], erased: [] });
    expect((await admin.client.get(`/api/workbooks/${id}`)).status).toBe(403);
    expect((await admin.client.get(`/api/workbooks/${id}/history`)).status).toBe(403);
    expect((await share(admin)).status).toBe(403);
    expect((await sales.client.get("/api/workbooks")).json.erased).toBeUndefined();
    expect((await auditor.client.get("/api/workbooks")).json.erased).toEqual([]);
  });

  it("is erased by an administrator alone, with a reason", async () => {
    const { admin, sales, manager } = await office();
    const { id } = (await share(sales)).json.workbook;
    const erase = (person: Person, note: unknown) => person.client.post(`/api/workbooks/${id}/erase`, { note });
    expect((await erase(sales, "Væk")).status).toBe(403);
    expect((await erase(manager, "Væk")).status).toBe(403);
    expect((await erase(admin, " ")).json.error).toBe("bad_note");
    expect((await erase(admin, "Kunden bad om det")).status).toBe(200);
    expect((await erase(admin, "Igen")).status).toBe(404);
    expect((await sales.client.get(`/api/workbooks/${id}`)).status).toBe(404);
    expect((await admin.client.get("/api/workbooks")).json).toMatchObject({ workbooks: [], erased: [{ id, note: "Kunden bad om det" }] });
  });

  it("is opened, shared and erased by an administrator who is in sales as well", async () => {
    const { orgId, admin } = await world.organization("Gamma", "admin@gamma.test");
    const role = { role: "organization-admin", officeRole: "sales" };
    expect((await admin.client.patch(`/api/organizations/${orgId}/members/${admin.userId}`, role)).status).toBe(200);
    const { id } = (await share(admin)).json.workbook;
    expect((await admin.client.get(`/api/workbooks/${id}`)).status).toBe(200);
    expect((await admin.client.post(`/api/workbooks/${id}/erase`, { note: "Kunden bad om det" })).status).toBe(200);
  });

  it("is one organization's own", async () => {
    const { sales } = await office();
    const made = (await share(sales)).json;
    const path = `/api/workbooks/${made.workbook.id}`;
    const beta = await world.organization("Beta", "admin@beta.test");
    const boss = await world.join(beta.admin, beta.orgId, "boss@beta.test", "management", "Bo Beta");
    expect((await boss.client.get("/api/workbooks")).json.workbooks).toEqual([]);
    expect((await boss.client.get(path)).status).toBe(404);
    expect((await beta.admin.client.post(`${path}/erase`, { note: "Væk" })).status).toBe(404);
    expect((await send(boss, "PUT", path, { about: ABOUT, changes: PLAIN, version: 1, file: made.file })).status).toBe(404);
    expect((await sales.client.get(path)).status).toBe(200);
  });

  it("takes only what is a workbook, and no more than it may weigh", async () => {
    const { sales } = await office();
    const refused = async (got: ReturnType<typeof share>, status: number, error: string) =>
      expect(await got).toMatchObject({ status, json: { error } });
    await refused(share(sales, {}, new TextEncoder().encode("<script>alert(1)</script>")), 400, "not_excel");
    await refused(share(sales, {}, new Uint8Array(0)), 400, "not_excel");
    await refused(share(sales, { about: { ...ABOUT, name: "" } }), 400, "bad_workbook");
    await refused(share(sales, { changes: { cells: [{ s: 0 }], looks: [] } }), 400, "bad_workbook");
    await refused(share(sales, { more: 1 }), 400, "bad_body");
    await refused(share(sales, { note: "x".repeat(501) }), 400, "bad_note");
    await refused(share(sales, {}, file(WORKBOOK_LIMITS.file + 1)), 413, "workbook_too_large");
    await refused(share(sales, {}, file(WORKBOOK_LIMITS.file + 2_000_000)), 413, "workbook_too_large");
    await refused(sales.client.request("/api/workbooks", { method: "POST", body: new Uint8Array([1, 2]) }), 400, "bad_body");
    const { workbook } = (await share(sales)).json;
    await refused(send(sales, "PUT", `/api/workbooks/${workbook.id}`, { about: ABOUT, changes: PLAIN, version: 1 }), 400, "bad_file");
    // From another site: refused before anything is read.
    const crossed = await sales.client.request("/api/workbooks", {
      method: "POST",
      body: packed({ about: ABOUT, changes: PLAIN }, file(50)),
      headers: { origin: "https://evil.test" },
    });
    expect(crossed.status).toBe(403);
    expect((await sales.client.get("/api/workbooks")).json.workbooks).toHaveLength(1);
  });
});
