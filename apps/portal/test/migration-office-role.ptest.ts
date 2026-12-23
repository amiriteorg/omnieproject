// Migration 0010 (an administrator's office role) on a database that already has people, applied with and without 0009 (the
// agents' tables, not yet in production) on Node's SQLite: everyone is what they were, and the Worker from before it still
// changes a role. Invented data only.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const DIR = join(import.meta.dirname, "..", "migrations");
const FILES = readdirSync(DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const read = (file: string) => readFileSync(join(DIR, file), "utf8");

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "33333333-3333-4333-8333-333333333333";
const O1 = "22222222-2222-4222-8222-222222222222";

function before(files: readonly string[]): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of files) db.exec(read(file));
  db.exec(`
    INSERT INTO users (id, email, display_name, created_at) VALUES ('${U1}', 'ada@example.test', 'Ada', 1), ('${U2}', 'bo@example.test', 'Bo', 2);
    INSERT INTO organizations (id, name, created_at) VALUES ('${O1}', 'Testorg', 1);
    INSERT INTO memberships (user_id, org_id, role, suspended_at, created_at) VALUES
      ('${U1}', '${O1}', 'organization-admin', NULL, 10), ('${U2}', '${O1}', 'sales', 99, 11);
  `);
  return db;
}

describe.each([
  ["after 0009", FILES.filter((f) => f < "0010")],
  ["without 0009, as production is", FILES.filter((f) => f < "0009")],
])("migration 0010 %s", (_, files) => {
  it("keeps every membership as it was, with no office role", () => {
    const db = before(files);
    const was = db.prepare("SELECT * FROM memberships ORDER BY 1").all();
    db.exec(read("0010_office_role.sql"));
    expect(db.prepare("SELECT * FROM memberships ORDER BY 1").all()).toEqual(was.map((r) => ({ ...r, office_role: null })));
  });

  it("takes one of the office's roles and nothing else", () => {
    const db = before(files);
    db.exec(read("0010_office_role.sql"));
    const give = (role: string) => db.prepare(`UPDATE memberships SET office_role = ? WHERE user_id = '${U1}'`).run(role);
    for (const role of ["management", "finance", "project-manager", "sales"]) expect(give(role).changes).toBe(1);
    for (const role of ["organization-admin", "integration-admin", "auditor", "fitter", ""])
      expect(() => give(role), role).toThrow(/CHECK/);
  });

  it("lets the Worker from before it change the role of who has one", () => {
    const db = before(files);
    db.exec(read("0010_office_role.sql"));
    db.exec(`UPDATE memberships SET office_role = 'management' WHERE user_id = '${U1}'`);
    expect(db.prepare(`UPDATE memberships SET role = 'finance' WHERE user_id = '${U1}'`).run().changes).toBe(1);
  });
});
