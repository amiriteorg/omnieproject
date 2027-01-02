// The Connect pass-through (W5, docs/plans/w5-connect-pass-through.md), against a fake Omnie Connect that refuses any ID not bound to
// the organization it is sent, as the real one does (404). Each test is a negative where it can be. Invented tokens and IDs only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { open, parseKey, seal } from "../src/connect-token.ts";
import { CONNECT_ORIGIN, type ConnectCall, createWorld, type Person, TOKEN_KEY, TOKEN_KEY_PREVIOUS, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

const TOKEN_A = `omnie-pt-${"a".repeat(43)}`;
const TOKEN_B = `omnie-pt-${"b".repeat(43)}`;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** Connect as it binds IDs: each organization's own connection and project, by the token and organization it is sent. */
function bindings(orgA: string, orgB: string) {
  const owned: Record<string, { token: string; connection: string; project: string }> = {
    [orgA]: { token: TOKEN_A, connection: "conn-a", project: "proj-a" },
    [orgB]: { token: TOKEN_B, connection: "conn-b", project: "proj-b" },
  };
  return (call: ConnectCall) => {
    const org = call.headers["omnie-organization"] ?? "";
    const mine = owned[org];
    if (!mine || call.headers.authorization !== `Bearer ${mine.token}`) return json({ error: "unauthorized" }, 401);
    const path = new URL(call.url).pathname;
    if (path === "/v1/connections") return json({ connections: [{ id: mine.connection }] });
    const m = /^\/v1\/connections\/([^/]+)\/projects(?:\/([^/]+)\/(cost-totals|invoiced|invoices|entries))?$/.exec(path);
    if (!m || m[1] !== mine.connection || (m[2] !== undefined && m[2] !== mine.project)) return json({ error: "not_found" }, 404);
    return json({ connectionId: mine.connection, ok: true });
  };
}

async function setup() {
  const alpha = await world.organization("Alpha", "admin@alpha.test");
  const beta = await world.organization("Beta", "admin@beta.test");
  const store = async (admin: Person, orgId: string, token: string) => {
    const r = await admin.client.request(`/api/organizations/${orgId}/connect-token`, { method: "PUT", json: { token } });
    expect(r.status).toBe(204);
  };
  await store(alpha.admin, alpha.orgId, TOKEN_A);
  await store(beta.admin, beta.orgId, TOKEN_B);
  world.connect = bindings(alpha.orgId, beta.orgId);
  world.connectCalls.length = 0;
  return { alpha, beta };
}

const count = async (sql: string, ...binds: unknown[]) =>
  (
    await world.env.DB.prepare(sql)
      .bind(...binds)
      .first<{ n: number }>()
  )?.n ?? -1;

describe("cross-organization", () => {
  it("A asking for B's connection and project IDs gets Connect's 404, sent with A's token and A's organization, never B's", async () => {
    const { alpha, beta } = await setup();
    for (const path of [
      "/connect/v1/connections/conn-b/projects",
      "/connect/v1/connections/conn-b/projects/proj-b/invoiced?from=2026-01-01&to=2026-12-31",
      "/connect/v1/connections/conn-a/projects/proj-b/cost-totals?from=2026-01-01&to=2026-12-31",
    ]) {
      expect((await alpha.admin.client.get(path)).status, path).toBe(404);
    }
    expect(world.connectCalls).toHaveLength(3);
    for (const call of world.connectCalls) {
      expect(call.headers.authorization).toBe(`Bearer ${TOKEN_A}`);
      expect(call.headers["omnie-organization"]).toBe(alpha.orgId);
    }
    expect(JSON.stringify(world.connectCalls)).not.toContain(TOKEN_B);
    expect(JSON.stringify(world.connectCalls)).not.toContain(beta.orgId);
    // Its own answer as Connect gave it.
    const own = await alpha.admin.client.get("/connect/v1/connections/conn-a/projects/proj-a/invoiced?from=2026-01-01&to=2026-12-31");
    expect(own).toMatchObject({ status: 200, json: { connectionId: "conn-a", ok: true } });
  });

  it("a page-supplied Omnie-Organization, Authorization or Cookie header changes nothing at Connect", async () => {
    const { alpha, beta } = await setup();
    const r = await alpha.admin.client.get("/connect/v1/connections", {
      "omnie-organization": beta.orgId,
      authorization: `Bearer ${TOKEN_B}`,
      "x-forwarded-for": "198.51.100.1",
    });
    expect(r.json).toEqual({ connections: [{ id: "conn-a" }] });
    const call = world.connectCalls[0];
    expect(call?.headers["omnie-organization"]).toBe(alpha.orgId);
    expect(call?.headers.authorization).toBe(`Bearer ${TOKEN_A}`);
    expect(call?.headers.cookie).toBeUndefined();
    expect(call?.headers["x-forwarded-for"]).toBeUndefined();
  });

  it("a token row copied to another organization, relabelled to another key, or with a flipped bit doesn't decrypt", async () => {
    const key = await parseKey(TOKEN_KEY);
    const previous = await parseKey(TOKEN_KEY_PREVIOUS);
    if (!key || !previous) throw new Error("the test keys don't parse");
    const orgA = "11111111-1111-4111-8111-111111111111";
    const orgB = "22222222-2222-4222-8222-222222222222";
    const sealed = await seal(key, orgA, TOKEN_A);
    expect(await open([key, previous], orgA, sealed)).toBe(TOKEN_A);
    expect(await open([key, previous], orgB, sealed)).toBeNull();
    expect(await open([key, previous], orgA, { ...sealed, kid: previous.kid })).toBeNull();
    const flipped = new Uint8Array(sealed.ct);
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect(await open([key, previous], orgA, { ...sealed, ct: flipped })).toBeNull();
    // A key the Worker no longer holds decrypts nothing.
    expect(await open([previous], orgA, sealed)).toBeNull();
  });

  it("B's row copied onto A's organization in D1 isn't used: 502, and Connect is never called", async () => {
    const { alpha, beta } = await setup();
    await world.env.DB.prepare(
      "UPDATE connect_tokens SET kid = b.kid, nonce = b.nonce, ct = b.ct FROM (SELECT kid, nonce, ct FROM connect_tokens WHERE org_id = ?2) AS b WHERE org_id = ?1",
    )
      .bind(alpha.orgId, beta.orgId)
      .run();
    const r = await alpha.admin.client.get("/connect/v1/connections");
    expect(r).toMatchObject({ status: 502, json: { error: "bad_gateway" } });
    expect(world.connectCalls).toHaveLength(0);
    expect(world.logs.join("\n")).toContain('"event":"connect_token_unreadable"');
    expect(world.logs.join("\n")).not.toContain(TOKEN_B);
  });

  it("a membership removed mid-session gets 401 on the next request, and Connect isn't called", async () => {
    const { alpha } = await setup();
    const member = await world.join(alpha.admin, alpha.orgId, "m@alpha.test", "finance");
    expect((await member.client.get("/connect/v1/connections")).status).toBe(200);
    expect((await alpha.admin.client.delete(`/api/organizations/${alpha.orgId}/members/${member.userId}`)).status).toBe(200);
    const calls = world.connectCalls.length;
    expect((await member.client.get("/connect/v1/connections")).status).toBe(401);
    expect(world.connectCalls).toHaveLength(calls);
  });
});

describe("the allowlist", () => {
  it("passes every read route", async () => {
    const { alpha } = await setup();
    const q = "?from=2026-01-01&to=2026-12-31";
    for (const path of [
      "/connect/v1/connections",
      "/connect/v1/connections/conn-a/projects",
      `/connect/v1/connections/conn-a/projects/proj-a/cost-totals${q}`,
      `/connect/v1/connections/conn-a/projects/proj-a/invoiced${q}`,
      `/connect/v1/connections/conn-a/projects/proj-a/invoices${q}`,
      `/connect/v1/connections/conn-a/projects/proj-a/entries${q}`,
      `/connect/v1/connections/conn-a/projects/proj-a/entries${q}&cursor=abc.DEF_123-~:/`,
    ]) {
      expect((await alpha.admin.client.get(path)).status, path).toBe(200);
    }
    // The query is rebuilt in a fixed order, each value encoded.
    expect(world.connectCalls.at(-1)?.url).toBe(
      `${CONNECT_ORIGIN}/v1/connections/conn-a/projects/proj-a/entries?from=2026-01-01&to=2026-12-31&cursor=abc.DEF_123-~%3A%2F`,
    );
    // A cursor as the clients send it, percent-encoded (encodeURIComponent), arrives as the same value.
    const encoded = encodeURIComponent("eyJ0/x+y==");
    expect((await alpha.admin.client.get(`/connect/v1/connections/conn-a/projects/proj-a/entries${q}&cursor=${encoded}`)).status).toBe(200);
    expect(new URL(world.connectCalls.at(-1)?.url ?? "").searchParams.get("cursor")).toBe("eyJ0/x+y==");
  });

  it("answers near misses with 404 and calls Connect for none of them", async () => {
    const { alpha } = await setup();
    const q = "from=2026-01-01&to=2026-12-31";
    const misses: [string, string?][] = [
      ["/connect/v1/connections/conn-a/projects/proj-a"],
      [`/connect/v1/connections/conn-a/projects/proj-a/invoiced/extra?${q}`],
      ["/connect/v1/connections/conn-a/.."],
      ["/connect/v1/connections/conn-a%2fprojects"],
      ["/connect/v1/connections/%252e%252e/projects"],
      ["/connect/v1/connections;x"],
      ["/connect/v1//connections"],
      ["/connect/v1/connections/"],
      ["/connect/v1/Connections"],
      ["/connect/v1/connections/conn-a/Projects"],
      ["/connect/v1/connections/conn-a/projects/proj-a/invoiced"],
      ["/connect/v1/connections/conn-a/projects/proj-a/invoiced?from=2026-01-01"],
      [`/connect/v1/connections/conn-a/projects/proj-a/invoiced?${q}&extra=1`],
      [`/connect/v1/connections/conn-a/projects/proj-a/invoiced?${q}&from=2026-01-02`],
      [`/connect/v1/connections/conn-a/projects/proj-a/invoiced?${q}&cursor=x`],
      [`/connect/v1/connections/conn-a/projects/proj-a/entries?${q}&cursor=a%26b`],
      [`/connect/v1/connections/conn-a/projects/proj-a/entries?${q}&cursor=a&b`],
      [`/connect/v1/connections/conn-a/projects/proj-a/entries?${q}&cursor=a%00`],
      [`/connect/v1/connections/conn-a/projects/proj-a/entries?${q}&cursor=a%0D%0Ab`],
      [`/connect/v1/connections/conn-a/projects/proj-a/entries?${q}&cursor=a+b`],
      [`/connect/v1/connections/conn-a/projects/proj-a/entries?${q}&cursor=a%23b`],
      [`/connect/v1/connections/conn-a/projects/proj-a/entries?${q}&cursor=a%25b`],
      [`/connect/v1/connections/conn-a/projects/proj-a/entries?${q}&cursor=%zz`],
      [`/connect/v1/connections/conn-a/projects/proj-a/entries?${q}&cursor=%C3%A6`],
      [`/connect/v1/connections/conn-a/projects/proj-a/entries?${q}&cursor=${"x".repeat(201)}`],
      ["/connect/v1/connections/conn-a/projects/proj-a/invoiced?from=2026-02-30&to=2026-03-01"],
      ["/connect/v1/connections/conn-a/projects/proj-a/invoiced?from=2026-12-31&to=2026-01-01"],
      ["/connect/v1/connections/conn-a/projects/proj-a/invoiced?from=2026-1-1&to=2026-12-31"],
      ["/connect/v1/connections?x"],
      ["/connect/v1/agreements/self"],
      ["/connect/api/v1/agreements/self"],
      ["/connect/v2/connections"],
      ["/connect"],
      [`/connect/v1/connections/conn-a/projects/${"p".repeat(65)}`],
      ["/connect/v1/connections", "POST"],
      ["/connect/v1/connections", "PUT"],
      ["/connect/v1/connections", "DELETE"],
      ["/connect/v1/connect-sessions"],
    ];
    for (const [path, method] of misses) {
      const r = await alpha.admin.client.request(path, method ? { method, json: {} } : {});
      expect(r.status, `${method ?? "GET"} ${path}`).toBe(404);
    }
    // HEAD and OPTIONS are refused too (OPTIONS before any route, as everywhere in the portal).
    expect((await alpha.admin.client.request("/connect/v1/connections", { method: "HEAD" })).status).toBe(404);
    expect((await alpha.admin.client.request("/connect/v1/connections", { method: "OPTIONS" })).status).toBe(405);
    expect(world.connectCalls).toHaveLength(0);
  });

  it("answers a signed-out request with 401, the page's own included", async () => {
    await setup();
    const anon = world.anonymous();
    expect((await anon.get("/connect/v1/connections")).status).toBe(401);
    expect((await anon.get("/connect/v1/connections", { accept: "text/html" })).status).toBe(401);
    expect(world.connectCalls).toHaveLength(0);
  });

  it("an admin route without the role gives 403; without a recent sign-in, 403 reauthentication_required", async () => {
    const { alpha } = await setup();
    const finance = await world.join(alpha.admin, alpha.orgId, "f@alpha.test", "finance");
    expect(await finance.client.post("/connect/v1/connect-sessions", {})).toMatchObject({ status: 403, json: { error: "forbidden" } });
    expect((await finance.client.get("/connect/v1/connect-sessions/sess-1")).status).toBe(403);
    world.advance(6 * 60_000);
    expect(await alpha.admin.client.post("/connect/v1/connect-sessions", {})).toMatchObject({
      status: 403,
      json: { error: "reauthentication_required" },
    });
    expect(world.connectCalls).toHaveLength(0);
    // Asking how a connect session is going changes nothing: the role is enough, as approving can take longer than 5 minutes.
    world.connect = () => json({ status: "pending", connectionId: null, expiresAt: "2026-12-14T09:15:00Z" });
    expect((await alpha.admin.client.get("/connect/v1/connect-sessions/sess-1")).status).toBe(200);
    expect(world.connectCalls).toHaveLength(1);
  });

  it("refuses a fitter every route, reads included: no figure from the accounting system is theirs (module 7)", async () => {
    const { alpha } = await setup();
    const fitter = await world.join(alpha.admin, alpha.orgId, "ada@alpha.test", "fitter");
    const q = "?from=2026-01-01&to=2026-12-31";
    for (const path of [
      "/connect/v1/connections",
      "/connect/v1/connections/conn-a/projects",
      `/connect/v1/connections/conn-a/projects/proj-a/cost-totals${q}`,
      `/connect/v1/connections/conn-a/projects/proj-a/invoiced${q}`,
      `/connect/v1/connections/conn-a/projects/proj-a/invoices${q}`,
      `/connect/v1/connections/conn-a/projects/proj-a/entries${q}`,
      "/connect/v1/connect-sessions/sess-1",
    ]) {
      expect((await fitter.client.get(path)).status, path).toBe(403);
    }
    expect((await fitter.client.post("/connect/v1/connect-sessions", {})).status).toBe(403);
    expect(world.connectCalls).toHaveLength(0);
    // The same organization's finance reads them.
    const finance = await world.join(alpha.admin, alpha.orgId, "f@alpha.test", "finance");
    expect((await finance.client.get("/connect/v1/connections")).status).toBe(200);
  });

  it("refuses an admin route from another site, and a write without the portal's Origin", async () => {
    const { alpha } = await setup();
    expect((await alpha.admin.client.get("/connect/v1/connect-sessions/sess-1", { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await alpha.admin.client.post("/connect/v1/connect-sessions", {}, { origin: "https://evil.test" })).status).toBe(403);
    expect(world.connectCalls).toHaveLength(0);
  });
});

describe("requests and answers", () => {
  it("sends Connect exactly the three headers, and none of the page's", async () => {
    const { alpha } = await setup();
    await alpha.admin.client.get("/connect/v1/connections", { "x-custom": "1", "content-type": "text/plain" });
    const headers = world.connectCalls[0]?.headers ?? {};
    expect(headers).toEqual({
      authorization: `Bearer ${TOKEN_A}`,
      "omnie-organization": alpha.orgId,
      accept: "application/json",
      "accept-encoding": "identity",
    });
  });

  it("says which organization an answer is for, the session's, whatever the page sent", async () => {
    const { alpha, beta } = await setup();
    const r = await alpha.admin.client.get("/connect/v1/connections", { "omnie-organization": beta.orgId });
    expect(r.headers.get("omnie-organization")).toBe(alpha.orgId);
    world.connect = () => json({ error: "not_found" }, 404);
    expect((await alpha.admin.client.get("/connect/v1/connections")).headers.get("omnie-organization")).toBe(alpha.orgId);
    const lone = await world.organization("Lone", "admin@lone.test");
    expect((await lone.admin.client.get("/connect/v1/connections")).headers.get("omnie-organization")).toBe(lone.orgId);
  });

  it("never passes on Set-Cookie, Location or Link from Connect, and answers no-store", async () => {
    const { alpha } = await setup();
    world.connect = () =>
      json({ connections: [] }, 200, { "set-cookie": "connect=1", location: "https://evil.test/", link: "<https://evil.test/>" });
    const r = await alpha.admin.client.get("/connect/v1/connections");
    expect(r.status).toBe(200);
    expect(r.setCookies.join()).not.toContain("connect=1");
    expect(r.headers.get("location")).toBeNull();
    expect(r.headers.get("link")).toBeNull();
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("answers a Connect that never answers with 504, by the Worker's own timer", async () => {
    const { alpha } = await setup();
    world.deps.connectTimeoutMs = 30;
    world.connect = () => new Promise<Response>(() => {});
    expect(await alpha.admin.client.get("/connect/v1/connections")).toMatchObject({ status: 504, json: { error: "connect_timeout" } });
  });

  it("answers Connect's 5xx with an empty 502, and its 401 or 403 with 502 connect_unavailable", async () => {
    const { alpha } = await setup();
    world.connect = () => json({ error: "internal", detail: "stack" }, 500);
    const failed = await alpha.admin.client.get("/connect/v1/connections");
    expect(failed).toMatchObject({ status: 502, text: "" });
    for (const status of [401, 403]) {
      world.connect = () => json({ error: "unauthorized" }, status);
      expect(await alpha.admin.client.get("/connect/v1/connections")).toMatchObject({
        status: 502,
        json: { error: "connect_unavailable" },
      });
    }
    // The person is still signed in.
    expect((await alpha.admin.client.get("/api/session")).status).toBe(200);
  });

  it("follows no redirect: a 3xx is a 502, and its target is never asked", async () => {
    const { alpha } = await setup();
    world.connect = () => new Response(null, { status: 302, headers: { location: "https://evil.test/steal" } });
    expect((await alpha.admin.client.get("/connect/v1/connections")).status).toBe(502);
    expect(world.connectCalls.map((c) => new URL(c.url).origin)).toEqual([CONNECT_ORIGIN]);
  });

  it("answers a body that isn't JSON, or is over 1 MiB, with 502", async () => {
    const { alpha } = await setup();
    world.connect = () => new Response("<html>", { status: 200 });
    expect((await alpha.admin.client.get("/connect/v1/connections")).status).toBe(502);
    world.connect = () => new Response(`{"x":"${"a".repeat(1024 * 1024)}"}`, { status: 200 });
    expect((await alpha.admin.client.get("/connect/v1/connections")).status).toBe(502);
  });

  it("passes Connect's own error answers by their code, whatever the status: needs_reconnect, capability_missing", async () => {
    const { alpha } = await setup();
    for (const [status, code] of [
      [409, "needs_reconnect"],
      [403, "capability_missing"],
      [503, "source_unavailable"],
    ] as const) {
      world.connect = () => json({ error: { code, message: "x" } }, status);
      expect(await alpha.admin.client.get("/connect/v1/connections"), code).toMatchObject({ status, json: { error: { code } } });
    }
    // Connect's own unauthorized, and a 401 or 403 that isn't Connect's error answer, are the stored token refused.
    for (const [status, body] of [
      [403, { error: { code: "unauthorized", message: "x" } }],
      [401, { error: { code: "unauthorized", message: "x" } }],
      [403, { error: "forbidden" }],
      [409, { error: "conflict" }],
    ] as const) {
      world.connect = () => json(body, status);
      const r = await alpha.admin.client.get("/connect/v1/connections");
      expect(r.status, JSON.stringify(body)).toBe(502);
    }
  });

  it("passes Connect's 400, 404 and 429 with their body, Retry-After from retryAfterSeconds", async () => {
    const { alpha } = await setup();
    world.connect = () => json({ error: "rate_limited", retryAfterSeconds: 7 }, 429);
    const r = await alpha.admin.client.get("/connect/v1/connections");
    expect(r).toMatchObject({ status: 429, json: { error: "rate_limited", retryAfterSeconds: 7 } });
    expect(r.headers.get("retry-after")).toBe("7");
    // As Connect's contract has it: within `error`.
    world.connect = () => json({ error: { code: "rate_limited", message: "e-conomic is rate limiting", retryAfterSeconds: 9 } }, 429);
    expect((await alpha.admin.client.get("/connect/v1/connections")).headers.get("retry-after")).toBe("9");
    world.connect = () => json({ error: "bad_request" }, 400);
    expect((await alpha.admin.client.get("/connect/v1/connections")).status).toBe(400);
  });

  it("a connect session: the body is built from D1, Connect's 503 passes, and a url off Connect's https origin is 502", async () => {
    const { alpha } = await setup();
    world.connect = () => json({ id: "sess-1", url: `${CONNECT_ORIGIN}/connect/abc`, expiresAt: "2026-12-14T09:15:00Z" });
    const ok = await alpha.admin.client.post("/connect/v1/connect-sessions", { organizationName: "Someone Else" });
    expect(ok).toMatchObject({ status: 200, json: { id: "sess-1" } });
    expect(JSON.parse(world.connectCalls[0]?.body ?? "{}")).toEqual({ organizationName: "Alpha" });
    expect(world.connectCalls[0]?.headers["content-type"]).toBe("application/json");
    // The link's secret is never logged.
    expect(world.logs.join("\n")).not.toContain("/connect/abc");
    world.connect = () => json({ error: "source_unavailable" }, 503);
    expect((await alpha.admin.client.post("/connect/v1/connect-sessions", {})).status).toBe(503);
    // The link is given as the URL parser normalises it: a backslash is a slash, so it stays on Connect's origin.
    world.connect = () => json({ id: "sess-3", url: `${CONNECT_ORIGIN}\\@evil.test/x`, expiresAt: "2026-12-14T09:15:00Z" });
    expect((await alpha.admin.client.post("/connect/v1/connect-sessions", {})).json.url).toBe(`${CONNECT_ORIGIN}/@evil.test/x`);
    for (const url of [
      "https://evil.test/connect/abc",
      "http://connect.test/connect/abc",
      "javascript:alert(1)",
      "https://u:p@connect.test/connect/abc",
      "https://connect.test.evil.test/connect/abc",
      "https://connect.test:8443/connect/abc",
    ]) {
      world.connect = () => json({ id: "sess-2", url, expiresAt: "2026-12-14T09:15:00Z" });
      expect((await alpha.admin.client.post("/connect/v1/connect-sessions", {})).status, url).toBe(502);
    }
    world.connect = () => json({ status: "pending", expiresAt: "2026-12-14T09:15:00Z" });
    expect((await alpha.admin.client.get("/connect/v1/connect-sessions/sess-1")).status).toBe(200);
    // On a read route Connect's 503 is not passed on.
    world.connect = () => json({ error: "source_unavailable" }, 503);
    expect((await alpha.admin.client.get("/connect/v1/connections")).status).toBe(502);
  });

  it("without a token row: 409 not_connected and no Connect call; without CONNECT_ORIGIN: 502", async () => {
    const lone = await world.organization("Lone", "admin@lone.test");
    expect(await lone.admin.client.get("/connect/v1/connections")).toMatchObject({ status: 409, json: { error: "not_connected" } });
    expect(world.connectCalls).toHaveLength(0);
    const { alpha } = await setup();
    world.env.CONNECT_ORIGIN = "http://connect.test";
    try {
      expect((await alpha.admin.client.get("/connect/v1/connections")).status).toBe(502);
    } finally {
      world.env.CONNECT_ORIGIN = CONNECT_ORIGIN;
    }
    expect(world.connectCalls).toHaveLength(0);
  });
});

describe("the token", () => {
  it("is stored only encrypted, never answered, and only by an integration or organization administrator signed in recently", async () => {
    const { alpha } = await setup();
    const row = await world.env.DB.prepare("SELECT kid, nonce, ct FROM connect_tokens WHERE org_id = ?1")
      .bind(alpha.orgId)
      .first<{ kid: string; nonce: ArrayBuffer; ct: ArrayBuffer }>();
    expect(row?.kid).toBe("k2");
    expect(new TextDecoder().decode(new Uint8Array(row?.ct ?? new ArrayBuffer(0)))).not.toContain("omnie-pt-");
    const state = await alpha.admin.client.get(`/api/organizations/${alpha.orgId}/connect-token`);
    expect(state.json.connected).toBe(true);
    expect(state.text).not.toContain("omnie-pt-");
    const integration = await world.join(alpha.admin, alpha.orgId, "i@alpha.test", "integration-admin");
    const finance = await world.join(alpha.admin, alpha.orgId, "f@alpha.test", "finance");
    const put = (p: Person, token: string) =>
      p.client.request(`/api/organizations/${alpha.orgId}/connect-token`, { method: "PUT", json: { token } });
    expect((await put(integration, TOKEN_B)).status).toBe(204);
    expect((await put(finance, TOKEN_A)).status).toBe(403);
    expect((await put(integration, "not-a-token")).status).toBe(400);
    expect((await put(integration, `omnie-pt-${"a".repeat(42)}`)).status).toBe(400);
    world.advance(6 * 60_000);
    expect(await put(alpha.admin, TOKEN_A)).toMatchObject({ status: 403, json: { error: "reauthentication_required" } });
    expect(world.logs.join("\n")).not.toContain("omnie-pt-");
  });

  it("can't be set or removed by an administrator suspended in that organization, though signed in through another", async () => {
    const { alpha, beta } = await setup();
    const both = await world.join(alpha.admin, alpha.orgId, "both@alpha.test", "integration-admin");
    // A second organization for the same account is written directly, as session.ptest.ts does: an invitation always makes a new
    // account. Then the account is suspended in Alpha, and its session moves to Beta.
    await world.env.DB.prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'finance', ?3)")
      .bind(both.userId, beta.orgId, world.time + 1)
      .run();
    await world.env.DB.prepare("UPDATE memberships SET suspended_at = ?3 WHERE user_id = ?1 AND org_id = ?2")
      .bind(both.userId, alpha.orgId, world.time)
      .run();
    expect((await both.client.get("/api/session")).json.organization.id).toBe(beta.orgId);
    const put = await both.client.request(`/api/organizations/${alpha.orgId}/connect-token`, { method: "PUT", json: { token: TOKEN_B } });
    const del = await both.client.delete(`/api/organizations/${alpha.orgId}/connect-token`);
    expect(put.status).toBe(403);
    expect(del.status).toBe(403);
    expect(await count("SELECT count(*) AS n FROM connect_tokens WHERE org_id = ?1", alpha.orgId)).toBe(1);
  });

  it("can't be set or removed for another organization, which looks the same as one that doesn't exist", async () => {
    const { alpha, beta } = await setup();
    const other = await alpha.admin.client.request(`/api/organizations/${beta.orgId}/connect-token`, {
      method: "PUT",
      json: { token: TOKEN_A },
    });
    const missing = await alpha.admin.client.request("/api/organizations/33333333-3333-4333-8333-333333333333/connect-token", {
      method: "PUT",
      json: { token: TOKEN_A },
    });
    expect(other).toMatchObject({ status: 403, text: '{"error":"forbidden"}' });
    expect(missing).toMatchObject({ status: 403, text: '{"error":"forbidden"}' });
    expect((await alpha.admin.client.delete(`/api/organizations/${beta.orgId}/connect-token`)).status).toBe(403);
    expect((await alpha.admin.client.get(`/api/organizations/${beta.orgId}/connect-token`)).status).toBe(403);
    expect(await count("SELECT count(*) AS n FROM connect_tokens WHERE org_id = ?1", beta.orgId)).toBe(1);
  });

  it("disconnecting deletes the row, after which the pass-through answers 409", async () => {
    const { alpha } = await setup();
    expect((await alpha.admin.client.delete(`/api/organizations/${alpha.orgId}/connect-token`)).status).toBe(204);
    expect(await count("SELECT count(*) AS n FROM connect_tokens WHERE org_id = ?1", alpha.orgId)).toBe(0);
    expect((await alpha.admin.client.get("/connect/v1/connections")).status).toBe(409);
  });

  it("a row for a deleted organization goes with it", async () => {
    const { beta } = await setup();
    await world.env.DB.prepare("DELETE FROM organizations WHERE id = ?1").bind(beta.orgId).run();
    expect(await count("SELECT count(*) AS n FROM connect_tokens WHERE org_id = ?1", beta.orgId)).toBe(0);
  });

  it("decrypts with the previous key during a rotation", async () => {
    const { alpha } = await setup();
    const previous = await parseKey(TOKEN_KEY_PREVIOUS);
    if (!previous) throw new Error("the previous key doesn't parse");
    const sealed = await seal(previous, alpha.orgId, TOKEN_A);
    await world.env.DB.prepare("UPDATE connect_tokens SET kid = ?2, nonce = ?3, ct = ?4 WHERE org_id = ?1")
      .bind(alpha.orgId, sealed.kid, sealed.nonce, sealed.ct)
      .run();
    expect((await alpha.admin.client.get("/connect/v1/connections")).status).toBe(200);
  });
});

describe("no storage, and the quota", () => {
  it("keeps nothing of Connect's answer in D1 or a log line", async () => {
    const { alpha } = await setup();
    world.connect = () => json({ connections: [{ id: "conn-a", name: "Invented Figures ApS", total: "123456.78" }] });
    await alpha.admin.client.get("/connect/v1/connections");
    const tables = await world.env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'",
    ).all<{
      name: string;
    }>();
    for (const { name } of tables.results) {
      const rows = await world.env.DB.prepare(`SELECT * FROM ${name}`).all();
      expect(JSON.stringify(rows.results), name).not.toContain("Invented Figures");
      expect(JSON.stringify(rows.results), name).not.toContain("123456.78");
    }
    expect(world.logs.join("\n")).not.toContain("Invented Figures");
    expect(world.logs.join("\n")).toContain('"route":"connections"');
  });

  it("allows 240 requests per organization per minute; one organization's use doesn't limit another's; refused requests don't count", async () => {
    const { alpha, beta } = await setup();
    for (let i = 0; i < 20; i++) expect((await alpha.admin.client.get("/connect/v1/Connections")).status).toBe(404);
    for (let i = 0; i < 240; i++) expect((await alpha.admin.client.get("/connect/v1/connections")).status, `request ${i + 1}`).toBe(200);
    const over = await alpha.admin.client.get("/connect/v1/connections");
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await beta.admin.client.get("/connect/v1/connections")).status).toBe(200);
    world.advance(61_000);
    expect((await alpha.admin.client.get("/connect/v1/connections")).status).toBe(200);
  });

  it("doesn't count admin requests refused for the role or the sign-in's age", async () => {
    const { alpha } = await setup();
    const finance = await world.join(alpha.admin, alpha.orgId, "f@alpha.test", "finance");
    for (let i = 0; i < 70; i++) expect((await finance.client.post("/connect/v1/connect-sessions", {})).status).toBe(403);
    expect((await finance.client.get("/connect/v1/connections")).status).toBe(200);
    expect(await count("SELECT count AS n FROM rate_limits WHERE key = ?1", `connect:${alpha.orgId}`)).toBe(1);
  });
});
