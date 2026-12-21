// Module 10a (ADR-0011): agents reach /mcp with OAuth 2.1, as their person and only while both the organization and the person
// allow them. Registration, the consent page's two calls, the token endpoint with PKCE, refresh rotation and reuse, and every
// way a grant ends at the next call. Invented data only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/app.ts";
import { toBase64Url, utf8 } from "../src/util.ts";
import { createWorld, ORIGIN, type Person, tokenOf, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

const RESOURCE = `${ORIGIN}/mcp`;
const REDIRECT = "http://127.0.0.1/callback";

/** What an agent sends: no cookie, no Origin, from its own address. */
async function agent(path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  const headers = new Headers(init.headers);
  if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", "198.51.100.7");
  const response = await handle(
    new Request(`${ORIGIN}${path}`, { method: init.method ?? "GET", headers, ...(init.body !== undefined ? { body: init.body } : {}) }),
    world.env,
    world.deps,
  );
  const text = await response.text();
  let json: Record<string, ReturnType<typeof JSON.parse>> = {};
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: response.status, headers: response.headers, text, json };
}
const form = (path: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  agent(path, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(fields).toString(),
  });
const register = (body: unknown) =>
  agent("/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const rpc = (accessToken: string | null, message: unknown, headers: Record<string, string> = {}) =>
  agent("/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      ...headers,
    },
    body: JSON.stringify(message),
  });

const VERIFIER = "a-verifier-of-enough-length-for-pkce-0123456789-abcdef";
async function challengeOf(verifier: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(verifier))));
}

async function clientId(redirect = REDIRECT, name = "Test Agent"): Promise<string> {
  const r = await register({ client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: "none" });
  expect(r.status).toBe(201);
  return r.json.client_id as string;
}

async function authorizeQuery(client: string, extra: Record<string, string> = {}): Promise<string> {
  return new URLSearchParams({
    response_type: "code",
    client_id: client,
    redirect_uri: REDIRECT,
    code_challenge: await challengeOf(VERIFIER),
    code_challenge_method: "S256",
    resource: RESOURCE,
    state: "s-123",
    ...extra,
  }).toString();
}

/** The consent page's answer, as the page sends it: the request's query, the decision, and the organization it showed. */
async function decide(person: Person, query: string, decision: "allow" | "deny") {
  const shown = await person.client.get(`/api/oauth/authorize?${query}`);
  return person.client.post("/api/oauth/authorize", { query, decision, organization: shown.json.organization?.id });
}

/** The person presses Tillad on the consent page: the code in the redirect. */
async function allow(person: Person, client: string): Promise<string> {
  const query = await authorizeQuery(client);
  const decided = await decide(person, query, "allow");
  expect(decided.status).toBe(200);
  const back = new URL(decided.json.redirect as string);
  expect(back.searchParams.get("state")).toBe("s-123");
  return back.searchParams.get("code") ?? "";
}

async function tokensFor(person: Person, client: string) {
  const code = await allow(person, client);
  const r = await form("/oauth/token", {
    grant_type: "authorization_code",
    code,
    code_verifier: VERIFIER,
    client_id: client,
    redirect_uri: REDIRECT,
    resource: RESOURCE,
  });
  expect(r.status).toBe(200);
  return { access: r.json.access_token as string, refresh: r.json.refresh_token as string };
}

async function team() {
  const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
  const pm = await world.join(admin, orgId, "pm@alpha.test", "project-manager", "Pia Projekt");
  return { orgId, admin, pm };
}
async function consented() {
  const t = await team();
  expect((await t.admin.client.request("/api/agents/consent", { method: "PUT" })).status).toBe(200);
  return t;
}
/** Why each of a person's grants ended (null while live), oldest first. */
const grantsOf = async (userId: string) =>
  (
    await world.env.DB.prepare("SELECT ended_why FROM oauth_grants WHERE user_id = ?1 ORDER BY created_at, rowid")
      .bind(userId)
      .all<{ ended_why: string | null }>()
  ).results;
const initialize = (access: string) =>
  rpc(access, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {} } });

describe("discovery", () => {
  it("names the resource and its authorization server, and /mcp without a token says where to look", async () => {
    const resource = await agent("/.well-known/oauth-protected-resource/mcp");
    expect(resource.json).toMatchObject({ resource: RESOURCE, authorization_servers: [ORIGIN] });
    const server = await agent("/.well-known/oauth-authorization-server");
    expect(server.json).toMatchObject({
      issuer: ORIGIN,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      grant_types_supported: ["authorization_code", "refresh_token"],
    });
    const bare = await rpc(null, { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(bare.status).toBe(401);
    expect(bare.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
  });
});

describe("registration", () => {
  it("takes a public client with https or loopback redirect URIs, and nothing else", async () => {
    const ok = await register({ client_name: "  Claude   Code ", redirect_uris: ["http://localhost:3334/cb", "https://agent.test/cb"] });
    expect(ok.status).toBe(201);
    expect(ok.json).toMatchObject({ client_name: "Claude Code", token_endpoint_auth_method: "none" });
    expect(ok.json.client_secret).toBeUndefined();
    for (const uris of [["http://agent.test/cb"], ["https://agent.test/cb#x"], ["javascript:alert(1)"], [], "https://a.test"]) {
      expect((await register({ redirect_uris: uris })).json.error).toBe("invalid_redirect_uri");
    }
    const secret = await register({ redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" });
    expect(secret.json.error).toBe("invalid_client_metadata");
  });

  it("calls a client without a name by its redirect URI's host, within the 100 characters a name may have", async () => {
    const host = `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.test`;
    const r = await register({ redirect_uris: [`https://${host}/cb`] });
    expect(r.status).toBe(201);
    expect(r.json.client_name).toBe(host.slice(0, 100));
  });

  it("is limited per address", async () => {
    for (let i = 0; i < 20; i++) expect((await register({ redirect_uris: [REDIRECT] })).status).toBe(201);
    expect((await register({ redirect_uris: [REDIRECT] })).status).toBe(429);
  });
});

describe("authorizing an agent", () => {
  it("is asked on the consent page at /oauth/authorize; signed out, the sign-in page is served there and comes back to it", async () => {
    const { pm } = await consented();
    const path = `/oauth/authorize?${await authorizeQuery(await clientId())}`;
    const page = await pm.client.request(path, { headers: { accept: "text/html" } });
    expect([page.status, page.text]).toEqual([200, expect.stringContaining("<title>Giv en agent adgang</title>")]);
    expect(page.headers.get("cache-control")).toBe("no-store");
    const out = await world.anonymous().request(path, { headers: { accept: "text/html" } });
    expect([out.status, out.text]).toEqual([200, expect.stringContaining("<title>Log ind</title>")]);
  });

  it("needs the organization's consent first, given by an administrator", async () => {
    const { pm, admin } = await team();
    const client = await clientId();
    const query = await authorizeQuery(client);
    const info = await pm.client.get(`/api/oauth/authorize?${query}`);
    expect(info.json).toMatchObject({ client: { name: "Test Agent" }, redirectHost: "127.0.0.1", consent: false, administrator: false });
    expect((await decide(pm, query, "allow")).json.error).toBe("consent_required");
    // Only an administrator gives it.
    expect((await pm.client.request("/api/agents/consent", { method: "PUT" })).status).toBe(403);
    expect((await admin.client.request("/api/agents/consent", { method: "PUT" })).json.consent).toMatchObject({ by: "Alpha admin" });
    expect((await pm.client.get(`/api/oauth/authorize?${query}`)).json.consent).toBe(true);
  });

  it("an administrator signed in a while ago signs in again before turning agents on", async () => {
    const { admin } = await team();
    world.advance(6 * 60_000);
    expect((await admin.client.request("/api/agents/consent", { method: "PUT" })).json.error).toBe("reauthentication_required");
  });

  it("refuses on the portal's page what can't be sent back, and sends back the rest", async () => {
    const { pm } = await consented();
    const client = await clientId();
    const unknown = await pm.client.get(`/api/oauth/authorize?${await authorizeQuery("nobody")}`);
    expect(unknown.status).toBe(400);
    expect(unknown.json).toEqual({ error: "invalid_client" });
    const elsewhere = await pm.client.get(`/api/oauth/authorize?${await authorizeQuery(client, { redirect_uri: "https://evil.test/cb" })}`);
    expect(elsewhere.json).toEqual({ error: "invalid_redirect_uri" });
    const cases: [Record<string, string>, string][] = [
      [{ code_challenge_method: "plain" }, "invalid_request"],
      [{ response_type: "token" }, "unsupported_response_type"],
      [{ resource: `${ORIGIN}/other` }, "invalid_target"],
    ];
    for (const [extra, error] of cases) {
      const r = await pm.client.get(`/api/oauth/authorize?${await authorizeQuery(client, extra)}`);
      const back = new URL(r.json.redirect as string);
      expect([back.origin + back.pathname, back.searchParams.get("error"), back.searchParams.get("state")]).toEqual([
        REDIRECT,
        error,
        "s-123",
      ]);
    }
    const denied = await decide(pm, await authorizeQuery(client), "deny");
    expect(new URL(denied.json.redirect as string).searchParams.get("error")).toBe("access_denied");
  });

  it("matches a loopback redirect URI on any port", async () => {
    const { pm } = await consented();
    const client = await clientId();
    const r = await decide(pm, await authorizeQuery(client, { redirect_uri: "http://127.0.0.1:53111/callback" }), "allow");
    expect(new URL(r.json.redirect as string).port).toBe("53111");
  });

  it("asks a person signed in a while ago to sign in again", async () => {
    const { pm } = await consented();
    const client = await clientId();
    world.advance(6 * 60_000);
    const query = await authorizeQuery(client);
    expect((await pm.client.get(`/api/oauth/authorize?${query}`)).json.recent).toBe(false);
    expect((await decide(pm, query, "allow")).json.error).toBe("reauthentication_required");
  });

  it("decides for the organization the page showed: switched in another tab, nothing is decided", async () => {
    const { pm, admin, orgId } = await consented();
    const { orgId: beta } = await world.organization("Beta", "admin@beta.test");
    // The portal puts no existing account in a second organization by invitation (crossorg.ptest.ts): the row is made here.
    await world.env.DB.prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'finance', ?3)")
      .bind(pm.userId, beta, world.time)
      .run();
    const client = await clientId();
    const query = await authorizeQuery(client);
    // The page showed Alpha; then the session moved to Beta.
    expect((await pm.client.get(`/api/oauth/authorize?${query}`)).json.organization.id).toBe(orgId);
    expect((await pm.client.post("/api/session/organization", { organizationId: beta })).status).toBe(200);
    const r = await pm.client.post("/api/oauth/authorize", { query, decision: "allow", organization: orgId });
    expect([r.status, r.json.error]).toEqual([409, "organization_changed"]);
    expect((await admin.client.get("/api/agents")).json.agents).toEqual([]);
  });

  it("is a write of the portal's own pages: refused from another site", async () => {
    const { pm } = await consented();
    const client = await clientId();
    const r = await pm.client.request("/api/oauth/authorize", {
      json: { query: await authorizeQuery(client), decision: "allow", organization: "x" },
      headers: { origin: "https://evil.test", "sec-fetch-site": "cross-site" },
    });
    expect(r.status).toBe(403);
  });
});

describe("the token endpoint", () => {
  it("gives tokens for a code and its verifier, once", async () => {
    const { pm } = await consented();
    const client = await clientId();
    const code = await allow(pm, client);
    const wrong = await form("/oauth/token", {
      grant_type: "authorization_code",
      code,
      code_verifier: `${VERIFIER}x`,
      client_id: client,
    });
    expect(wrong.json.error).toBe("invalid_grant");
    // The wrong verifier used the code up: it is single-use whatever the outcome.
    const again = await form("/oauth/token", { grant_type: "authorization_code", code, code_verifier: VERIFIER, client_id: client });
    expect(again.json.error).toBe("invalid_grant");

    const fresh = await allow(pm, client);
    const ok = await form("/oauth/token", { grant_type: "authorization_code", code: fresh, code_verifier: VERIFIER, client_id: client });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "mcp" });
    expect(ok.headers.get("cache-control")).toBe("no-store");
    const replay = await form("/oauth/token", {
      grant_type: "authorization_code",
      code: fresh,
      code_verifier: VERIFIER,
      client_id: client,
    });
    expect(replay.json.error).toBe("invalid_grant");
  });

  it("refuses a code for another client, past its minute, or a form it can't read", async () => {
    const { pm } = await consented();
    const client = await clientId();
    const other = await clientId("https://other.test/cb", "Other");
    const code = await allow(pm, client);
    expect(
      (await form("/oauth/token", { grant_type: "authorization_code", code, code_verifier: VERIFIER, client_id: other })).json.error,
    ).toBe("invalid_grant");
    // What a request says its client is never reaches the log: only an ID the portal gave.
    const said = "pia.projekt@alpha.test";
    const another = await allow(pm, client);
    await form("/oauth/token", { grant_type: "authorization_code", code: another, code_verifier: VERIFIER, client_id: said });
    expect(world.logs.join("\n")).not.toContain(said);
    const late = await allow(pm, client);
    world.advance(61_000);
    expect(
      (await form("/oauth/token", { grant_type: "authorization_code", code: late, code_verifier: VERIFIER, client_id: client })).json.error,
    ).toBe("invalid_grant");
    const asJson = await agent("/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ grant_type: "authorization_code" }),
    });
    expect(asJson.json.error).toBe("invalid_request");
    expect((await form("/oauth/token", { grant_type: "password" })).json.error).toBe("unsupported_grant_type");
  });

  it("rotates the refresh token; one used twice ends the grant for both holders", async () => {
    const { pm } = await consented();
    const client = await clientId();
    const first = await tokensFor(pm, client);
    const second = await form("/oauth/token", { grant_type: "refresh_token", refresh_token: first.refresh, client_id: client });
    expect(second.status).toBe(200);
    expect(second.json.refresh_token).not.toBe(first.refresh);
    expect((await initialize(second.json.access_token as string)).status).toBe(200);

    const reused = await form("/oauth/token", { grant_type: "refresh_token", refresh_token: first.refresh, client_id: client });
    expect(reused.json.error).toBe("invalid_grant");
    expect((await initialize(second.json.access_token as string)).status).toBe(401);
    expect(
      (await form("/oauth/token", { grant_type: "refresh_token", refresh_token: second.json.refresh_token, client_id: client })).json.error,
    ).toBe("invalid_grant");
  });
});

describe("/mcp", () => {
  it("answers initialize, ping, tools/list and notifications, and nothing it doesn't know", async () => {
    const { pm } = await consented();
    const { access } = await tokensFor(pm, await clientId());
    const init = await initialize(access);
    expect(init.json).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: { protocolVersion: "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "omnie-project" } },
    });
    const newer = await rpc(access, { jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2099-01-01" } });
    expect(newer.json.result.protocolVersion).toBe("2025-11-25");
    // 2025-03-26 asks a server to take batches, which this one doesn't: offered the newest instead.
    const older = await rpc(access, { jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2025-03-26" } });
    expect(older.json.result.protocolVersion).toBe("2025-11-25");
    expect((await rpc(access, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect((await rpc(access, { jsonrpc: "2.0", id: "p", method: "ping" })).json).toEqual({ jsonrpc: "2.0", id: "p", result: {} });
    const tools = (await rpc(access, { jsonrpc: "2.0", id: 3, method: "tools/list" })).json.result.tools;
    expect(tools.map((t: { name: string }) => t.name)).toEqual(["list_projects", "get_project", "in_and_out", "hours"]);
    for (const tool of tools) expect(tool).toMatchObject({ title: expect.any(String), inputSchema: { type: "object" } });
    expect((await rpc(access, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "x" } })).json.error.code).toBe(-32602);
    expect((await rpc(access, { jsonrpc: "2.0", id: 5, method: "resources/list" })).json.error.code).toBe(-32601);
    expect((await rpc(access, [{ jsonrpc: "2.0", id: 6, method: "ping" }])).status).toBe(400);
    expect((await rpc(access, { jsonrpc: "2.0", id: 7, method: "ping" }, { "mcp-protocol-version": "1999-01-01" })).status).toBe(400);
  });

  it("refuses another site's page, and takes POST only", async () => {
    const { pm } = await consented();
    const { access } = await tokensFor(pm, await clientId());
    expect((await rpc(access, { jsonrpc: "2.0", id: 1, method: "ping" }, { origin: "https://evil.test" })).status).toBe(403);
    expect((await agent("/mcp", { headers: { authorization: `Bearer ${access}` } })).status).toBe(405);
  });

  it("an access token lasts an hour", async () => {
    const { pm } = await consented();
    const { access } = await tokensFor(pm, await clientId());
    world.advance(60 * 60_000);
    const expired = await initialize(access);
    expect(expired.status).toBe(401);
    expect(expired.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("answers the tools as the person reads, with the store's figures, leaves the store as it was, and logs which tool, never its arguments", async () => {
    const { pm, orgId } = await consented();
    const { access } = await tokensFor(pm, await clientId());
    // A stade on project 017, kept in the organization's store.
    const store = world.stores.jurisdiction("eu").get({ name: orgId });
    const stade = {
      format: 1,
      currency: "DKK",
      parts: [{ id: "a", name: "Opgang A", value: "200000" }],
      months: [{ month: "2026-12", percents: { a: "25" }, note: "" }],
      note: "",
    };
    const at = new Date(world.time).toISOString();
    const made = await store.create({
      kind: "stade",
      project: "017",
      title: "Testvej 1",
      body: stade,
      note: null,
      actor: { id: pm.userId, name: "Pia Projekt" },
      at,
    });
    expect(made.ok).toBe(true);
    const kept = async () => JSON.stringify([await store.audit(1000), await store.newest("stade"), await store.newest("timesheet")]);
    const before = await kept();
    const call = (id: number, name: string, args: Record<string, unknown>) =>
      rpc(access, { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
    const listed = (await call(1, "list_projects", {})).json.result;
    expect(listed.isError).toBeUndefined();
    expect(listed.structuredContent.projects.map((p: { number: string }) => p.number)).toEqual(["017"]);
    expect(listed.structuredContent.projects[0].stade).toEqual({
      month: "2026-12",
      earned: { state: "known", amount: "50000", currency: "DKK", source: "stade" },
      percent: { state: "known", amount: "25", source: "stade" },
    });
    expect(JSON.parse(listed.content[0].text)).toEqual(listed.structuredContent);
    expect((await call(2, "get_project", { number: "017" })).json.result.structuredContent.number).toBe("017");
    const none = (await call(3, "get_project", { number: "SECRET-999" })).json.result;
    expect(none.isError).toBe(true);
    expect((await call(4, "get_project", {})).json.result.isError).toBe(true);
    const io = (await call(5, "in_and_out", {})).json.result;
    expect([io.isError, io.structuredContent.byCurrency, io.structuredContent.withheld]).toEqual([undefined, [], []]);
    const hours = (await call(6, "hours", {})).json.result;
    expect([hours.isError, hours.structuredContent.weeks]).toEqual([undefined, []]);
    // Every tool through the Worker, and the store is as it was: the same records, versions and audit trail (§4).
    expect(await kept()).toBe(before);
    const lines = world.logs.join("\n");
    expect(lines).toContain('"tool":"list_projects"');
    expect(lines).toContain('"tool":"get_project"');
    expect(lines).not.toContain("SECRET-999");
    expect(lines).not.toContain("50000");
  });

  it("says a store that fails to answer as the tool's error, and logs it with whose call it was", async () => {
    const { pm, orgId } = await consented();
    const client = await clientId();
    const { access } = await tokensFor(pm, client);
    world.stores.jurisdiction("eu").get({ name: orgId });
    const kept = world.stores.stores.get(orgId) as unknown as Record<"newest" | "projects", () => Promise<never>>;
    kept.newest = kept.projects = async () => {
      throw new Error("store unreachable SECRET-STACK");
    };
    const answer = await rpc(access, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_projects", arguments: {} } });
    expect(answer.status).toBe(200);
    expect(answer.json.result).toEqual({
      content: [{ type: "text", text: "The organization's records can't be read just now. Try again shortly." }],
      isError: true,
    });
    const line = world.logs.find((l) => l.includes('"result":"failed"')) ?? "";
    expect(line).toContain('"tool":"list_projects"');
    expect(line).toContain(`"client":"${client}"`);
    expect(world.logs.join("\n")).not.toContain("SECRET-STACK");
  });

  it("logs who called what, never a token, a code or the answer", async () => {
    const { pm } = await consented();
    const client = await clientId();
    const { access, refresh } = await tokensFor(pm, client);
    await initialize(access);
    const lines = world.logs.join("\n");
    expect(lines).toContain('"event":"mcp"');
    expect(lines).toContain(`"client":"${client}"`);
    expect(lines).not.toContain(access);
    expect(lines).not.toContain(refresh);
    expect(lines).not.toContain("omnie-project");
  });
});

describe("Indstillinger › Agenter", () => {
  it("lists the consent and the agents as the web page reads them: names, whose, and ISO times", async () => {
    const { pm, admin } = await consented();
    const allowedAt = new Date(world.time).toISOString();
    const { access } = await tokensFor(pm, await clientId());
    const asAdmin = (await admin.client.get("/api/agents")).json;
    expect(asAdmin).toEqual({
      consent: { at: allowedAt, by: "Alpha admin" },
      administrator: true,
      agents: [
        {
          id: expect.stringMatching(/^[0-9a-f-]{36}$/),
          name: "Test Agent",
          person: { id: pm.userId, name: "Pia Projekt" },
          mine: false,
          createdAt: allowedAt,
          lastUsedAt: allowedAt,
        },
      ],
    });
    // A call a while later is the agent's last use; the person sees their own agent, and isn't told they administer it.
    world.advance(10 * 60_000);
    expect((await initialize(access)).status).toBe(200);
    const asPm = (await pm.client.get("/api/agents")).json;
    expect(asPm.administrator).toBe(false);
    expect(asPm.agents).toEqual([
      expect.objectContaining({ mine: true, createdAt: allowedAt, lastUsedAt: new Date(world.time).toISOString() }),
    ]);
  });
});

describe("a grant ends at the next call", () => {
  it("when the person removes the agent", async () => {
    const { pm } = await consented();
    const { access } = await tokensFor(pm, await clientId());
    const listed = await pm.client.get("/api/agents");
    expect(listed.json.agents).toEqual([expect.objectContaining({ name: "Test Agent", mine: true, person: expect.anything() })]);
    expect((await pm.client.delete(`/api/agents/${listed.json.agents[0].id}`)).json.agents).toEqual([]);
    expect((await initialize(access)).status).toBe(401);
  });

  it("when an administrator removes it; another member can't, and doesn't see it", async () => {
    const { pm, admin, orgId } = await consented();
    const other = await world.join(admin, orgId, "fin@alpha.test", "finance", "Finn");
    const { access } = await tokensFor(pm, await clientId());
    const id = (await admin.client.get("/api/agents")).json.agents[0].id as string;
    expect((await other.client.get("/api/agents")).json.agents).toEqual([]);
    expect((await other.client.delete(`/api/agents/${id}`)).status).toBe(404);
    expect((await initialize(access)).status).toBe(200);
    expect((await admin.client.delete(`/api/agents/${id}`)).status).toBe(200);
    expect((await initialize(access)).status).toBe(401);
  });

  it("when the organization withdraws its consent, for every agent in it, and a refresh is refused too", async () => {
    const { pm, admin } = await consented();
    const one = await tokensFor(pm, await clientId());
    const two = await tokensFor(admin, await clientId(REDIRECT, "Second"));
    expect((await admin.client.delete("/api/agents/consent")).json).toMatchObject({ consent: null, agents: [] });
    expect((await initialize(one.access)).status).toBe(401);
    expect((await initialize(two.access)).status).toBe(401);
    expect((await form("/oauth/token", { grant_type: "refresh_token", refresh_token: one.refresh, client_id: "x" })).json.error).toBe(
      "invalid_grant",
    );
  });

  it("when the person is suspended, and works again only by a new grant once they are back", async () => {
    const { pm, admin, orgId } = await consented();
    const client = await clientId();
    const { access, refresh } = await tokensFor(pm, client);
    expect((await admin.client.post(`/api/organizations/${orgId}/members/${pm.userId}/suspend`)).status).toBe(200);
    expect((await initialize(access)).status).toBe(401);
    expect(await grantsOf(pm.userId)).toEqual([{ ended_why: "membership" }]);
    // Back again, the old tokens stay dead: the person allows the agent again themselves.
    expect((await admin.client.post(`/api/organizations/${orgId}/members/${pm.userId}/unsuspend`)).status).toBe(200);
    expect((await initialize(access)).status).toBe(401);
    expect((await form("/oauth/token", { grant_type: "refresh_token", refresh_token: refresh, client_id: client })).json.error).toBe(
      "invalid_grant",
    );
    await pm.signIn();
    expect((await initialize((await tokensFor(pm, client)).access)).status).toBe(200);
  });

  it("when the person is removed from the organization", async () => {
    const { pm, admin, orgId } = await consented();
    const { access } = await tokensFor(pm, await clientId());
    expect((await admin.client.delete(`/api/organizations/${orgId}/members/${pm.userId}`)).status).toBe(200);
    expect((await initialize(access)).status).toBe(401);
    expect(await grantsOf(pm.userId)).toEqual([{ ended_why: "membership" }]);
  });

  it("when the person's account is recovered: whoever had it may have allowed the agent", async () => {
    const { pm, admin, orgId } = await consented();
    const { access } = await tokensFor(pm, await clientId());
    const started = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "pm@alpha.test" });
    expect(started.status).toBe(201);
    expect((await world.person("pm@alpha.test", "Pia Projekt").accept(tokenOf(started.json.link))).status).toBe(200);
    expect((await initialize(access)).status).toBe(401);
    expect(await grantsOf(pm.userId)).toEqual([{ ended_why: "recovery" }]);
  });

  it("when the person signs out everywhere, in every organization", async () => {
    const { pm } = await consented();
    const { access } = await tokensFor(pm, await clientId());
    expect((await pm.client.post("/api/session/signout-everywhere")).status).toBe(200);
    expect((await initialize(access)).status).toBe(401);
    expect(await grantsOf(pm.userId)).toEqual([{ ended_why: "signed-out" }]);
  });

  it("a guard that keeps the last administrators keeps their agents too", async () => {
    const { admin, orgId } = await consented();
    const { access } = await tokensFor(admin, await clientId());
    // Suspending one of only two administrators is refused (the guard), and the agent with it isn't ended.
    expect((await admin.client.post(`/api/organizations/${orgId}/members/${admin.userId}/suspend`)).status).toBe(409);
    expect((await initialize(access)).status).toBe(200);
  });

  it("reaches only the organization it was given in: another organization's administrator can't see or end it", async () => {
    const { pm } = await consented();
    const { admin: beta } = await world.organization("Beta", "admin@beta.test");
    await tokensFor(pm, await clientId());
    const id = (await pm.client.get("/api/agents")).json.agents[0].id as string;
    expect((await beta.client.get("/api/agents")).json.agents).toEqual([]);
    expect((await beta.client.delete(`/api/agents/${id}`)).status).toBe(404);
  });
});
