// AI agents off (AGENTS unset), as production runs until the owner turns them on: on a database without migration 0009's tables,
// the portal's own work goes on, no way in for an agent answers, and nothing reads or writes a table that isn't there.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorld, type Person, tokenOf, type World } from "./world.ts";

let world: World;
let admin: Person;
let orgId: string;

beforeAll(async () => {
  world = await createWorld();
  await world.reset();
  delete world.env.AGENTS;
  // The live database as it is: migrations up to 0008.
  for (const table of ["oauth_tokens", "oauth_grants", "oauth_codes", "oauth_clients", "mcp_consents"]) {
    await world.env.DB.prepare(`DROP TABLE ${table}`).run();
  }
  ({ admin, orgId } = await world.organization("Alfa", "admin@alfa.test"));
});
afterAll(() => world.close());

describe("agents off", () => {
  it("suspends a member, and lets them in again", async () => {
    const member = await world.join(admin, orgId, "pl@alfa.test", "project-manager");
    const path = `/api/organizations/${orgId}/members/${member.userId}`;
    expect((await admin.client.post(`${path}/suspend`)).status).toBe(200);
    expect((await member.client.get("/api/session")).status).toBe(401);
    expect((await admin.client.post(`${path}/unsuspend`)).status).toBe(200);
    expect((await member.signIn()).status).toBe(200);
  });

  it("removes a member", async () => {
    const member = await world.join(admin, orgId, "ude@alfa.test", "sales");
    expect((await admin.client.delete(`/api/organizations/${orgId}/members/${member.userId}`)).status).toBe(200);
    expect((await member.client.get("/api/session")).status).toBe(401);
  });

  it("signs a person out everywhere", async () => {
    const member = await world.join(admin, orgId, "ud@alfa.test", "finance");
    expect((await member.client.post("/api/session/signout-everywhere")).status).toBe(200);
    expect((await member.client.get("/api/session")).status).toBe(401);
  });

  it("recovers an account", async () => {
    const member = await world.join(admin, orgId, "glemt@alfa.test", "finance");
    const made = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "glemt@alfa.test" });
    expect(made.status, made.text).toBe(201);
    const again = world.person("glemt@alfa.test", "Glemt");
    expect((await again.accept(tokenOf(made.json.link))).status).toBe(200);
    expect((await member.client.get("/api/session")).status).toBe(401);
  });

  it("has no way in for an agent, and doesn't offer one", async () => {
    const out = world.anonymous();
    for (const [method, path] of [
      ["POST", "/mcp"],
      ["GET", "/mcp"],
      ["GET", "/.well-known/oauth-protected-resource"],
      ["GET", "/.well-known/oauth-protected-resource/mcp"],
      ["GET", "/.well-known/oauth-authorization-server"],
      ["POST", "/oauth/register"],
      ["POST", "/oauth/token"],
    ] as const) {
      const { status, headers } = await out.request(path, { method, ...(method === "POST" ? { json: {} } : {}) });
      expect([401, 404], `${method} ${path}`).toContain(status);
      expect(headers.get("www-authenticate"), path).toBeNull();
    }
    for (const [method, path] of [
      ["GET", "/api/agents"],
      ["PUT", "/api/agents/consent"],
      ["DELETE", "/api/agents/consent"],
      ["DELETE", `/api/agents/${crypto.randomUUID()}`],
      ["GET", "/api/oauth/authorize?client_id=x"],
      ["GET", "/oauth/authorize?client_id=x"],
    ] as const) {
      expect((await admin.client.request(path, { method })).status, `${method} ${path}`).toBe(404);
    }
    expect((await admin.client.get("/api/session")).json).not.toHaveProperty("agents");
  });
});
