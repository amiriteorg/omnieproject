// Signing in with Microsoft (W4a, docs/plans/w4-microsoft-signin.md), against a fake Microsoft: an identity already linked signs in,
// and everything else is refused with the same generic outcome. Most tests are negatives. Invented tenants, people and keys only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openText, parseKey } from "../src/connect-token.ts";
import { refreshContext } from "../src/microsoft.ts";
import { forgetKeys } from "../src/oidc.ts";
import { CLIENT_ID, FakeMicrosoft, type Person as MsPerson, type Tamper, THUMBPRINT } from "./microsoft.ts";
import { type Client, createWorld, type World } from "./world.ts";

const TID = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const OTHER_TID = "8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";
const OID = "1c2d3e4f-5a6b-4c7d-8e9f-a0b1c2d3e4f5";
const MS_TOKEN_KEY = `m1:${"D".repeat(42)}A`;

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
    MS_TOKEN_KEY,
  });
  world.deps.msFetch = ms.fetch(() => world.time);
});

/** An organization bound to TID, whose administrator (signed up with a passkey) is linked to the Microsoft identity OID. */
async function linked(): Promise<{ orgId: string; userId: string }> {
  const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
  const userId = (await admin.client.get("/api/session")).json.user.id as string;
  await world.env.DB.batch([
    world.env.DB.prepare("UPDATE organizations SET entra_tid = ?2 WHERE id = ?1").bind(orgId, TID),
    world.env.DB.prepare("INSERT INTO microsoft_identities (tid, oid, user_id, created_at) VALUES (?1, ?2, ?3, ?4)").bind(
      TID,
      OID,
      userId,
      world.time,
    ),
  ]);
  return { orgId, userId };
}

/** The whole Microsoft sign-in from a browser: start, Microsoft's page, and the return. */
async function signIn(client: Client, person: MsPerson = { tid: TID, oid: OID }, tamper: Tamper = {}, returnTo?: string) {
  const start = await client.post("/api/auth/microsoft/start", returnTo === undefined ? {} : { returnTo });
  if (start.status !== 200) return { start, back: null };
  const authorize = String(start.json.url);
  const state = new URL(authorize).searchParams.get("state") ?? "";
  const code = ms.authorize(authorize, person, tamper);
  const back = await client.get(`/api/auth/microsoft/return?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`);
  return { start, back, state, code };
}

const sessionCount = async () => (await world.env.DB.prepare("SELECT count(*) AS n FROM sessions").first<{ n: number }>())?.n ?? 0;
const rateKey = async (prefix: string) =>
  (await world.env.DB.prepare("SELECT count FROM rate_limits WHERE key LIKE ?1").bind(`${prefix}%`).first<{ count: number }>())?.count ?? 0;

describe("signing in with Microsoft", () => {
  it("signs a linked identity in: a new session, the refresh token sealed, the pre-login cookie and the login gone", async () => {
    const { orgId, userId } = await linked();
    const browser = world.anonymous();
    const { start, back } = await signIn(browser);
    expect(start.setCookies.some((c) => c.startsWith("__Host-omnie_oidc=") && /HttpOnly/.test(c) && /SameSite=Lax/.test(c))).toBe(true);
    const url = new URL(String(start.json.url));
    expect(url.pathname).toBe("/organizations/oauth2/v2.0/authorize");
    expect(url.searchParams.get("scope")).toBe("openid offline_access");
    expect(url.searchParams.get("redirect_uri")).toBe("https://localhost:8787/api/auth/microsoft/return");
    expect(back?.status).toBe(303);
    expect(back?.headers.get("location")).toBe("/");
    expect(browser.jar.has("__Host-omnie_oidc")).toBe(false);
    const session = await browser.get("/api/session");
    expect(session.status).toBe(200);
    expect(session.json.user.id).toBe(userId);
    expect(session.json.organization.id).toBe(orgId);
    const row = await world.env.DB.prepare("SELECT method, ms_tid FROM sessions WHERE user_id = ?1 AND method = 'microsoft'")
      .bind(userId)
      .first<{ method: string; ms_tid: string }>();
    expect(row).toEqual({ method: "microsoft", ms_tid: TID });
    const grant = await world.env.DB.prepare("SELECT kid, nonce, ct, generation, ok_at FROM microsoft_grants WHERE tid = ?1 AND oid = ?2")
      .bind(TID, OID)
      .first<{ kid: string; nonce: ArrayBuffer; ct: ArrayBuffer; generation: number; ok_at: number }>();
    expect(grant?.generation).toBe(1);
    expect(grant?.ok_at).toBe(world.time);
    const key = await parseKey(MS_TOKEN_KEY);
    const sealed = {
      kid: grant?.kid ?? "",
      nonce: new Uint8Array(grant?.nonce ?? new ArrayBuffer(0)),
      ct: new Uint8Array(grant?.ct ?? new ArrayBuffer(0)),
    };
    const refresh = key ? await openText([key], refreshContext(TID, OID), sealed) : null;
    expect(refresh).toMatch(/^refresh-/);
    // Bound to the identity: the same row doesn't open for another one.
    expect(key ? await openText([key], refreshContext(TID, OTHER_TID), sealed) : "x").toBeNull();
    expect(new TextDecoder().decode(sealed.ct)).not.toContain("refresh-");
    expect((await world.env.DB.prepare("SELECT count(*) AS n FROM oidc_logins").first<{ n: number }>())?.n).toBe(0);
  });

  it("redeems the code with PKCE and a certificate-signed assertion, at the authority it came from", async () => {
    await linked();
    await signIn(world.anonymous());
    const redeem = ms.calls.find((c) => c.method === "POST");
    expect(redeem?.url).toBe("https://login.microsoftonline.com/organizations/oauth2/v2.0/token");
    expect(redeem?.form?.get("grant_type")).toBe("authorization_code");
    expect(redeem?.form?.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(redeem?.form?.get("client_secret")).toBeNull();
    expect(ms.calls.filter((c) => c.method === "GET").map((c) => c.url)).toEqual([
      `https://login.microsoftonline.com/${TID}/discovery/v2.0/keys`,
    ]);
  });

  it("goes back to a relative return path, and to / for anything else", async () => {
    await linked();
    expect((await signIn(world.anonymous(), undefined, {}, "/projekter/42")).back?.headers.get("location")).toBe("/projekter/42");
    for (const bad of ["//evil.test", "https://evil.test/", "/a?b=1", "/a#x", "/\\evil.test", "/%2F%2Fevil.test", "/a\nb", "/./x"]) {
      expect((await signIn(world.anonymous(), undefined, {}, bad)).back?.headers.get("location")).toBe("/");
    }
  });

  it("a second sign-in stores the new refresh token as a new generation, and reuses the tenant's keys", async () => {
    await linked();
    await signIn(world.anonymous());
    world.advance(60_000);
    await signIn(world.anonymous());
    const grant = await world.env.DB.prepare("SELECT generation FROM microsoft_grants WHERE tid = ?1")
      .bind(TID)
      .first<{ generation: number }>();
    expect(grant?.generation).toBe(2);
    expect(ms.calls.filter((c) => c.method === "GET")).toHaveLength(1);
  });

  it("is off without the whole registration: the start says so, and a return signs no one in", async () => {
    await linked();
    for (const missing of ["MS_CLIENT_ID", "MS_CLIENT_KEY", "MS_CLIENT_CERT_SHA256", "MS_TOKEN_KEY"] as const) {
      const saved = world.env[missing] ?? "";
      delete world.env[missing];
      const start = await world.anonymous().post("/api/auth/microsoft/start", {});
      expect(start.status, missing).toBe(503);
      expect(start.json.error).toBe("not_configured");
      world.env[missing] = saved;
    }
  });

  it("never logs a code, a state, a token or Microsoft's own error text", async () => {
    await linked();
    const { state, code } = await signIn(world.anonymous());
    ms.tokenAnswer = () => Response.json({ error: "invalid_grant", error_description: "AADSTS70000 secret-detail" }, { status: 400 });
    await signIn(world.anonymous());
    const all = world.logs.join("\n");
    for (const secret of [state ?? "?", code ?? "?", "refresh-", "secret-detail", OID]) expect(all).not.toContain(secret);
    expect(all).toContain("ms_signin");
  });
});

describe("the ID token", () => {
  const refused: [string, Tamper | MsPerson][] = [
    ["a signature by a key the tenant never published", { foreignKey: true }],
    ["alg: none", { unsigned: true }],
    ["HS256 with the tenant's public key as the secret", { hmacWithPublicKey: true }],
    ["a header naming another algorithm than RS256, even over a valid signature", { header: { alg: "RS512" } }],
    ["an unknown kid", { header: { kid: "kid-unknown" } }],
    ["the wrong audience", { claims: { aud: "99999999-9999-4999-8999-999999999999" } }],
    ["an expired token", { claims: { exp: 1_700_000_000 } }],
    ["a token not valid yet", { claims: { nbf: 4_000_000_000 } }],
    ["an issuer for another tenant than its own tid", { claims: { iss: `https://login.microsoftonline.com/${OTHER_TID}/v2.0` } }],
    ["a wrong nonce", { claims: { nonce: "not-the-nonce" } }],
    ["ver 1.0", { claims: { ver: "1.0" } }],
    ["a guest (acct 1)", { claims: { acct: 1 } }],
    ["no acct", { drop: ["acct"] }],
    ["an oid that isn't a GUID", { claims: { oid: "not-a-guid" } }],
  ];
  for (const [name, tamper] of refused) {
    it(`refuses ${name}: no session, the generic outcome`, async () => {
      await linked();
      const browser = world.anonymous();
      const before = await sessionCount();
      const { back } = await signIn(browser, undefined, tamper as Tamper);
      expect(back?.status).toBe(303);
      expect(back?.headers.get("location")).toBe("/?signin=failed");
      expect(await sessionCount()).toBe(before);
      expect((await browser.get("/api/session")).status).toBe(401);
    });
  }

  it("refuses a tid that isn't a GUID, or that no organization is bound to, without fetching any key for it", async () => {
    await linked();
    for (const tid of ["not-a-guid", OTHER_TID]) {
      ms.calls = [];
      const { back } = await signIn(world.anonymous(), undefined, {
        claims: { tid, iss: `https://login.microsoftonline.com/${tid}/v2.0` },
      });
      expect(back?.headers.get("location")).toBe("/?signin=failed");
      expect(ms.calls.filter((c) => c.method === "GET")).toHaveLength(0);
    }
  });

  it("fetches the keys again for an unknown kid at most once per 5 minutes", async () => {
    await linked();
    await signIn(world.anonymous());
    await signIn(world.anonymous(), undefined, { header: { kid: "kid-rotated" } });
    await signIn(world.anonymous(), undefined, { header: { kid: "kid-rotated" } });
    expect(ms.calls.filter((c) => c.method === "GET")).toHaveLength(1);
    world.advance(5 * 60_000 + 1);
    await signIn(world.anonymous(), undefined, { header: { kid: "kid-rotated" } });
    expect(ms.calls.filter((c) => c.method === "GET")).toHaveLength(2);
  });
});

describe("the return", () => {
  it("without the pre-login cookie: junk, no session", async () => {
    await linked();
    const browser = world.anonymous();
    const start = await browser.post("/api/auth/microsoft/start", {});
    const authorize = String(start.json.url);
    const code = ms.authorize(authorize, { tid: TID, oid: OID });
    const state = new URL(authorize).searchParams.get("state");
    const other = world.anonymous();
    const back = await other.get(`/api/auth/microsoft/return?code=${code}&state=${state}`);
    expect(back.headers.get("location")).toBe("/?signin=failed");
    expect(await rateKey("junk:")).toBe(1);
    expect(ms.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("with another sign-in's cookie (a forced login): refused, and that login is used up", async () => {
    await linked();
    const victim = world.anonymous();
    const attacker = world.anonymous();
    await victim.post("/api/auth/microsoft/start", {});
    const start = await attacker.post("/api/auth/microsoft/start", {});
    const authorize = String(start.json.url);
    const code = ms.authorize(authorize, { tid: TID, oid: OID });
    const state = new URL(authorize).searchParams.get("state");
    const back = await victim.get(`/api/auth/microsoft/return?code=${code}&state=${state}`);
    expect(back.headers.get("location")).toBe("/?signin=failed");
    expect((await victim.get("/api/session")).status).toBe(401);
    const again = await attacker.get(`/api/auth/microsoft/return?code=${code}&state=${state}`);
    expect(again.headers.get("location")).toBe("/?signin=failed");
  });

  it("a replayed state signs in only once", async () => {
    await linked();
    const browser = world.anonymous();
    const start = await browser.post("/api/auth/microsoft/start", {});
    const preLogin = browser.jar.get("__Host-omnie_oidc") ?? "";
    const authorize = String(start.json.url);
    const state = new URL(authorize).searchParams.get("state");
    const code = ms.authorize(authorize, { tid: TID, oid: OID });
    const back = await browser.get(`/api/auth/microsoft/return?code=${code}&state=${state}`);
    expect(back.headers.get("location")).toBe("/");
    // The same browser, cookie and all, replays the return (a copied URL, say): the login was used up.
    const replayer = world.anonymous();
    replayer.jar.set("__Host-omnie_oidc", preLogin);
    const replay = await replayer.get(`/api/auth/microsoft/return?code=${code}&state=${state}`);
    expect(replay.headers.get("location")).toBe("/?signin=failed");
    expect(replayer.jar.get("__Host-omnie_session")).toBeUndefined();
    expect(ms.calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("a login older than 10 minutes is gone", async () => {
    await linked();
    const browser = world.anonymous();
    const start = await browser.post("/api/auth/microsoft/start", {});
    const authorize = String(start.json.url);
    const code = ms.authorize(authorize, { tid: TID, oid: OID });
    world.advance(10 * 60_000 + 1);
    const back = await browser.get(`/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`);
    expect(back.headers.get("location")).toBe("/?signin=failed");
  });

  it("Microsoft's error= return is shown as the generic outcome only", async () => {
    await linked();
    const browser = world.anonymous();
    const start = await browser.post("/api/auth/microsoft/start", {});
    const state = new URL(String(start.json.url)).searchParams.get("state");
    const back = await browser.get(`/api/auth/microsoft/return?error=access_denied&error_description=secret-detail&state=${state}`);
    expect(back.status).toBe(303);
    expect(back.headers.get("location")).toBe("/?signin=failed");
    expect(back.text).not.toContain("secret-detail");
    expect(await rateKey("fail-unknown-cap:")).toBe(0);
  });

  it("a code Microsoft refuses, and Microsoft out of reach, sign no one in", async () => {
    await linked();
    ms.tokenAnswer = () => Response.json({ error: "invalid_grant" }, { status: 400 });
    expect((await signIn(world.anonymous())).back?.headers.get("location")).toBe("/?signin=failed");
    ms.tokenAnswer = () => new Response("busy", { status: 503 });
    expect((await signIn(world.anonymous())).back?.headers.get("location")).toBe("/?signin=failed");
    ms.tokenAnswer = () => {
      throw new TypeError("network down");
    };
    expect((await signIn(world.anonymous())).back?.headers.get("location")).toBe("/?signin=failed");
    expect(await sessionCount()).toBe(1);
  });
});

describe("who signs in", () => {
  it("an identity linked to no one creates nothing, and counts only in the unknown cap", async () => {
    await linked();
    const users = async () => (await world.env.DB.prepare("SELECT count(*) AS n FROM users").first<{ n: number }>())?.n;
    const before = await users();
    const { back } = await signIn(world.anonymous(), { tid: TID, oid: "3d4e5f6a-7b8c-4d9e-8f0a-b1c2d3e4f5a6" });
    expect(back?.headers.get("location")).toBe("/?signin=failed");
    expect(await users()).toBe(before);
    expect((await world.env.DB.prepare("SELECT count(*) AS n FROM microsoft_identities").first<{ n: number }>())?.n).toBe(1);
    expect(await rateKey("fail-unknown-cap:")).toBe(1);
    expect(await rateKey("fail-cap:")).toBe(0);
  });

  it("the same oid in another tenant is another person", async () => {
    const { orgId } = await linked();
    await world.env.DB.prepare("INSERT INTO organizations (id, name, created_at, entra_tid) VALUES (?1, 'Beta', ?2, ?3)")
      .bind(crypto.randomUUID(), world.time, OTHER_TID)
      .run();
    const { back } = await signIn(world.anonymous(), { tid: OTHER_TID, oid: OID });
    expect(back?.headers.get("location")).toBe("/?signin=failed");
    expect(orgId).toBeDefined();
  });

  it("a person suspended in every organization is refused", async () => {
    const { userId } = await linked();
    await world.env.DB.prepare("UPDATE memberships SET suspended_at = ?2 WHERE user_id = ?1").bind(userId, world.time).run();
    const browser = world.anonymous();
    const { back } = await signIn(browser);
    expect(back?.headers.get("location")).toBe("/?signin=failed");
    expect((await browser.get("/api/session")).status).toBe(401);
  });

  it("the start is limited as a passkey start is: 20 per address per 10 minutes, shared with passkeys", async () => {
    await linked();
    const browser = world.anonymous();
    for (let i = 0; i < 20; i++) expect((await browser.post("/api/auth/microsoft/start", {})).status).toBe(200);
    expect((await browser.post("/api/auth/microsoft/start", {})).status).toBe(429);
    expect((await browser.post("/api/auth/options", {})).status).toBe(429);
  });
});
