import type { Deps, Env } from "./env.ts";
import { fromBase64Url, sha256Hex, toBase64Url, utf8 } from "./util.ts";

// Microsoft (Entra ID) OpenID Connect for the portal (W4, docs/plans/w4-microsoft-signin.md): the authorization code flow with
// PKCE, a certificate-signed client assertion (private_key_jwt), and the ID token checked against Microsoft's published keys.
// Nothing here logs or answers a code, a state, a nonce, a verifier or a token.

export const LOGIN_ORIGIN = "https://login.microsoftonline.com";
export const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The authority for a sign-in where the organization isn't known yet: work and school accounts only. */
export const ORGANIZATIONS = "organizations";
const SCOPE = "openid offline_access";
/** Clock skew allowed on `exp`, `nbf` and `iat`. */
const SKEW_S = 300;
/** How long Microsoft's keys are kept, and how soon an unknown `kid` may fetch them again. */
const KEYS_TTL_MS = 24 * 60 * 60 * 1000;
const KEYS_REFETCH_MS = 5 * 60 * 1000;
const KEYS_CACHE_MAX = 1000;
const TIMEOUT_MS = 10_000;

export interface MicrosoftConfig {
  readonly clientId: string;
  readonly signingKey: CryptoKey;
  /** The certificate's SHA-256 thumbprint, base64url: the assertion's `x5t#S256` header. */
  readonly thumbprint: string;
  readonly redirectUri: string;
}

const keyCache = new Map<string, Promise<CryptoKey | null>>();

/** The private key of the registration's certificate, from its secret: PKCS#8, as PEM or as base64url DER. */
function importSigningKey(text: string): Promise<CryptoKey | null> {
  const cached = keyCache.get(text);
  if (cached) return cached;
  const body = text
    .replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  const made = (async () => {
    try {
      return await crypto.subtle.importKey("pkcs8", fromBase64Url(body), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    } catch {
      return null;
    }
  })();
  keyCache.set(text, made);
  return made;
}

/** The registration as the Worker is given it, or null where any part is missing: Microsoft sign-in is then off. */
export async function microsoftConfig(env: Env): Promise<MicrosoftConfig | null> {
  const clientId = env.MS_CLIENT_ID;
  const thumbprint = env.MS_CLIENT_CERT_SHA256;
  if (!clientId || !GUID.test(clientId) || !thumbprint || !/^[A-Za-z0-9_-]{43}$/.test(thumbprint) || !env.MS_CLIENT_KEY) return null;
  const signingKey = await importSigningKey(env.MS_CLIENT_KEY);
  if (!signingKey) return null;
  return { clientId, signingKey, thumbprint, redirectUri: `${env.PORTAL_ORIGIN}/api/auth/microsoft/return` };
}

/** A PKCE verifier and its S256 challenge. */
export async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(verifier))));
  return { verifier, challenge };
}

export function authorizeUrl(
  config: MicrosoftConfig,
  tenant: string,
  values: { state: string; nonce: string; challenge: string; reauth?: boolean },
): string {
  const url = new URL(`${LOGIN_ORIGIN}/${tenant}/oauth2/v2.0/authorize`);
  const q = url.searchParams;
  q.set("client_id", config.clientId);
  q.set("response_type", "code");
  q.set("redirect_uri", config.redirectUri);
  q.set("response_mode", "query");
  q.set("scope", SCOPE);
  q.set("state", values.state);
  q.set("nonce", values.nonce);
  q.set("code_challenge", values.challenge);
  q.set("code_challenge_method", "S256");
  if (values.reauth) {
    q.set("prompt", "login");
    q.set("max_age", "300");
  }
  return url.toString();
}

const tokenEndpoint = (tenant: string) => `${LOGIN_ORIGIN}/${tenant}/oauth2/v2.0/token`;

/** The client assertion for one request to `endpoint`: RS256, `x5t#S256`, a single-use `jti`, 5 minutes. */
async function clientAssertion(config: MicrosoftConfig, endpoint: string, now: number): Promise<string> {
  const seconds = Math.floor(now / 1000);
  const header = { alg: "RS256", typ: "JWT", "x5t#S256": config.thumbprint };
  const payload = { aud: endpoint, iss: config.clientId, sub: config.clientId, jti: crypto.randomUUID(), nbf: seconds, exp: seconds + 300 };
  const input = `${toBase64Url(utf8(JSON.stringify(header)))}.${toBase64Url(utf8(JSON.stringify(payload)))}`;
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", config.signingKey, utf8(input)));
  return `${input}.${toBase64Url(signature)}`;
}

/** A request to Microsoft: the fake Microsoft in tests (deps.msFetch), else the runtime's fetch, bounded in time, never redirected. */
async function call(deps: Deps, url: string, init: RequestInit): Promise<Response> {
  const fetcher = deps.msFetch ?? fetch;
  return fetcher(url, { ...init, redirect: "error", signal: AbortSignal.timeout(deps.msTimeoutMs ?? TIMEOUT_MS) });
}

export type Redeemed =
  | { readonly kind: "ok"; readonly idToken: string; readonly refreshToken: string }
  /** Microsoft refused it (an `invalid_grant`, say): the code or token proves nothing. */
  | { readonly kind: "refused"; readonly error: string }
  /** Microsoft couldn't be reached, timed out or answered 5xx. */
  | { readonly kind: "unavailable" };

/** What Microsoft's token endpoint answered: the ID token and refresh token where it sent them. */
type Answered =
  | { readonly kind: "ok"; readonly idToken: string | null; readonly refreshToken: string | null }
  | { readonly kind: "refused"; readonly error: string }
  | { readonly kind: "unavailable"; readonly throttled: boolean };

async function redeem(config: MicrosoftConfig, deps: Deps, tenant: string, grant: Record<string, string>): Promise<Answered> {
  const endpoint = tokenEndpoint(tenant);
  const body = new URLSearchParams({
    client_id: config.clientId,
    scope: SCOPE,
    client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
    client_assertion: await clientAssertion(config, endpoint, deps.now()),
    ...grant,
  });
  let response: Response;
  try {
    response = await call(deps, endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
  } catch {
    return { kind: "unavailable", throttled: false };
  }
  if (response.status === 429) return { kind: "unavailable", throttled: true };
  if (response.status >= 500) return { kind: "unavailable", throttled: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(await response.text());
  } catch {
    return response.ok ? { kind: "unavailable", throttled: false } : { kind: "refused", error: "invalid_response" };
  }
  const answer = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Record<string, unknown>;
  if (!response.ok) {
    // Only Microsoft's error code is kept, a fixed word: never its description, which may echo what was sent.
    const error = typeof answer.error === "string" && /^[a-z_]{1,64}$/.test(answer.error) ? answer.error : "invalid_request";
    // Consent withdrawn (or never given) is about the registration in that tenant, not the person: it is told apart from the error
    // that carries it (invalid_grant or interaction_required), so the 24-hour check doesn't take it for a person who lost access.
    if (answer.suberror === "consent_required") return { kind: "refused", error: "consent_required" };
    return { kind: "refused", error };
  }
  const idToken = answer.id_token === undefined ? null : answer.id_token;
  const refreshToken = answer.refresh_token === undefined ? null : answer.refresh_token;
  const fits = (value: unknown, max: number) => value === null || (typeof value === "string" && value.length > 0 && value.length <= max);
  if (!fits(idToken, 16_384) || !fits(refreshToken, 8192)) return { kind: "refused", error: "invalid_response" };
  // Any access token in the answer is dropped unread.
  return { kind: "ok", idToken: idToken as string | null, refreshToken: refreshToken as string | null };
}

/** Redeems an authorization code at the authority it was issued by (`organizations` for a plain sign-in, the tenant otherwise). */
export async function redeemCode(config: MicrosoftConfig, deps: Deps, tenant: string, code: string, verifier: string): Promise<Redeemed> {
  const answer = await redeem(config, deps, tenant, {
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
    code_verifier: verifier,
  });
  if (answer.kind !== "ok") return answer;
  // A sign-in needs both: the ID token to know who it is, and the refresh token for the 24-hour check.
  if (answer.idToken === null || answer.refreshToken === null) return { kind: "refused", error: "invalid_response" };
  return { kind: "ok", idToken: answer.idToken, refreshToken: answer.refreshToken };
}

/** Redeems a refresh token at its own tenant (the 24-hour check). Microsoft may answer a new refresh token, which replaces the old
 * one; where it sends none, the old one is kept. Any ID token is not needed and not read. */
export async function redeemRefresh(
  config: MicrosoftConfig,
  deps: Deps,
  tid: string,
  refreshToken: string,
): Promise<
  | { readonly kind: "ok"; readonly refreshToken: string }
  | { readonly kind: "refused"; readonly error: string }
  | { readonly kind: "unavailable"; readonly throttled: boolean }
> {
  const answer = await redeem(config, deps, tid, { grant_type: "refresh_token", refresh_token: refreshToken });
  if (answer.kind !== "ok") return answer;
  // A success that carries neither token isn't taken as a redemption.
  if (answer.refreshToken === null && answer.idToken === null) return { kind: "refused", error: "invalid_response" };
  return { kind: "ok", refreshToken: answer.refreshToken ?? refreshToken };
}

// ------------------------------------------------------------------------------------------------------------- the ID token

interface Jwk {
  kid?: unknown;
  kty?: unknown;
  n?: unknown;
  e?: unknown;
  use?: unknown;
}

interface TenantKeys {
  readonly keys: Map<string, CryptoKey>;
  readonly fetchedAt: number;
}

const tenantKeys = new Map<string, TenantKeys>();
const lastFetch = new Map<string, number>();

/** Forgets every tenant's keys (tests, each with its own fake Microsoft). */
export function forgetKeys(): void {
  tenantKeys.clear();
  lastFetch.clear();
}

/** A fetch of the tenant's keys. Its time is recorded when it ends, so requests that arrive while it is running fetch for
 * themselves rather than finding a fetch "recent" that hasn't answered yet; a promise isn't shared across requests (a Worker's
 * request shouldn't wait on another's I/O). */
async function fetchKeys(deps: Deps, tid: string): Promise<TenantKeys | null> {
  try {
    return await fetchKeysNow(deps, tid);
  } finally {
    lastFetch.set(tid, deps.now());
  }
}

async function fetchKeysNow(deps: Deps, tid: string): Promise<TenantKeys | null> {
  const now = deps.now();
  let body: unknown;
  try {
    const response = await call(deps, `${LOGIN_ORIGIN}/${tid}/discovery/v2.0/keys`, { method: "GET" });
    if (!response.ok) return null;
    body = JSON.parse(await response.text());
  } catch {
    return null;
  }
  const list = (typeof body === "object" && body !== null ? (body as { keys?: unknown }).keys : null) ?? [];
  const keys = new Map<string, CryptoKey>();
  for (const jwk of Array.isArray(list) ? (list as Jwk[]) : []) {
    if (jwk.kty !== "RSA" || typeof jwk.kid !== "string" || typeof jwk.n !== "string" || typeof jwk.e !== "string") continue;
    if (jwk.use !== undefined && jwk.use !== "sig") continue;
    try {
      keys.set(
        jwk.kid,
        await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, [
          "verify",
        ]),
      );
    } catch {}
  }
  const entry = { keys, fetchedAt: now };
  if (!tenantKeys.has(tid) && tenantKeys.size >= KEYS_CACHE_MAX) tenantKeys.delete(tenantKeys.keys().next().value ?? "");
  tenantKeys.set(tid, entry);
  return entry;
}

/** The tenant's key for `kid`: from the cache while it is under 24 hours old, fetched again for an unknown `kid` at most once per
 * 5 minutes per tenant. */
async function keyFor(deps: Deps, tid: string, kid: string): Promise<CryptoKey | null> {
  const now = deps.now();
  // Fetched at most once per 5 minutes per tenant, also while Microsoft's keys endpoint is failing; keys already held are kept
  // until a fetch succeeds.
  const recent = () => now - (lastFetch.get(tid) ?? Number.NEGATIVE_INFINITY) < KEYS_REFETCH_MS;
  let entry = tenantKeys.get(tid);
  if ((!entry || now - entry.fetchedAt >= KEYS_TTL_MS) && !recent()) entry = (await fetchKeys(deps, tid)) ?? entry;
  const found = entry?.keys.get(kid);
  if (found) return found;
  if (recent()) return null;
  return (await fetchKeys(deps, tid))?.keys.get(kid) ?? null;
}

export interface Identity {
  readonly tid: string;
  readonly oid: string;
  /** When the person last authenticated (`auth_time`, milliseconds), or null where the token doesn't say. */
  readonly authTime: number | null;
}

/** Why a token was refused: a fixed word, for tests; never logged with any value of the token. */
export type Refusal =
  | "malformed"
  | "algorithm"
  | "tenant"
  | "key"
  | "signature"
  | "version"
  | "audience"
  | "issuer"
  | "expired"
  | "not-yet"
  | "nonce"
  | "guest"
  | "subject";

function part(text: string | undefined): Record<string, unknown> | null {
  if (!text || !/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(fromBase64Url(text)));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Checks an ID token: RS256 only, the tenant a GUID and onboarded before any key is fetched for it, the signature against that
 * tenant's published key, `ver` 2.0, the audience, the issuer for the token's own tenant, the times with 5 minutes' skew, the nonce,
 * and that the person is a member of the tenant (`acct` 0), not a guest. `tenant` is the tenant the flow is for, where it has one.
 */
export async function verifyIdToken(
  db: D1Database,
  deps: Deps,
  config: MicrosoftConfig,
  token: string,
  expect: { readonly nonceHash: string; readonly tenant: string | null },
): Promise<{ ok: true; identity: Identity } | { ok: false; refusal: Refusal }> {
  const refuse = (refusal: Refusal) => ({ ok: false as const, refusal });
  const pieces = token.split(".");
  if (pieces.length !== 3) return refuse("malformed");
  const header = part(pieces[0]);
  const claims = part(pieces[1]);
  if (!header || !claims || !/^[A-Za-z0-9_-]+$/.test(pieces[2] ?? "")) return refuse("malformed");
  if (header.alg !== "RS256") return refuse("algorithm");
  const kid = header.kid;
  if (typeof kid !== "string" || kid.length === 0 || kid.length > 128) return refuse("malformed");
  const tid = claims.tid;
  if (typeof tid !== "string" || !GUID.test(tid)) return refuse("tenant");
  if (expect.tenant !== null && tid !== expect.tenant) return refuse("tenant");
  const onboarded = await db.prepare("SELECT 1 AS x FROM organizations WHERE entra_tid = ?1 LIMIT 1").bind(tid).first();
  if (!onboarded) return refuse("tenant");
  const key = await keyFor(deps, tid, kid);
  if (!key) return refuse("key");
  let signed = false;
  try {
    signed = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromBase64Url(pieces[2] ?? ""), utf8(`${pieces[0]}.${pieces[1]}`));
  } catch {
    signed = false;
  }
  if (!signed) return refuse("signature");
  if (claims.ver !== "2.0") return refuse("version");
  if (claims.aud !== config.clientId) return refuse("audience");
  if (claims.iss !== `${LOGIN_ORIGIN}/${tid}/v2.0`) return refuse("issuer");
  const now = deps.now() / 1000;
  const exp = claims.exp;
  if (typeof exp !== "number" || exp + SKEW_S <= now) return refuse("expired");
  for (const at of [claims.nbf, claims.iat]) {
    if (at !== undefined && (typeof at !== "number" || at - SKEW_S > now)) return refuse("not-yet");
  }
  if (typeof claims.iat !== "number") return refuse("malformed");
  if (typeof claims.nonce !== "string" || (await sha256Hex(claims.nonce)) !== expect.nonceHash) return refuse("nonce");
  if (claims.acct !== 0) return refuse("guest");
  const oid = claims.oid;
  if (typeof oid !== "string" || !GUID.test(oid)) return refuse("subject");
  const authTime = typeof claims.auth_time === "number" && Number.isFinite(claims.auth_time) ? claims.auth_time * 1000 : null;
  return { ok: true, identity: { tid, oid, authTime } };
}
