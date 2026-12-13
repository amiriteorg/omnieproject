// Accepting an invitation and completing a recovery with Microsoft (W4b, part 2, docs/plans/w4-microsoft-signin.md), against the
// fake Microsoft. Most tests are negatives. Invented tenants, people, addresses and keys only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { forgetKeys } from "../src/oidc.ts";
import { randomToken, sha256Hex } from "../src/util.ts";
import { CLIENT_ID, FakeMicrosoft, THUMBPRINT } from "./microsoft.ts";
import { type Client, createWorld, type Person, tokenOf, type World } from "./world.ts";

const TID = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const OTHER_TID = "8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";
const ADMIN_OID = "1c2d3e4f-5a6b-4c7d-8e9f-a0b1c2d3e4f5";
const NEW_OID = "3d4e5f6a-7b8c-4d9e-8f0a-b1c2d3e4f5a6";

let world: World;
let ms: FakeMicrosoft;
beforeAll(async () => {
  world = await createWorld();
  ms = await FakeMicrosoft.create();
  await ms.tenant(TID);
  await ms.tenant(OTHER_TID);
});
afterAll(() => world.close());
beforeEach(async () => {
  await world.reset();
  ms.reset();
  forgetKeys();
  Object.assign(world.env, {
    MS_CLIENT_ID: CLIENT_ID,
    MS_CLIENT_KEY: ms.clientKeyPem,
    MS_CLIENT_CERT_SHA256: THUMBPRINT,
    MS_TOKEN_KEY: `m1:${"D".repeat(42)}A`,
  });
  world.deps.msFetch = ms.fetch(() => world.time);
});

const db = () => world.env.DB;

/** Links `userId` to (TID, oid) directly, with a grant checked now: as a finished link would. */
async function linkDirectly(userId: string, oid: string, tid = TID) {
  await db().batch([
    db()
      .prepare("INSERT INTO microsoft_identities (tid, oid, user_id, created_at) VALUES (?1, ?2, ?3, ?4)")
      .bind(tid, oid, userId, world.time),
    db()
      .prepare("INSERT INTO microsoft_grants (tid, oid, kid, nonce, ct, ok_at) VALUES (?1, ?2, 'm1', ?3, ?4, ?5)")
      .bind(tid, oid, new Uint8Array(12), new Uint8Array(32), world.time),
  ]);
}

/** An organization bound to TID, its administrator linked to ADMIN_OID and still signed in with their passkey. */
async function bound(name = "Alpha", email = "admin@alpha.test"): Promise<{ orgId: string; admin: Person; userId: string }> {
  const { orgId, admin } = await world.organization(name, email);
  const userId = (await admin.client.get("/api/session")).json.user.id as string;
  await linkDirectly(userId, ADMIN_OID);
  await db().prepare("UPDATE organizations SET entra_tid = ?2 WHERE id = ?1").bind(orgId, TID).run();
  return { orgId, admin, userId };
}

async function invite(admin: Person, orgId: string, email: string, role = "finance"): Promise<string> {
  const made = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email, role });
  if (made.status !== 201) throw new Error(`invite failed: ${made.text}`);
  return tokenOf(made.json.link);
}

/** Accepts `token` with Microsoft as (tid, oid). */
async function acceptWithMicrosoft(client: Client, token: string, person: { tid: string; oid: string }, displayName = "Bo Nyt") {
  const start = await client.post("/api/invitations/accept/microsoft/start", { token, displayName });
  if (start.status !== 200) return { start, back: null };
  const authorize = String(start.json.url);
  const code = ms.authorize(authorize, person);
  const back = await client.get(`/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`);
  return { start, back };
}

const count = async (sql: string, ...args: unknown[]) =>
  (
    await db()
      .prepare(sql)
      .bind(...args)
      .first<{ n: number }>()
  )?.n ?? 0;

describe("an invitation into an Entra-bound organization", () => {
  it("can't be accepted with a passkey", async () => {
    const { orgId, admin } = await bound();
    const token = await invite(admin, orgId, "bo@alpha.test");
    const options = await world.anonymous().post("/api/invitations/accept/options", { token, displayName: "Bo" });
    expect(options.status).toBe(409);
    expect(options.json.error).toBe("microsoft_required");
    expect(await count("SELECT count(*) AS n FROM users WHERE email = 'bo@alpha.test'")).toBe(0);
  });

  it("accepted with Microsoft makes a new person, linked, with the typed name and the invited address", async () => {
    const { orgId, admin } = await bound();
    const token = await invite(admin, orgId, "bo@alpha.test");
    const browser = world.anonymous();
    const { start, back } = await acceptWithMicrosoft(browser, token, { tid: TID, oid: NEW_OID });
    expect(new URL(String(start.json.url)).pathname).toBe(`/${TID}/oauth2/v2.0/authorize`);
    expect(back?.status).toBe(303);
    expect(back?.headers.get("location")).toBe("/");
    const session = await browser.get("/api/session");
    expect(session.json.organization.id).toBe(orgId);
    expect(session.json.role).toBe("finance");
    expect(session.json.user.displayName).toBe("Bo Nyt");
    const user = await db()
      .prepare("SELECT u.email FROM users u JOIN microsoft_identities i ON i.user_id = u.id WHERE i.oid = ?1")
      .bind(NEW_OID)
      .first();
    expect(user).toEqual({ email: "bo@alpha.test" });
    expect(await count("SELECT count(*) AS n FROM invitations WHERE used_at IS NOT NULL AND email = 'bo@alpha.test'")).toBe(1);
  });

  it("refuses an identity from another tenant: nothing is made and the invitation stays unused", async () => {
    const { orgId, admin } = await bound();
    await db()
      .prepare("INSERT INTO organizations (id, name, created_at, entra_tid) VALUES (?1, 'Beta', ?2, ?3)")
      .bind(crypto.randomUUID(), world.time, OTHER_TID)
      .run();
    const token = await invite(admin, orgId, "bo@alpha.test");
    const { back } = await acceptWithMicrosoft(world.anonymous(), token, { tid: OTHER_TID, oid: NEW_OID });
    expect(back?.headers.get("location")).toBe("/invite?microsoft=failed");
    expect(await count("SELECT count(*) AS n FROM users WHERE email = 'bo@alpha.test'")).toBe(0);
    expect(await count("SELECT count(*) AS n FROM invitations WHERE used_at IS NULL AND purpose = 'invite'")).toBe(1);
  });

  it("an identity linked already joins as the person it is linked to, never as a new one", async () => {
    const { orgId: alpha, admin } = await bound();
    // A second organization in the same tenant, whose member is linked to NEW_OID.
    const { orgId: beta, admin: betaAdmin } = await world.organization("Beta", "admin@beta.test");
    await db().prepare("UPDATE organizations SET entra_tid = ?2 WHERE id = ?1").bind(beta, TID).run();
    const betaUser = (await betaAdmin.client.get("/api/session")).json.user.id as string;
    await linkDirectly(betaUser, NEW_OID);
    const users = await count("SELECT count(*) AS n FROM users");
    const token = await invite(admin, alpha, "someone-else@alpha.test", "sales");
    const browser = world.anonymous();
    const { back } = await acceptWithMicrosoft(browser, token, { tid: TID, oid: NEW_OID });
    expect(back?.headers.get("location")).toBe("/");
    expect(await count("SELECT count(*) AS n FROM users")).toBe(users);
    expect(
      await count("SELECT count(*) AS n FROM memberships WHERE user_id = ?1 AND org_id = ?2 AND role = 'sales'", betaUser, alpha),
    ).toBe(1);
  });

  it("a member already can't take a second place with another invitation", async () => {
    const { orgId, admin } = await bound();
    const token = await invite(admin, orgId, "other@alpha.test");
    const { back } = await acceptWithMicrosoft(world.anonymous(), token, { tid: TID, oid: ADMIN_OID });
    expect(back?.headers.get("location")).toBe("/invite?microsoft=failed");
    expect(await count("SELECT count(*) AS n FROM invitations WHERE used_at IS NULL")).toBe(1);
  });

  it("is used once, and needs a name", async () => {
    const { orgId, admin } = await bound();
    const token = await invite(admin, orgId, "bo@alpha.test");
    expect((await world.anonymous().post("/api/invitations/accept/microsoft/start", { token, displayName: "  " })).json.error).toBe(
      "display_name_required",
    );
    await acceptWithMicrosoft(world.anonymous(), token, { tid: TID, oid: NEW_OID });
    const again = await world.anonymous().post("/api/invitations/accept/microsoft/start", { token, displayName: "Bo" });
    expect(again.status).toBe(400);
    expect(again.json.error).toBe("invitation_unavailable");
  });

  it("an organization without a tenant has no Microsoft acceptance", async () => {
    const { orgId, admin } = await world.organization("Gamma", "admin@gamma.test");
    const token = await invite(admin, orgId, "bo@gamma.test");
    const start = await world.anonymous().post("/api/invitations/accept/microsoft/start", { token, displayName: "Bo" });
    expect(start.json.error).toBe("invitation_unavailable");
  });
});

describe("recovering a person with a link", () => {
  async function member() {
    const ctx = await bound();
    const token = await invite(ctx.admin, ctx.orgId, "bo@alpha.test");
    const bo = world.anonymous();
    await acceptWithMicrosoft(bo, token, { tid: TID, oid: NEW_OID });
    const boId = (await bo.get("/api/session")).json.user.id as string;
    // Bo added a passkey once, which a leaked recovery link must not be able to replace.
    await db()
      .prepare(
        "INSERT INTO passkey_credentials (id, user_id, public_key, device_type, backed_up, created_at) VALUES ('old-key', ?1, x'00', 'multiDevice', 1, ?2)",
      )
      .bind(boId, world.time)
      .run();
    const recovery = await ctx.admin.client.post(`/api/organizations/${ctx.orgId}/recovery`, { email: "bo@alpha.test" });
    return { ...ctx, bo, boId, recoveryToken: tokenOf(recovery.json.link) };
  }

  it("can't be done with a passkey", async () => {
    const { recoveryToken } = await member();
    const options = await world.anonymous().post("/api/invitations/accept/options", { token: recoveryToken });
    expect(options.status).toBe(409);
    expect(options.json.error).toBe("microsoft_required");
  });

  it("is done by a Microsoft sign-in matching the link: every old session and passkey goes", async () => {
    const { bo, boId, recoveryToken } = await member();
    const fresh = world.anonymous();
    const { back } = await acceptWithMicrosoft(fresh, recoveryToken, { tid: TID, oid: NEW_OID });
    expect(back?.headers.get("location")).toBe("/");
    expect((await fresh.get("/api/session")).json.user.id).toBe(boId);
    expect((await bo.get("/api/session")).status).toBe(401);
    expect(await count("SELECT count(*) AS n FROM passkey_credentials WHERE user_id = ?1", boId)).toBe(0);
  });

  it("another identity, even in the same tenant, completes nothing", async () => {
    const { bo, boId, recoveryToken } = await member();
    const { back } = await acceptWithMicrosoft(world.anonymous(), recoveryToken, { tid: TID, oid: "4e5f6a7b-8c9d-4e0f-9a1b-c2d3e4f5a6b7" });
    expect(back?.headers.get("location")).toBe("/invite?microsoft=failed");
    expect((await bo.get("/api/session")).status).toBe(200);
    expect(await count("SELECT count(*) AS n FROM passkey_credentials WHERE user_id = ?1", boId)).toBe(1);
    expect(await count("SELECT count(*) AS n FROM invitations WHERE purpose = 'recovery' AND used_at IS NULL")).toBe(1);
  });

  it("someone else's linked identity completes nothing, and touches neither person", async () => {
    const { admin, bo, boId, recoveryToken } = await member();
    // The administrator's own identity, brought back for Bo's recovery link.
    const { back } = await acceptWithMicrosoft(world.anonymous(), recoveryToken, { tid: TID, oid: ADMIN_OID });
    expect(back?.headers.get("location")).toBe("/invite?microsoft=failed");
    expect((await admin.client.get("/api/session")).status).toBe(200);
    expect((await bo.get("/api/session")).status).toBe(200);
    expect(await count("SELECT count(*) AS n FROM passkey_credentials WHERE user_id = ?1", boId)).toBe(1);
  });

  it("a person linked in two tenants is recovered by the operator", async () => {
    const { boId, recoveryToken } = await member();
    await db()
      .prepare("INSERT INTO organizations (id, name, created_at, entra_tid) VALUES (?1, 'Beta', ?2, ?3)")
      .bind(crypto.randomUUID(), world.time, OTHER_TID)
      .run();
    await linkDirectly(boId, "5f6a7b8c-9d0e-4f1a-8b2c-d3e4f5a6b7c8", OTHER_TID);
    expect((await world.anonymous().post("/api/invitations/accept/options", { token: recoveryToken })).json.error).toBe(
      "operator_recovery",
    );
    expect((await world.anonymous().post("/api/invitations/accept/microsoft/start", { token: recoveryToken })).json.error).toBe(
      "operator_recovery",
    );
  });

  it("a person without a link is still recovered with a passkey, and has no Microsoft recovery", async () => {
    const { orgId, admin } = await world.organization("Gamma", "admin@gamma.test");
    await world.join(admin, orgId, "cy@gamma.test", "finance");
    const recovery = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "cy@gamma.test" });
    const token = tokenOf(recovery.json.link);
    expect((await world.anonymous().post("/api/invitations/accept/options", { token })).status).toBe(200);
    expect((await world.anonymous().post("/api/invitations/accept/microsoft/start", { token })).json.error).toBe("invitation_unavailable");
  });
});

describe("after the security review of part 2", () => {
  it("a person in an Entra-bound organization without a link there is recovered by the operator, whichever organization starts it", async () => {
    // Cy belongs to Gamma (no tenant) and to Alpha (bound), and has no link: a passkey recovery from Gamma would let whoever holds
    // it link their own identity into Alpha as Cy.
    const { orgId: alpha, admin: alphaAdmin } = await bound();
    const { orgId: gamma, admin } = await world.organization("Gamma", "admin@gamma.test");
    await world.join(admin, gamma, "cy@gamma.test", "finance");
    const cyId = (await db().prepare("SELECT id FROM users WHERE email = 'cy@gamma.test'").first<{ id: string }>())?.id;
    await db()
      .prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'finance', ?3)")
      .bind(cyId, alpha, world.time)
      .run();
    expect(alphaAdmin).toBeDefined();
    const recovery = await admin.client.post(`/api/organizations/${gamma}/recovery`, { email: "cy@gamma.test" });
    const token = tokenOf(recovery.json.link);
    expect((await world.anonymous().post("/api/invitations/accept/options", { token })).json.error).toBe("operator_recovery");
  });

  it("an unlinked member of a bound organization is recovered with a passkey when that organization starts it", async () => {
    const { orgId, admin } = await world.organization("Gamma", "admin@gamma.test");
    await world.join(admin, orgId, "cy@gamma.test", "finance");
    // Gamma is bound afterwards; Cy hasn't linked. The administrator (linked, so still admitted) starts Cy's recovery from Gamma.
    const adminId = (await admin.client.get("/api/session")).json.user.id as string;
    await linkDirectly(adminId, ADMIN_OID);
    await db().prepare("UPDATE organizations SET entra_tid = ?2 WHERE id = ?1").bind(orgId, TID).run();
    const recovery = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "cy@gamma.test" });
    expect(recovery.status).toBe(201);
    expect((await world.anonymous().post("/api/invitations/accept/options", { token: tokenOf(recovery.json.link) })).status).toBe(200);
  });

  it("a recovery started in an organization without a tenant still needs the person's Microsoft link", async () => {
    const { orgId: alpha, admin } = await bound();
    const token = await invite(admin, alpha, "bo@alpha.test");
    const bo = world.anonymous();
    await acceptWithMicrosoft(bo, token, { tid: TID, oid: NEW_OID });
    const boId = (await bo.get("/api/session")).json.user.id as string;
    const { orgId: gamma, admin: gammaAdmin } = await world.organization("Gamma", "admin@gamma.test");
    await db()
      .prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'finance', ?3)")
      .bind(boId, gamma, world.time)
      .run();
    const recovery = await gammaAdmin.client.post(`/api/organizations/${gamma}/recovery`, { email: "bo@alpha.test" });
    const recoveryToken = tokenOf(recovery.json.link);
    expect((await world.anonymous().post("/api/invitations/accept/options", { token: recoveryToken })).json.error).toBe(
      "microsoft_required",
    );
    // Bo is in Alpha too: Alpha's consent first (W3c).
    expect((await world.anonymous().post("/api/invitations/accept/microsoft/start", { token: recoveryToken })).json.error).toBe(
      "consent_pending",
    );
    const waiting = await admin.client.get(`/api/organizations/${alpha}/recovery-consents`);
    const id = waiting.json.recoveries[0].id as string;
    expect((await admin.client.post(`/api/organizations/${alpha}/recovery-consents/${id}`, { decision: "consent" })).status).toBe(200);
    const fresh = world.anonymous();
    const { back } = await acceptWithMicrosoft(fresh, recoveryToken, { tid: TID, oid: NEW_OID });
    expect(back?.headers.get("location")).toBe("/");
    expect((await fresh.get("/api/session")).json.user.id).toBe(boId);
  });

  it("a link left in a tenant no organization is bound to any more doesn't count: a passkey recovery will do", async () => {
    const { orgId, admin } = await world.organization("Gamma", "admin@gamma.test");
    await world.join(admin, orgId, "cy@gamma.test", "finance");
    const cyId = (await db().prepare("SELECT id FROM users WHERE email = 'cy@gamma.test'").first<{ id: string }>())?.id ?? "";
    await linkDirectly(cyId, NEW_OID, OTHER_TID);
    const recovery = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "cy@gamma.test" });
    expect((await world.anonymous().post("/api/invitations/accept/options", { token: tokenOf(recovery.json.link) })).status).toBe(200);
  });

  it("an invitation used up while the person was at Microsoft makes nothing", async () => {
    const { orgId, admin } = await bound();
    const token = await invite(admin, orgId, "bo@alpha.test");
    const browser = world.anonymous();
    const start = await browser.post("/api/invitations/accept/microsoft/start", { token, displayName: "Bo" });
    const authorize = String(start.json.url);
    const code = ms.authorize(authorize, { tid: TID, oid: NEW_OID });
    await db().prepare("UPDATE invitations SET used_at = ?1 WHERE email = 'bo@alpha.test'").bind(world.time).run();
    const back = await browser.get(`/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`);
    expect(back.headers.get("location")).toBe("/invite?microsoft=failed");
    expect(await count("SELECT count(*) AS n FROM users WHERE email = 'bo@alpha.test'")).toBe(0);
  });

  it("an organization rebound to another tenant while the person was at Microsoft makes nothing", async () => {
    const { orgId, admin } = await bound();
    const token = await invite(admin, orgId, "bo@alpha.test");
    const browser = world.anonymous();
    const start = await browser.post("/api/invitations/accept/microsoft/start", { token, displayName: "Bo" });
    const authorize = String(start.json.url);
    const code = ms.authorize(authorize, { tid: TID, oid: NEW_OID });
    await db().batch([
      db()
        .prepare("INSERT INTO organizations (id, name, created_at, entra_tid) VALUES (?1, 'Keeps TID onboarded', ?2, ?3)")
        .bind(crypto.randomUUID(), world.time, TID),
      db().prepare("UPDATE organizations SET entra_tid = ?2 WHERE id = ?1").bind(orgId, OTHER_TID),
    ]);
    const back = await browser.get(`/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`);
    expect(back.headers.get("location")).toBe("/invite?microsoft=failed");
    expect(await count("SELECT count(*) AS n FROM users WHERE email = 'bo@alpha.test'")).toBe(0);
    expect(await count("SELECT count(*) AS n FROM invitations WHERE used_at IS NULL AND email = 'bo@alpha.test'")).toBe(1);
  });

  it("a passkey acceptance whose organization was bound between options and verify is refused", async () => {
    const { orgId, admin } = await world.organization("Gamma", "admin@gamma.test");
    const token = await invite(admin, orgId, "cy@gamma.test");
    const cy = world.person("cy@gamma.test", "Cy");
    const start = await cy.client.post("/api/invitations/accept/options", { token, displayName: "Cy" });
    expect(start.status).toBe(200);
    const response = await cy.auth.create(start.json.options);
    await db().prepare("UPDATE organizations SET entra_tid = ?2 WHERE id = ?1").bind(orgId, TID).run();
    const done = await cy.client.post("/api/invitations/accept/verify", { token, response });
    expect(done.status).toBe(409);
    expect(done.json.error).toBe("microsoft_required");
    expect(await count("SELECT count(*) AS n FROM users WHERE email = 'cy@gamma.test'")).toBe(0);
  });

  it("a Microsoft acceptance ends the session the browser presented", async () => {
    const { orgId, admin } = await bound();
    const token = await invite(admin, orgId, "bo@alpha.test");
    const before = admin.client.jar.get("__Host-omnie_session");
    // The administrator opens the link in their own browser and accepts as Bo (a mistake, say): their session there ends.
    await acceptWithMicrosoft(admin.client, token, { tid: TID, oid: NEW_OID });
    const old = world.anonymous();
    old.jar.set("__Host-omnie_session", before ?? "");
    expect((await old.get("/api/session")).status).toBe(401);
  });
});

describe("the operator's recovery (docs/operations/operator-recovery.md)", () => {
  it("a recovery the operator issued is completed with a passkey, also for a person linked in two tenants", async () => {
    const { orgId: alpha, admin } = await bound();
    const token = await invite(admin, alpha, "bo@alpha.test");
    const boBrowser = world.anonymous();
    await acceptWithMicrosoft(boBrowser, token, { tid: TID, oid: NEW_OID });
    const boId = (await boBrowser.get("/api/session")).json.user.id as string;
    await db()
      .prepare("INSERT INTO organizations (id, name, created_at, entra_tid) VALUES (?1, 'Beta', ?2, ?3)")
      .bind(crypto.randomUUID(), world.time, OTHER_TID)
      .run();
    await linkDirectly(boId, "5f6a7b8c-9d0e-4f1a-8b2c-d3e4f5a6b7c8", OTHER_TID);
    // What scripts/operator-recovery.ts inserts.
    const operatorToken = randomToken(32);
    await db()
      .prepare(
        `INSERT INTO invitations (id, token_hash, purpose, org_id, email, user_id, invited_by, by_operator, created_at, expires_at)
         VALUES (?1, ?2, 'recovery', ?3, 'bo@alpha.test', ?4, 'operator', 1, ?5, ?6)`,
      )
      .bind(crypto.randomUUID(), await sha256Hex(operatorToken), alpha, boId, world.time, world.time + 72 * 3600_000)
      .run();
    const bo = world.person("bo@alpha.test", "Bo");
    expect((await bo.accept(operatorToken)).status).toBe(200);
    expect((await bo.client.get("/api/session")).json.user.id).toBe(boId);
    expect((await boBrowser.get("/api/session")).status).toBe(401);
    // Not through Microsoft: the operator's recovery is the passkey path.
    expect((await world.anonymous().post("/api/invitations/accept/microsoft/start", { token: operatorToken })).status).toBe(400);
  });

  it("an operator's link for a person who can recover with Microsoft (one link) still asks for Microsoft", async () => {
    const { orgId: alpha, admin } = await bound();
    const token = await invite(admin, alpha, "bo@alpha.test");
    const boBrowser = world.anonymous();
    await acceptWithMicrosoft(boBrowser, token, { tid: TID, oid: NEW_OID });
    const boId = (await boBrowser.get("/api/session")).json.user.id as string;
    const operatorToken = randomToken(32);
    await db()
      .prepare(
        `INSERT INTO invitations (id, token_hash, purpose, org_id, email, user_id, invited_by, by_operator, created_at, expires_at)
         VALUES (?1, ?2, 'recovery', ?3, 'bo@alpha.test', ?4, 'operator:OR-TEST', 1, ?5, ?6)`,
      )
      .bind(crypto.randomUUID(), await sha256Hex(operatorToken), alpha, boId, world.time, world.time + 24 * 3600_000)
      .run();
    const options = await world.anonymous().post("/api/invitations/accept/options", { token: operatorToken });
    expect(options.status).toBe(409);
    expect(options.json.error).toBe("microsoft_required");
  });

  it("an administrator's recovery is never the operator's, and only a recovery can be", async () => {
    const { orgId, admin } = await world.organization("Gamma", "admin@gamma.test");
    await world.join(admin, orgId, "cy@gamma.test", "finance");
    const made = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "cy@gamma.test", by_operator: 1 });
    expect(made.status).toBe(201);
    expect(await db().prepare("SELECT by_operator FROM invitations WHERE purpose = 'recovery'").first()).toEqual({ by_operator: 0 });
    await expect(db().prepare("UPDATE invitations SET by_operator = 1 WHERE purpose = 'invite'").run()).rejects.toThrow();
  });
});
