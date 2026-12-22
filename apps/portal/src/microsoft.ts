import { admissionOf, CONSENTED, consentPending, microsoftRequirement } from "./admission.ts";
import { acceptLimit, findInvitation, findInvitationById, tellRecovered, unavailable } from "./auth.ts";
import { parseKey, type Sealed, sealText, type TokenKey } from "./connect-token.ts";
import { LIMITS } from "./constants.ts";
import { badRequest, type Ctx, forbidden, readJson, tooMany, unauthorized } from "./ctx.ts";
import { agentsOn } from "./env.ts";
import { endPersonGrants } from "./grants.ts";
import { hit, peekLimit, sweep } from "./limits.ts";
import { log } from "./log.ts";
import { authorizeUrl, type MicrosoftConfig, microsoftConfig, ORGANIZATIONS, pkce, redeemCode, verifyIdToken } from "./oidc.ts";
import { newSessionStatement, presentedSessionId, sessionCookie } from "./session.ts";
import { isOrgId, json, normalizeName, parseCookies, randomToken, sha256Hex } from "./util.ts";

// Microsoft (Entra ID) in the portal (W4, docs/plans/w4-microsoft-signin.md).
// - W4a: signing in. Only an identity already linked to a portal user signs in; nothing is created from a Microsoft sign-in, and no
//   account is ever matched by email.
// - W4b: linking. A signed-in person (under 5 minutes) links their identity in the tenant of an Entra-bound organization they belong
//   to; that is what admits them there (admission.ts).
// Each starts with a login (a row and the pre-login cookie) and ends at the one return, a top-level GET that always answers a 303.

export const PRE_LOGIN_COOKIE = "__Host-omnie_oidc";
const LOGIN_MS = 10 * 60 * 1000;
/** A return path: relative, plain characters only, never `//` (so never another host), no query or fragment; or an agent's
 * authorization request (module 10a), its query of a URI's query characters only (RFC 3986 3.4: no space, quote, angle bracket,
 * backslash or fragment), which the consent page reads again. Either way it starts with one slash and a path of the portal's. */
const RETURN_PATH = /^(?:\/(?!\/)[A-Za-z0-9/_-]{0,200}|\/oauth\/authorize\?[A-Za-z0-9\-._~%!$&'()*+,;=:@/?]{1,1800})$/;
const STATE = /^[A-Za-z0-9_-]{43}$/;

function preLoginCookie(value: string, maxAgeSeconds: number): string {
  return `${PRE_LOGIN_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

/** The additional data a refresh token is sealed with: bound to the identity and the key. */
export const refreshContext = (tid: string, oid: string) => (kid: string) => `omnie-ms-refresh|v1|${tid}|${oid}|${kid}`;

async function refreshKey(ctx: Ctx): Promise<TokenKey | null> {
  return parseKey(ctx.env.MS_TOKEN_KEY);
}

/** The start limits a passkey start has: refused from a /24 over its failed-ceremony caps, and 20 starts per address per 10 minutes
 * (shared with passkeys). */
async function startLimited(ctx: Ctx, event: string): Promise<Response | null> {
  const { env, deps } = ctx;
  const now = deps.now();
  const cap = LIMITS.failedCeremoniesPerIp;
  const unknown = LIMITS.unknownCeremoniesPerIp;
  const capped = Math.max(
    await peekLimit(env.DB, `fail-cap:${ctx.ip}`, cap.limit, cap.windowMs, now),
    await peekLimit(env.DB, `fail-unknown-cap:${ctx.ip}`, unknown.limit, unknown.windowMs, now),
  );
  if (capped > 0) {
    log(deps, event, { result: "limited", ip: ctx.ip });
    return tooMany(capped);
  }
  const starts = await hit(env.DB, `signin-ip:${ctx.ip}`, LIMITS.signinStartsPerIp.limit, LIMITS.signinStartsPerIp.windowMs, now);
  if (!starts.allowed) {
    log(deps, event, { result: "limited", ip: ctx.ip });
    return tooMany(starts.retryAfter);
  }
  return null;
}

/** A started login: its row, the pre-login cookie, and Microsoft's authorize URL for `tenant`. */
async function newLogin(
  ctx: Ctx,
  login: {
    purpose: "sign-in" | "link" | "accept" | "recover";
    tenant: string;
    tid: string | null;
    sessionHash: string | null;
    userId: string | null;
    returnTo: string;
    invitationId?: string;
    displayName?: string;
  },
): Promise<string | null> {
  const { env, deps } = ctx;
  const config = await microsoftConfig(env);
  if (!config) return null;
  const now = deps.now();
  await sweep(env.DB, now);
  const state = randomToken(32);
  const nonce = randomToken(32);
  const cookie = randomToken(32);
  const { verifier, challenge } = await pkce();
  await env.DB.prepare(
    `INSERT INTO oidc_logins (state_hash, cookie_hash, verifier, nonce_hash, purpose, tid, session_hash, user_id, return_path, ip,
                              created_at, expires_at, invitation_id, display_name)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`,
  )
    .bind(
      await sha256Hex(state),
      await sha256Hex(cookie),
      verifier,
      await sha256Hex(nonce),
      login.purpose,
      login.tid,
      login.sessionHash,
      login.userId,
      login.returnTo,
      ctx.ip,
      now,
      now + LOGIN_MS,
      login.invitationId ?? null,
      login.displayName ?? null,
    )
    .run();
  ctx.cookies.push(preLoginCookie(cookie, LOGIN_MS / 1000));
  return authorizeUrl(config, login.tenant, { state, nonce, challenge });
}

/** GET /api/auth/methods: which ways of signing in the sign-in page offers. Microsoft only where its registration is given. */
export async function signInMethods(ctx: Ctx): Promise<Response> {
  const microsoft = (await microsoftConfig(ctx.env)) !== null && (await refreshKey(ctx)) !== null;
  return json({ passkey: true, microsoft });
}

/** POST /api/auth/microsoft/start {returnTo?}: a plain sign-in with Microsoft. */
export async function microsoftStart(ctx: Ctx): Promise<Response> {
  const body = await readJson(ctx.request);
  if (!body) return badRequest();
  if (!(await microsoftConfig(ctx.env)) || !(await refreshKey(ctx))) return json({ error: "not_configured" }, 503);
  const limited = await startLimited(ctx, "ms_signin_start");
  if (limited) return limited;
  const returnTo = typeof body.returnTo === "string" && RETURN_PATH.test(body.returnTo) ? body.returnTo : "/";
  const url = await newLogin(ctx, { purpose: "sign-in", tenant: ORGANIZATIONS, tid: null, sessionHash: null, userId: null, returnTo });
  log(ctx.deps, "ms_signin_start", { result: "ok", ip: ctx.ip });
  return json({ url });
}

/**
 * POST /api/auth/microsoft/link/start {organizationId}: links the signed-in person's Microsoft identity in the tenant of an
 * Entra-bound organization they belong to. It needs a sign-in under 5 minutes old, and a person may have one link per tenant:
 * replacing one is the operator's. The login is bound to this session and this person; the return checks both.
 */
export async function microsoftLinkStart(ctx: Ctx): Promise<Response> {
  const { env, deps } = ctx;
  const signedIn = ctx.session ?? ctx.linkOnly;
  if (!signedIn) return unauthorized();
  const body = await readJson(ctx.request);
  if (!body) return badRequest();
  if (!(await microsoftConfig(env)) || !(await refreshKey(ctx))) return json({ error: "not_configured" }, 503);
  const orgId = body.organizationId;
  const org = isOrgId(orgId)
    ? await env.DB.prepare(
        `SELECT o.entra_tid FROM memberships m JOIN organizations o ON o.id = m.org_id
          WHERE m.user_id = ?1 AND m.org_id = ?2 AND m.suspended_at IS NULL AND o.entra_tid IS NOT NULL`,
      )
        .bind(signedIn.userId, orgId)
        .first<{ entra_tid: string }>()
    : null;
  if (!org) {
    log(deps, "ms_link_start", { user: signedIn.userId, result: "refused", ip: ctx.ip });
    return forbidden();
  }
  if (deps.now() - signedIn.signedInAt > LIMITS.reauthMs) {
    log(deps, "ms_link_start", { user: signedIn.userId, org: String(orgId), result: "refused", ip: ctx.ip });
    return json({ error: "reauthentication_required" }, 403);
  }
  const linked = await env.DB.prepare("SELECT 1 AS x FROM microsoft_identities WHERE user_id = ?1 AND tid = ?2")
    .bind(signedIn.userId, org.entra_tid)
    .first();
  if (linked) {
    log(deps, "ms_link_start", { user: signedIn.userId, org: String(orgId), result: "refused", ip: ctx.ip });
    return json({ error: "already_linked" }, 409);
  }
  const limited = await startLimited(ctx, "ms_link_start");
  if (limited) return limited;
  const url = await newLogin(ctx, {
    purpose: "link",
    tenant: org.entra_tid,
    tid: org.entra_tid,
    sessionHash: signedIn.idHash,
    userId: signedIn.userId,
    returnTo: "/",
  });
  log(deps, "ms_link_start", { user: signedIn.userId, org: String(orgId), result: "ok", ip: ctx.ip });
  return json({ url });
}

/**
 * POST /api/invitations/accept/microsoft/start {token, displayName?} (W4b): an invitation into an Entra-bound organization, accepted
 * with Microsoft in that organization's tenant; or the recovery of a person with one link, completed by a Microsoft sign-in that
 * matches it. Limited as a passkey acceptance is (per token and per address).
 */
export async function microsoftAcceptStart(ctx: Ctx): Promise<Response> {
  const { env, deps } = ctx;
  const body = await readJson(ctx.request);
  if (!body || typeof body.token !== "string" || body.token.length > 200) return badRequest();
  if (!(await microsoftConfig(env)) || !(await refreshKey(ctx))) return json({ error: "not_configured" }, 503);
  const now = deps.now();
  const limited = await acceptLimit(ctx, body.token, now);
  if (limited) return limited;
  const invitation = await findInvitation(ctx, body.token, now);
  const requirement = invitation ? await microsoftRequirement(env.DB, invitation) : null;
  if (!invitation || requirement !== "microsoft_required") {
    log(deps, "invitation_attempt", { org: invitation?.org_id, result: "refused", ip: ctx.ip });
    return requirement === "operator_recovery" ? json({ error: "operator_recovery" }, 409) : unavailable();
  }
  // A recovery of a person in other organizations waits for their consent (W3c).
  if (invitation.purpose === "recovery" && (await consentPending(env.DB, invitation.id))) {
    log(deps, "invitation_attempt", { org: invitation.org_id, result: "refused", ip: ctx.ip });
    return json({ error: "consent_pending" }, 409);
  }
  let tenant: string;
  let displayName: string | undefined;
  if (invitation.purpose === "invite") {
    const name = normalizeName(body.displayName);
    if (!name) return badRequest("display_name_required");
    const org = await env.DB.prepare("SELECT entra_tid FROM organizations WHERE id = ?1")
      .bind(invitation.org_id)
      .first<{ entra_tid: string }>();
    if (!org?.entra_tid) return unavailable();
    tenant = org.entra_tid;
    displayName = name;
  } else {
    // The person's one link in a tenant still bound (microsoftRequirement counted exactly one).
    const link = await env.DB.prepare(
      "SELECT i.tid FROM microsoft_identities i WHERE i.user_id = ?1 AND EXISTS (SELECT 1 FROM organizations o WHERE o.entra_tid = i.tid)",
    )
      .bind(invitation.user_id)
      .first<{ tid: string }>();
    if (!link) return unavailable();
    tenant = link.tid;
  }
  const url = await newLogin(ctx, {
    purpose: invitation.purpose === "invite" ? "accept" : "recover",
    tenant,
    tid: tenant,
    sessionHash: null,
    userId: invitation.user_id,
    returnTo: "/",
    invitationId: invitation.id,
    ...(displayName ? { displayName } : {}),
  });
  log(deps, "invitation_attempt", { org: invitation.org_id, result: "ok", ip: ctx.ip });
  return json({ url, purpose: invitation.purpose, organization: invitation.org_name });
}

interface LoginRow {
  cookie_hash: string;
  invitation_id: string | null;
  display_name: string | null;
  ip: string;
  verifier: string;
  nonce_hash: string;
  purpose: string;
  tid: string | null;
  session_hash: string | null;
  user_id: string | null;
  return_path: string;
}

/** A 303 to `to`: the sign-in page with a generic outcome, or where the person was going. */
function seeOther(to: string): Response {
  return new Response(null, { status: 303, headers: { location: to, "cache-control": "no-store" } });
}

/** The statement that stores a refresh token as a new generation of the identity's grant, checked now. */
function grantStatement(ctx: Ctx, tid: string, oid: string, sealed: Sealed): D1PreparedStatement {
  return ctx.env.DB.prepare(
    `INSERT INTO microsoft_grants (tid, oid, kid, nonce, ct, generation, ok_at) VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6)
     ON CONFLICT (tid, oid) DO UPDATE SET kid = excluded.kid, nonce = excluded.nonce, ct = excluded.ct,
       generation = microsoft_grants.generation + 1, ok_at = excluded.ok_at, failing_since = NULL, suspended_at = NULL,
       leased_until = NULL`,
  ).bind(tid, oid, sealed.kid, sealed.nonce, sealed.ct, ctx.deps.now());
}

/**
 * GET /api/auth/microsoft/return?code&state (or ?error&state): the end of every Microsoft login. The pre-login cookie is cleared
 * whatever happens, and Microsoft's own error text is never shown or logged.
 * - Junk (no cookie, no row for the state, another login's cookie, Microsoft's `error=`, a link returned to another session) counts
 *   only against the /24's junk cap, and Microsoft isn't asked.
 * - A real return whose code or token then fails, or a sign-in whose identity isn't linked to anyone, counts in the unknown-ceremony
 *   cap of the address that started the login: it proves nothing about an account of ours.
 */
export async function microsoftReturn(ctx: Ctx): Promise<Response> {
  const { env, deps } = ctx;
  ctx.cookies.push(preLoginCookie("", 0));
  let outcome = "/?signin=failed";
  const failed = (): Response => seeOther(outcome);
  const junk = async (): Promise<Response> => {
    const j = LIMITS.junkPerIp;
    const counted = await hit(env.DB, `junk:${ctx.ip}`, j.limit, j.windowMs, deps.now());
    log(deps, "ms_return", { result: "failed", ip: ctx.ip });
    return seeOther(counted.allowed ? outcome : "/?signin=limited");
  };
  // Counted against the address that started the login (a person's address may change before they return): so logins started
  // elsewhere can't be spent against a shared /24's cap.
  let startedFrom = ctx.ip;
  const unknown = async (user?: string): Promise<Response> => {
    const u = LIMITS.unknownCeremoniesPerIp;
    await hit(env.DB, `fail-unknown-cap:${startedFrom}`, u.limit, u.windowMs, deps.now());
    log(deps, "ms_return", { user, result: "failed", ip: ctx.ip });
    return failed();
  };

  const config = await microsoftConfig(env);
  const key = await refreshKey(ctx);
  if (!config || !key) return failed();
  const params = ctx.url.searchParams;
  const state = params.get("state");
  const cookie = parseCookies(ctx.request.headers.get("cookie")).get(PRE_LOGIN_COOKIE);
  if (!state || !STATE.test(state)) return junk();
  const now = deps.now();
  // Consumed first, right or wrong, also when the cookie is missing: a state answers one return, so a return URL carried to
  // another browser (a person talked into pasting it back) can't be used after a failed try.
  const row = await env.DB.prepare(
    `DELETE FROM oidc_logins WHERE state_hash = ?1 AND expires_at > ?2
     RETURNING cookie_hash, ip, verifier, nonce_hash, purpose, tid, session_hash, user_id, return_path, invitation_id, display_name`,
  )
    .bind(await sha256Hex(state), now)
    .first<LoginRow>();
  if (!row || !cookie || !STATE.test(cookie) || row.cookie_hash !== (await sha256Hex(cookie))) return junk();
  if (row.purpose === "link") outcome = "/?link=failed";
  else if (row.purpose === "accept" || row.purpose === "recover") outcome = "/invite?microsoft=failed";
  else if (row.purpose !== "sign-in") return junk();
  startedFrom = row.ip;
  const code = params.get("code");
  if (params.has("error") || !code || code.length > 4096) return junk();

  if (row.purpose === "accept" || row.purpose === "recover") {
    if (!row.tid || !row.invitation_id) return junk();
    return invitationReturn(ctx, config, key, row as LoginRow & { tid: string; invitation_id: string }, code, unknown, failed);
  }

  if (row.purpose === "link") {
    // The session that started the link, still signed in as the same person: the presented cookie is the one the login was bound to
    // (a rotation while reading it this request moved the row to ctx's ID, which is the one changed below).
    const signedIn = ctx.session ?? ctx.linkOnly;
    const presented = presentedSessionId(ctx.request);
    if (!signedIn || !presented || row.session_hash !== (await sha256Hex(presented)) || row.user_id !== signedIn.userId || !row.tid) {
      return junk();
    }
    const redeemed = await redeemCode(config, deps, row.tid, code, row.verifier);
    if (redeemed.kind !== "ok") return unknown(signedIn.userId);
    const checked = await verifyIdToken(env.DB, deps, config, redeemed.idToken, { nonceHash: row.nonce_hash, tenant: row.tid });
    if (!checked.ok) return unknown(signedIn.userId);
    const { tid, oid } = checked.identity;
    const sealed = await sealText(key, refreshContext(tid, oid), redeemed.refreshToken);
    const id = randomToken(32);
    try {
      // One transaction, all or nothing:
      // - a new ID for the session (credentials changed), which must still be there: a guard fails the batch if it isn't (signed
      //   out everywhere, say, while the person was at Microsoft). Its sign-in time and method are kept: a link proves the identity,
      //   it isn't a sign-in (re-authenticating is its own step), and the session keeps any tenant it was signed in with;
      // - a guard that the person is still a member, not suspended, of an organization bound to this tenant;
      // - the link, which the database refuses if the identity is anyone's already or the person has one in this tenant;
      // - its grant.
      await env.DB.batch([
        env.DB.prepare("UPDATE sessions SET id_hash = ?2, last_seen_at = ?3, rotate = 0 WHERE id_hash = ?1 AND user_id = ?4").bind(
          signedIn.idHash,
          await sha256Hex(id),
          now,
          signedIn.userId,
        ),
        env.DB.prepare("SELECT json(CASE WHEN changes() = 0 THEN 'session gone' ELSE '{}' END)"),
        env.DB.prepare(
          `SELECT json(CASE WHEN EXISTS (SELECT 1 FROM memberships m JOIN organizations o ON o.id = m.org_id
                                         WHERE m.user_id = ?1 AND m.suspended_at IS NULL AND o.entra_tid = ?2)
                       THEN '{}' ELSE 'no longer a member' END)`,
        ).bind(signedIn.userId, tid),
        env.DB.prepare("INSERT INTO microsoft_identities (tid, oid, user_id, created_at) VALUES (?1, ?2, ?3, ?4)").bind(
          tid,
          oid,
          signedIn.userId,
          now,
        ),
        grantStatement(ctx, tid, oid, sealed),
      ]);
    } catch {
      log(deps, "ms_link", { user: signedIn.userId, result: "refused", ip: ctx.ip });
      return failed();
    }
    const expires = await env.DB.prepare("SELECT expires_at FROM sessions WHERE id_hash = ?1")
      .bind(await sha256Hex(id))
      .first<{ expires_at: number }>();
    if (expires) ctx.cookies.push(sessionCookie(id, (expires.expires_at - now) / 1000));
    log(deps, "ms_link", { user: signedIn.userId, result: "ok", ip: ctx.ip });
    return seeOther("/");
  }

  const redeemed = await redeemCode(config, deps, ORGANIZATIONS, code, row.verifier);
  if (redeemed.kind !== "ok") return unknown();
  const checked = await verifyIdToken(env.DB, deps, config, redeemed.idToken, { nonceHash: row.nonce_hash, tenant: null });
  if (!checked.ok) return unknown();
  const { tid, oid } = checked.identity;
  const link = await env.DB.prepare("SELECT user_id FROM microsoft_identities WHERE tid = ?1 AND oid = ?2")
    .bind(tid, oid)
    .first<{ user_id: string }>();
  if (!link) return unknown();
  // Admitted somewhere with this sign-in (its grant counts as just checked): an organization of this tenant first.
  const { admitted } = await admissionOf(env.DB, link.user_id, { method: "microsoft", msTid: tid }, now, tid);
  const org = admitted.find((o) => o.entra_tid === tid) ?? admitted[0];
  if (!org) {
    log(deps, "ms_signin", { user: link.user_id, result: "refused", ip: ctx.ip });
    return failed();
  }
  const sealed = await sealText(key, refreshContext(tid, oid), redeemed.refreshToken);
  const { statement, cookie: sessionSet } = await newSessionStatement(env.DB, deps, link.user_id, org.id, tid);
  // The session the browser presented ends: by the ID it sent and, where reading it just rotated it, by the new one.
  const presented = presentedSessionId(ctx.request);
  const current = ctx.session ?? ctx.linkOnly;
  const stale = new Set([...(presented ? [await sha256Hex(presented)] : []), ...(current ? [current.idHash] : [])]);
  await env.DB.batch([
    grantStatement(ctx, tid, oid, sealed),
    ...[...stale].map((hash) => env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?1").bind(hash)),
    statement,
  ]);
  ctx.cookies.push(sessionSet);
  log(deps, "ms_signin", { user: link.user_id, org: org.id, result: "ok", ip: ctx.ip });
  return seeOther(row.return_path);
}

/**
 * The end of an invitation or recovery done with Microsoft (W4b). The invitation is checked again and used up in the same
 * transaction as what it is for (a guard fails the batch if another request used it first):
 * - an invitation: the token's tenant must be the organization's. An identity linked already gets the membership added to the
 *   person it is linked to (the database refuses it if they are a member already); a new one becomes a new person, with the name
 *   typed on the invitation page and the invited address, linked to it. Never matched by email.
 * - a recovery: the identity must be the person's own link. Every session and passkey they had is revoked, and they are signed in
 *   with Microsoft; a new passkey can be added from there.
 */
async function invitationReturn(
  ctx: Ctx,
  config: MicrosoftConfig,
  key: TokenKey,
  row: { tid: string; invitation_id: string; verifier: string; nonce_hash: string; purpose: string; display_name: string | null },
  code: string,
  unknown: (user?: string) => Promise<Response>,
  failed: () => Response,
): Promise<Response> {
  const { env, deps } = ctx;
  const now = deps.now();
  const redeemed = await redeemCode(config, deps, row.tid, code, row.verifier);
  if (redeemed.kind !== "ok") return unknown();
  const checked = await verifyIdToken(env.DB, deps, config, redeemed.idToken, { nonceHash: row.nonce_hash, tenant: row.tid });
  if (!checked.ok) return unknown();
  const { tid, oid } = checked.identity;
  const invitation = await findInvitationById(ctx, row.invitation_id, now);
  const expected = row.purpose === "accept" ? "invite" : "recovery";
  if (!invitation || invitation.purpose !== expected || (await microsoftRequirement(env.DB, invitation)) !== "microsoft_required") {
    log(deps, "invitation_attempt", { result: "refused", ip: ctx.ip });
    return failed();
  }
  const linked = await env.DB.prepare("SELECT user_id FROM microsoft_identities WHERE tid = ?1 AND oid = ?2")
    .bind(tid, oid)
    .first<{ user_id: string }>();
  const sealed = await sealText(key, refreshContext(tid, oid), redeemed.refreshToken);
  // The consent rule rides in the claim itself (W3c), as in the passkey acceptance.
  const claim = env.DB.prepare(
    `UPDATE invitations SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL AND voided_at IS NULL AND expires_at > ?2 AND ${CONSENTED}`,
  ).bind(invitation.id, now);
  const claimGuard = env.DB.prepare("SELECT json(CASE WHEN changes() = 0 THEN 'invitation already used' ELSE '{}' END)");
  // The tenant is checked again in the same transaction: an acceptance needs the organization still bound to this login's tenant
  // (not rebound in the 10 minutes); a recovery, some organization still bound to it.
  const tenantGuard =
    invitation.purpose === "invite"
      ? env.DB.prepare(
          "SELECT json(CASE WHEN (SELECT entra_tid FROM organizations WHERE id = ?1) = ?2 THEN '{}' ELSE 'organization rebound' END)",
        ).bind(invitation.org_id, tid)
      : env.DB.prepare(
          "SELECT json(CASE WHEN EXISTS (SELECT 1 FROM organizations WHERE entra_tid = ?1) THEN '{}' ELSE 'tenant unbound' END)",
        ).bind(tid);
  const presented = presentedSessionId(ctx.request);
  const current = ctx.session ?? ctx.linkOnly;
  const stale = new Set([...(presented ? [await sha256Hex(presented)] : []), ...(current ? [current.idHash] : [])]);
  const endStale = [...stale].map((hash) => env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?1").bind(hash));
  let userId: string;
  let statements: D1PreparedStatement[];
  if (invitation.purpose === "recovery") {
    if (!linked || linked.user_id !== invitation.user_id) {
      log(deps, "recovery_complete", { user: invitation.user_id ?? undefined, org: invitation.org_id, result: "refused", ip: ctx.ip });
      return failed();
    }
    userId = linked.user_id;
    statements = [
      claim,
      claimGuard,
      tenantGuard,
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1").bind(userId),
      env.DB.prepare("DELETE FROM passkey_credentials WHERE user_id = ?1").bind(userId),
      // Every agent the person allowed ends with the recovery, as with a passkey's (auth.ts).
      ...(agentsOn(env) ? endPersonGrants(env.DB, userId, "recovery", now) : []),
      grantStatement(ctx, tid, oid, sealed),
      ...endStale,
    ];
  } else if (linked) {
    userId = linked.user_id;
    statements = [
      claim,
      claimGuard,
      tenantGuard,
      env.DB.prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, ?3, ?4)").bind(
        userId,
        invitation.org_id,
        invitation.role,
        now,
      ),
      grantStatement(ctx, tid, oid, sealed),
      ...endStale,
    ];
  } else {
    if (!row.display_name) return failed();
    userId = crypto.randomUUID();
    statements = [
      claim,
      claimGuard,
      tenantGuard,
      env.DB.prepare("INSERT INTO users (id, email, display_name, created_at) VALUES (?1, ?2, ?3, ?4)").bind(
        userId,
        invitation.email,
        row.display_name,
        now,
      ),
      env.DB.prepare("INSERT INTO microsoft_identities (tid, oid, user_id, created_at) VALUES (?1, ?2, ?3, ?4)").bind(
        tid,
        oid,
        userId,
        now,
      ),
      grantStatement(ctx, tid, oid, sealed),
      env.DB.prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, ?3, ?4)").bind(
        userId,
        invitation.org_id,
        invitation.role,
        now,
      ),
      ...endStale,
    ];
  }
  const { statement: sessionStatement, cookie } = await newSessionStatement(env.DB, deps, userId, invitation.org_id, tid);
  try {
    await env.DB.batch([...statements, sessionStatement]);
  } catch {
    log(deps, invitation.purpose === "invite" ? "invitation_accept" : "recovery_complete", {
      user: userId,
      org: invitation.org_id,
      result: "failed",
      ip: ctx.ip,
    });
    return failed();
  }
  ctx.cookies.push(cookie);
  log(deps, invitation.purpose === "invite" ? "invitation_accept" : "recovery_complete", {
    user: userId,
    org: invitation.org_id,
    result: "ok",
    ip: ctx.ip,
  });
  if (invitation.purpose === "recovery") await tellRecovered(ctx, userId, invitation.org_id);
  return seeOther("/");
}
