// Migration 0008 (the role `fitter`, module 7) makes memberships and invitations again, and recovery_consents with them: on
// a database that already has people, invitations and consents, every row must come through as it was. wrangler applies
// the migrations to an empty database (global-setup.ts), which can't show that, so here they are applied one by one on
// Node's SQLite, foreign keys on as D1 has them, with rows put in between. Invented data only.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const DIR = join(import.meta.dirname, "..", "migrations");
const FILES = readdirSync(DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort();

/** Applies a migration as D1 does: in one transaction, foreign keys on. */
function apply(db: DatabaseSync, file: string): void {
  db.exec("BEGIN");
  try {
    db.exec(readFileSync(join(DIR, file), "utf8"));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "33333333-3333-4333-8333-333333333333";
const O1 = "22222222-2222-4222-8222-222222222222";
const O2 = "44444444-4444-4444-8444-444444444444";

const TABLES = ["memberships", "invitations", "recovery_consents"] as const;
const rows = (db: DatabaseSync, table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all();

function before0008(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of FILES.filter((f) => f < "0008")) apply(db, file);
  db.exec(`
    INSERT INTO users (id, email, display_name, created_at) VALUES
      ('${U1}', 'ada@example.test', 'Ada Invented', 1),
      ('${U2}', 'bo@example.test', 'Bo Invented', 2);
    INSERT INTO organizations (id, name, created_at) VALUES ('${O1}', 'Testorg', 1), ('${O2}', 'Anden Org', 2);
    INSERT INTO memberships (user_id, org_id, role, suspended_at, created_at) VALUES
      ('${U1}', '${O1}', 'organization-admin', NULL, 10),
      ('${U2}', '${O1}', 'project-manager', 99, 11),
      ('${U2}', '${O2}', 'finance', NULL, 12);
    INSERT INTO invitations (id, token_hash, purpose, org_id, email, role, user_id, invited_by, created_at, expires_at, used_at,
        by_operator, voided_at) VALUES
      ('i1', 'h1', 'invite', '${O1}', 'cy@example.test', 'sales', NULL, '${U1}', 20, 30, NULL, 0, NULL),
      ('i2', 'h2', 'recovery', '${O1}', 'bo@example.test', NULL, '${U2}', NULL, 21, 31, 25, 1, NULL),
      ('i3', 'h3', 'recovery', '${O2}', 'bo@example.test', NULL, '${U2}', '${U1}', 22, 32, NULL, 0, 26);
    INSERT INTO recovery_consents (invitation_id, org_id, membership_created_at, decision, decided_by, decided_at) VALUES
      ('i2', '${O2}', 12, 'consent', '${U1}', 23),
      ('i3', '${O1}', 11, 'refuse', '${U1}', 24);
  `);
  return db;
}

describe("migration 0008: the role fitter", () => {
  it("runs on the database as it is: 0009 after it makes new tables and changes none of 0008's, and 0010 adds one column", () => {
    expect(FILES.slice(FILES.indexOf("0008_fitter_role.sql"))).toEqual(["0008_fitter_role.sql", "0009_mcp.sql", "0010_office_role.sql"]);
    // Its comments, and its foreign keys' own "ON DELETE CASCADE", are not statements.
    const later = readFileSync(join(DIR, "0009_mcp.sql"), "utf8")
      .replace(/--.*$/gm, "")
      .replace(/ON DELETE CASCADE/g, "");
    expect(later).not.toMatch(/\b(ALTER|DROP|INSERT|UPDATE|DELETE)\b/i);
    for (const t of TABLES) expect(later).not.toMatch(new RegExp(`CREATE TABLE ${t}\\b`));
  });

  it("keeps every membership, invitation and recovery consent, column by column", () => {
    const db = before0008();
    const was = Object.fromEntries(TABLES.map((t) => [t, rows(db, t)]));
    apply(db, "0008_fitter_role.sql");
    for (const t of TABLES) expect(rows(db, t), t).toEqual(was[t]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    // Nothing left over from the making-again.
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE '%\\_next' ESCAPE '\\' OR name LIKE '%\\_kept' ESCAPE '\\')",
      )
      .all();
    expect(tables).toEqual([]);
  });

  it("takes a fitter as a member and in an invitation, and still refuses a role that isn't one", () => {
    const db = before0008();
    apply(db, "0008_fitter_role.sql");
    db.exec(`INSERT INTO memberships (user_id, org_id, role, created_at) VALUES ('${U1}', '${O2}', 'fitter', 40)`);
    db.exec(`INSERT INTO invitations (id, token_hash, purpose, org_id, email, role, created_at, expires_at)
             VALUES ('i4', 'h4', 'invite', '${O1}', 'dy@example.test', 'fitter', 41, 51)`);
    expect(() => db.exec(`INSERT INTO memberships (user_id, org_id, role, created_at) VALUES ('${U1}', '${O1}', 'owner', 42)`)).toThrow(
      /CHECK/,
    );
    expect(() =>
      db.exec(`INSERT INTO invitations (id, token_hash, purpose, org_id, email, role, created_at, expires_at)
               VALUES ('i5', 'h5', 'invite', '${O1}', 'ey@example.test', 'montør', 43, 53)`),
    ).toThrow(/CHECK/);
  });

  it("keeps the tables' rules: their keys, indexes, the operator's check, and the cascades", () => {
    const db = before0008();
    apply(db, "0008_fitter_role.sql");
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    expect(indexes.map((i) => i.name)).toEqual(expect.arrayContaining(["invitations_org_created", "memberships_org"]));
    // A token is used once; an operator only starts a recovery; a person has one role in an organization.
    expect(() =>
      db.exec(`INSERT INTO invitations (id, token_hash, purpose, org_id, email, role, created_at, expires_at)
               VALUES ('i6', 'h1', 'invite', '${O1}', 'fy@example.test', 'fitter', 44, 54)`),
    ).toThrow(/UNIQUE/);
    expect(() =>
      db.exec(`INSERT INTO invitations (id, token_hash, purpose, org_id, email, role, created_at, expires_at, by_operator)
               VALUES ('i7', 'h7', 'invite', '${O1}', 'gy@example.test', 'fitter', 45, 55, 1)`),
    ).toThrow(/CHECK/);
    expect(() => db.exec(`INSERT INTO memberships (user_id, org_id, role, created_at) VALUES ('${U1}', '${O1}', 'fitter', 46)`)).toThrow(
      /UNIQUE|PRIMARY/,
    );
    // An invitation's consents go with it; a person's memberships and recoveries with them.
    db.exec("DELETE FROM invitations WHERE id = 'i2'");
    expect(rows(db, "recovery_consents").map((r) => r.invitation_id)).toEqual(["i3"]);
    db.exec(`DELETE FROM users WHERE id = '${U2}'`);
    expect(rows(db, "memberships").map((r) => r.user_id)).toEqual([U1]);
    expect(rows(db, "invitations").map((r) => r.id)).toEqual(["i1"]);
    expect(rows(db, "recovery_consents")).toEqual([]);
  });
});
