// Admission to Entra-bound organizations, the link-only session, and linking a signed-in person's Microsoft identity (W4b,
// docs/plans/w4-microsoft-signin.md), against the fake Microsoft. Most tests are negatives. Invented tenants, people and keys only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { forgetKeys } from "../src/oidc.ts";
import { CLIENT_ID, FakeMicrosoft, THUMBPRINT } from "./microsoft.ts";
import { type Client, createWorld, type Person, type World } from "./world.ts";

const TID = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const OTHER_TID = "8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";
const OID = "1c2d3e4f-5a6b-4c7d-8e9f-a0b1c2d3e4f5";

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
const bind = (orgId: string, tid: string | null, passkeysOff = 0) =>
  db().prepare("UPDATE organizations SET entra_tid = ?2, passkeys_off = ?3 WHERE id = ?1").bind(orgId, tid, passkeysOff).run();

/** An organization bound to TID whose administrator signed up with a passkey, not linked yet. */
async function bound(): Promise<{ orgId: string; admin: Person; userId: string }> {
  const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
  const userId = (await admin.client.get("/api/session")).json.user.id as string;
  await bind(orgId, TID);
  return { orgId, admin, userId };
}

/** Starts a link and comes back from Microsoft as `person`. */
async function link(client: Client, orgId: string, person = { tid: TID, oid: OID }) {
  const start = await client.post("/api/auth/microsoft/link/start", { organizationId: orgId });
  if (start.status !== 200) return { start, back: null };
  const authorize = String(start.json.url);
  const code = ms.authorize(authorize, person);
  const back = await client.get(`/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`);
  return { start, back, authorize };
}

const links = async () => (await db().prepare("SELECT tid, oid, user_id FROM microsoft_identities ORDER BY tid, oid").all()).results;

describe("the link-only session", () => {
  it("a member of an Entra-bound organization without a link reaches only who they are, the link and signing out", async () => {
    const { orgId, admin } = await bound();
    const session = await admin.client.get("/api/session");
    expect(session.status).toBe(200);
    expect(session.json.organization).toBeNull();
    expect(session.json.linkRequired).toEqual([{ id: orgId, name: "Alpha" }]);
    for (const path of [`/api/organizations/${orgId}/members`, "/connect/v1/connections", `/api/organizations/${orgId}/connect-token`]) {
      const refused = await admin.client.get(path);
      expect(refused.status, path).toBe(403);
      expect(refused.json.error).toBe("microsoft_link_required");
    }
    const page = await admin.client.get("/", { accept: "text/html" });
    expect(page.text).toContain("Log ind");
    expect((await admin.client.post("/api/session/signout", {})).status).toBe(200);
    expect((await admin.client.get("/api/session")).status).toBe(401);
  });

  it("a passkey sign-in of such a member gives the link-only session, not a refusal", async () => {
    const { admin } = await bound();
    admin.client.jar.clear();
    expect((await admin.signIn()).status).toBe(200);
    expect((await admin.client.get("/api/session")).json.linkRequired).toHaveLength(1);
  });
});

describe("linking", () => {
  it("links the identity in the organization's tenant, which admits the person; the session gets a new ID", async () => {
    const { orgId, admin, userId } = await bound();
    const before = admin.client.jar.get("__Host-omnie_session");
    const { start, back } = await link(admin.client, orgId);
    expect(new URL(String(start.json.url)).pathname).toBe(`/${TID}/oauth2/v2.0/authorize`);
    expect(back?.status).toBe(303);
    expect(back?.headers.get("location")).toBe("/");
    expect(admin.client.jar.get("__Host-omnie_session")).not.toBe(before);
    const session = await admin.client.get("/api/session");
    expect(session.json.organization?.id).toBe(orgId);
    expect(await links()).toEqual([{ tid: TID, oid: OID, user_id: userId }]);
    const row = await db().prepare("SELECT method, ms_tid FROM sessions WHERE user_id = ?1").bind(userId).first();
    // A link proves the identity; it isn't a sign-in, so the session keeps how it was signed in.
    expect(row).toEqual({ method: "passkey", ms_tid: null });
    // The ID before the link is dead.
    const old = world.anonymous();
    old.jar.set("__Host-omnie_session", before ?? "");
    expect((await old.get("/api/session")).status).toBe(401);
    expect(ms.calls.find((c) => c.method === "POST")?.url).toBe(`https://login.microsoftonline.com/${TID}/oauth2/v2.0/token`);
  });

  it("needs a sign-in under 5 minutes old", async () => {
    const { orgId, admin } = await bound();
    world.advance(5 * 60_000 + 1);
    const { start } = await link(admin.client, orgId);
    expect(start.status).toBe(403);
    expect(start.json.error).toBe("reauthentication_required");
  });

  it("refuses an identity from another tenant than the organization's", async () => {
    const { orgId, admin } = await bound();
    await db()
      .prepare("INSERT INTO organizations (id, name, created_at, entra_tid) VALUES (?1, 'Beta', ?2, ?3)")
      .bind(crypto.randomUUID(), world.time, OTHER_TID)
      .run();
    const { back } = await link(admin.client, orgId, { tid: OTHER_TID, oid: OID });
    expect(back?.headers.get("location")).toBe("/?link=failed");
    expect(await links()).toEqual([]);
  });

  it("refuses an identity linked to someone else, and leaves that link alone", async () => {
    const { orgId, admin } = await bound();
    // Another person, already linked to the identity the administrator is about to bring back from Microsoft.
    const otherUser = crypto.randomUUID();
    await db().batch([
      db()
        .prepare("INSERT INTO users (id, email, display_name, created_at) VALUES (?1, 'b@alpha.test', 'B', ?2)")
        .bind(otherUser, world.time),
      db()
        .prepare("INSERT INTO microsoft_identities (tid, oid, user_id, created_at) VALUES (?1, ?2, ?3, ?4)")
        .bind(TID, OID, otherUser, world.time),
    ]);
    const { back } = await link(admin.client, orgId);
    expect(back?.headers.get("location")).toBe("/?link=failed");
    expect(await links()).toEqual([{ tid: TID, oid: OID, user_id: otherUser }]);
    expect((await admin.client.get("/api/session")).json.organization).toBeNull();
  });

  it("a person already linked in the tenant is told so, and Microsoft isn't asked", async () => {
    const { orgId, admin } = await bound();
    await link(admin.client, orgId);
    const again = await admin.client.post("/api/auth/microsoft/link/start", { organizationId: orgId });
    expect(again.status).toBe(409);
    expect(again.json.error).toBe("already_linked");
  });

  it("refuses an organization that isn't bound, or isn't the person's", async () => {
    const { orgId, admin } = await bound();
    await bind(orgId, null);
    expect((await admin.client.post("/api/auth/microsoft/link/start", { organizationId: orgId })).status).toBe(403);
    expect((await admin.client.post("/api/auth/microsoft/link/start", { organizationId: crypto.randomUUID() })).status).toBe(403);
    expect((await world.anonymous().post("/api/auth/microsoft/link/start", { organizationId: orgId })).status).toBe(401);
  });

  it("a link returned to another session (its pre-login cookie copied there) links nothing, and Microsoft isn't asked", async () => {
    const { orgId, admin } = await bound();
    const start = await admin.client.post("/api/auth/microsoft/link/start", { organizationId: orgId });
    const authorize = String(start.json.url);
    const code = ms.authorize(authorize, { tid: TID, oid: OID });
    // Someone else's browser, signed in to an organization of its own, with the administrator's pre-login cookie.
    const { admin: stranger } = await world.organization("Gamma", "admin@gamma.test");
    stranger.client.jar.set("__Host-omnie_oidc", admin.client.jar.get("__Host-omnie_oidc") ?? "");
    const back = await stranger.client.get(`/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`);
    expect(back.headers.get("location")).toBe("/?link=failed");
    expect(await links()).toEqual([]);
    expect(ms.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
});

describe("linking from a second browser", () => {
  it("the same person's other session can't finish a link another session started", async () => {
    const { orgId, admin } = await bound();
    const start = await admin.client.post("/api/auth/microsoft/link/start", { organizationId: orgId });
    const authorize = String(start.json.url);
    const code = ms.authorize(authorize, { tid: TID, oid: OID });
    // The same person, signed in with their passkey in another browser, holding the first browser's pre-login cookie.
    const second = world.person("admin@alpha.test", "Alpha admin");
    second.auth = admin.auth;
    expect((await second.signIn()).status).toBe(200);
    second.client.jar.set("__Host-omnie_oidc", admin.client.jar.get("__Host-omnie_oidc") ?? "");
    const back = await second.client.get(`/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`);
    expect(back.headers.get("location")).toBe("/?link=failed");
    expect(await links()).toEqual([]);
    expect(ms.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
});

describe("admission", () => {
  async function linked() {
    const ctx = await bound();
    await link(ctx.admin.client, ctx.orgId);
    return ctx;
  }

  it("a grant not checked for 48 hours stops admitting: fails closed", async () => {
    const { admin } = await linked();
    await db()
      .prepare("UPDATE microsoft_grants SET ok_at = ?1")
      .bind(world.time - 48 * 3600_000)
      .run();
    expect((await admin.client.get("/api/session")).status).toBe(401);
  });

  it("a suspended grant stops admitting", async () => {
    const { admin } = await linked();
    await db().prepare("UPDATE microsoft_grants SET suspended_at = ?1").bind(world.time).run();
    expect((await admin.client.get("/api/session")).status).toBe(401);
  });

  it("with passkeys off, only a Microsoft session in the tenant is admitted: a passkey sign-in is refused", async () => {
    const { orgId, admin } = await linked();
    await bind(orgId, TID, 1);
    // The passkey session the person linked from is no longer admitted, and a passkey sign-in is refused.
    expect((await admin.client.get("/api/session")).status).toBe(401);
    admin.client.jar.clear();
    expect((await admin.signIn()).status).toBe(403);
    const start = await admin.client.post("/api/auth/microsoft/start", {});
    const authorize = String(start.json.url);
    const code = ms.authorize(authorize, { tid: TID, oid: OID });
    const back = await admin.client.get(`/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`);
    expect(back.headers.get("location")).toBe("/");
    expect((await admin.client.get("/api/session")).json.organization?.id).toBe(orgId);
  });

  it("an administrator of a bound organization they aren't admitted to can't act on it from another organization's session", async () => {
    const { orgId: alpha, admin } = await world.organization("Alpha", "admin@alpha.test");
    const { orgId: beta, admin: betaAdmin } = await world.organization("Beta", "admin@beta.test");
    const userId = (await admin.client.get("/api/session")).json.user.id as string;
    // The Alpha administrator is also an administrator of Beta, which is bound to a tenant they haven't linked in.
    await db()
      .prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'organization-admin', ?3)")
      .bind(userId, beta, world.time)
      .run();
    await bind(beta, TID);
    expect(betaAdmin).toBeDefined();
    const session = await admin.client.get("/api/session");
    expect(session.json.organization.id).toBe(alpha);
    expect(session.json.organizations.map((o: { id: string }) => o.id)).toEqual([alpha]);
    expect((await admin.client.get(`/api/organizations/${beta}/members`)).status).toBe(403);
    expect((await admin.client.get(`/api/organizations/${beta}/connect-token`)).status).toBe(403);
    const token = { token: `omnie-pt-${"a".repeat(43)}` };
    expect((await admin.client.request(`/api/organizations/${beta}/connect-token`, { method: "PUT", json: token })).status).toBe(403);
    expect((await admin.client.delete(`/api/organizations/${beta}/connect-token`)).status).toBe(403);
    expect(await db().prepare("SELECT count(*) AS n FROM connect_tokens").first<{ n: number }>()).toEqual({ n: 0 });
    expect((await admin.client.post("/api/session/organization", { organizationId: beta })).status).toBe(403);
    expect((await admin.client.get(`/api/organizations/${alpha}/members`)).status).toBe(200);
  });
});

describe("after the security review of part 1", () => {
  it("the link-only session refuses writes too", async () => {
    const { orgId, admin } = await bound();
    for (const [method, path, json] of [
      ["POST", "/api/passkeys/options", {}],
      ["POST", "/api/session/organization", { organizationId: orgId }],
      ["POST", `/api/organizations/${orgId}/invitations`, { email: "x@alpha.test", role: "finance" }],
      ["PUT", `/api/organizations/${orgId}/connect-token`, { token: `omnie-pt-${"a".repeat(43)}` }],
      ["DELETE", `/api/organizations/${orgId}/connect-token`, undefined],
    ] as const) {
      const answer = await admin.client.request(path, { method, ...(json === undefined ? {} : { json }) });
      expect(answer.status, `${method} ${path}`).toBe(403);
      expect(answer.json.error).toBe("microsoft_link_required");
    }
  });

  it("a link refused at the return changes nothing: the session keeps its ID", async () => {
    const { orgId, admin, userId } = await bound();
    const before = admin.client.jar.get("__Host-omnie_session");
    const start = await admin.client.post("/api/auth/microsoft/link/start", { organizationId: orgId });
    const authorize = String(start.json.url);
    const code = ms.authorize(authorize, { tid: TID, oid: OID });
    // Meanwhile the person got a link in this tenant (another tab): the database refuses a second one at the return.
    await db()
      .prepare("INSERT INTO microsoft_identities (tid, oid, user_id, created_at) VALUES (?1, ?2, ?3, ?4)")
      .bind(TID, "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b", userId, world.time)
      .run();
    const back = await admin.client.get(`/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`);
    expect(back.headers.get("location")).toBe("/?link=failed");
    expect(admin.client.jar.get("__Host-omnie_session")).toBe(before);
    expect((await db().prepare("SELECT count(*) AS n FROM microsoft_identities WHERE oid = ?1").bind(OID).first<{ n: number }>())?.n).toBe(
      0,
    );
    expect((await db().prepare("SELECT count(*) AS n FROM microsoft_grants").first<{ n: number }>())?.n).toBe(0);
  });

  it("a person suspended between the start and the return links nothing", async () => {
    const { orgId, admin, userId } = await bound();
    const start = await admin.client.post("/api/auth/microsoft/link/start", { organizationId: orgId });
    const authorize = String(start.json.url);
    const code = ms.authorize(authorize, { tid: TID, oid: OID });
    // A second organization keeps the person signed in, so the return reaches the link; their membership in Alpha is suspended.
    const other = crypto.randomUUID();
    await db().batch([
      db().prepare("INSERT INTO organizations (id, name, created_at) VALUES (?1, 'Delta', ?2)").bind(other, world.time),
      db()
        .prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'finance', ?3)")
        .bind(userId, other, world.time),
      db().prepare("UPDATE memberships SET suspended_at = ?3 WHERE user_id = ?1 AND org_id = ?2").bind(userId, orgId, world.time),
    ]);
    const back = await admin.client.get(`/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`);
    expect(back.headers.get("location")).toBe("/?link=failed");
    expect(await links()).toEqual([]);
  });

  it("a return without the pre-login cookie still uses the login up", async () => {
    const { orgId, admin } = await bound();
    const start = await admin.client.post("/api/auth/microsoft/link/start", { organizationId: orgId });
    const authorize = String(start.json.url);
    const code = ms.authorize(authorize, { tid: TID, oid: OID });
    const url = `/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`;
    expect((await world.anonymous().get(url)).headers.get("location")).toBe("/?signin=failed");
    expect((await admin.client.get(url)).headers.get("location")).toBe("/?signin=failed");
    expect(await links()).toEqual([]);
  });

  it("a grant checked 47 hours 59 minutes ago still admits", async () => {
    const { admin } = await (async () => {
      const ctx = await bound();
      await link(ctx.admin.client, ctx.orgId);
      return ctx;
    })();
    await db()
      .prepare("UPDATE microsoft_grants SET ok_at = ?1")
      .bind(world.time - 48 * 3600_000 + 60_000)
      .run();
    expect((await admin.client.get("/api/session")).status).toBe(200);
  });

  it("signing in with Microsoft lifts a suspended grant", async () => {
    const { orgId, admin } = await bound();
    await link(admin.client, orgId);
    await db().prepare("UPDATE microsoft_grants SET suspended_at = ?1").bind(world.time).run();
    expect((await admin.client.get("/api/session")).status).toBe(401);
    const start = await admin.client.post("/api/auth/microsoft/start", {});
    const authorize = String(start.json.url);
    const code = ms.authorize(authorize, { tid: TID, oid: OID });
    await admin.client.get(`/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`);
    expect((await admin.client.get("/api/session")).json.organization?.id).toBe(orgId);
    expect(await db().prepare("SELECT suspended_at FROM microsoft_grants").first()).toEqual({ suspended_at: null });
  });
});
