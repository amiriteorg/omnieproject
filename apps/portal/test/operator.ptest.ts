// The platform operator's Kunder page (src/operator.ts): onboarding a client in one step against a fake Omnie Connect, and inviting an
// administrator into an organization. Invented names, addresses, keys and IDs only.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { open, parseKey } from "../src/connect-token.ts";
import { type ConnectCall, createWorld, type Person, TOKEN_KEY, tokenOf, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());
afterEach(() => {
  delete world.env.OPERATORS;
  delete world.env.CONNECT_ONBOARDING_KEY;
});

const ONBOARDING_KEY = "omnie-ok-invented-onboarding-key-0123456789";
const ISSUED = `omnie-pt-${"o".repeat(43)}`;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Connect's onboarding route as the real one answers it: 201 with the organization's first token, 409 for one it knows. */
function fakeConnect(known = new Set<string>()) {
  return (call: ConnectCall) => {
    const m = /^\/api\/v1\/onboarding\/organizations\/([^/]+)$/.exec(new URL(call.url).pathname);
    if (!m || call.method !== "POST") return json({ error: "not found" }, 404);
    if (call.headers.authorization !== `Bearer ${ONBOARDING_KEY}`) return json({ error: "unauthorized" }, 401);
    const org = m[1] ?? "";
    if (known.has(org)) return json({ error: "organization exists already" }, 409);
    known.add(org);
    const name = (JSON.parse(call.body ?? "{}") as { name: string }).name;
    return json({ organizationId: org, name, tokenId: "t1", token: ISSUED }, 201);
  };
}

/** Amirite's administrator, made the deploy's operator, and someone else who isn't. */
async function setup(): Promise<{ operator: Person; orgId: string; other: Person }> {
  const { orgId, admin } = await world.organization("Driftsselskab ApS", "drift@example.test");
  const other = await world.organization("Andet ApS", "andet@example.test");
  admin.userId = (await admin.client.get("/api/session")).json.user.id;
  world.env.OPERATORS = ` ${admin.userId.toUpperCase()} , not-an-id`;
  world.env.CONNECT_ONBOARDING_KEY = ONBOARDING_KEY;
  world.withMail();
  world.connect = fakeConnect();
  world.connectCalls.length = 0;
  return { operator: admin, orgId, other: other.admin };
}

const count = async (sql: string, ...binds: unknown[]) =>
  (
    await world.env.DB.prepare(sql)
      .bind(...binds)
      .first<{ n: number }>()
  )?.n ?? -1;

describe("the operator", () => {
  it("is told so by the session, and nobody else is: anyone else gets a 404 on every operator route", async () => {
    const { operator, other } = await setup();
    expect((await operator.client.get("/api/session")).json.operator).toBe(true);
    expect((await other.client.get("/api/session")).json.operator).toBeUndefined();
    const someOrg = crypto.randomUUID();
    for (const [method, path] of [
      ["GET", "/api/operator/organizations"],
      ["POST", "/api/operator/organizations"],
      ["POST", `/api/operator/organizations/${someOrg}/invitations`],
    ] as const) {
      const r = await other.client.request(path, {
        method,
        json: method === "POST" ? { name: "X ApS", addMe: true, email: "a@b.test" } : undefined,
      });
      expect(r.status, `${method} ${path}`).toBe(404);
    }
    expect(world.connectCalls).toEqual([]);
    // Signed out: 401, as every API route.
    expect((await world.anonymous().get("/api/operator/organizations")).status).toBe(401);
  });

  it("onboards a client in one step: Connect names it and issues its token, stored sealed; the operator joins; the administrator is mailed", async () => {
    const { operator } = await setup();
    const r = await operator.client.post("/api/operator/organizations", {
      name: "  Altan  &  Søn A/S ",
      adminEmail: "Ejer@Altan.Test",
      addMe: true,
    });
    expect(r.status, r.text).toBe(201);
    const orgId = r.json.organization.id as string;
    expect(r.json).toMatchObject({ organization: { name: "Altan & Søn A/S" }, member: true, invitation: "sent" });
    expect(r.text).not.toContain(ISSUED);
    // Connect was asked once, for that organization, with the onboarding key and the name.
    expect(world.connectCalls).toHaveLength(1);
    expect(world.connectCalls[0]?.url).toBe(`https://connect.test/api/v1/onboarding/organizations/${orgId}`);
    expect(JSON.parse(world.connectCalls[0]?.body ?? "")).toEqual({ name: "Altan & Søn A/S" });
    // The token is stored sealed for that organization, and opens only as that organization's.
    const row = await world.env.DB.prepare("SELECT kid, nonce, ct FROM connect_tokens WHERE org_id = ?1")
      .bind(orgId)
      .first<{ kid: string; nonce: ArrayBuffer; ct: ArrayBuffer }>();
    const sealed = {
      kid: row?.kid ?? "",
      nonce: new Uint8Array(row?.nonce ?? new ArrayBuffer(0)),
      ct: new Uint8Array(row?.ct ?? new ArrayBuffer(0)),
    };
    const key = await parseKey(TOKEN_KEY);
    expect(await open(key ? [key] : [], orgId, sealed)).toBe(ISSUED);
    expect(await open(key ? [key] : [], crypto.randomUUID(), sealed)).toBeNull();
    // The operator is its administrator, and can switch to it.
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2 AND role = 'organization-admin'",
        orgId,
        operator.userId,
      ),
    ).toBe(1);
    const switched = await operator.client.post("/api/session/organization", { organizationId: orgId });
    expect(switched.status).toBe(200);
    expect((await operator.client.get(`/api/organizations/${orgId}/connect-token`)).json).toMatchObject({ connected: true });
    // The administrator's invitation went by mail only, to the address in lower case, and it works.
    const mail = world.mail.find((m) => m.to === "ejer@altan.test");
    expect(mail?.text).toContain("Altan & Søn A/S");
    const link = mail?.text.match(/https:\/\/\S+\/invite#\S+/)?.[0] ?? "";
    const owner = world.person("ejer@altan.test", "Ejer");
    expect((await owner.accept(tokenOf(link))).status).toBe(200);
    expect((await owner.client.get("/api/session")).json.organization).toMatchObject({ id: orgId, name: "Altan & Søn A/S" });
    expect((await owner.client.get("/api/session")).json.role).toBe("organization-admin");
    // Logged by IDs only: never the token, the name or the address.
    const logs = world.logs.join("\n");
    expect(logs).toContain("operator_onboard");
    for (const secret of [ISSUED, "Altan & Søn", "ejer@altan.test", ONBOARDING_KEY]) expect(logs).not.toContain(secret);
  });

  it("can onboard for themself only, and invite the client's administrator later", async () => {
    const { operator } = await setup();
    const r = await operator.client.post("/api/operator/organizations", { name: "Kun Mig ApS", addMe: true });
    expect(r.status, r.text).toBe(201);
    expect(r.json.invitation).toBeNull();
    const orgId = r.json.organization.id as string;
    expect(world.mail).toEqual([]);
    const invited = await operator.client.post(`/api/operator/organizations/${orgId}/invitations`, { email: "admin@kunmig.test" });
    expect(invited.status, invited.text).toBe(201);
    expect(world.mail.map((m) => m.to)).toEqual(["admin@kunmig.test"]);
    const list = await operator.client.get("/api/operator/organizations");
    expect(list.status).toBe(200);
    const listed = (list.json.organizations as { id: string }[]).find((o) => o.id === orgId);
    expect(listed).toMatchObject({ name: "Kun Mig ApS", members: 1, admins: 1, invitations: 1, connect: true, member: true });
    // Counts only: never a member's or an invitee's address.
    expect(list.text).not.toContain("@");
  });

  it("writes nothing when Connect refuses or can't be reached, and asks Connect nothing when it can't finish", async () => {
    const { operator } = await setup();
    const before = await count("SELECT COUNT(*) AS n FROM organizations");
    world.connect = () => json({ error: "organization exists already" }, 409);
    expect((await operator.client.post("/api/operator/organizations", { name: "Afvist ApS", addMe: true })).status).toBe(502);
    world.connect = () => json({ organizationId: "someone-else", token: ISSUED }, 201);
    expect((await operator.client.post("/api/operator/organizations", { name: "Forkert ApS", addMe: true })).status).toBe(502);
    world.connect = () => {
      throw new Error("unreachable");
    };
    expect((await operator.client.post("/api/operator/organizations", { name: "Nede ApS", addMe: true })).status).toBe(502);
    expect(await count("SELECT COUNT(*) AS n FROM organizations")).toBe(before);
    expect(await count("SELECT COUNT(*) AS n FROM connect_tokens")).toBe(0);
    // Not configured: 503, Connect isn't asked.
    world.connectCalls.length = 0;
    delete world.env.CONNECT_ONBOARDING_KEY;
    expect((await operator.client.post("/api/operator/organizations", { name: "Uden Nøgle ApS", addMe: true })).status).toBe(503);
    expect(world.connectCalls).toEqual([]);
  });

  it("refuses bad input and a sign-in older than five minutes before asking Connect", async () => {
    const { operator } = await setup();
    for (const body of [
      {},
      { name: "Ingen Admin ApS" },
      { name: "Dårlig Adresse ApS", adminEmail: "ikke en adresse", addMe: true },
      { name: "", addMe: true },
      { name: "x".repeat(101), addMe: true },
      { name: 7, addMe: true },
    ]) {
      expect((await operator.client.post("/api/operator/organizations", body)).status, JSON.stringify(body)).toBe(400);
    }
    world.advance(6 * 60_000);
    const stale = await operator.client.post("/api/operator/organizations", { name: "Senere ApS", addMe: true });
    expect(stale.status).toBe(403);
    expect(stale.json.error).toBe("reauthentication_required");
    expect(world.connectCalls).toEqual([]);
    // Listing needs no fresh sign-in.
    expect((await operator.client.get("/api/operator/organizations")).status).toBe(200);
  });

  it("refuses a write from another site", async () => {
    const { operator } = await setup();
    const r = await operator.client.request("/api/operator/organizations", {
      method: "POST",
      json: { name: "Fremmed ApS", addMe: true },
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect([403, 404]).toContain(r.status);
    expect(world.connectCalls).toEqual([]);
  });
});
