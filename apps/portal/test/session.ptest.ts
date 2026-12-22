import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../src/util.ts";
import { createWorld, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

const HOUR = 3600_000;
const sessionCount = async (): Promise<number> =>
  (await world.env.DB.prepare("SELECT count(*) AS n FROM sessions").first<{ n: number }>())?.n ?? 0;

describe("the session cookie", () => {
  it("is __Host-omnie_session: 256 random bits, HttpOnly, Secure, SameSite=Lax, Path=/, no Domain", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    admin.client = world.anonymous();
    const r = await admin.signIn();
    expect(r.setCookies).toHaveLength(1);
    const cookie = r.setCookies[0] ?? "";
    const [pair, ...attrs] = cookie.split("; ");
    expect(pair).toMatch(/^__Host-omnie_session=[A-Za-z0-9_-]{43}$/);
    expect(attrs.sort()).toEqual(["HttpOnly", "Max-Age=604800", "Path=/", "SameSite=Lax", "Secure"]);
    expect(cookie).not.toMatch(/domain/i);
    expect(admin.client.sessionCookie).toBe(pair?.split("=")[1]);
  });

  it("is stored only as its SHA-256", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const id = admin.client.sessionCookie ?? "";
    const rows = await world.env.DB.prepare("SELECT * FROM sessions").all<Record<string, unknown>>();
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0]?.id_hash).toBe(await sha256Hex(id));
    expect(JSON.stringify(rows.results)).not.toContain(id);
  });

  it("is never in what /api/session answers", async () => {
    const { admin, orgId } = await world.organization("Alpha", "admin@alpha.test");
    const s = await admin.client.get("/api/session");
    expect(s.json).toEqual({
      user: { id: expect.any(String), displayName: "Alpha admin" },
      organization: { id: orgId, name: "Alpha" },
      role: "organization-admin",
      organizations: [{ id: orgId, name: "Alpha", role: "organization-admin" }],
      agents: true,
    });
    expect(s.text).not.toContain(admin.client.sessionCookie ?? "?");
    expect(s.text).not.toContain(await sha256Hex(admin.client.sessionCookie ?? "?"));
  });

  it("is refused when malformed, unknown or blank", async () => {
    await world.organization("Alpha", "admin@alpha.test");
    for (const value of ["", "x", "A".repeat(43), "A".repeat(44), "not a cookie ;"]) {
      const c = world.anonymous();
      c.jar.set("__Host-omnie_session", value);
      expect((await c.get("/api/session")).status).toBe(401);
    }
  });
});

describe("the session's life", () => {
  it("ends after 12 hours idle", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    world.advance(12 * HOUR - 1000);
    expect((await admin.client.get("/api/session")).status).toBe(200);
    world.advance(12 * HOUR - 1000);
    expect((await admin.client.get("/api/session")).status).toBe(200); // use pushed the idle limit on
    world.advance(12 * HOUR);
    expect((await admin.client.get("/api/session")).status).toBe(401);
    expect(await sessionCount()).toBe(0);
  });

  it("ends after 7 days in any case, however much it is used", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    for (let h = 0; h < 160; h += 10) {
      world.advance(10 * HOUR); // always inside the 12-hour idle limit
      expect((await admin.client.get("/api/session")).status).toBe(200);
    }
    world.advance(8 * HOUR - 1000); // 7 days less a second
    expect((await admin.client.get("/api/session")).status).toBe(200);
    world.advance(1000);
    expect((await admin.client.get("/api/session")).status).toBe(401);
    expect(await sessionCount()).toBe(0);
  });

  it("is a new ID at every sign-in, and the one it replaces is deleted", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const first = admin.client.sessionCookie;
    expect((await admin.signIn()).status).toBe(200);
    expect(admin.client.sessionCookie).not.toBe(first);
    expect(await sessionCount()).toBe(1);
  });

  it("deletes the one it replaces also when reading it just gave it a new ID (a rotation on the sign-in request itself)", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const start = await admin.client.post("/api/auth/options", {});
    const response = await admin.auth.get(start.json.options);
    // Flagged now (a role change elsewhere, say), so it is the verify request that rotates the session before signing in again.
    await world.env.DB.prepare("UPDATE sessions SET rotate = 1").run();
    const done = await admin.client.post("/api/auth/verify", { response });
    expect(done.status).toBe(200);
    expect(await sessionCount()).toBe(1);
    // Two cookies were set (the rotation's, then the new session's); the browser keeps the last, which is the session that is left.
    expect(done.setCookies.filter((c) => c.startsWith("__Host-omnie_session=")).length).toBe(2);
    expect((await admin.client.get("/api/session")).status).toBe(200);
  });
});

describe("the active organization", () => {
  async function twoOrganizations() {
    const alpha = await world.organization("Alpha", "admin@alpha.test");
    const beta = await world.organization("Beta", "admin@beta.test");
    // One account in both organizations. The portal has no way to put an existing account in a second organization (an invitation
    // always makes a new one), so the row is written directly.
    await world.env.DB.prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'finance', ?3)")
      .bind(alpha.admin.userId, beta.orgId, world.time + 1)
      .run();
    return { alpha, beta };
  }

  it("is switched by a POST that checks membership, with a new session ID", async () => {
    const { alpha, beta } = await twoOrganizations();
    const before = alpha.admin.client.sessionCookie;
    const s0 = await alpha.admin.client.get("/api/session");
    expect(s0.json.organization.id).toBe(alpha.orgId);
    expect(s0.json.organizations.map((o: { id: string }) => o.id).sort()).toEqual([alpha.orgId, beta.orgId].sort());
    const r = await alpha.admin.client.post("/api/session/organization", { organizationId: beta.orgId });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ organization: { id: beta.orgId, name: "Beta" }, role: "finance" });
    expect(alpha.admin.client.sessionCookie).not.toBe(before);
    const s1 = await alpha.admin.client.get("/api/session");
    expect(s1.json).toMatchObject({ organization: { id: beta.orgId }, role: "finance" });
    const old = world.anonymous();
    old.jar.set("__Host-omnie_session", before ?? "");
    expect((await old.get("/api/session")).status).toBe(401);
    expect(await sessionCount()).toBe(2); // the other administrator's, and this one
  });

  it("is not switched to an organization the person isn't in, whether it exists or not", async () => {
    const alpha = await world.organization("Alpha", "admin@alpha.test");
    const beta = await world.organization("Beta", "admin@beta.test");
    const cookie = alpha.admin.client.sessionCookie;
    const real = await alpha.admin.client.post("/api/session/organization", { organizationId: beta.orgId });
    const none = await alpha.admin.client.post("/api/session/organization", { organizationId: crypto.randomUUID() });
    const bad = await alpha.admin.client.post("/api/session/organization", { organizationId: "../x" });
    const missing = await alpha.admin.client.post("/api/session/organization", {});
    for (const r of [real, none, bad, missing]) expect(r).toMatchObject({ status: 403, text: '{"error":"forbidden"}' });
    expect(alpha.admin.client.sessionCookie).toBe(cookie); // no rotation on a refusal
    expect((await alpha.admin.client.get("/api/session")).json.organization.id).toBe(alpha.orgId);
  });

  it("can't be set by the request: a header or a query naming another organization is ignored", async () => {
    const alpha = await world.organization("Alpha", "admin@alpha.test");
    const beta = await world.organization("Beta", "admin@beta.test");
    const s = await alpha.admin.client.get(`/api/session?organization=${beta.orgId}`, {
      "x-organization-id": beta.orgId,
      "omnie-organization": beta.orgId,
    });
    expect(s.json.organization.id).toBe(alpha.orgId);
  });

  it("falls to another organization of the person's if the active one is gone, and the session ends if none is left", async () => {
    const { alpha, beta } = await twoOrganizations();
    await alpha.admin.client.post("/api/session/organization", { organizationId: beta.orgId });
    await world.env.DB.prepare("DELETE FROM memberships WHERE user_id = ?1 AND org_id = ?2").bind(alpha.admin.userId, beta.orgId).run();
    expect((await alpha.admin.client.get("/api/session")).json.organization.id).toBe(alpha.orgId);
    await world.env.DB.prepare("DELETE FROM memberships WHERE user_id = ?1").bind(alpha.admin.userId).run();
    expect((await alpha.admin.client.get("/api/session")).status).toBe(401);
    expect(await world.env.DB.prepare("SELECT 1 FROM sessions WHERE user_id = ?1").bind(alpha.admin.userId).first()).toBeNull();
  });
});

describe("signing out", () => {
  it("deletes the session on the server and clears the cookie", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const id = admin.client.sessionCookie ?? "";
    const r = await admin.client.post("/api/session/signout");
    expect(r.status).toBe(200);
    expect(r.setCookies[0]).toMatch(/^__Host-omnie_session=; .*Max-Age=0/);
    expect(await sessionCount()).toBe(0);
    // A copy of the cookie taken before is worthless.
    const copy = world.anonymous();
    copy.jar.set("__Host-omnie_session", id);
    expect((await copy.get("/api/session")).status).toBe(401);
  });

  it("everywhere deletes every session of the person and no one else's", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const other = await world.join(admin, orgId, "o@alpha.test", "sales");
    const laptop = world.anonymous();
    const phone = world.anonymous();
    for (const c of [laptop, phone]) {
      admin.client = c;
      expect((await admin.signIn()).status).toBe(200);
    }
    expect(await sessionCount()).toBeGreaterThanOrEqual(3);
    expect((await laptop.post("/api/session/signout-everywhere")).status).toBe(200);
    expect((await phone.get("/api/session")).status).toBe(401);
    expect((await laptop.get("/api/session")).status).toBe(401);
    expect((await other.client.get("/api/session")).status).toBe(200);
    expect(await sessionCount()).toBe(1);
    expect((await world.anonymous().post("/api/session/signout-everywhere")).status).toBe(401);
  });
});
