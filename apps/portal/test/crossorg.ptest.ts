// Cross-organization isolation (ADR-0005, plan section 6.2): a person of organization A can never act on organization B. Every access path has a
// negative test here: invite, switch, read members, change a member, remove, suspend, recover, and the organization named by the request.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createWorld, type Person, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

async function twoOrganizations() {
  const alpha = await world.organization("Alpha", "admin@alpha.test");
  const beta = await world.organization("Beta", "admin@beta.test");
  const betaMember = await world.join(beta.admin, beta.orgId, "m@beta.test", "finance", "Beta Member");
  const alphaMember = await world.join(alpha.admin, alpha.orgId, "m@alpha.test", "sales", "Alpha Member");
  return { alpha, beta, betaMember, alphaMember };
}

const count = async (sql: string, ...binds: unknown[]): Promise<number> =>
  (
    await world.env.DB.prepare(sql)
      .bind(...binds)
      .first<{ n: number }>()
  )?.n ?? -1;

describe("an administrator of A against B", () => {
  it("can't invite into B", async () => {
    const { alpha, beta } = await twoOrganizations();
    const r = await alpha.admin.client.post(`/api/organizations/${beta.orgId}/invitations`, {
      email: "intruder@alpha.test",
      role: "organization-admin",
    });
    expect(r).toMatchObject({ status: 403, text: '{"error":"forbidden"}' });
    expect(await count("SELECT count(*) AS n FROM invitations WHERE org_id = ?1 AND email = 'intruder@alpha.test'", beta.orgId)).toBe(0);
  });

  it("can't read B's members", async () => {
    const { alpha, beta } = await twoOrganizations();
    const r = await alpha.admin.client.get(`/api/organizations/${beta.orgId}/members`);
    expect(r).toMatchObject({ status: 403, text: '{"error":"forbidden"}' });
    expect(r.text).not.toContain("beta.test");
  });

  it("can't switch into B", async () => {
    const { alpha, beta } = await twoOrganizations();
    expect((await alpha.admin.client.post("/api/session/organization", { organizationId: beta.orgId })).status).toBe(403);
    expect((await alpha.admin.client.get("/api/session")).json.organization.id).toBe(alpha.orgId);
  });

  it("can't remove, demote, suspend or recover B's people through B's path", async () => {
    const { alpha, beta, betaMember } = await twoOrganizations();
    const base = `/api/organizations/${beta.orgId}`;
    for (const r of [
      await alpha.admin.client.delete(`${base}/members/${betaMember.userId}`),
      await alpha.admin.client.patch(`${base}/members/${betaMember.userId}`, { role: "auditor" }),
      await alpha.admin.client.post(`${base}/members/${betaMember.userId}/suspend`),
      await alpha.admin.client.post(`${base}/members/${betaMember.userId}/unsuspend`),
      await alpha.admin.client.post(`${base}/recovery`, { email: "m@beta.test" }),
    ]) {
      expect(r.status).toBe(403);
    }
    expect(
      await count(
        "SELECT count(*) AS n FROM memberships WHERE user_id = ?1 AND role = 'finance' AND suspended_at IS NULL",
        betaMember.userId,
      ),
    ).toBe(1);
    expect(await count("SELECT count(*) AS n FROM sessions WHERE user_id = ?1", betaMember.userId)).toBe(1);
    expect(await count("SELECT count(*) AS n FROM invitations WHERE purpose = 'recovery'")).toBe(0);
  });

  it("can't reach B's people through A's own path either: a person not in A is not found", async () => {
    const { alpha, betaMember } = await twoOrganizations();
    const base = `/api/organizations/${alpha.orgId}`;
    for (const r of [
      await alpha.admin.client.delete(`${base}/members/${betaMember.userId}`),
      await alpha.admin.client.patch(`${base}/members/${betaMember.userId}`, { role: "auditor" }),
      await alpha.admin.client.post(`${base}/members/${betaMember.userId}/suspend`),
    ]) {
      expect(r.status).toBe(404);
    }
    // A recovery for B's address, started in A, is the same unusable decoy as for any non-member.
    const started = await alpha.admin.client.post(`${base}/recovery`, { email: "m@beta.test" });
    expect(started.status).toBe(201);
    expect(await count("SELECT count(*) AS n FROM invitations WHERE purpose = 'recovery'")).toBe(0);
    expect(
      await count(
        "SELECT count(*) AS n FROM memberships WHERE user_id = ?1 AND role = 'finance' AND suspended_at IS NULL",
        betaMember.userId,
      ),
    ).toBe(1);
    expect(await count("SELECT count(*) AS n FROM sessions WHERE user_id = ?1", betaMember.userId)).toBe(1);
  });

  it("can't make the request name the organization: a header or query does nothing", async () => {
    const { alpha, beta } = await twoOrganizations();
    const members = await alpha.admin.client.get(`/api/organizations/${alpha.orgId}/members?org=${beta.orgId}`, {
      "x-organization-id": beta.orgId,
    });
    expect(members.json.members.map((m: { email: string }) => m.email)).toEqual(["admin@alpha.test", "m@alpha.test"]);
    const session = await alpha.admin.client.get("/api/session", { "x-organization-id": beta.orgId });
    expect(session.json.organization.id).toBe(alpha.orgId);
  });

  it("can't use an organization ID that is malformed, upper-case or encoded to get around the check", async () => {
    const { alpha, beta } = await twoOrganizations();
    for (const id of [beta.orgId.toUpperCase(), `${alpha.orgId}%2f..%2f${beta.orgId}`, `${beta.orgId}%00`, "..", "%2e%2e"]) {
      const r = await alpha.admin.client.get(`/api/organizations/${id}/members`);
      expect([403, 404], id).toContain(r.status);
      expect(r.text).not.toContain("beta.test");
    }
  });
});

describe("a member of A (not an administrator) against both", () => {
  it("can't invite, list, remove or recover anywhere, in A or in B", async () => {
    const { alpha, beta, alphaMember } = await twoOrganizations();
    for (const orgId of [alpha.orgId, beta.orgId]) {
      const base = `/api/organizations/${orgId}`;
      expect((await alphaMember.client.post(`${base}/invitations`, { email: "x@x.test", role: "sales" })).status).toBe(403);
      expect((await alphaMember.client.get(`${base}/members`)).status).toBe(403);
      expect((await alphaMember.client.post(`${base}/recovery`, { email: "admin@alpha.test" })).status).toBe(403);
      expect((await alphaMember.client.delete(`${base}/members/${alpha.admin.userId}`)).status).toBe(403);
      expect((await alphaMember.client.patch(`${base}/members/${alphaMember.userId}`, { role: "organization-admin" })).status).toBe(403);
      expect((await alphaMember.client.post(`${base}/members/${alpha.admin.userId}/suspend`)).status).toBe(403);
      expect((await alphaMember.client.post(`${base}/members/${alphaMember.userId}/unsuspend`)).status).toBe(403);
    }
    expect(await count("SELECT count(*) AS n FROM memberships WHERE role = 'organization-admin'")).toBe(2);
    expect(await count("SELECT count(*) AS n FROM memberships WHERE suspended_at IS NOT NULL")).toBe(0);
  });
});

describe("one account in two organizations", () => {
  it("administers only the one it administers, whichever is active", async () => {
    const { alpha, beta } = await twoOrganizations();
    // The Alpha administrator is also a finance member of Beta.
    await world.env.DB.prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'finance', ?3)")
      .bind(alpha.admin.userId, beta.orgId, world.time)
      .run();
    await alpha.admin.client.post("/api/session/organization", { organizationId: beta.orgId });
    expect((await alpha.admin.client.get("/api/session")).json).toMatchObject({ organization: { id: beta.orgId }, role: "finance" });
    const base = `/api/organizations/${beta.orgId}`;
    expect((await alpha.admin.client.post(`${base}/invitations`, { email: "x@x.test", role: "sales" })).status).toBe(403);
    expect((await alpha.admin.client.get(`${base}/members`)).status).toBe(403);
    // ...and still administers Alpha through Alpha's own path while Beta is the active one.
    expect((await alpha.admin.client.get(`/api/organizations/${alpha.orgId}/members`)).status).toBe(200);
  });

  it("is not told whether another organization exists", async () => {
    const { alpha } = await twoOrganizations();
    const real = await alpha.admin.client.get(`/api/organizations/${crypto.randomUUID()}/members`);
    const [other] = (await world.env.DB.prepare("SELECT id FROM organizations WHERE name = 'Beta'").all<{ id: string }>()).results;
    const existing = await alpha.admin.client.get(`/api/organizations/${other?.id}/members`);
    expect(real).toMatchObject({ status: existing.status, text: existing.text });
  });
});

describe("the invitation itself", () => {
  it("makes a member of the organization that issued it and no other, whatever the person sends", async () => {
    const { alpha, beta } = await twoOrganizations();
    const invitation = await alpha.admin.client.post(`/api/organizations/${alpha.orgId}/invitations`, {
      email: "new@alpha.test",
      role: "auditor",
    });
    const person: Person = world.person("new@alpha.test", "New");
    const token = new URL(invitation.json.link).hash.slice(1);
    const start = await person.client.post("/api/invitations/accept/options", {
      token,
      displayName: "New",
      organizationId: beta.orgId,
      org: beta.orgId,
    });
    expect(start.json.organization).toBe("Alpha");
    const done = await person.client.post("/api/invitations/accept/verify", {
      token,
      organizationId: beta.orgId,
      response: await person.auth.create(start.json.options),
    });
    expect(done.status).toBe(200);
    const s = await person.client.get("/api/session");
    expect(s.json.organizations).toEqual([{ id: alpha.orgId, name: "Alpha", role: "auditor" }]);
    expect(await count("SELECT count(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2", beta.orgId, s.json.user.id)).toBe(0);
  });
});
