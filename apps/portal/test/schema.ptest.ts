import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createWorld, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

const db = () => world.env.DB;
const UID = "11111111-1111-4111-8111-111111111111";
const OID = "22222222-2222-4222-8222-222222222222";

describe("the migration", () => {
  it("was applied by wrangler and made every table of ADR-0009 decision 4", async () => {
    const tables = await db()
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'd1\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%'")
      .all<{ name: string }>();
    expect(tables.results.map((t) => t.name).sort()).toEqual(
      [
        "challenges",
        "connect_tokens",
        "failure_counters",
        "invitations",
        "mcp_consents",
        "memberships",
        "microsoft_grants",
        "microsoft_identities",
        "oauth_clients",
        "oauth_codes",
        "oauth_grants",
        "oauth_tokens",
        "oidc_logins",
        "organizations",
        "passkey_credentials",
        "portal_flags",
        "recovery_consents",
        "rate_limits",
        "sessions",
        "users",
      ].sort(),
    );
    const applied = await db().prepare("SELECT name FROM d1_migrations").all<{ name: string }>();
    expect(applied.results.map((m) => m.name)).toEqual([
      "0001_init.sql",
      "0002_connect_tokens.sql",
      "0003_microsoft.sql",
      "0004_oidc_display_name.sql",
      "0005_portal_flags.sql",
      "0006_operator_recovery.sql",
      "0007_recovery_consents.sql",
      "0008_fitter_role.sql",
      "0009_mcp.sql",
      "0010_office_role.sql",
    ]);
  });

  it("keeps an agent's codes and tokens only as their SHA-256 (module 10a): no column holds one in the clear", async () => {
    const columns = async (table: string) =>
      (await db().prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{ name: string }>()).results.map((c) => c.name).sort();
    expect(await columns("oauth_codes")).toEqual(
      ["challenge", "client_id", "expires_at", "hash", "method", "ms_tid", "org_id", "redirect_uri", "user_id"].sort(),
    );
    expect(await columns("oauth_tokens")).toEqual(["expires_at", "grant_id", "hash", "kind", "used_at"].sort());
  });

  it("keeps a Microsoft refresh token only as ciphertext (W4): no column holds it in the clear", async () => {
    const cols = (await db().prepare("SELECT name FROM pragma_table_info('microsoft_grants')").all<{ name: string }>()).results.map(
      (c) => c.name,
    );
    expect(cols.sort()).toEqual([
      "ct",
      "failing_since",
      "generation",
      "kid",
      "leased_until",
      "nonce",
      "oid",
      "ok_at",
      "suspended_at",
      "tid",
    ]);
  });

  it("keeps the Connect token only as ciphertext (W5): no column holds it in the clear", async () => {
    const cols = (await db().prepare("SELECT name FROM pragma_table_info('connect_tokens')").all<{ name: string }>()).results.map(
      (c) => c.name,
    );
    expect(cols.sort()).toEqual(["created_at", "created_by", "ct", "kid", "nonce", "org_id"]);
  });

  it("stores no secret in the clear: sessions, invitations and challenges have hash columns only", async () => {
    for (const [table, hash, plain] of [
      ["sessions", "id_hash", "id"],
      ["invitations", "token_hash", "token"],
      ["challenges", "hash", "challenge"],
    ] as const) {
      const cols = (await db().prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{ name: string }>()).results.map(
        (c) => c.name,
      );
      expect(cols).toContain(hash);
      expect(cols).not.toContain(plain);
    }
    const credentialColumns = (
      await db().prepare("SELECT name FROM pragma_table_info('passkey_credentials')").all<{ name: string }>()
    ).results.map((c) => c.name);
    expect(credentialColumns).toEqual(expect.arrayContaining(["public_key", "counter", "backed_up", "device_type", "transports"]));
  });

  it("is refused a role outside the list, an upper-case organization ID, and an upper-case email", async () => {
    await db().prepare("INSERT INTO users (id, email, display_name, created_at) VALUES (?1, 'a@x.test', 'A', 1)").bind(UID).run();
    await db().prepare("INSERT INTO organizations (id, name, created_at) VALUES (?1, 'O', 1)").bind(OID).run();
    await expect(
      db().prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'root', 1)").bind(UID, OID).run(),
    ).rejects.toThrow();
    await expect(
      db().prepare("INSERT INTO organizations (id, name, created_at) VALUES (?1, 'O', 1)").bind(OID.toUpperCase()).run(),
    ).rejects.toThrow();
    await expect(
      db().prepare("INSERT INTO users (id, email, display_name, created_at) VALUES ('u2', 'B@X.test', 'B', 1)").run(),
    ).rejects.toThrow();
    for (const role of ["organization-admin", "management", "finance", "project-manager", "sales", "auditor", "integration-admin"]) {
      await db()
        .prepare("INSERT OR REPLACE INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, ?3, 1)")
        .bind(UID, OID, role)
        .run();
    }
  });

  it("enforces foreign keys and cascades a deleted user's sessions, passkeys and memberships", async () => {
    await expect(
      db().prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'sales', 1)").bind(UID, OID).run(),
    ).rejects.toThrow();
    await db().batch([
      db().prepare("INSERT INTO users (id, email, display_name, created_at) VALUES (?1, 'a@x.test', 'A', 1)").bind(UID),
      db().prepare("INSERT INTO organizations (id, name, created_at) VALUES (?1, 'O', 1)").bind(OID),
      db().prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'sales', 1)").bind(UID, OID),
      db()
        .prepare(
          "INSERT INTO sessions (id_hash, user_id, active_org_id, created_at, last_seen_at, expires_at, signed_in_at) VALUES ('h', ?1, ?2, 1, 1, 2, 1)",
        )
        .bind(UID, OID),
      db()
        .prepare(
          "INSERT INTO passkey_credentials (id, user_id, public_key, device_type, backed_up, created_at) VALUES ('c', ?1, x'00', 'singleDevice', 0, 1)",
        )
        .bind(UID),
    ]);
    await db().prepare("DELETE FROM users WHERE id = ?1").bind(UID).run();
    for (const table of ["sessions", "passkey_credentials", "memberships"]) {
      expect((await db().prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())?.n).toBe(0);
    }
  });

  it("keeps an invitation's token hash unique, and a recovery tied to a person", async () => {
    await db().prepare("INSERT INTO organizations (id, name, created_at) VALUES (?1, 'O', 1)").bind(OID).run();
    const insert = (id: string, hash: string, purpose: string, role: string | null, user: string | null) =>
      db()
        .prepare(
          "INSERT INTO invitations (id, token_hash, purpose, org_id, email, role, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, 'a@x.test', ?5, ?6, 1, 2)",
        )
        .bind(id, hash, purpose, OID, role, user)
        .run();
    await insert("i1", "h1", "invite", "sales", null);
    await expect(insert("i2", "h1", "invite", "sales", null)).rejects.toThrow();
    await expect(insert("i3", "h3", "invite", null, null)).rejects.toThrow();
    await expect(insert("i4", "h4", "recovery", null, null)).rejects.toThrow();
  });
});
