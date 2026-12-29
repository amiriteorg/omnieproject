// The organization store (ADR-0010) on its own: versions, conflicts, approval, the audit trail, and the rules the schema enforces
// even against SQL that goes around the code. Invented data only.
import { describe, expect, it } from "vitest";
import { READ_LIMIT, RecordStore } from "../src/store/records.ts";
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
    expect(sql.all("SELECT n FROM schema_migration")).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }, { n: 5 }, { n: 6 }, { n: 7 }]);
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

describe("a customer beside a record (OMN09)", () => {
  const WHO = "Eksempel Boligforening\nPrøvevej 12";
  const keep = (store: RecordStore, id: string, expected: number, text: string | null, at = AT) =>
    store.keepCustomer({ kind: "calculation", id, expected, text, actor: anna, at });

  it("is kept, written over from the newest only, and is in no version and no trail", async () => {
    const { store, sql, id } = await withCalculation();
    expect(await store.customer("calculation", id)).toEqual({ text: null, revision: 0, at: null, by: null, byName: null });
    expect(await keep(store, id, 0, WHO)).toMatchObject({ ok: true, customer: { text: WHO, revision: 1, byName: anna.name } });
    expect(await keep(store, id, 0, "En anden")).toMatchObject({ ok: false, error: "conflict", customer: { text: WHO } });
    expect(await keep(store, id, 1, "En anden")).toMatchObject({ ok: true, customer: { revision: 2 } });
    expect(await store.customer("calculation", "00000000-0000-4000-8000-000000000000")).toBeNull();
    expect(await keep(store, "00000000-0000-4000-8000-000000000000", 0, WHO)).toEqual({ ok: false, error: "not-found" });
    const all = JSON.stringify([
      sql.all("SELECT * FROM record_version"),
      sql.all("SELECT * FROM audit_event"),
      sql.all("SELECT * FROM customer_event"),
      sql.all("SELECT * FROM customer"),
    ]);
    expect(all).not.toContain("Boligforening");
  });

  it("is blanked for good: nothing of it is left, only who did it and when", async () => {
    const { store, sql, id } = await withCalculation();
    await keep(store, id, 0, WHO);
    expect(await keep(store, id, 1, null, LATER)).toMatchObject({ ok: true, customer: { text: null, revision: 2 } });
    const tables = sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
    const all = JSON.stringify(tables.map((t) => sql.all(`SELECT * FROM ${t.name}`)));
    expect(all).not.toContain("Boligforening");
    expect(sql.all("SELECT action, at, actor, id FROM customer_event ORDER BY seq")).toEqual([
      { action: "kept", at: AT, actor: anna.id, id },
      { action: "blanked", at: LATER, actor: anna.id, id },
    ]);
  });

  it("holds its rules against SQL that goes around the code", async () => {
    const { store, sql, id } = await withCalculation();
    await keep(store, id, 0, WHO);
    expect(() => sql.db.exec("DELETE FROM customer")).toThrow(/OMN09/);
    expect(() => sql.db.exec("UPDATE customer SET text = 'x'")).toThrow(/OMN03/);
    expect(() => sql.db.exec("DELETE FROM customer_event")).toThrow(/OMN04/);
    expect(() => sql.db.exec("UPDATE customer_event SET actor = 'x'")).toThrow(/OMN04/);
  });

  it("may be written on a calculation that is approved, which stays as it was", async () => {
    const { store, id } = await withCalculation();
    await store.approve({ kind: "calculation", id, expected: 1, ...APPROVAL });
    expect(await keep(store, id, 0, WHO)).toMatchObject({ ok: true });
    expect((await store.get("calculation", id))?.head).toMatchObject({ version: 1, state: "approved", updatedAt: AT });
  });
});

describe("an offer's number (OMN12)", () => {
  const give = (store: RecordStore, calculation: string, year = 2026) => store.giveOfferNumber({ calculation, year, actor: anna, at: AT });
  const another = async (store: RecordStore, title: string) => {
    const made = await store.create({ kind: "calculation", project: null, title, body: {}, note: null, actor: anna, at: AT });
    if (!made.ok) throw new Error("not made");
    return made.head.id;
  };

  it("is the next of its year, given once, and begins again with the year", async () => {
    const { store, id } = await withCalculation();
    expect(await store.offerNumber(id)).toBeNull();
    expect(await give(store, id)).toBe("2026-001");
    // Asked again, also the year after: the number it has.
    expect(await give(store, id, 2027)).toBe("2026-001");
    const second = await another(store, "Testvej 3");
    const third = await another(store, "Testvej 5");
    expect(await give(store, second)).toBe("2026-002");
    expect(await give(store, third, 2027)).toBe("2027-001");
    expect((await store.quotes()).quotes.map((q) => [q.head.id, q.number]).sort()).toEqual(
      [
        [id, "2026-001"],
        [second, "2026-002"],
        [third, "2027-001"],
      ].sort(),
    );
    expect(await store.offerNumber(second)).toBe("2026-002");
  });

  it("takes three digits, and more past 999", async () => {
    const { store, sql, id } = await withCalculation();
    const rows = Array.from({ length: 1000 }, (_, i) => i + 1);
    for (const n of rows) {
      const other = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
      sql.db.exec(
        `INSERT INTO record (kind, id, project, title, version, state, created_at, created_by, updated_at, updated_by)
         VALUES ('calculation', '${other}', NULL, 'Test', 1, 'draft', '${AT}', 'user-anna', '${AT}', 'user-anna');
         INSERT INTO offer_number (calculation, year, n, at, by, by_name) VALUES ('${other}', 2026, ${n}, '${AT}', 'user-anna', 'Anna');`,
      );
    }
    expect(await give(store, id)).toBe("2026-1001");
  });

  it("is given to a calculation there is, and to nothing else", async () => {
    const { store } = await withCalculation();
    expect(await give(store, "00000000-0000-4000-8000-000000000000")).toBeNull();
    const quote = await store.create({ kind: "quote", project: null, title: "Q", body: {}, note: null, actor: anna, at: AT });
    expect(quote.ok && (await give(store, quote.head.id))).toBeNull();
  });

  it("is kept by the database: never changed, taken back, skipped or shared", async () => {
    const { store, sql, id } = await withCalculation();
    const second = await another(store, "Testvej 3");
    await give(store, id);
    const refused = (statement: string) => expect(() => sql.db.exec(statement), statement).toThrow(/OMN12/);
    const insert = (calculation: string, n: number) =>
      `INSERT INTO offer_number (calculation, year, n, at, by, by_name) VALUES ('${calculation}', 2026, ${n}, '${AT}', 'x', 'X')`;
    refused("UPDATE offer_number SET n = 7");
    refused("DELETE FROM offer_number");
    refused(insert(second, 1));
    refused(insert(second, 3));
    refused(insert(id, 2));
    refused(insert("00000000-0000-4000-8000-000000000000", 2));
    // OR REPLACE deletes without the delete trigger firing: it is refused as it is given.
    refused(insert(id, 2).replace("INSERT", "INSERT OR REPLACE"));
    refused(insert(second, 1).replace("INSERT", "INSERT OR REPLACE"));
    expect(sql.all("SELECT calculation, year, n FROM offer_number")).toEqual([{ calculation: id, year: 2026, n: 1 }]);
  });

  it("comes to a store that was there before it, whose calculations have none yet", async () => {
    const sql = nodeSql();
    const all = [...MIGRATIONS];
    const before = MIGRATIONS as (readonly string[])[];
    before.length = 5;
    const store = new RecordStore(sql);
    try {
      await store.migrate(AT);
    } finally {
      before.push(...all.slice(5));
    }
    const id = await another(store, "Testvej 1");
    await store.migrate(LATER);
    expect((await store.quotes()).quotes).toMatchObject([{ head: { id }, number: null }]);
    expect(await give(store, id)).toBe("2026-001");
  });
});

describe("the crew plan (OMN10)", () => {
  const plan = (name: string) => ({ format: 1, people: [{ id: "p1", name, role: "", user: null }], assignments: [], away: [] });
  const keep = (store: RecordStore, expected: number, name: string, actor = anna, at = AT) =>
    store.keepCrewPlan({ expected, body: plan(name), actor, at });

  it("is one, kept from the newest only, and as it stands: what was there before is nowhere", async () => {
    const { store, sql } = await withCalculation();
    expect(await store.crewPlan()).toEqual({ body: null, revision: 0, at: null, byName: null });
    expect(await keep(store, 0, "Ida Prøve")).toMatchObject({
      ok: true,
      plan: { revision: 1, byName: anna.name, body: plan("Ida Prøve") },
    });
    expect(await keep(store, 0, "Bo")).toMatchObject({ ok: false, error: "conflict", plan: { revision: 1, body: plan("Ida Prøve") } });
    expect(await keep(store, 1, "Eva", bo, LATER)).toMatchObject({ ok: true, plan: { revision: 2, byName: bo.name } });
    const tables = sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
    expect(JSON.stringify(tables.map((t) => sql.all(`SELECT * FROM ${t.name}`)))).not.toContain("Ida Prøve");
    expect(sql.all("SELECT at, actor, revision FROM crew_plan_event ORDER BY seq")).toEqual([
      { at: AT, actor: anna.id, revision: 1 },
      { at: LATER, actor: bo.id, revision: 2 },
    ]);
  });

  it("holds its rules against SQL that goes around the code", async () => {
    const { store, sql } = await withCalculation();
    await keep(store, 0, "Ida Prøve");
    const refused = (statement: string, code: RegExp) => expect(() => sql.db.exec(statement)).toThrow(code);
    refused("DELETE FROM crew_plan", /OMN10/);
    refused("UPDATE crew_plan SET body = '{}'", /OMN03/);
    refused("INSERT INTO crew_plan VALUES (2, '{}', 1, 'x', 'x', 'x')", /CHECK/);
    refused("UPDATE crew_plan SET body = 'x', revision = 2", /CHECK/);
    refused("DELETE FROM crew_plan_event", /OMN04/);
    refused("UPDATE crew_plan_event SET actor = 'x'", /OMN04/);
  });

  it("is refused whole where it is larger than a row may be, counted in bytes", async () => {
    const { store } = await withCalculation();
    const people = Array.from({ length: 3 }, (_, i) => ({ id: `p${i}`, name: "å".repeat(300_000), role: "", user: null }));
    const body = { ...plan("x"), people };
    expect(await store.keepCrewPlan({ expected: 0, body, actor: anna, at: AT })).toEqual({ ok: false, error: "too-large" });
    expect((await store.crewPlan()).revision).toBe(0);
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
    const { records: read, cut } = await store.newest("calculation");
    expect(cut).toBe(false);
    expect(read.map((r) => [r.head.id, r.head.version, r.shown.version, r.shown.by, r.shown.note])).toEqual([[id, 2, 2, bo.id, "to"]]);
    expect(read[0]?.body).toEqual({ n: 2 });
    expect(read[0]).toEqual(await store.get("calculation", id));
    expect(await store.newest("change-order")).toEqual({ records: [], cut: false });
  });

  it("is read by projects, by person or by month where asked, and gives the project numbers kept", async () => {
    const { store } = await memoryStore();
    const make = (kind: string, project: string | null, body: Record<string, unknown>, subject?: string) =>
      store.create({ kind, project, subject: subject ?? null, title: "T", body, note: null, actor: anna, at: AT });
    await make("stade", "017", { n: 1 });
    await make("stade", "018", { n: 2 });
    await make("stade", "019", { n: 3 });
    await make("budget", "020", { n: 4 });
    await make("timesheet", null, { month: "2026-11" }, anna.id);
    await make("timesheet", null, { month: "2026-12" }, anna.id);
    await make("timesheet", null, { month: "2026-12" }, bo.id);
    const bodies = async (kind: string, of?: Parameters<typeof store.newest>[1]) =>
      (await store.newest(kind, of)).records.map((r) => r.body).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    expect(await bodies("stade", { projects: ["017", "019", "999"] })).toEqual([{ n: 1 }, { n: 3 }]);
    expect(await bodies("stade", { projects: [] })).toEqual([]);
    expect(await bodies("timesheet", { month: "2026-12" })).toHaveLength(2);
    expect(await bodies("timesheet", { month: "2026-12", subject: anna.id })).toHaveLength(1);
    expect(await bodies("timesheet", { subject: anna.id })).toEqual([{ month: "2026-11" }, { month: "2026-12" }]);
    const named = await store.projects(["stade", "budget", "timesheet"]);
    expect([named.numbers.sort(), named.cut]).toEqual([["017", "018", "019", "020"], false]);
    expect((await store.projects(["stade"])).numbers.sort()).toEqual(["017", "018", "019"]);
  });

  it("gives 500 records at most, and 3 MiB of bodies, and says it was cut: never a part taken for the whole", async () => {
    const { store } = await memoryStore();
    for (let i = 0; i < READ_LIMIT.records + 1; i++) {
      await store.create({ kind: "stade", project: "017", title: "T", body: { i }, note: null, actor: anna, at: AT });
    }
    const many = await store.newest("stade");
    expect([many.records.length, many.cut]).toEqual([READ_LIMIT.records, true]);
    // The newest first: the one made last (the same time, so by ID) is among them; one of them is left out.
    expect(new Set(many.records.map((r) => (r.body as { i: number }).i)).size).toBe(READ_LIMIT.records);

    const { store: big } = await memoryStore();
    // Bodies of 1.25 MB: two fit in 3 MiB, a third doesn't.
    const large = "x".repeat(1_250_000);
    for (let i = 0; i < 4; i++) {
      await big.create({ kind: "calculation", project: "017", title: "T", body: { i, large }, note: null, actor: anna, at: AT });
    }
    for (const read of [await big.newest("calculation"), await big.newest("calculation", { projects: ["017"] })]) {
      expect([read.records.length, read.cut]).toEqual([2, true]);
    }
  });

  it("gives these records alone by ID, and leaves out one that isn't there", async () => {
    const { store } = await memoryStore();
    const made: string[] = [];
    for (let i = 0; i < 3; i++) {
      const got = await store.create({ kind: "stade", project: "017", title: "T", body: { i }, note: null, actor: anna, at: AT });
      if (got.ok) made.push(got.head.id);
    }
    const [first, , third] = made;
    const ids = [first ?? "", third ?? "", crypto.randomUUID()];
    const read = await store.newest("stade", { ids });
    expect([read.records.map((r) => (r.body as { i: number }).i).sort(), read.cut]).toEqual([[0, 2], false]);
    expect((await store.newest("budget", { ids })).records).toEqual([]);
  });

  it("lists more than 500: the oldest are never left out without a word", async () => {
    const { store } = await memoryStore();
    for (let i = 0; i < 520; i++) {
      await store.create({ kind: "subcontract-invoice", project: "017", title: "T", body: { i }, note: null, actor: anna, at: AT });
    }
    expect(await store.list("subcontract-invoice")).toHaveLength(520);
  });

  it("has another mark after every write there is, and the same while nothing is written", async () => {
    const { store, id } = await withCalculation();
    const seen = [await store.mark()];
    const next = async () => {
      const mark = await store.mark();
      expect(await store.mark()).toBe(mark);
      expect(seen).not.toContain(mark);
      seen.push(mark);
    };
    const { head } = (await store.get("calculation", id)) ?? {};
    await store.save({
      kind: "calculation",
      id,
      expected: head?.version ?? 0,
      project: "017",
      title: "T",
      body: {},
      note: null,
      actor: anna,
      at: AT,
    });
    await next();
    await store.keepCustomer({ kind: "calculation", id, expected: 0, text: "Kunde", actor: anna, at: AT });
    await next();
    await store.giveOfferNumber({ calculation: id, year: 2026, actor: anna, at: AT });
    await next();
    await store.keepCrewPlan({ expected: 0, body: {}, actor: anna, at: AT });
    await next();
    await store.approve({ kind: "calculation", id, expected: (head?.version ?? 0) + 1, actor: anna, role: "finance", note: "Ja", at: AT });
    await next();
    // Nothing is written by a read, or by a save that is refused.
    await store.list("calculation");
    await store.save({ kind: "calculation", id, expected: 1, project: "017", title: "T", body: {}, note: null, actor: anna, at: AT });
    expect(await store.mark()).toBe(seen.at(-1));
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
