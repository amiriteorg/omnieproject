import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createWorld, type Person, tokenOf, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

const HOUR = 3600_000;
const sessionsOf = async (userId: string): Promise<number> =>
  (await world.env.DB.prepare("SELECT count(*) AS n FROM sessions WHERE user_id = ?1").bind(userId).first<{ n: number }>())?.n ?? 0;
const admins = async (orgId: string): Promise<number> =>
  (
    await world.env.DB.prepare(
      "SELECT count(*) AS n FROM memberships WHERE org_id = ?1 AND role = 'organization-admin' AND suspended_at IS NULL",
    )
      .bind(orgId)
      .first<{ n: number }>()
  )?.n ?? 0;

describe("the members", () => {
  it("are listed to an administrator only", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const sales = await world.join(admin, orgId, "s@alpha.test", "sales", "Sam");
    const list = await admin.client.get(`/api/organizations/${orgId}/members`);
    expect(list.status).toBe(200);
    expect(list.json.members.map((m: { email: string; role: string }) => [m.email, m.role])).toEqual([
      ["admin@alpha.test", "organization-admin"],
      ["s@alpha.test", "sales"],
    ]);
    expect((await sales.client.get(`/api/organizations/${orgId}/members`)).status).toBe(403);
    expect((await world.anonymous().get(`/api/organizations/${orgId}/members`)).status).toBe(401);
  });
});

describe("removing a membership or suspending a person", () => {
  it("deletes every session of the person, and only theirs, in the same step", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const member = await world.join(admin, orgId, "m@alpha.test", "finance");
    const bystander = await world.join(admin, orgId, "b@alpha.test", "sales");
    const second = world.anonymous();
    member.client = second;
    expect((await member.signIn()).status).toBe(200);
    expect(await sessionsOf(member.userId)).toBe(2);
    const gone = await admin.client.delete(`/api/organizations/${orgId}/members/${member.userId}`);
    expect(gone.status).toBe(200);
    expect(await sessionsOf(member.userId)).toBe(0);
    expect((await second.get("/api/session")).status).toBe(401);
    expect(await world.env.DB.prepare("SELECT 1 FROM memberships WHERE user_id = ?1").bind(member.userId).first()).toBeNull();
    expect((await bystander.client.get("/api/session")).status).toBe(200);
    expect((await admin.client.get("/api/session")).status).toBe(200);
    // They can no longer sign in: they have no organization.
    member.client = world.anonymous();
    expect((await member.signIn()).status).toBe(403);
  });

  it("works the same for a suspension, which can be lifted", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const member = await world.join(admin, orgId, "m@alpha.test", "finance");
    const old = member.client;
    expect((await admin.client.post(`/api/organizations/${orgId}/members/${member.userId}/suspend`)).status).toBe(200);
    expect(await sessionsOf(member.userId)).toBe(0);
    expect((await old.get("/api/session")).status).toBe(401);
    member.client = world.anonymous();
    expect((await member.signIn()).status).toBe(403);
    expect((await admin.client.post(`/api/organizations/${orgId}/members/${member.userId}/unsuspend`)).status).toBe(200);
    expect((await member.signIn()).status).toBe(200);
  });

  it("leaves a suspended administrator with no rights even if a session of theirs survived", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const second = await world.join(admin, orgId, "a2@alpha.test", "organization-admin");
    // The suspension is written straight to the table, so the session isn't deleted with it.
    await world.env.DB.prepare("UPDATE memberships SET suspended_at = 1 WHERE user_id = ?1").bind(second.userId).run();
    expect((await second.client.post(`/api/organizations/${orgId}/invitations`, { email: "x@alpha.test", role: "sales" })).status).toBe(
      401,
    );
    expect(await sessionsOf(second.userId)).toBe(0);
    second.client = world.anonymous();
    expect((await second.signIn()).status).toBe(403);
  });

  it("answers 404 for a person who isn't a member, and changes nothing", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const r = await admin.client.delete(`/api/organizations/${orgId}/members/${crypto.randomUUID()}`);
    expect(r.status).toBe(404);
    expect((await admin.client.delete(`/api/organizations/${orgId}/members/not-an-id`)).status).toBe(404);
  });
});

describe("a role change", () => {
  it("is made by an administrator, and the person's sessions get a new ID on their next request", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const member = await world.join(admin, orgId, "m@alpha.test", "sales");
    const before = member.client.sessionCookie;
    const r = await admin.client.patch(`/api/organizations/${orgId}/members/${member.userId}`, { role: "finance" });
    expect(r.status).toBe(200);
    const s = await member.client.get("/api/session");
    expect(s.json.role).toBe("finance");
    expect(s.setCookies).toHaveLength(1);
    expect(member.client.sessionCookie).not.toBe(before);
    const old = world.anonymous();
    old.jar.set("__Host-omnie_session", before ?? "");
    expect((await old.get("/api/session")).status).toBe(401);
    // Once rotated, the next request doesn't rotate again.
    expect((await member.client.get("/api/session")).setCookies).toHaveLength(0);
  });

  it("is refused for a role outside the list", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const member = await world.join(admin, orgId, "m@alpha.test", "sales");
    for (const role of ["root", "", undefined]) {
      expect((await admin.client.patch(`/api/organizations/${orgId}/members/${member.userId}`, { role })).status).toBe(400);
    }
    expect((await member.client.patch(`/api/organizations/${orgId}/members/${member.userId}`, { role: "organization-admin" })).status).toBe(
      403,
    );
  });
});

describe("an administrator's office role", () => {
  const change = (by: Person, orgId: string, who: Person, json: object) =>
    by.client.patch(`/api/organizations/${orgId}/members/${who.userId}`, json);

  it("is given by an administrator, to themselves too, who stays one, and says so in the session and the list", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    expect((await admin.client.get("/api/session")).json).not.toHaveProperty("officeRole");
    const before = admin.client.sessionCookie;
    expect((await change(admin, orgId, admin, { role: "organization-admin", officeRole: "management" })).status).toBe(200);
    expect((await admin.client.get("/api/session")).json).toMatchObject({ role: "organization-admin", officeRole: "management" });
    expect(admin.client.sessionCookie).not.toBe(before);
    expect((await admin.client.get(`/api/organizations/${orgId}/members`)).json.members).toMatchObject([
      { id: admin.userId, role: "organization-admin", officeRole: "management" },
    ]);
    // Still an administrator to everything that asks for one, the last-administrator rule included.
    expect(await admins(orgId)).toBe(1);
    expect((await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "x@alpha.test", role: "sales" })).status).toBe(201);
    expect(await change(admin, orgId, admin, { role: "management" })).toMatchObject({ status: 409, json: { error: "last_administrator" } });
  });

  // The page opens again right after one's own role is given. With the new ID left to the next request, that reload could cancel
  // the request that carried it, and the person was signed out (found on 2026-12-29).
  it("given to themselves, comes with their session's new ID in the same answer", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const before = admin.client.sessionCookie;
    const given = await change(admin, orgId, admin, { role: "organization-admin", officeRole: "management" });
    expect(given.status).toBe(200);
    expect(given.setCookies).toHaveLength(1);
    expect(admin.client.sessionCookie).not.toBe(before);
    const old = world.anonymous();
    old.jar.set("__Host-omnie_session", before ?? "");
    expect((await old.get("/api/session")).status).toBe(401);
    const next = await admin.client.get("/api/session");
    expect(next.json).toMatchObject({ role: "organization-admin", officeRole: "management" });
    expect(next.setCookies).toHaveLength(0);
    // Someone else's comes to them, not to the administrator who gave it.
    const member = await world.join(admin, orgId, "m@alpha.test", "sales");
    expect((await change(admin, orgId, member, { role: "finance" })).setCookies).toHaveLength(0);
    expect((await member.client.get("/api/session")).setCookies).toHaveLength(1);
  });

  it("goes with a change that doesn't name it, and with the administrator's role", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const kept = async () =>
      (await world.env.DB.prepare("SELECT office_role FROM memberships WHERE user_id = ?1").bind(third.userId).first())?.office_role;
    await world.join(admin, orgId, "a2@alpha.test", "organization-admin");
    const third = await world.join(admin, orgId, "a3@alpha.test", "organization-admin");
    await change(admin, orgId, third, { role: "organization-admin", officeRole: "finance" });
    expect(await kept()).toBe("finance");
    await change(admin, orgId, third, { role: "organization-admin" });
    expect(await kept()).toBeNull();
    await change(admin, orgId, third, { role: "organization-admin", officeRole: "sales" });
    await change(admin, orgId, third, { role: "auditor" });
    expect(await kept()).toBeNull();
  });

  it("is only one of the office's working roles, and only an administrator's", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const member = await world.join(admin, orgId, "m@alpha.test", "sales");
    for (const officeRole of ["organization-admin", "integration-admin", "auditor", "fitter", "root", "", 1, ["sales"]]) {
      expect((await change(admin, orgId, admin, { role: "organization-admin", officeRole })).status, String(officeRole)).toBe(400);
    }
    expect((await change(admin, orgId, member, { role: "sales", officeRole: "management" })).status).toBe(400);
    expect((await change(member, orgId, member, { role: "organization-admin", officeRole: "management" })).status).toBe(403);
    expect((await member.client.get("/api/session")).json.role).toBe("sales");
  });

  it("counts for nothing in the table beside any other role", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const member = await world.join(admin, orgId, "m@alpha.test", "auditor");
    await world.env.DB.prepare("UPDATE memberships SET office_role = 'management' WHERE user_id = ?1").bind(member.userId).run();
    expect((await member.client.get("/api/session")).json).not.toHaveProperty("officeRole");
    const listed = (await admin.client.get(`/api/organizations/${orgId}/members`)).json.members as { id: string }[];
    expect(listed.find((m) => m.id === member.userId)).not.toHaveProperty("officeRole");
    expect((await member.client.post("/api/records/calculation", {})).status).toBe(403);
  });

  it("is one organization's: it gives nothing in another", async () => {
    const alpha = await world.organization("Alpha", "admin@alpha.test");
    const beta = await world.organization("Beta", "admin@beta.test");
    await change(alpha.admin, alpha.orgId, alpha.admin, { role: "organization-admin", officeRole: "management" });
    expect((await change(alpha.admin, beta.orgId, beta.admin, { role: "organization-admin", officeRole: "management" })).status).toBe(403);
    expect((await beta.admin.client.get("/api/session")).json).not.toHaveProperty("officeRole");
  });
});

describe("the last-administrator rule", () => {
  const attempts = (orgId: string, userId: string) =>
    [
      ["remove", (a: Person) => a.client.delete(`/api/organizations/${orgId}/members/${userId}`)],
      ["demote", (a: Person) => a.client.patch(`/api/organizations/${orgId}/members/${userId}`, { role: "finance" })],
      ["suspend", (a: Person) => a.client.post(`/api/organizations/${orgId}/members/${userId}/suspend`)],
    ] as const;

  it("refuses removing, demoting or suspending the only administrator", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    for (const [name, attempt] of attempts(orgId, admin.userId)) {
      const r = await attempt(admin);
      expect(r, name).toMatchObject({ status: 409, json: { error: "last_administrator" } });
    }
    expect(await admins(orgId)).toBe(1);
    expect((await admin.client.get("/api/session")).status).toBe(200);
  });

  it("keeps two once there are two: neither can be removed, demoted or suspended", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const second = await world.join(admin, orgId, "a2@alpha.test", "organization-admin");
    for (const [name, attempt] of attempts(orgId, second.userId)) expect((await attempt(admin)).status, name).toBe(409);
    for (const [name, attempt] of attempts(orgId, admin.userId)) expect((await attempt(second)).status, name).toBe(409);
    expect(await admins(orgId)).toBe(2);
    expect(await sessionsOf(second.userId)).toBe(1);
  });

  it("lets a third one go, and then holds at two", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const second = await world.join(admin, orgId, "a2@alpha.test", "organization-admin");
    const third = await world.join(admin, orgId, "a3@alpha.test", "organization-admin");
    expect((await admin.client.patch(`/api/organizations/${orgId}/members/${third.userId}`, { role: "finance" })).status).toBe(200);
    expect(await admins(orgId)).toBe(2);
    expect((await admin.client.delete(`/api/organizations/${orgId}/members/${second.userId}`)).status).toBe(409);
    // Promoting is always allowed.
    expect((await admin.client.patch(`/api/organizations/${orgId}/members/${third.userId}`, { role: "organization-admin" })).status).toBe(
      200,
    );
    expect(await admins(orgId)).toBe(3);
  });

  it("holds when the removals come at once: of three, one is refused", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const others = [
      await world.join(admin, orgId, "a2@alpha.test", "organization-admin"),
      await world.join(admin, orgId, "a3@alpha.test", "organization-admin"),
      await world.join(admin, orgId, "a4@alpha.test", "organization-admin"),
    ];
    const results = await Promise.all(others.map((o) => admin.client.delete(`/api/organizations/${orgId}/members/${o.userId}`)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 409]);
    expect(await admins(orgId)).toBe(2);
  });
});

describe("recovery", () => {
  it("is started by an administrator, and completing it revokes every session and passkey of the person", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const member = await world.join(admin, orgId, "m@alpha.test", "finance", "Mia");
    const laptop = member.client;
    const phone = world.anonymous();
    member.client = phone;
    await member.signIn();
    // Add a second passkey, so "all passkeys" is more than one.
    const options = await phone.post("/api/passkeys/options");
    const extra = world.person("m@alpha.test").auth;
    await phone.post("/api/passkeys/verify", { response: await extra.create(options.json.options) });
    expect(
      await world.env.DB.prepare("SELECT count(*) AS n FROM passkey_credentials WHERE user_id = ?1")
        .bind(member.userId)
        .first<{ n: number }>(),
    ).toEqual({ n: 2 });
    expect(await sessionsOf(member.userId)).toBe(2);

    const started = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "M@Alpha.test" });
    expect(started.status).toBe(201);
    const token = tokenOf(started.json.link);
    // Nothing is revoked until the person completes it.
    expect(await sessionsOf(member.userId)).toBe(2);

    const newDevice = world.person("m@alpha.test", "Mia");
    const options2 = await newDevice.client.post("/api/invitations/accept/options", { token });
    expect(options2.json).toMatchObject({ purpose: "recovery", organization: "Alpha", role: null });
    const done = await newDevice.client.post("/api/invitations/accept/verify", {
      token,
      response: await newDevice.auth.create(options2.json.options),
    });
    expect(done.status).toBe(200);

    expect(await sessionsOf(member.userId)).toBe(1); // only the new one
    expect((await laptop.get("/api/session")).status).toBe(401);
    expect((await phone.get("/api/session")).status).toBe(401);
    expect(
      (
        await world.env.DB.prepare("SELECT count(*) AS n FROM passkey_credentials WHERE user_id = ?1")
          .bind(member.userId)
          .first<{ n: number }>()
      )?.n,
    ).toBe(1);
    // The old passkeys are dead; the new one works; the person is the same person with the same role.
    member.client = world.anonymous();
    member.client.ip = "198.51.1.1";
    expect((await member.signIn()).status).toBe(401);
    newDevice.client = world.anonymous();
    expect((await newDevice.signIn()).status).toBe(200);
    expect((await newDevice.client.get("/api/session")).json).toMatchObject({
      user: { id: member.userId, displayName: "Mia" },
      role: "finance",
    });
    // The link is single-use.
    expect((await world.person("m@alpha.test").accept(token)).status).toBe(400);
  });

  it("expires after 72 hours", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    await world.join(admin, orgId, "m@alpha.test", "finance");
    const token = tokenOf((await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "m@alpha.test" })).json.link);
    world.advance(72 * HOUR + 1);
    expect((await world.person("m@alpha.test").accept(token)).status).toBe(400);
  });

  it("is started by an administrator only", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const member = await world.join(admin, orgId, "m@alpha.test", "finance");
    const other = await world.join(admin, orgId, "o@alpha.test", "sales");
    expect((await member.client.post(`/api/organizations/${orgId}/recovery`, { email: "o@alpha.test" })).status).toBe(403);
    expect((await world.anonymous().post(`/api/organizations/${orgId}/recovery`, { email: "o@alpha.test" })).status).toBe(401);
    expect(await sessionsOf(other.userId)).toBe(1);
    expect((await world.env.DB.prepare("SELECT count(*) AS n FROM invitations WHERE purpose = 'recovery'").first<{ n: number }>())?.n).toBe(
      0,
    );
  });

  it("answers the same whether the address is a member or not, and the unknown one's link never works", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    await world.join(admin, orgId, "m@alpha.test", "finance");
    const known = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "m@alpha.test" });
    const unknown = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "nobody@alpha.test" });
    expect([known.status, unknown.status]).toEqual([201, 201]);
    expect(Object.keys(known.json).sort()).toEqual(Object.keys(unknown.json).sort());
    expect(unknown.json.link).toMatch(/^https:\/\/localhost:8787\/invite#[A-Za-z0-9_-]{43}$/);
    const refused = await world.person("nobody@alpha.test").accept(tokenOf(unknown.json.link));
    expect(refused).toMatchObject({ status: 400, json: { error: "invitation_unavailable" } });
    expect((await world.env.DB.prepare("SELECT count(*) AS n FROM invitations WHERE purpose = 'recovery'").first<{ n: number }>())?.n).toBe(
      1,
    );
  });
});
