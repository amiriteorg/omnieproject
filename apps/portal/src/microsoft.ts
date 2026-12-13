import { parseKey, sealText, type TokenKey } from "./connect-token.ts";
import { LIMITS } from "./constants.ts";
import { badRequest, type Ctx, readJson, tooMany } from "./ctx.ts";
import { hit, peekLimit, sweep } from "./limits.ts";
import { log } from "./log.ts";
import { authorizeUrl, microsoftConfig, ORGANIZATIONS, pkce, redeemCode, verifyIdToken } from "./oidc.ts";
import { newSessionStatement, presentedSessionId } from "./session.ts";
import { json, parseCookies, randomToken, sha256Hex } from "./util.ts";

// Signing in with Microsoft (W4a, docs/plans/w4-microsoft-signin.md): the start, which answers Microsoft's authorize URL and sets
// the pre-login cookie, and the return, a top-level GET that always answers a 303. Only an identity already linked to a portal user
// signs in; nothing is created from a Microsoft sign-in here, and no account is ever matched by email.

export const PRE_LOGIN_COOKIE = "__Host-omnie_oidc";
const LOGIN_MS = 10 * 60 * 1000;
/** A return path: relative, plain characters only, never `//` (so never another host), no query or fragment. */
const RETURN_PATH = /^\/(?!\/)[A-Za-z0-9/_-]{0,200}$/;
const STATE = /^[A-Za-z0-9_-]{43}$/;

function preLoginCookie(value: string, maxAgeSeconds: number): string {
  return `${PRE_LOGIN_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

/** The additional data a refresh token is sealed with: bound to the identity and the key. */
export const refreshContext = (tid: string, oid: string) => (kid: string) => `omnie-ms-refresh|v1|${tid}|${oid}|${kid}`;

async function refreshKey(ctx: Ctx): Promise<TokenKey | null> {
  return parseKey(ctx.env.MS_TOKEN_KEY);
}

/** POST /api/auth/microsoft/start {returnTo?}: a plain sign-in with Microsoft. It counts against the sign-in start limit, and is
 * refused from a /24 over its failed-ceremony caps, as a passkey start is. */
export async function microsoftStart(ctx: Ctx): Promise<Response> {
  const { env, deps } = ctx;
  const body = await readJson(ctx.request);
  if (!body) return badRequest();
  const config = await microsoftConfig(env);
  if (!config || !(await refreshKey(ctx))) return json({ error: "not_configured" }, 503);
  const now = deps.now();
  const cap = LIMITS.failedCeremoniesPerIp;
  const unknown = LIMITS.unknownCeremoniesPerIp;
  const capped = Math.max(
    await peekLimit(env.DB, `fail-cap:${ctx.ip}`, cap.limit, cap.windowMs, now),
    await peekLimit(env.DB, `fail-unknown-cap:${ctx.ip}`, unknown.limit, unknown.windowMs, now),
  );
  if (capped > 0) {
    log(deps, "ms_signin_start", { result: "limited", ip: ctx.ip });
    return tooMany(capped);
  }
  const starts = await hit(env.DB, `signin-ip:${ctx.ip}`, LIMITS.signinStartsPerIp.limit, LIMITS.signinStartsPerIp.windowMs, now);
  if (!starts.allowed) {
    log(deps, "ms_signin_start", { result: "limited", ip: ctx.ip });
    return tooMany(starts.retryAfter);
  }
  await sweep(env.DB, now);
  const returnTo = typeof body.returnTo === "string" && RETURN_PATH.test(body.returnTo) ? body.returnTo : "/";
  const state = randomToken(32);
  const nonce = randomToken(32);
  const cookie = randomToken(32);
  const { verifier, challenge } = await pkce();
  await env.DB.prepare(
    `INSERT INTO oidc_logins (state_hash, cookie_hash, verifier, nonce_hash, purpose, return_path, ip, created_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, 'sign-in', ?5, ?6, ?7, ?8)`,
  )
    .bind(await sha256Hex(state), await sha256Hex(cookie), verifier, await sha256Hex(nonce), returnTo, ctx.ip, now, now + LOGIN_MS)
    .run();
  ctx.cookies.push(preLoginCookie(cookie, LOGIN_MS / 1000));
  log(deps, "ms_signin_start", { result: "ok", ip: ctx.ip });
  return json({ url: authorizeUrl(config, ORGANIZATIONS, { state, nonce, challenge }) });
}

interface LoginRow {
  cookie_hash: string;
  ip: string;
  verifier: string;
  nonce_hash: string;
  purpose: string;
  return_path: string;
}

/** A 303 to `to`: the sign-in page with a generic outcome, or where the person was going. */
function seeOther(to: string): Response {
  return new Response(null, { status: 303, headers: { location: to, "cache-control": "no-store" } });
}

/**
 * GET /api/auth/microsoft/return?code&state (or ?error&state): the end of a Microsoft sign-in. The pre-login cookie is cleared
 * whatever happens, and Microsoft's own error text is never shown or logged.
 * - Junk (no cookie, no row for the state, another sign-in's cookie, Microsoft's `error=`) counts only against the /24's junk cap.
 * - A real return whose code or token then fails, or whose identity isn't linked to anyone, counts in the unknown-ceremony cap:
 *   it proves nothing about an account of ours, so it never reaches the cap of 10 that can refuse a neighbour's start.
 */
export async function microsoftReturn(ctx: Ctx): Promise<Response> {
  const { env, deps } = ctx;
  ctx.cookies.push(preLoginCookie("", 0));
  const failed = (): Response => seeOther("/?signin=failed");
  const junk = async (): Promise<Response> => {
    const j = LIMITS.junkPerIp;
    const counted = await hit(env.DB, `junk:${ctx.ip}`, j.limit, j.windowMs, deps.now());
    log(deps, "ms_signin", { result: "failed", ip: ctx.ip });
    return seeOther(counted.allowed ? "/?signin=failed" : "/?signin=limited");
  };
  const unknown = async (user?: string): Promise<Response> => {
    const u = LIMITS.unknownCeremoniesPerIp;
    await hit(env.DB, `fail-unknown-cap:${ctx.ip}`, u.limit, u.windowMs, deps.now());
    log(deps, "ms_signin", { user, result: "failed", ip: ctx.ip });
    return failed();
  };

  const config = await microsoftConfig(env);
  const key = await refreshKey(ctx);
  if (!config || !key) return failed();
  const params = ctx.url.searchParams;
  const state = params.get("state");
  const cookie = parseCookies(ctx.request.headers.get("cookie")).get(PRE_LOGIN_COOKIE);
  if (!state || !STATE.test(state) || !cookie || !STATE.test(cookie)) return junk();
  const now = deps.now();
  // Consumed first, right or wrong: a state answers one return.
  const row = await env.DB.prepare(
    `DELETE FROM oidc_logins WHERE state_hash = ?1 AND expires_at > ?2
     RETURNING cookie_hash, ip, verifier, nonce_hash, purpose, return_path`,
  )
    .bind(await sha256Hex(state), now)
    .first<LoginRow>();
  // A return from another address than the start's is junk too: failures are counted against the address that started the login,
  // so logins started elsewhere can't be spent against a shared /24's caps. (A person whose address changes in between starts again.)
  if (!row || row.cookie_hash !== (await sha256Hex(cookie)) || row.purpose !== "sign-in" || row.ip !== ctx.ip) return junk();
  const code = params.get("code");
  if (params.has("error") || !code || code.length > 4096) return junk();

  const redeemed = await redeemCode(config, deps, ORGANIZATIONS, code, row.verifier);
  if (redeemed.kind !== "ok") return unknown();
  const checked = await verifyIdToken(env.DB, deps, config, redeemed.idToken, { nonceHash: row.nonce_hash, tenant: null });
  if (!checked.ok) return unknown();
  const { tid, oid } = checked.identity;
  const link = await env.DB.prepare("SELECT user_id FROM microsoft_identities WHERE tid = ?1 AND oid = ?2")
    .bind(tid, oid)
    .first<{ user_id: string }>();
  if (!link) return unknown();
  const membership = await env.DB.prepare(
    "SELECT org_id FROM memberships WHERE user_id = ?1 AND suspended_at IS NULL ORDER BY created_at, org_id LIMIT 1",
  )
    .bind(link.user_id)
    .first<{ org_id: string }>();
  if (!membership) {
    log(deps, "ms_signin", { user: link.user_id, result: "refused", ip: ctx.ip });
    return failed();
  }
  await signIn(ctx, key, link.user_id, membership.org_id, tid, oid, redeemed.refreshToken);
  log(deps, "ms_signin", { user: link.user_id, org: membership.org_id, result: "ok", ip: ctx.ip });
  return seeOther(row.return_path);
}

/** A new session for the person, with the refresh token stored (a new generation, checked now), in one batch; a session the browser
 * still presented is ended. */
async function signIn(
  ctx: Ctx,
  key: TokenKey,
  userId: string,
  orgId: string,
  tid: string,
  oid: string,
  refreshToken: string,
): Promise<void> {
  const { env, deps } = ctx;
  const now = deps.now();
  const sealed = await sealText(key, refreshContext(tid, oid), refreshToken);
  const { statement, cookie } = await newSessionStatement(env.DB, deps, userId, orgId, tid);
  // The session the browser presented ends: by the ID it sent and, where reading it just rotated it, by the new one.
  const presented = presentedSessionId(ctx.request);
  const stale = new Set([...(presented ? [await sha256Hex(presented)] : []), ...(ctx.session ? [ctx.session.idHash] : [])]);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO microsoft_grants (tid, oid, kid, nonce, ct, generation, ok_at) VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6)
       ON CONFLICT (tid, oid) DO UPDATE SET kid = excluded.kid, nonce = excluded.nonce, ct = excluded.ct,
         generation = microsoft_grants.generation + 1, ok_at = excluded.ok_at, failing_since = NULL, suspended_at = NULL,
         leased_until = NULL`,
    ).bind(tid, oid, sealed.kid, sealed.nonce, sealed.ct, now),
    ...[...stale].map((hash) => env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?1").bind(hash)),
    statement,
  ]);
  ctx.cookies.push(cookie);
}
