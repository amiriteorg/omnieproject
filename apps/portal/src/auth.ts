import type { AuthenticationResponseJSON, AuthenticatorTransport, RegistrationResponseJSON } from "@simplewebauthn/server";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { challengeOf, consumeChallenge, issueChallenge } from "./challenges.ts";
import { LIMITS, type Role } from "./constants.ts";
import { badRequest, type Ctx, forbidden, readJson, tooMany, unauthorized } from "./ctx.ts";
import { clearFailures, failureWait, hit, recordFailure, sweep } from "./limits.ts";
import { log } from "./log.ts";
import { clearedCookie, newSessionStatement, presentedSessionId, rotate } from "./session.ts";
import { json, normalizeEmail, normalizeName, sha256Hex, toBase64Url, utf8 } from "./util.ts";

/** The user handle of a passkey is the user's ID (so a discoverable sign-in tells which person it is for). */
const userHandle = (userId: string): Uint8Array<ArrayBuffer> => utf8(userId);

interface CredentialRow {
  id: string;
  user_id: string;
  public_key: ArrayBuffer;
  counter: number;
  transports: string;
}

function storedCredential(row: CredentialRow) {
  return {
    id: row.id,
    publicKey: new Uint8Array(row.public_key),
    counter: row.counter,
    transports: JSON.parse(row.transports) as AuthenticatorTransport[],
  };
}

// ---------------------------------------------------------------------------------------------------------------- sign-in

/** POST /api/auth/options: the start of a sign-in. The answer is the same whether or not the address (if one is sent) belongs to anyone:
 * the credentials are discoverable, so the options never name any. The address only keys the limit of 5 starts per 10 minutes. */
export async function signInOptions(ctx: Ctx): Promise<Response> {
  const { env, deps } = ctx;
  const body = await readJson(ctx.request);
  if (!body) return badRequest();
  const now = deps.now();
  const wait = await failureWait(env.DB, `fail:${ctx.ip}`, now);
  if (wait > 0) {
    log(deps, "signin_start", { result: "limited", ip: ctx.ip });
    return tooMany(wait);
  }
  const limits = [await hit(env.DB, `signin-ip:${ctx.ip}`, LIMITS.signinStartsPerIp.limit, LIMITS.signinStartsPerIp.windowMs, now)];
  if (body.email !== undefined && body.email !== "") {
    const email = normalizeEmail(body.email);
    if (!email) return badRequest("invalid_email");
    limits.push(
      await hit(
        env.DB,
        `signin:${await sha256Hex(email)}`,
        LIMITS.signinStartsPerAddress.limit,
        LIMITS.signinStartsPerAddress.windowMs,
        now,
      ),
    );
  }
  const refused = limits.find((l) => !l.allowed);
  if (refused) {
    log(deps, "signin_start", { result: "limited", ip: ctx.ip });
    return tooMany(refused.retryAfter);
  }
  await sweep(env.DB, now);
  const options = await generateAuthenticationOptions({ rpID: env.RP_ID, userVerification: "required" });
  await issueChallenge(env.DB, options.challenge, "authenticate", {}, now);
  log(deps, "signin_start", { result: "ok", ip: ctx.ip });
  return json({ options });
}

/** POST /api/auth/verify. Every way of failing answers the same, and adds to the failing address's delay (never to an account's). */
export async function signInVerify(ctx: Ctx): Promise<Response> {
  const { env, deps } = ctx;
  const now = deps.now();
  const body = await readJson(ctx.request);
  if (!body) return badRequest();
  const wait = await failureWait(env.DB, `fail:${ctx.ip}`, now);
  if (wait > 0) return tooMany(wait);
  const fail = async (user?: string): Promise<Response> => {
    await recordFailure(env.DB, `fail:${ctx.ip}`, deps.now());
    log(deps, "signin", { user, result: "failed", ip: ctx.ip });
    return json({ error: "signin_failed" }, 401);
  };
  const response = body.response as AuthenticationResponseJSON | undefined;
  const challenge = challengeOf(response);
  if (!response || typeof response.id !== "string" || !challenge) return fail();
  // Consumed before anything else: a challenge answers one request, right or wrong.
  if (!(await consumeChallenge(env.DB, challenge, "authenticate", now))) return fail();
  const row = await env.DB.prepare("SELECT id, user_id, public_key, counter, transports FROM passkey_credentials WHERE id = ?1")
    .bind(response.id)
    .first<CredentialRow>();
  if (!row) return fail();
  const handle = response.response.userHandle;
  if (handle !== undefined && handle !== toBase64Url(userHandle(row.user_id))) return fail(row.user_id);
  let verified: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
  try {
    // Origin, RP ID hash, challenge, type, user presence and verification, and the signature. The counter is compared only when
    // either side's is non-zero (synced passkeys report 0 always), and a counter that did not go up is an error.
    verified = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: env.PORTAL_ORIGIN,
      expectedRPID: env.RP_ID,
      credential: storedCredential(row),
      requireUserVerification: true,
    });
  } catch {
    return fail(row.user_id);
  }
  if (!verified.verified) return fail(row.user_id);
  const membership = await env.DB.prepare(
    "SELECT org_id FROM memberships WHERE user_id = ?1 AND suspended_at IS NULL ORDER BY created_at, org_id LIMIT 1",
  )
    .bind(row.user_id)
    .first<{ org_id: string }>();
  if (!membership) {
    log(deps, "signin", { user: row.user_id, result: "refused", ip: ctx.ip });
    return forbidden();
  }
  const info = verified.authenticationInfo;
  const { statement, cookie } = await newSessionStatement(env.DB, deps, row.user_id, membership.org_id);
  const stale = presentedSessionId(ctx.request);
  await env.DB.batch([
    env.DB.prepare("UPDATE passkey_credentials SET counter = ?2, device_type = ?3, backed_up = ?4, last_used_at = ?5 WHERE id = ?1").bind(
      row.id,
      info.newCounter,
      info.credentialDeviceType,
      info.credentialBackedUp ? 1 : 0,
      now,
    ),
    ...(stale ? [env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?1").bind(await sha256Hex(stale))] : []),
    statement,
  ]);
  await clearFailures(env.DB, `fail:${ctx.ip}`);
  ctx.cookies.push(cookie);
  log(deps, "signin", { user: row.user_id, org: membership.org_id, result: "ok", ip: ctx.ip });
  return json({ ok: true });
}

// ----------------------------------------------------------------------------------------------- invitation and recovery

interface InvitationRow {
  id: string;
  purpose: "invite" | "recovery";
  org_id: string;
  email: string;
  role: Role | null;
  user_id: string | null;
  org_name: string;
}

const unavailable = (): Response => json({ error: "invitation_unavailable" }, 400);

async function findInvitation(ctx: Ctx, token: string, now: number): Promise<InvitationRow | null> {
  const row = await ctx.env.DB.prepare(
    `SELECT i.id, i.purpose, i.org_id, i.email, i.role, i.user_id, o.name AS org_name
       FROM invitations i JOIN organizations o ON o.id = i.org_id
      WHERE i.token_hash = ?1 AND i.used_at IS NULL AND i.expires_at > ?2`,
  )
    .bind(await sha256Hex(token), now)
    .first<InvitationRow>();
  if (!row) return null;
  // An invitation for an address that already has a place in this organization, and a recovery for someone no longer in it, can't be used.
  // They answer as any other unusable invitation does, so the answer never tells whether an address exists.
  if (row.purpose === "invite") {
    const taken = await ctx.env.DB.prepare(
      "SELECT 1 AS x FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ?1 AND u.email = ?2",
    )
      .bind(row.org_id, row.email)
      .first();
    return taken ? null : row;
  }
  const member = await ctx.env.DB.prepare("SELECT 1 AS x FROM memberships WHERE org_id = ?1 AND user_id = ?2")
    .bind(row.org_id, row.user_id)
    .first();
  return member ? row : null;
}

/** The 10-per-token-per-hour limit counts every attempt, for a token that exists and for one that doesn't. */
async function acceptLimit(ctx: Ctx, token: string, now: number): Promise<Response | null> {
  const results = [
    await hit(ctx.env.DB, `accept:${await sha256Hex(token)}`, LIMITS.acceptPerToken.limit, LIMITS.acceptPerToken.windowMs, now),
    await hit(ctx.env.DB, `accept-ip:${ctx.ip}`, LIMITS.acceptPerIp.limit, LIMITS.acceptPerIp.windowMs, now),
  ];
  const refused = results.find((r) => !r.allowed);
  if (!refused) return null;
  log(ctx.deps, "invitation_attempt", { result: "limited", ip: ctx.ip });
  return tooMany(refused.retryAfter);
}

/** POST /api/invitations/accept/options {token, displayName}: the registration ceremony for an invitation or a recovery. */
export async function acceptOptions(ctx: Ctx): Promise<Response> {
  const { env, deps } = ctx;
  const body = await readJson(ctx.request);
  if (!body || typeof body.token !== "string" || body.token.length > 200) return badRequest();
  const now = deps.now();
  const limited = await acceptLimit(ctx, body.token, now);
  if (limited) return limited;
  const invitation = await findInvitation(ctx, body.token, now);
  if (!invitation) {
    log(deps, "invitation_attempt", { result: "refused", ip: ctx.ip });
    return unavailable();
  }
  let userId: string;
  let displayName: string;
  if (invitation.purpose === "recovery") {
    const user = await env.DB.prepare("SELECT id, display_name FROM users WHERE id = ?1")
      .bind(invitation.user_id)
      .first<{ id: string; display_name: string }>();
    if (!user) return unavailable();
    userId = user.id;
    displayName = user.display_name;
  } else {
    const name = normalizeName(body.displayName);
    if (!name) return badRequest("display_name_required");
    userId = crypto.randomUUID();
    displayName = name;
  }
  await sweep(env.DB, now);
  const options = await generateRegistrationOptions({
    rpName: env.RP_NAME,
    rpID: env.RP_ID,
    userName: invitation.email,
    userDisplayName: displayName,
    userID: userHandle(userId),
    attestationType: "none",
    authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
  });
  await issueChallenge(env.DB, options.challenge, "accept", { invitation: invitation.id, user: userId, name: displayName }, now);
  return json({ options, purpose: invitation.purpose, organization: invitation.org_name, role: invitation.role, email: invitation.email });
}

/** POST /api/invitations/accept/verify {token, response}. Verifies the passkey, then, in one transaction, uses the invitation up,
 * makes the person and their membership (or, for a recovery, revokes every session and passkey they had) and starts a session. */
export async function acceptVerify(ctx: Ctx): Promise<Response> {
  const { env, deps } = ctx;
  const body = await readJson(ctx.request);
  if (!body || typeof body.token !== "string" || body.token.length > 200) return badRequest();
  const now = deps.now();
  const limited = await acceptLimit(ctx, body.token, now);
  if (limited) return limited;
  const response = body.response as RegistrationResponseJSON | undefined;
  const challenge = challengeOf(response);
  if (!response || !challenge) return unavailable();
  const binding = await consumeChallenge(env.DB, challenge, "accept", now);
  const invitation = binding ? await findInvitation(ctx, body.token, now) : null;
  if (!binding || !invitation || binding.invitation !== invitation.id || !binding.user || !binding.name) {
    log(deps, "invitation_attempt", { result: "refused", ip: ctx.ip });
    return unavailable();
  }
  let verified: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
  try {
    verified = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: env.PORTAL_ORIGIN,
      expectedRPID: env.RP_ID,
      requireUserVerification: true,
    });
  } catch {
    log(deps, "invitation_attempt", { user: binding.user, org: invitation.org_id, result: "failed", ip: ctx.ip });
    return json({ error: "registration_failed" }, 400);
  }
  if (!verified.verified) return json({ error: "registration_failed" }, 400);
  // Single use: whoever flips used_at from NULL wins; a second request with the same token finds nothing.
  const claimed = await env.DB.prepare(
    "UPDATE invitations SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL AND expires_at > ?2 RETURNING id",
  )
    .bind(invitation.id, now)
    .first();
  if (!claimed) return unavailable();
  const credential = verified.registrationInfo.credential;
  const { statement: sessionStatement, cookie } = await newSessionStatement(env.DB, deps, binding.user, invitation.org_id);
  const insertCredential = env.DB.prepare(
    `INSERT INTO passkey_credentials (id, user_id, public_key, counter, device_type, backed_up, transports, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  ).bind(
    credential.id,
    binding.user,
    credential.publicKey,
    credential.counter,
    verified.registrationInfo.credentialDeviceType,
    verified.registrationInfo.credentialBackedUp ? 1 : 0,
    JSON.stringify(credential.transports ?? []),
    now,
  );
  try {
    if (invitation.purpose === "invite") {
      await env.DB.batch([
        env.DB.prepare("INSERT INTO users (id, email, display_name, created_at) VALUES (?1, ?2, ?3, ?4)").bind(
          binding.user,
          invitation.email,
          binding.name,
          now,
        ),
        insertCredential,
        env.DB.prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, ?3, ?4)").bind(
          binding.user,
          invitation.org_id,
          invitation.role,
          now,
        ),
        sessionStatement,
      ]);
    } else {
      // Recovery: every session and every passkey the person had goes, and the new passkey is the only one.
      await env.DB.batch([
        env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1").bind(binding.user),
        env.DB.prepare("DELETE FROM passkey_credentials WHERE user_id = ?1").bind(binding.user),
        insertCredential,
        sessionStatement,
      ]);
    }
  } catch {
    log(deps, "invitation_accept", { user: binding.user, org: invitation.org_id, result: "failed", ip: ctx.ip });
    return unavailable();
  }
  ctx.cookies.push(cookie);
  log(deps, invitation.purpose === "invite" ? "invitation_accept" : "recovery_complete", {
    user: binding.user,
    org: invitation.org_id,
    result: "ok",
    ip: ctx.ip,
  });
  return json({ ok: true });
}

// ------------------------------------------------------------------------------------------------------- adding a passkey

/** POST /api/passkeys/options: needs a sign-in (a passkey proved) in the last 5 minutes. */
export async function addPasskeyOptions(ctx: Ctx): Promise<Response> {
  const { env, deps, session } = ctx;
  if (!session) return unauthorized();
  const now = deps.now();
  if (now - session.signedInAt > LIMITS.reauthMs) {
    log(deps, "passkey_add", { user: session.userId, org: session.orgId, result: "refused", ip: ctx.ip });
    return json({ error: "reauthentication_required" }, 403);
  }
  const user = await env.DB.prepare("SELECT email FROM users WHERE id = ?1").bind(session.userId).first<{ email: string }>();
  if (!user) return unauthorized();
  const { results } = await env.DB.prepare("SELECT id, transports FROM passkey_credentials WHERE user_id = ?1")
    .bind(session.userId)
    .all<{ id: string; transports: string }>();
  const options = await generateRegistrationOptions({
    rpName: env.RP_NAME,
    rpID: env.RP_ID,
    userName: user.email,
    userDisplayName: session.displayName,
    userID: userHandle(session.userId),
    attestationType: "none",
    excludeCredentials: results.map((r) => ({ id: r.id, transports: JSON.parse(r.transports) as string[] })),
    authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
  });
  await issueChallenge(env.DB, options.challenge, "add-passkey", { user: session.userId }, now);
  return json({ options });
}

/** POST /api/passkeys/verify: stores the new passkey and gives the session a new ID (the credentials changed). */
export async function addPasskeyVerify(ctx: Ctx): Promise<Response> {
  const { env, deps, session } = ctx;
  if (!session) return unauthorized();
  const now = deps.now();
  const body = await readJson(ctx.request);
  if (!body) return badRequest();
  if (now - session.signedInAt > LIMITS.reauthMs) return json({ error: "reauthentication_required" }, 403);
  const response = body.response as RegistrationResponseJSON | undefined;
  const challenge = challengeOf(response);
  if (!response || !challenge) return badRequest();
  const binding = await consumeChallenge(env.DB, challenge, "add-passkey", now);
  if (!binding || binding.user !== session.userId) return badRequest("challenge_invalid");
  let verified: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
  try {
    verified = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: env.PORTAL_ORIGIN,
      expectedRPID: env.RP_ID,
      requireUserVerification: true,
    });
  } catch {
    return json({ error: "registration_failed" }, 400);
  }
  if (!verified.verified) return json({ error: "registration_failed" }, 400);
  const info = verified.registrationInfo;
  try {
    await env.DB.prepare(
      `INSERT INTO passkey_credentials (id, user_id, public_key, counter, device_type, backed_up, transports, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    )
      .bind(
        info.credential.id,
        session.userId,
        info.credential.publicKey,
        info.credential.counter,
        info.credentialDeviceType,
        info.credentialBackedUp ? 1 : 0,
        JSON.stringify(info.credential.transports ?? []),
        now,
      )
      .run();
  } catch {
    return json({ error: "registration_failed" }, 400);
  }
  const row = await env.DB.prepare("SELECT expires_at FROM sessions WHERE id_hash = ?1")
    .bind(session.idHash)
    .first<{ expires_at: number }>();
  if (row) ctx.cookies.push((await rotate(env.DB, deps, session.idHash, row.expires_at, {})).cookie);
  log(deps, "passkey_add", { user: session.userId, org: session.orgId, result: "ok", ip: ctx.ip });
  return json({ ok: true });
}

// --------------------------------------------------------------------------------------------------------------- sign-out

export async function signOut(ctx: Ctx): Promise<Response> {
  const { env, deps, session } = ctx;
  if (session) {
    await env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?1").bind(session.idHash).run();
    log(deps, "signout", { user: session.userId, org: session.orgId, result: "ok", ip: ctx.ip });
  }
  ctx.cookies.push(clearedCookie());
  return json({ ok: true });
}

export async function signOutEverywhere(ctx: Ctx): Promise<Response> {
  const { env, deps, session } = ctx;
  if (!session) return unauthorized();
  await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1").bind(session.userId).run();
  ctx.cookies.push(clearedCookie());
  log(deps, "signout_everywhere", { user: session.userId, org: session.orgId, result: "ok", ip: ctx.ip });
  return json({ ok: true });
}
