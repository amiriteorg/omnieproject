import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../src/util.ts";
import { createWorld, tokenOf, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

const HOUR = 3600_000;

describe("an invitation's lifecycle", () => {
  it("is created by an administrator: one email, one role, a link shown once, and only the token's hash stored", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const r = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: " Finance@Alpha.Test ", role: "finance" });
    expect(r.status).toBe(201);
    expect(r.json.email).toBe("finance@alpha.test");
    expect(r.json.role).toBe("finance");
    expect(r.json.expiresAt).toBe(world.time + 72 * HOUR);
    expect(r.json.link).toMatch(/^https:\/\/localhost:8787\/invite#[A-Za-z0-9_-]{43}$/);
    const token = tokenOf(r.json.link);
    expect(token.length * 6).toBeGreaterThanOrEqual(256);
    const row = await world.env.DB.prepare("SELECT * FROM invitations WHERE email = 'finance@alpha.test'").first<Record<string, unknown>>();
    expect(row?.token_hash).toBe(await sha256Hex(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row).toMatchObject({ purpose: "invite", role: "finance", org_id: orgId, used_at: null });
  });

  it("is accepted by registering a passkey, which makes the person, their membership with exactly the invited role, and a session", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const invitation = await admin.client.post(`/api/organizations/${orgId}/invitations`, {
      email: "pm@alpha.test",
      role: "project-manager",
    });
    const pm = world.person("pm@alpha.test", "Pia Test");
    const options = await pm.client.post("/api/invitations/accept/options", {
      token: tokenOf(invitation.json.link),
      displayName: "Pia Test",
      role: "organization-admin",
    });
    expect(options.status).toBe(200);
    expect(options.json).toMatchObject({ purpose: "invite", organization: "Alpha", role: "project-manager", email: "pm@alpha.test" });
    const response = await pm.auth.create(options.json.options);
    // A role sent by the client is ignored: the invitation decides.
    const done = await pm.client.post("/api/invitations/accept/verify", {
      token: tokenOf(invitation.json.link),
      response,
      role: "organization-admin",
    });
    expect(done.status).toBe(200);
    const session = await pm.client.get("/api/session");
    expect(session.json).toMatchObject({
      user: { displayName: "Pia Test" },
      organization: { id: orgId, name: "Alpha" },
      role: "project-manager",
    });
    const row = await world.env.DB.prepare("SELECT * FROM invitations WHERE email = 'pm@alpha.test'").first<{ used_at: number }>();
    expect(row?.used_at).toBe(world.time);
  });

  it("expires after 72 hours", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const make = async (email: string) =>
      tokenOf((await admin.client.post(`/api/organizations/${orgId}/invitations`, { email, role: "sales" })).json.link);
    const late = await make("late@alpha.test");
    const ok = await make("ok@alpha.test");
    world.advance(72 * HOUR - 1);
    expect((await world.person("ok@alpha.test").accept(ok)).status).toBe(200);
    world.advance(1);
    const refused = await world.person("late@alpha.test").accept(late);
    expect(refused.status).toBe(400);
    expect(refused.json).toEqual({ error: "invitation_unavailable" });
  });

  it("is single-use: the second use is refused, and of two at once exactly one wins", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const token = tokenOf(
      (await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "once@alpha.test", role: "sales" })).json.link,
    );
    const [one, two] = [world.person("once@alpha.test"), world.person("once@alpha.test")];
    const results = await Promise.all([one.accept(token), two.accept(token)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    const third = await world.person("once@alpha.test").accept(token);
    expect(third.status).toBe(400);
    expect((await world.env.DB.prepare("SELECT count(*) AS n FROM users WHERE email = 'once@alpha.test'").first<{ n: number }>())?.n).toBe(
      1,
    );
  });

  it("answers the same for a token that doesn't exist, one that has expired and one already used", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const used = tokenOf(
      (await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "u@alpha.test", role: "sales" })).json.link,
    );
    await world.person("u@alpha.test").accept(used);
    const expired = tokenOf(
      (await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "e@alpha.test", role: "sales" })).json.link,
    );
    world.advance(73 * HOUR);
    const answers = [];
    for (const token of [used, expired, "A".repeat(43)]) {
      const r = await world.anonymous().post("/api/invitations/accept/options", { token, displayName: "X" });
      answers.push([r.status, r.text]);
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(answers[0]?.[0]).toBe(400);
  });

  it("refuses a role that isn't one of the roles, a bad address, and an empty body", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    for (const body of [
      { email: "x@alpha.test", role: "superuser" },
      { email: "x@alpha.test", role: "" },
      { email: "x@alpha.test" },
      { email: "not-an-address", role: "sales" },
      { role: "sales" },
      {},
    ]) {
      expect((await admin.client.post(`/api/organizations/${orgId}/invitations`, body)).status).toBe(400);
    }
    expect((await world.env.DB.prepare("SELECT count(*) AS n FROM invitations").first<{ n: number }>())?.n).toBe(1);
  });

  it("can be created only by an organization administrator", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    for (const role of ["management", "finance", "project-manager", "sales", "auditor", "integration-admin"]) {
      const member = await world.join(admin, orgId, `${role}@alpha.test`, role);
      const r = await member.client.post(`/api/organizations/${orgId}/invitations`, { email: "x@alpha.test", role: "sales" });
      expect(r.status, role).toBe(403);
    }
    expect((await world.anonymous().post(`/api/organizations/${orgId}/invitations`, { email: "x@alpha.test", role: "sales" })).status).toBe(
      401,
    );
    expect(
      (await world.env.DB.prepare("SELECT count(*) AS n FROM invitations WHERE email = 'x@alpha.test'").first<{ n: number }>())?.n,
    ).toBe(0);
  });

  it("answers the same whether the address already has an account, here or elsewhere, or not", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    await world.organization("Beta", "someone@beta.test");
    const fresh = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "new@alpha.test", role: "sales" });
    const elsewhere = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "someone@beta.test", role: "sales" });
    const here = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "admin@alpha.test", role: "sales" });
    for (const r of [fresh, elsewhere, here]) {
      expect(r.status).toBe(201);
      expect(Object.keys(r.json).sort()).toEqual(["email", "expiresAt", "link", "role"]);
    }
    // An address that already has a place here can't use the link, and is told what any unusable invitation is told.
    const refused = await world.person("admin@alpha.test").accept(tokenOf(here.json.link));
    expect(refused).toMatchObject({ status: 400, json: { error: "invitation_unavailable" } });
    // Elsewhere: a new, separate account (accounts are never merged by email).
    const other = world.person("someone@beta.test", "Same Person");
    expect((await other.accept(tokenOf(elsewhere.json.link))).status).toBe(200);
    expect(
      (await world.env.DB.prepare("SELECT count(*) AS n FROM users WHERE email = 'someone@beta.test'").first<{ n: number }>())?.n,
    ).toBe(2);
  });

  it("limits the attempts to accept to 10 per token per hour, with a wait time", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const token = tokenOf(
      (await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "t@alpha.test", role: "sales" })).json.link,
    );
    const other = tokenOf(
      (await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "o@alpha.test", role: "sales" })).json.link,
    );
    const client = world.anonymous();
    for (let i = 0; i < 10; i++) {
      client.ip = `198.51.${i}.1`; // from different /24s, so only the token's counter is at work
      expect((await client.post("/api/invitations/accept/options", { token, displayName: "T" })).status).toBe(200);
    }
    client.ip = "198.51.99.1";
    const refused = await client.post("/api/invitations/accept/options", { token, displayName: "T" });
    expect(refused.status).toBe(429);
    expect(refused.json.error).toBe("too_many_attempts");
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(refused.headers.get("retry-after"))).toBeLessThanOrEqual(3600);
    expect((await client.post("/api/invitations/accept/options", { token: other, displayName: "O" })).status).toBe(200);
    world.advance(HOUR + 1000);
    expect((await client.post("/api/invitations/accept/options", { token, displayName: "T" })).status).toBe(200);
  });

  it("limits invitations sent to 20 per organization per day, and another organization is not affected", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const beta = await world.organization("Beta", "admin@beta.test");
    for (let i = 0; i < 20; i++) {
      expect(
        (await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: `p${i}@alpha.test`, role: "sales" })).status,
      ).toBe(201);
    }
    const refused = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "p20@alpha.test", role: "sales" });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(
      (await beta.admin.client.post(`/api/organizations/${beta.orgId}/invitations`, { email: "p@beta.test", role: "sales" })).status,
    ).toBe(201);
    world.advance(24 * HOUR + 1000);
    expect((await admin.signIn()).status).toBe(200); // the 12-hour idle limit has passed
    expect((await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "p20@alpha.test", role: "sales" })).status).toBe(
      201,
    );
  });

  it("needs a display name for a new person, and a registration that verifies", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const token = tokenOf(
      (await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "n@alpha.test", role: "sales" })).json.link,
    );
    expect((await world.anonymous().post("/api/invitations/accept/options", { token })).json.error).toBe("display_name_required");
    const person = world.person("n@alpha.test");
    const options = await person.client.post("/api/invitations/accept/options", { token, displayName: "N" });
    const response = await person.auth.create(options.json.options, { origin: "https://evil.example" });
    expect((await person.client.post("/api/invitations/accept/verify", { token, response })).status).toBe(400);
    // The failed ceremony didn't use the invitation up.
    expect((await world.person("n@alpha.test").accept(token)).status).toBe(200);
  });

  it("accepting in a browser that is signed in already ends that browser's session on the server", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const invitation = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "b@alpha.test", role: "finance" });
    const before = admin.client.sessionCookie;
    // The administrator opens the link in their own browser and accepts it as the invited person (a mistake, or a shared machine).
    const invited = world.person("b@alpha.test", "B");
    invited.client = admin.client;
    expect((await invited.accept(tokenOf(invitation.json.link))).status).toBe(200);
    const old = world.anonymous();
    old.jar.set("__Host-omnie_session", before ?? "");
    expect((await old.get("/api/session")).status).toBe(401);
    // The browser itself is signed in as the invited person now.
    const now = await admin.client.get("/api/session");
    expect(now.status).toBe(200);
    expect(now.json.user.displayName).toBe("B");
  });
});
