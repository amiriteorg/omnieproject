import { admissionOf } from "./admission.ts";
import { LIMITS, type Role } from "./constants.ts";
import { boundedText, type Ctx, readJson, tooMany } from "./ctx.ts";
import type { Deps, Env } from "./env.ts";
import { endGrant, endReplacedGrants } from "./grants.ts";
import { hit } from "./limits.ts";
import { log } from "./log.ts";
import { json, normalizeName, randomToken, sha256Hex, toBase64Url, utf8 } from "./util.ts";

// Module 10a (ADR-0011): the portal as its own OAuth 2.1 authorization server, for agents that read an organization's records at
// /mcp. Public clients only, registered by RFC 7591; the authorization code with an S256 PKCE challenge, bound to the resource
// (RFC 8707); opaque tokens kept as their SHA-256, an access token for an hour, a refresh token rotated on each use, a reused
// one ending the grant. A grant is one person, one organization and one agent, and every use reads again that the organization
// still consents and that the person is still admitted there, so ending either holds at the next call.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const OAUTH = {
  /** A code lives 60 seconds and is used once. */
  codeMs: MINUTE,
  /** An access token lives an hour. */
  accessMs: HOUR,
  /** A refresh token lives 30 days from its last use. */
  refreshMs: 30 * DAY,
  /** A registration no one has authorized within a day is deleted. */
  unusedClientMs: DAY,
  /** A grant's last use is written at most this often. */
  touchMs: MINUTE,
  registrationsPerIp: { limit: 20, windowMs: HOUR },
  tokenRequestsPerIp: { limit: 60, windowMs: MINUTE },
  decisionsPerUser: { limit: 30, windowMs: HOUR },
  /** A registration's body, and a token request's. */
  bodyBytes: 8 * 1024,
  redirectUris: 10,
} as const;

/** The one resource the tokens are good for: the portal's MCP endpoint. */
export const resourceOf = (env: Env): string => `${env.PORTAL_ORIGIN}/mcp`;
/** Where the resource's metadata is (RFC 9728, the path inserted after the well-known prefix). */
export const resourceMetadataOf = (env: Env): string => `${env.PORTAL_ORIGIN}/.well-known/oauth-protected-resource/mcp`;

const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" };

/** RFC 9728: the MCP endpoint and its one authorization server. */
export function protectedResource(env: Env): Response {
  return json({
    resource: resourceOf(env),
    authorization_servers: [env.PORTAL_ORIGIN],
    bearer_methods_supported: ["header"],
    resource_name: "Omnie Project",
  });
}

/** RFC 8414: what this authorization server does, and nothing it doesn't. */
export function authorizationServer(env: Env): Response {
  const o = env.PORTAL_ORIGIN;
  return json({
    issuer: o,
    authorization_endpoint: `${o}/oauth/authorize`,
    token_endpoint: `${o}/oauth/token`,
    registration_endpoint: `${o}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["mcp"],
  });
}

const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);

/** A redirect URI an agent may register: https to any host, or http to the loopback (RFC 8252 7.3); no fragment, no user info. */
export function redirectAllowed(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2000) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash !== "" || value.includes("#") || url.username !== "" || url.password !== "") return false;
  if (url.protocol === "https:") return url.hostname !== "";
  return url.protocol === "http:" && LOOPBACK.has(url.hostname);
}

/** Whether `asked` is one of the registered URIs: exactly, except that a loopback URI's port may differ (RFC 8252 7.3). */
export function redirectMatches(registered: readonly string[], asked: string): boolean {
  if (registered.includes(asked)) return true;
  if (!redirectAllowed(asked)) return false;
  const a = new URL(asked);
  if (a.protocol !== "http:") return false;
  return registered.some((r) => {
    const u = new URL(r);
    return u.protocol === "http:" && u.hostname === a.hostname && u.pathname === a.pathname && u.search === a.search;
  });
}

const oauthError = (error: string, description: string, status = 400): Response =>
  json({ error, error_description: description }, status, NO_STORE);

/** RFC 7591: a public client, its redirect URIs and the name it gives (shown as what it calls itself). */
export async function register(ctx: Ctx): Promise<Response> {
  const now = ctx.deps.now();
  const limited = await hit(ctx.env.DB, `oauth-register:${ctx.ip}`, OAUTH.registrationsPerIp.limit, OAUTH.registrationsPerIp.windowMs, now);
  if (!limited.allowed) return tooMany(limited.retryAfter);
  const body = await readJson(ctx.request, OAUTH.bodyBytes);
  if (!body) return oauthError("invalid_client_metadata", "The body is not a JSON object.");
  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > OAUTH.redirectUris || !uris.every(redirectAllowed)) {
    return oauthError("invalid_redirect_uri", "Each redirect URI must be https, or http to the loopback, without a fragment.");
  }
  const auth = body.token_endpoint_auth_method;
  if (auth !== undefined && auth !== "none") return oauthError("invalid_client_metadata", "Only public clients: none.");
  const grants = body.grant_types;
  if (
    grants !== undefined &&
    (!Array.isArray(grants) ||
      !grants.includes("authorization_code") ||
      !grants.every((g) => g === "authorization_code" || g === "refresh_token"))
  ) {
    return oauthError("invalid_client_metadata", "Grant types: authorization_code and refresh_token.");
  }
  const types = body.response_types;
  if (types !== undefined && (!Array.isArray(types) || !types.every((t) => t === "code"))) {
    return oauthError("invalid_client_metadata", "Response types: code.");
  }
  // A client without a name is called by its first redirect URI's host, cut to the column's 100 characters (a host may be 253).
  const name = normalizeName(body.client_name) ?? new URL(uris[0] as string).hostname.slice(0, 100);
  const id = crypto.randomUUID();
  await ctx.env.DB.batch([
    // Registrations no one authorized within a day go first.
    ctx.env.DB.prepare(
      `DELETE FROM oauth_clients WHERE created_at < ?1
         AND NOT EXISTS (SELECT 1 FROM oauth_grants g WHERE g.client_id = oauth_clients.id)
         AND NOT EXISTS (SELECT 1 FROM oauth_codes c WHERE c.client_id = oauth_clients.id)`,
    ).bind(now - OAUTH.unusedClientMs),
    ctx.env.DB.prepare("INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?1, ?2, ?3, ?4)").bind(
      id,
      name,
      JSON.stringify(uris),
      now,
    ),
  ]);
  log(ctx.deps, "oauth_register", { client: id, result: "ok", ip: ctx.ip });
  return json(
    {
      client_id: id,
      client_id_issued_at: Math.floor(now / 1000),
      client_name: name,
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    201,
    NO_STORE,
  );
}

interface Client {
  readonly id: string;
  readonly name: string;
  readonly redirectUris: readonly string[];
}

async function clientOf(db: D1Database, id: string | null): Promise<Client | null> {
  if (!id || id.length > 64) return null;
  const row = await db
    .prepare("SELECT id, name, redirect_uris FROM oauth_clients WHERE id = ?1")
    .bind(id)
    .first<{ id: string; name: string; redirect_uris: string }>();
  return row ? { id: row.id, name: row.name, redirectUris: JSON.parse(row.redirect_uris) as string[] } : null;
}

/** An authorization request as it was read: its client, where to send the answer, the challenge and the state. */
export interface AuthorizationRequest {
  readonly client: Client;
  readonly redirectUri: string;
  readonly challenge: string;
  readonly state: string | null;
}

export type ReadAuthorization =
  | { readonly ok: true; readonly request: AuthorizationRequest }
  /** Refused: told on the portal's own page where the redirect URI isn't known yet (`redirect` null), else sent back to it. */
  | { readonly ok: false; readonly error: string; readonly redirect: string | null };

/** `redirectUri` with the answer's parameters added to its own query. */
export function answerAt(redirectUri: string, params: Record<string, string | null>): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== null) url.searchParams.set(k, v);
  return url.toString();
}

const CHALLENGE = /^[A-Za-z0-9_-]{43,128}$/;

/** Reads an authorization request's parameters (the query of /oauth/authorize). */
export async function readAuthorization(env: Env, params: URLSearchParams): Promise<ReadAuthorization> {
  const client = await clientOf(env.DB, params.get("client_id"));
  if (!client) return { ok: false, error: "invalid_client", redirect: null };
  const asked = params.get("redirect_uri");
  const redirectUri = asked ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
  if (!redirectUri || !redirectMatches(client.redirectUris, redirectUri)) {
    return { ok: false, error: "invalid_redirect_uri", redirect: null };
  }
  const state = params.get("state");
  const back = (error: string): ReadAuthorization => ({
    ok: false,
    error,
    redirect: answerAt(redirectUri, { error, state: state && state.length <= 1000 ? state : null }),
  });
  if (state !== null && state.length > 1000) return back("invalid_request");
  if (params.get("response_type") !== "code") return back("unsupported_response_type");
  const challenge = params.get("code_challenge") ?? "";
  if (params.get("code_challenge_method") !== "S256" || !CHALLENGE.test(challenge)) return back("invalid_request");
  if (params.get("resource") !== resourceOf(env)) return back("invalid_target");
  return { ok: true, request: { client, redirectUri, challenge, state } };
}

/** The organization's consent to agents: who gave it and when, or null. */
export async function consentOf(
  db: D1Database,
  orgId: string,
): Promise<{ readonly consentedBy: string; readonly consentedAt: number } | null> {
  const row = await db
    .prepare("SELECT consented_by, consented_at FROM mcp_consents WHERE org_id = ?1")
    .bind(orgId)
    .first<{ consented_by: string; consented_at: number }>();
  return row ? { consentedBy: row.consented_by, consentedAt: row.consented_at } : null;
}

/** What the consent page shows for a request (GET /api/oauth/authorize, the page's own query passed on). */
export async function authorizationInfo(ctx: Ctx): Promise<Response> {
  const session = ctx.session;
  if (!session) return json({ error: "unauthorized" }, 401);
  const read = await readAuthorization(ctx.env, ctx.url.searchParams);
  if (!read.ok) return read.redirect ? json({ redirect: read.redirect }) : json({ error: read.error }, 400);
  const { client, redirectUri } = read.request;
  const consent = await consentOf(ctx.env.DB, session.orgId);
  return json(
    {
      client: { name: client.name },
      redirectHost: new URL(redirectUri).host,
      organization: { id: session.orgId, name: session.orgName },
      consent: consent !== null,
      administrator: session.role === "organization-admin",
      recent: ctx.deps.now() - session.signedInAt <= LIMITS.reauthMs,
    },
    200,
    NO_STORE,
  );
}

/** The person's answer (POST /api/oauth/authorize, from the consent page): `{ query, decision, organization }`, the last the
 * organization the page showed. Allowed, a code; refused, the client is told `access_denied`. Either way the page is given where
 * to go. If the session's organization is no longer the one the page showed (switched in another tab), nothing is decided: the
 * page shows the request again, for the organization it is now. */
export async function authorizationDecision(ctx: Ctx): Promise<Response> {
  const session = ctx.session;
  if (!session) return json({ error: "unauthorized" }, 401);
  const body = await readJson(ctx.request, OAUTH.bodyBytes);
  const query = typeof body?.query === "string" ? body.query : null;
  const decision = body?.decision;
  if (query === null || (decision !== "allow" && decision !== "deny")) return json({ error: "bad_request" }, 400);
  if (body?.organization !== session.orgId) return json({ error: "organization_changed" }, 409);
  const read = await readAuthorization(ctx.env, new URLSearchParams(query));
  if (!read.ok) return read.redirect ? json({ redirect: read.redirect }) : json({ error: read.error }, 400);
  const { client, redirectUri, challenge, state } = read.request;
  if (decision === "deny") {
    log(ctx.deps, "oauth_authorize", { user: session.userId, org: session.orgId, client: client.id, result: "refused" });
    return json({ redirect: answerAt(redirectUri, { error: "access_denied", state }) });
  }
  const now = ctx.deps.now();
  if (now - session.signedInAt > LIMITS.reauthMs) return json({ error: "reauthentication_required" }, 403);
  if (!(await consentOf(ctx.env.DB, session.orgId))) return json({ error: "consent_required" }, 403);
  const limited = await hit(
    ctx.env.DB,
    `oauth-decide:${session.userId}`,
    OAUTH.decisionsPerUser.limit,
    OAUTH.decisionsPerUser.windowMs,
    now,
  );
  if (!limited.allowed) return tooMany(limited.retryAfter);
  // How the person signed in, which admission reads again on every use of the grant (an organization bound to Microsoft).
  const proof = await ctx.env.DB.prepare("SELECT method, ms_tid FROM sessions WHERE id_hash = ?1")
    .bind(session.idHash)
    .first<{ method: "passkey" | "microsoft"; ms_tid: string | null }>();
  if (!proof) return json({ error: "unauthorized" }, 401);
  const code = randomToken(32);
  await ctx.env.DB.batch([
    ctx.env.DB.prepare("DELETE FROM oauth_codes WHERE expires_at <= ?1").bind(now),
    ctx.env.DB.prepare(
      `INSERT INTO oauth_codes (hash, client_id, redirect_uri, challenge, user_id, org_id, method, ms_tid, expires_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    ).bind(
      await sha256Hex(code),
      client.id,
      redirectUri,
      challenge,
      session.userId,
      session.orgId,
      proof.method,
      proof.ms_tid,
      now + OAUTH.codeMs,
    ),
  ]);
  log(ctx.deps, "oauth_authorize", { user: session.userId, org: session.orgId, client: client.id, result: "ok" });
  return json({ redirect: answerAt(redirectUri, { code, state }) }, 200, NO_STORE);
}

/** The request's form body (application/x-www-form-urlencoded), or null if it is missing, too large or of another type. */
async function readForm(request: Request): Promise<URLSearchParams | null> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/x-www-form-urlencoded")) return null;
  const text = await boundedText(request, OAUTH.bodyBytes);
  return text === null ? null : new URLSearchParams(text);
}

const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

interface GrantRow {
  id: string;
  client_id: string;
  user_id: string;
  org_id: string;
  method: "passkey" | "microsoft";
  ms_tid: string | null;
  ended_at: number | null;
}

/** The person's role in the grant's organization, where the organization still consents and admits them as they signed in;
 * else null. */
async function stillAllowed(db: D1Database, grant: Omit<GrantRow, "id" | "client_id" | "ended_at">, now: number): Promise<Role | null> {
  if (!(await consentOf(db, grant.org_id))) return null;
  const admission = await admissionOf(db, grant.user_id, { method: grant.method, msTid: grant.ms_tid }, now);
  return admission.admitted.find((o) => o.id === grant.org_id)?.role ?? null;
}

/** A new access token and refresh token for a grant, in one batch after `before`; null where none was issued. Each token is
 * written only where, in that same transaction, its grant is live, the organization still consents and the person is still an
 * active member there: a grant ended, a consent withdrawn or a membership suspended between the checks above and this batch
 * leaves the grant with no token (grants.ts ends grants by sets, in their own transactions). */
async function issue(db: D1Database, grantId: string, now: number, before: D1PreparedStatement[] = []): Promise<Response | null> {
  const access = randomToken(32);
  const refresh = randomToken(32);
  const insert = `INSERT INTO oauth_tokens (hash, grant_id, kind, expires_at)
    SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (
      SELECT 1 FROM oauth_grants g
        JOIN mcp_consents c ON c.org_id = g.org_id
        JOIN memberships m ON m.user_id = g.user_id AND m.org_id = g.org_id AND m.suspended_at IS NULL
       WHERE g.id = ?2 AND g.ended_at IS NULL)`;
  const results = await db.batch([
    ...before,
    db.prepare("DELETE FROM oauth_tokens WHERE grant_id = ?1 AND expires_at <= ?2").bind(grantId, now),
    db.prepare(insert).bind(await sha256Hex(access), grantId, "access", now + OAUTH.accessMs),
    db.prepare(insert).bind(await sha256Hex(refresh), grantId, "refresh", now + OAUTH.refreshMs),
  ]);
  if (results.slice(-2).some((r) => r.meta.changes !== 1)) return null;
  return json(
    { access_token: access, token_type: "Bearer", expires_in: OAUTH.accessMs / 1000, refresh_token: refresh, scope: "mcp" },
    200,
    NO_STORE,
  );
}

/** The token endpoint (RFC 6749 section 3.2, OAuth 2.1): a code and its verifier, or a refresh token, for a new pair of tokens. */
export async function token(ctx: Ctx): Promise<Response> {
  const db = ctx.env.DB;
  const now = ctx.deps.now();
  const limited = await hit(db, `oauth-token:${ctx.ip}`, OAUTH.tokenRequestsPerIp.limit, OAUTH.tokenRequestsPerIp.windowMs, now);
  if (!limited.allowed) return tooMany(limited.retryAfter);
  const form = await readForm(ctx.request);
  if (!form) return oauthError("invalid_request", "A form body (application/x-www-form-urlencoded) is expected.");
  const clientId = form.get("client_id");
  const resource = form.get("resource");
  if (resource !== null && resource !== resourceOf(ctx.env)) return oauthError("invalid_target", "The resource is /mcp.");
  const refused = (why: string, client?: string): Response => {
    log(ctx.deps, "oauth_token", { client, result: "refused", ip: ctx.ip });
    return oauthError("invalid_grant", why);
  };

  if (form.get("grant_type") === "authorization_code") {
    const code = form.get("code") ?? "";
    const verifier = form.get("code_verifier") ?? "";
    if (!TOKEN.test(code) || !VERIFIER.test(verifier)) return oauthError("invalid_request", "A code and its verifier are needed.");
    const row = await db
      .prepare("DELETE FROM oauth_codes WHERE hash = ?1 RETURNING *")
      .bind(await sha256Hex(code))
      .first<{
        client_id: string;
        redirect_uri: string;
        challenge: string;
        user_id: string;
        org_id: string;
        method: "passkey" | "microsoft";
        ms_tid: string | null;
        expires_at: number;
      }>();
    if (!row || row.expires_at <= now) return refused("The code is unknown, used or expired.");
    // The client the code was given to, logged by the ID the portal gave it: never what the request says it is (a form field).
    if (row.client_id !== clientId) return refused("The code was given to another client.", row.client_id);
    const redirect = form.get("redirect_uri");
    if (redirect !== null && redirect !== row.redirect_uri) return refused("The redirect URI differs.", row.client_id);
    const computed = toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(verifier))));
    if (computed !== row.challenge) return refused("The verifier doesn't match the challenge.", row.client_id);
    if (!(await stillAllowed(db, row, now))) return refused("The organization or the person no longer allows it.", row.client_id);
    const grantId = crypto.randomUUID();
    // One grant per person, organization and agent: an earlier one for the same three ends. The new one is made with its tokens,
    // and only where they can be issued (issue's conditions), so a grant is never left without them.
    const issued = await issue(db, grantId, now, [
      ...endReplacedGrants(db, row.client_id, row.user_id, row.org_id, now),
      db
        .prepare(
          `INSERT INTO oauth_grants (id, client_id, user_id, org_id, method, ms_tid, created_at, last_used_at)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7
            WHERE EXISTS (SELECT 1 FROM mcp_consents WHERE org_id = ?4)
              AND EXISTS (SELECT 1 FROM memberships WHERE user_id = ?3 AND org_id = ?4 AND suspended_at IS NULL)`,
        )
        .bind(grantId, row.client_id, row.user_id, row.org_id, row.method, row.ms_tid, now),
    ]);
    if (!issued) return refused("The organization or the person no longer allows it.", row.client_id);
    log(ctx.deps, "oauth_token", { user: row.user_id, org: row.org_id, client: row.client_id, result: "ok" });
    return issued;
  }

  if (form.get("grant_type") === "refresh_token") {
    const presented = form.get("refresh_token") ?? "";
    if (!TOKEN.test(presented)) return oauthError("invalid_request", "A refresh token is needed.");
    const hash = await sha256Hex(presented);
    const row = await db
      .prepare(
        `SELECT t.expires_at, t.used_at, g.id, g.client_id, g.user_id, g.org_id, g.method, g.ms_tid, g.ended_at
           FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id WHERE t.hash = ?1 AND t.kind = 'refresh'`,
      )
      .bind(hash)
      .first<GrantRow & { expires_at: number; used_at: number | null }>();
    if (!row) return refused("The refresh token is unknown.");
    if (row.client_id !== clientId) return refused("The refresh token was given to another client.", row.client_id);
    if (row.used_at !== null) {
      // Used again: whoever holds it isn't who it was given to last. The grant ends, for both.
      await db.batch(endGrant(db, row.id, "reused", now));
      log(ctx.deps, "oauth_reused", { user: row.user_id, org: row.org_id, client: row.client_id, result: "refused" });
      return oauthError("invalid_grant", "The refresh token was used before; the grant has ended.");
    }
    if (row.expires_at <= now || row.ended_at !== null) return refused("The refresh token has expired or ended.", row.client_id);
    if (!(await stillAllowed(db, row, now))) return refused("The organization or the person no longer allows it.", row.client_id);
    // Used once only: a second request racing this one finds it used.
    const used = await db.prepare("UPDATE oauth_tokens SET used_at = ?2 WHERE hash = ?1 AND used_at IS NULL").bind(hash, now).run();
    if (used.meta.changes !== 1) return refused("The refresh token was used before.", row.client_id);
    const issued = await issue(db, row.id, now);
    if (!issued) return refused("The organization or the person no longer allows it.", row.client_id);
    log(ctx.deps, "oauth_token", { user: row.user_id, org: row.org_id, client: row.client_id, result: "ok" });
    return issued;
  }

  return oauthError("unsupported_grant_type", "Grant types: authorization_code and refresh_token.");
}

/** Who an agent's call is: its grant, client, person and organization, and the person's role there now. */
export interface Agent {
  readonly grantId: string;
  readonly clientId: string;
  readonly userId: string;
  readonly orgId: string;
  readonly role: Role;
}

/** The agent behind a request's bearer token, where the token is a live access token of a grant the organization still consents
 * to and whose person it still admits; else null. */
export async function agentOf(request: Request, env: Env, deps: Deps): Promise<Agent | null> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(header);
  if (!match?.[1]) return null;
  const now = deps.now();
  const row = await env.DB.prepare(
    `SELECT t.expires_at, g.id, g.client_id, g.user_id, g.org_id, g.method, g.ms_tid, g.ended_at, g.last_used_at
       FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id WHERE t.hash = ?1 AND t.kind = 'access'`,
  )
    .bind(await sha256Hex(match[1]))
    .first<GrantRow & { expires_at: number; last_used_at: number | null }>();
  if (!row || row.expires_at <= now || row.ended_at !== null) return null;
  const role = await stillAllowed(env.DB, row, now);
  if (!role) return null;
  if (row.last_used_at === null || now - row.last_used_at >= OAUTH.touchMs) {
    await env.DB.prepare("UPDATE oauth_grants SET last_used_at = ?2 WHERE id = ?1").bind(row.id, now).run();
  }
  return { grantId: row.id, clientId: row.client_id, userId: row.user_id, orgId: row.org_id, role };
}
