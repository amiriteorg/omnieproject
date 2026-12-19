import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createWorld, ORIGIN, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

// Every route that changes anything, public or not.
const WRITES: [string, string][] = [
  ["POST", "/api/auth/options"],
  ["POST", "/api/auth/verify"],
  ["POST", "/api/invitations/accept/options"],
  ["POST", "/api/invitations/accept/verify"],
  ["POST", "/api/session/signout"],
  ["POST", "/api/session/signout-everywhere"],
  ["POST", "/api/session/organization"],
  ["POST", "/api/passkeys/options"],
  ["POST", "/api/passkeys/verify"],
  ["DELETE", "/api/passkeys/CREDENTIAL"],
  ["POST", "/api/organizations/ORG/invitations"],
  ["POST", "/api/organizations/ORG/recovery"],
  ["PATCH", "/api/organizations/ORG/members/USER"],
  ["DELETE", "/api/organizations/ORG/members/USER"],
  ["POST", "/api/organizations/ORG/members/USER/suspend"],
  ["POST", "/api/organizations/ORG/members/USER/unsuspend"],
  ["PUT", "/index.html"],
  ["POST", "/anything"],
];

describe("a write", () => {
  it("is refused without an Origin, with a foreign one, with 'null', and with a lookalike", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const before = await world.env.DB.prepare("SELECT count(*) AS n FROM sessions").first<{ n: number }>();
    for (const [method, template] of WRITES) {
      const path = template.replace("ORG", orgId).replace("USER", admin.userId).replace("CREDENTIAL", admin.auth.id);
      for (const origin of [
        undefined,
        "https://evil.example",
        "null",
        "https://localhost:8788",
        "http://localhost:8787",
        `${ORIGIN}.evil.example`,
        `${ORIGIN}/`,
        ORIGIN.toUpperCase(),
      ]) {
        const headers: Record<string, string> = origin === undefined ? {} : { origin };
        const r = await admin.client.request(path, {
          method,
          json: { email: "x@x.test", role: "sales", organizationId: orgId },
          headers,
          bare: true,
        });
        expect(r.status, `${method} ${path} Origin ${origin}`).toBe(403);
        expect(r.text).toBe('{"error":"forbidden"}');
      }
    }
    expect(await world.env.DB.prepare("SELECT count(*) AS n FROM sessions").first()).toEqual(before);
    expect((await admin.client.get("/api/session")).status).toBe(200);
  });

  it("is refused when Sec-Fetch-Site says anything but same-origin, even with the right Origin", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    for (const site of ["cross-site", "same-site", "none", ""]) {
      const r = await admin.client.request(`/api/organizations/${orgId}/invitations`, {
        json: { email: "x@alpha.test", role: "sales" },
        headers: { origin: ORIGIN, "sec-fetch-site": site },
        bare: true,
      });
      expect(r.status, `Sec-Fetch-Site: ${site}`).toBe(403);
    }
    expect(
      (await world.env.DB.prepare("SELECT count(*) AS n FROM invitations WHERE email = 'x@alpha.test'").first<{ n: number }>())?.n,
    ).toBe(0);
  });

  it("is let through with the right Origin, whether or not Sec-Fetch-Site is sent", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const body = { email: "x@alpha.test", role: "sales" };
    const same = await admin.client.request(`/api/organizations/${orgId}/invitations`, {
      json: body,
      headers: { origin: ORIGIN, "sec-fetch-site": "same-origin" },
      bare: true,
    });
    const old = await admin.client.request(`/api/organizations/${orgId}/invitations`, {
      json: body,
      headers: { origin: ORIGIN },
      bare: true,
    });
    expect([same.status, old.status]).toEqual([201, 201]);
  });

  it("a cross-site form post can't sign anyone out: the cookie is SameSite=Lax, and the Origin check holds anyway", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const forged = await admin.client.request("/api/session/signout", {
      method: "POST",
      headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      bare: true,
    });
    expect(forged.status).toBe(403);
    expect((await admin.client.get("/api/session")).status).toBe(200);
  });
});

describe("CORS", () => {
  it("doesn't exist: no preflight is answered and no Access-Control header is ever sent", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const preflight = await admin.client.request(`/api/organizations/${orgId}/members`, {
      method: "OPTIONS",
      headers: { origin: "https://evil.example", "access-control-request-method": "GET", "access-control-request-headers": "content-type" },
      bare: true,
    });
    expect(preflight.status).toBe(405);
    for (const r of [
      preflight,
      await admin.client.get("/api/session", { origin: "https://evil.example" }),
      await admin.client.get("/", { origin: "https://evil.example" }),
      await world.anonymous().get("/api/session", { origin: "https://evil.example" }),
      await admin.client.request("/api/session/signout", { method: "POST", headers: { origin: "https://evil.example" }, bare: true }),
    ]) {
      expect([...r.headers.keys()].filter((h) => h.startsWith("access-control-"))).toEqual([]);
    }
  });
});
