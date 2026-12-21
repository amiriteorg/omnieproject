// The organization store (ADR-0010) on its own: versions, conflicts, approval, the audit trail, and the rules the schema enforces
// even against SQL that goes around the code. Invented data only.
import { describe, expect, it } from "vitest";
import { RecordStore } from "../src/store/records.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { memoryStore, nodeSql } from "./store-sqlite.ts";

const anna = { id: "user-anna", name: "Anna Invented" };
const bo = { id: "user-bo", name: "Bo Invented" };
const AT = "2026-12-14T09:00:00.000Z";
const LATER = "2026-12-14T10:00:00.000Z";
const APPROVAL = { actor: bo, role: "finance", note: "Solgt til kunden", at: LATER } as const;

async function withCalculation() {
  const { store, sql } = await memoryStore();
  const made = await store.create({
    kind: "calculation",
    project: null,
    title: "Testvej 1, tilbud",
    body: { types: [{ name: "Type A", lines: [{ text: "Værn", quantity: "7.1", price: "1550" }] }] },
    note: null,
    actor: anna,
    at: AT,
  });
  if (!made.ok) throw new Error("not made");
  return { store, sql, id: made.head.id };
}

describe("the schema", () => {
  it("migrates once, and again changes nothing", async () => {
    const { store, sql } = await memoryStore();
    await store.migrate(LATER);
    expect(sql.all("SELECT n FROM schema_migration")).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it("refuses a store whose applied migration has another form, changing nothing", async () => {
    const { store, sql } = await memoryStore();
    sql.db.exec("UPDATE schema_migration SET sha256 = '0000000000000000000000000000000000000000000000000000000000000000'");
    await expect(store.migrate(LATER)).rejects.toThrow(/applied in another form/);
  });

  it("refuses a store with a migration this code doesn't know", async () => {
    const { store, sql } = await memoryStore();
    sql.db.exec(`INSERT INTO schema_migration (n, sha256, at) VALUES (${MIGRATIONS.length + 1}, 'x', '${AT}')`);
    await expect(store.migrate(LATER)).rejects.toThrow(/doesn't know/);
  });

  it("applies a migration whole or not at all", async () => {
    const sql = nodeSql();
    sql.db.exec("CREATE TABLE record (x INTEGER)"); // in the way of the first statement's table
    await expect(new RecordStore(sql).migrate(AT)).rejects.toThrow();
    expect(sql.all("SELECT name FROM sqlite_master WHERE name = 'schema_migration'")).toEqual([]);
  });
});

describe("a record", () => {
  it("starts as a draft at version 1, kept with who made it and in the audit trail", async () => {
    const { store, id } = await withCalculation();
    const got = await store.get("calculation", id);
    expect(got?.head).toMatchObject({ version: 1, state: "draft", createdBy: anna.id, title: "Testvej 1, tilbud" });
    expect(got?.shown).toMatchObject({ version: 1, by: anna.id, byName: anna.name });
    expect(got?.body).toEqual({ types: [{ name: "Type A", lines: [{ text: "Værn", quantity: "7.1", price: "1550" }] }] });
    expect(await store.audit(10)).toEqual([expect.objectContaining({ action: "create", actor: anna.id, version: 1, id })]);
  });

  it("a save adds a version, and the earlier one is still there as it was", async () => {
    const { store, id } = await withCalculation();
    const saved = await store.save({
      kind: "calculation",
      id,
      expected: 1,
      project: "017",
      title: "Testvej 1, tilbud",
      body: { types: [] },
      note: "Type A taget ud",
      actor: bo,
      at: LATER,
    });
    expect(saved).toMatchObject({ ok: true, head: { version: 2, project: "017", updatedBy: bo.id, createdBy: anna.id } });
    expect((await store.get("calculation", id, 1))?.body).toMatchObject({ types: [{ name: "Type A" }] });
    expect((await store.get("calculation", id))?.body).toEqual({ types: [] });
    expect((await store.history("calculation", id))?.map((v) => [v.version, v.by, v.note])).toEqual([
      [2, bo.id, "Type A taget ud"],
      [1, anna.id, null],
    ]);
  });

  it("a save from a version that is no longer the head is refused, and nothing is written", async () => {
    const { store, id } = await withCalculation();
    const base = { kind: "calculation", id, project: null, title: "T", note: null, at: LATER } as const;
    expect(await store.save({ ...base, expected: 1, body: { by: "bo" }, actor: bo })).toMatchObject({ ok: true });
    const late = await store.save({ ...base, expected: 1, body: { by: "anna" }, actor: anna });
    expect(late).toMatchObject({ ok: false, error: "conflict", head: { version: 2, updatedBy: bo.id } });
    expect((await store.get("calculation", id))?.body).toEqual({ by: "bo" });
    expect(await store.history("calculation", id)).toHaveLength(2);
    expect(await store.audit(10)).toHaveLength(2);
  });

  it("approved at the version the approver saw, it is frozen", async () => {
    const { store, id } = await withCalculation();
    expect(await store.approve({ kind: "calculation", id, expected: 2, ...APPROVAL })).toMatchObject({
      ok: false,
      error: "conflict",
    });
    expect(await store.approve({ kind: "calculation", id, expected: 1, ...APPROVAL })).toMatchObject({
      ok: true,
      head: {
        state: "approved",
        version: 1,
        approvedBy: bo.id,
        approvedAt: LATER,
        approvedRole: "finance",
        approvedNote: "Solgt til kunden",
      },
    });
    const after = await store.save({
      kind: "calculation",
      id,
      expected: 1,
      project: null,
      title: "T",
      body: {},
      note: null,
      actor: anna,
      at: LATER,
    });
    expect(after).toMatchObject({ ok: false, error: "approved" });
    expect(await store.approve({ kind: "calculation", id, expected: 1, ...APPROVAL })).toMatchObject({ error: "approved" });
    expect((await store.audit(10)).map((e) => [e.action, e.actor, e.role, e.note])).toEqual([
      ["approve", bo.id, "finance", "Solgt til kunden"],
      ["create", anna.id, null, null],
    ]);
  });

  it("is listed by kind, and by project", async () => {
    const { store, id } = await withCalculation();
    await store.save({ kind: "calculation", id, expected: 1, project: "017", title: "T", body: {}, note: null, actor: anna, at: LATER });
    expect((await store.list("calculation")).map((r) => r.id)).toEqual([id]);
    expect(await store.list("calculation", "017")).toHaveLength(1);
    expect(await store.list("calculation", "018")).toHaveLength(0);
    expect(await store.list("change-order")).toHaveLength(0);
  });

  it("is read whole by kind, each at its head with that version's body, in one call", async () => {
    const { store, id } = await withCalculation();
    await store.save({
      kind: "calculation",
      id,
      expected: 1,
      project: "017",
      title: "T",
      body: { n: 2 },
      note: "to",
      actor: bo,
      at: LATER,
    });
    const read = await store.newest("calculation");
    expect(read.map((r) => [r.head.id, r.head.version, r.shown.version, r.shown.by, r.shown.note])).toEqual([[id, 2, 2, bo.id, "to"]]);
    expect(read[0]?.body).toEqual({ n: 2 });
    expect(read[0]).toEqual(await store.get("calculation", id));
    expect(await store.newest("change-order")).toEqual([]);
  });

  it("is unknown under another kind or ID", async () => {
    const { store, id } = await withCalculation();
    expect(await store.get("change-order", id)).toBeNull();
    expect(await store.get("calculation", crypto.randomUUID())).toBeNull();
    expect(await store.history("calculation", crypto.randomUUID())).toBeNull();
    expect(await store.get("calculation", id, 9)).toBeNull();
  });
});

describe("the rules the database keeps, against SQL that goes around the code", () => {
  const refused = (sql: ReturnType<typeof nodeSql>, statement: string, code: string) =>
    expect(() => sql.db.exec(statement)).toThrow(new RegExp(code));

  it("a saved version is never changed or deleted (OMN04)", async () => {
    const { sql, id } = await withCalculation();
    refused(sql, `UPDATE record_version SET body = '{}' WHERE id = '${id}'`, "OMN04");
    refused(sql, `DELETE FROM record_version WHERE id = '${id}'`, "OMN04");
  });

  it("the audit trail is append-only (OMN04)", async () => {
    const { sql } = await withCalculation();
    refused(sql, "UPDATE audit_event SET actor = 'someone'", "OMN04");
    refused(sql, "DELETE FROM audit_event", "OMN04");
  });

  it("a record is never deleted (OMN05)", async () => {
    const { sql, id } = await withCalculation();
    refused(sql, `DELETE FROM record WHERE id = '${id}'`, "OMN05");
  });

  it("a save raises the version by exactly one, and only the head takes a version (OMN03)", async () => {
    const { sql, id } = await withCalculation();
    refused(sql, `UPDATE record SET version = 3 WHERE id = '${id}'`, "OMN03");
    refused(sql, `UPDATE record SET title = 'x' WHERE id = '${id}'`, "OMN03");
    refused(
      sql,
      `INSERT INTO record_version (kind, id, version, body, sha256, at, by, by_name)
       VALUES ('calculation', '${id}', 5, '{}', '${"0".repeat(64)}', '${AT}', 'x', 'x')`,
      "OMN03",
    );
  });

  it("an approved record is never changed, and approving changes nothing but its state (OMN01)", async () => {
    const { store, sql, id } = await withCalculation();
    refused(sql, `UPDATE record SET state = 'approved', approved_at = '${AT}', approved_by = 'x', title = 'y' WHERE id = '${id}'`, "OMN01");
    await store.approve({ kind: "calculation", id, expected: 1, ...APPROVAL });
    refused(sql, `UPDATE record SET version = 2, title = 'x' WHERE id = '${id}'`, "OMN01");
    refused(sql, `UPDATE record SET state = 'draft', approved_at = NULL, approved_by = NULL WHERE id = '${id}'`, "OMN01");
    refused(
      sql,
      `INSERT INTO record_version (kind, id, version, body, sha256, at, by, by_name)
       VALUES ('calculation', '${id}', 1, '{}', '${"0".repeat(64)}', '${AT}', 'x', 'x')`,
      "OMN01",
    );
  });

  it("a new record starts as a draft at version 1, by the one who made it (OMN07)", async () => {
    const { sql } = await withCalculation();
    const insert = (version: number, state: string, updatedBy = "x") =>
      `INSERT INTO record (kind, id, title, version, state, created_at, created_by, updated_at, updated_by)
       VALUES ('calculation', '${crypto.randomUUID()}', 't', ${version}, '${state}', '${AT}', 'x', '${AT}', '${updatedBy}')`;
    refused(sql, insert(2, "draft"), "OMN07");
    refused(sql, insert(1, "draft", "y"), "OMN07");
    expect(() => sql.db.exec(insert(1, "approved"))).toThrow(/OMN07|CHECK/);
  });

  it("a record keeps its subject, the person it is about, as it was made (OMN08)", async () => {
    const { store, sql } = await memoryStore();
    const made = await store.create({
      kind: "timesheet",
      project: null,
      subject: "ada-1",
      title: "Timer",
      body: {},
      note: null,
      actor: anna,
      at: AT,
    });
    if (!made.ok) throw new Error("not made");
    expect(made.head.subject).toBe("ada-1");
    refused(sql, `UPDATE record SET subject = 'bo-2' WHERE id = '${made.head.id}'`, "OMN08");
    refused(sql, `UPDATE record SET subject = NULL WHERE id = '${made.head.id}'`, "OMN08");
    // A save keeps it, and a person's records are listed by it.
    const saved = await store.save({
      kind: "timesheet",
      id: made.head.id,
      expected: 1,
      project: null,
      title: "Timer",
      body: {},
      note: null,
      actor: anna,
      at: AT,
    });
    expect(saved.ok && saved.head.subject).toBe("ada-1");
    await store.create({ kind: "timesheet", project: null, subject: "bo-2", title: "Timer", body: {}, note: null, actor: anna, at: AT });
    expect((await store.list("timesheet", undefined, "ada-1")).map((h) => h.id)).toEqual([made.head.id]);
    expect(await store.list("timesheet")).toHaveLength(2);
    // Only a portal user ID's form.
    expect(() =>
      sql.db.exec(`INSERT INTO record (kind, id, subject, title, version, state, created_at, created_by, updated_at, updated_by)
        VALUES ('timesheet', '${crypto.randomUUID()}', 'not an id', 't', 1, 'draft', '${AT}', 'x', '${AT}', 'x')`),
    ).toThrow(/CHECK/);
  });

  it("every write names its actor, and an approval its role and its rationale (OMN06)", async () => {
    const { sql, id } = await withCalculation();
    expect(() =>
      sql.db.exec(`INSERT INTO record (kind, id, title, version, state, created_at, created_by, updated_at, updated_by)
        VALUES ('calculation', '${crypto.randomUUID()}', 't', 1, 'draft', '${AT}', '', '${AT}', '')`),
    ).toThrow(/CHECK/);
    // Each part of an approval missing in turn, as NULL and as empty: a CHECK that comes out NULL would pass.
    const full: Record<string, string> = {
      approved_at: `'${AT}'`,
      approved_by: "'x'",
      approved_by_name: "'X'",
      approved_role: "'finance'",
      approved_note: "'Solgt'",
    };
    for (const missing of Object.keys(full)) {
      for (const value of ["NULL", "''"]) {
        const set = Object.entries({ ...full, [missing]: value })
          .map(([k, v]) => `${k} = ${v}`)
          .join(", ");
        expect(() => sql.db.exec(`UPDATE record SET state = 'approved', ${set} WHERE id = '${id}'`), `${missing} = ${value}`).toThrow(
          /CHECK/,
        );
      }
    }
    sql.db.exec(
      `UPDATE record SET state = 'approved', ${Object.entries(full)
        .map(([k, v]) => `${k} = ${v}`)
        .join(", ")} WHERE id = '${id}'`,
    );
  });

  it("the audit trail is written by the database, so a change made around the code is in it too", async () => {
    const { sql, id } = await withCalculation();
    sql.db.exec(`UPDATE record SET version = 2, updated_at = '${LATER}', updated_by = 'sneaky' WHERE id = '${id}';
      INSERT INTO record_version (kind, id, version, body, sha256, at, by, by_name)
      VALUES ('calculation', '${id}', 2, '{}', '${"0".repeat(64)}', '${LATER}', 'sneaky', 'Sneaky')`);
    expect(sql.all("SELECT action, actor, version FROM audit_event ORDER BY seq")).toEqual([
      { action: "create", actor: anna.id, version: 1 },
      { action: "save", actor: "sneaky", version: 2 },
    ]);
  });

  it("a body is a JSON object, and a kind is lowercase letters and dashes", async () => {
    const { sql, id } = await withCalculation();
    expect(() =>
      sql.db.exec(`INSERT INTO record (kind, id, title, version, state, created_at, created_by, updated_at, updated_by)
        VALUES ('Calc;', '${crypto.randomUUID()}', 't', 1, 'draft', '${AT}', 'x', '${AT}', 'x')`),
    ).toThrow(/CHECK/);
    expect(() =>
      sql.db.exec(`UPDATE record SET version = 2 WHERE id = '${id}';
        INSERT INTO record_version (kind, id, version, body, sha256, at, by, by_name)
        VALUES ('calculation', '${id}', 2, '[1]', '${"0".repeat(64)}', '${AT}', 'x', 'x')`),
    ).toThrow(/CHECK/);
  });
});
