import type { AuthenticationResponseJSON, AuthenticatorTransport, RegistrationResponseJSON } from "@simplewebauthn/server";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { admissionOf, CONSENTED, consentPending, microsoftRequirement } from "./admission.ts";
import { challengeOf, consumeChallenge, issueChallenge } from "./challenges.ts";
import { LIMITS, type Role } from "./constants.ts";
import { badRequest, type Ctx, forbidden, notFound, readJson, tooMany, unauthorized } from "./ctx.ts";
import { agentsOn } from "./env.ts";
import { endPersonGrants } from "./grants.ts";
import { clearFailures, failureWait, hit, peekLimit, recordFailure, sweep } from "./limits.ts";
import { log } from "./log.ts";
import { delivery, recoveredMail, send } from "./mail.ts";
import { clearedCookie, newSessionStatement, presentedSessionId, rotate } from "./session.ts";
import { json, normalizeName, sha256Hex, toBase64Url, utf8 } from "./util.ts";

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

/** POST /api/auth/options: the start of a sign-in. The credentials are discoverable, so the options never name any and the answer is the
 * same for every caller; no address is sent or kept. A start is refused from a /24 that has had 10 failed ceremonies with a known credential (or 100 with unknown ones) in 10 minutes, or 20
 * starts in 10 minutes. */
export async function signInOptions(ctx: Ctx): Promise<Response> {
  const { env, deps } = ctx;
  const body = await readJson(ctx.request);
  if (!body) return badRequest();
  const now = deps.now();
  const cap = LIMITS.failedCeremoniesPerIp;
  const unknown = LIMITS.unknownCeremoniesPerIp;
  const capped = Math.max(
    await peekLimit(env.DB, `fail-cap:${ctx.ip}`, cap.limit, cap.windowMs, now),
    await peekLimit(env.DB, `fail-unknown-cap:${ctx.ip}`, unknown.limit, unknown.windowMs, now),
  );
  if (capped > 0) {
    log(deps, "signin_start", { result: "limited", ip: ctx.ip });
    return tooMany(capped);
  }
  const starts = await hit(env.DB, `signin-ip:${ctx.ip}`, LIMITS.signinStartsPerIp.limit, LIMITS.signinStartsPerIp.windowMs, now);
  if (!starts.allowed) {
    log(deps, "signin_start", { result: "limited", ip: ctx.ip });
    return tooMany(starts.retryAfter);
  }
  await sweep(env.DB, now);
  const options = await generateAuthenticationOptions({ rpID: env.RP_ID, userVerification: "required" });
  await issueChallenge(env.DB, options.challenge, "authenticate", {}, now);
  log(deps, "signin_start", { result: "ok", ip: ctx.ip });
  return json({ options });
}

/** POST /api/auth/verify. Only a real ceremony that fails counts: one whose challenge was issued and is consumed here, and whose
 * verification then fails. Junk (no credential ID, no challenge, a challenge that was never issued, expired or already used) is refused alike
 * and counts for nothing, so a neighbour on a shared /24 can't slow anyone down by posting it. A failed ceremony adds a growing delay for
 * that credential from that truncated address only (1 s, 2 s, 4 s ...), and a looser cap for the whole /24. Nothing is ever locked. */
export async function signInVerify(ctx: Ctx): Promise<Response> {
  const { env, deps } = ctx;
  const now = deps.now();
  const body = await readJson(ctx.request);
  if (!body) return badRequest();
  const response = body.response as AuthenticationResponseJSON | undefined;
  const challenge = challengeOf(response);
  const credentialId = typeof response?.id === "string" && response.id.length > 0 && response.id.length <= 1024 ? response.id : null;
  const refuse = (user?: string): Response => {
    log(deps, "signin", { user, result: "failed", ip: ctx.ip });
    return json({ error: "signin_failed" }, 401);
  };
  // Junk counts for nothing against anyone's sign-in, but it is throttled per /24 (300 per 10 minutes) so it can't be posted without end.
  const junk = async (): Promise<Response> => {
    const j = LIMITS.junkPerIp;
    const counted = await hit(env.DB, `junk:${ctx.ip}`, j.limit, j.windowMs, deps.now());
    return counted.allowed ? refuse() : tooMany(counted.retryAfter);
  };
  if (!response || !credentialId || !challenge) return junk();
  const delayKey = `fail:${ctx.ip}:${await sha256Hex(credentialId)}`;
  const cap = LIMITS.failedCeremoniesPerIp;
  const wait = Math.max(
    await failureWait(env.DB, delayKey, now),
    await peekLimit(env.DB, `fail-cap:${ctx.ip}`, cap.limit, cap.windowMs, now),
  );
  if (wait > 0) return tooMany(wait);
  // Consumed before anything else: a challenge answers one request, right or wrong. One that isn't there is junk, not a failed ceremony.
  if (!(await consumeChallenge(env.DB, challenge, "authenticate", now))) return junk();
  // A failure delays that credential from that address. It counts towards the /24's cap of 10 only if the credential exists (a bad signature, a
  // user-handle mismatch): ten made-up credential IDs prove nothing about anyone, so they have their own, much higher cap.
  const fail = async (user?: string, known = true): Promise<Response> => {
    const at = deps.now();
    await recordFailure(env.DB, delayKey, at);
    const which = known ? cap : LIMITS.unknownCeremoniesPerIp;
    await hit(env.DB, `${known ? "fail-cap" : "fail-unknown-cap"}:${ctx.ip}`, which.limit, which.windowMs, at);
    return refuse(user);
  };
  const row = await env.DB.prepare("SELECT id, user_id, public_key, counter, transports FROM passkey_credentials WHERE id = ?1")
    .bind(credentialId)
    .first<CredentialRow>();
  if (!row) return fail(undefined, false);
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
  // Admitted somewhere with a passkey (W4b admission), or at least able to link with Microsoft to be: then the session is link-only
  // until they do. Anyone else is refused rather than given a session that would end at its first request.
  const { admitted, linkRequired } = await admissionOf(env.DB, row.user_id, { method: "passkey", msTid: null }, now);
  if (admitted.length === 0 && linkRequired.length === 0) {
    log(deps, "signin", { user: row.user_id, result: "refused", ip: ctx.ip });
    return forbidden();
  }
  const activeOrg = admitted[0]?.id ?? null;
  const info = verified.authenticationInfo;
  const { statement, cookie } = await newSessionStatement(env.DB, deps, row.user_id, activeOrg);
  // The session the browser presented ends: by the ID it sent and, where reading it this request just rotated it, by the new one.
  const presented = presentedSessionId(ctx.request);
  const current = ctx.session ?? ctx.linkOnly;
  const stale = new Set([...(presented ? [await sha256Hex(presented)] : []), ...(current ? [current.idHash] : [])]);
  await env.DB.batch([
    env.DB.prepare("UPDATE passkey_credentials SET counter = ?2, device_type = ?3, backed_up = ?4, last_used_at = ?5 WHERE id = ?1").bind(
      row.id,
      info.newCounter,
      info.credentialDeviceType,
      info.credentialBackedUp ? 1 : 0,
      now,
    ),
    ...[...stale].map((hash) => env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?1").bind(hash)),
    statement,
  ]);
  await clearFailures(env.DB, delayKey);
  // After any rotation's cookie (pushed while reading the session): the browser keeps the last one set, this new session's.
  ctx.cookies.push(cookie);
  log(deps, "signin", { user: row.user_id, org: activeOrg ?? undefined, result: "ok", ip: ctx.ip });
  return json({ ok: true });
}

// ----------------------------------------------------------------------------------------------- invitation and recovery

export interface InvitationRow {
  id: string;
  purpose: "invite" | "recovery";
  org_id: string;
  email: string;
  role: Role | null;
  user_id: string | null;
  org_name: string;
  /** 1 for a recovery the operator issued (migration 0006). */
  by_operator: number;
}

export const unavailable = (): Response => json({ error: "invitation_unavailable" }, 400);

export async function findInvitation(ctx: Ctx, token: string, now: number): Promise<InvitationRow | null> {
  return usable(ctx, "i.token_hash = ?1", await sha256Hex(token), now);
}

/** The same, by the invitation's ID (a Microsoft login that started from it, W4b). */
export function findInvitationById(ctx: Ctx, id: string, now: number): Promise<InvitationRow | null> {
  return usable(ctx, "i.id = ?1", id, now);
}

async function usable(ctx: Ctx, where: "i.token_hash = ?1" | "i.id = ?1", key: string, now: number): Promise<InvitationRow | null> {
  const row = await ctx.env.DB.prepare(
    `SELECT i.id, i.purpose, i.org_id, i.email, i.role, i.user_id, i.by_operator, o.name AS org_name
       FROM invitations i JOIN organizations o ON o.id = i.org_id
      WHERE ${where} AND i.used_at IS NULL AND i.voided_at IS NULL AND i.expires_at > ?2`,
  )
    .bind(key, now)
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
export async function acceptLimit(ctx: Ctx, token: string, now: number): Promise<Response | null> {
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
  // An invitation into an Entra-bound organization, or a recovery of a person with a Microsoft link, is done with Microsoft (W4b).
  const microsoft = await microsoftRequirement(env.DB, invitation);
  if (microsoft) {
    log(deps, "invitation_attempt", { org: invitation.org_id, result: "refused", ip: ctx.ip });
    return json({ error: microsoft, purpose: invitation.purpose, organization: invitation.org_name }, 409);
  }
  // A recovery of a person in other organizations waits for their consent (W3c).
  if (invitation.purpose === "recovery" && (await consentPending(env.DB, invitation.id))) {
    log(deps, "invitation_attempt", { org: invitation.org_id, result: "refused", ip: ctx.ip });
    return json({ error: "consent_pending", purpose: invitation.purpose, organization: invitation.org_name }, 409);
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
  // Checked again: the organization may have been bound to a tenant, or the person linked, since the options were given.
  const microsoft = await microsoftRequirement(env.DB, invitation);
  if (microsoft) {
    log(deps, "invitation_attempt", { org: invitation.org_id, result: "refused", ip: ctx.ip });
    return json({ error: microsoft }, 409);
  }
  if (invitation.purpose === "recovery" && (await consentPending(env.DB, invitation.id))) {
    log(deps, "invitation_attempt", { org: invitation.org_id, result: "refused", ip: ctx.ip });
    return json({ error: "consent_pending" }, 409);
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
  // Single use: whoever flips used_at from NULL wins. The claim rides in the same transaction as what the invitation is for, followed by a
  // statement that raises an error if the claim changed no row (json() of a non-JSON text), which rolls the whole batch back. A failed
  // batch therefore leaves the invitation unused, and two requests at once can't both get through.
  // The consent rule rides in the claim itself (W3c): a refusal or a new membership landing after the checks above fails the batch.
  const claim = env.DB.prepare(
    `UPDATE invitations SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL AND voided_at IS NULL AND expires_at > ?2 AND ${CONSENTED}`,
  ).bind(invitation.id, now);
  const claimGuard = env.DB.prepare("SELECT json(CASE WHEN changes() = 0 THEN 'invitation already used' ELSE '{}' END)");
  const credential = verified.registrationInfo.credential;
  const { statement: sessionStatement, cookie } = await newSessionStatement(env.DB, deps, binding.user, invitation.org_id);
  // The session the browser presented, if any, ends: by the ID it sent and, where reading it this request rotated it, the new one.
  const presented = presentedSessionId(ctx.request);
  const current = ctx.session ?? ctx.linkOnly;
  const stale = new Set([...(presented ? [await sha256Hex(presented)] : []), ...(current ? [current.idHash] : [])]);
  const endStale = [...stale].map((hash) => env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?1").bind(hash));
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
        claim,
        claimGuard,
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
        ...endStale,
        sessionStatement,
      ]);
    } else {
      // Recovery: every session and every passkey the person had goes, and the new passkey is the only one; every agent they
      // allowed ends too, as whoever had the account may have allowed one (ADR-0011).
      await env.DB.batch([
        claim,
        claimGuard,
        env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1").bind(binding.user),
        env.DB.prepare("DELETE FROM passkey_credentials WHERE user_id = ?1").bind(binding.user),
        ...(agentsOn(env) ? endPersonGrants(env.DB, binding.user, "recovery", now) : []),
        insertCredential,
        ...endStale,
        sessionStatement,
      ]);
    }
  } catch {
    log(deps, "invitation_accept", { user: binding.user, org: invitation.org_id, result: "failed", ip: ctx.ip });
    return unavailable();
  }
  ctx.cookies.push(cookie);
  // An operator's recovery is logged as such, so the operator's own record can be tied to it.
  const event =
    invitation.purpose === "invite"
      ? "invitation_accept"
      : invitation.by_operator === 1
        ? "operator_recovery_complete"
        : "recovery_complete";
  log(deps, event, { user: binding.user, org: invitation.org_id, result: "ok", ip: ctx.ip });
  if (invitation.purpose === "recovery") await tellRecovered(ctx, binding.user, invitation.org_id);
  return json({ ok: true });
}

/** A completed recovery is told to the person's address (W7 blocker 2), so a recovery they didn't ask for doesn't go unnoticed. A mail that
 * doesn't go is logged; the recovery stands. Without mail (a local portal) nothing is sent. */
export async function tellRecovered(ctx: Ctx, userId: string, orgId: string): Promise<void> {
  const { env, deps } = ctx;
  if (delivery(env) !== "email") return;
  const user = await env.DB.prepare("SELECT email FROM users WHERE id = ?1").bind(userId).first<{ email: string }>();
  if (!user || !(await send(env, user.email, recoveredMail({ origin: env.PORTAL_ORIGIN })))) {
    log(deps, "recovery_notice", { user: userId, org: orgId, result: "failed", ip: ctx.ip });
  }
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

// ------------------------------------------------------------------------------------------- the person's own passkeys

/** A credential ID as WebAuthn makes it: base64url, at most 1,023 bytes. */
const CREDENTIAL_ID = /^[A-Za-z0-9_-]{1,1364}$/;

/** GET /api/passkeys: the signed-in person's own passkeys, oldest first. Public facts only: the ID (which the browser has anyway),
 * when it was made and last used, and whether it syncs between devices (the backup flag). Never a key, counter or transport. */
export async function listPasskeys(ctx: Ctx): Promise<Response> {
  const { env, session } = ctx;
  if (!session) return unauthorized();
  const { results } = await env.DB.prepare(
    "SELECT id, created_at, last_used_at, backed_up FROM passkey_credentials WHERE user_id = ?1 ORDER BY created_at, id",
  )
    .bind(session.userId)
    .all<{ id: string; created_at: number; last_used_at: number | null; backed_up: number }>();
  return json({
    passkeys: results.map((r) => ({
      id: r.id,
      createdAt: new Date(r.created_at).toISOString(),
      lastUsedAt: r.last_used_at === null ? null : new Date(r.last_used_at).toISOString(),
      synced: r.backed_up === 1,
    })),
  });
}

/**
 * DELETE /api/passkeys/:id: removes one of the person's own passkeys, for a device that is lost or no longer used. Needs a sign-in in
 * the last 5 minutes, as adding one does. The last passkey never goes (409 `last_passkey`): the person would be locked out. The rule
 * is in the statement itself, so two removals at once can't both pass it. Which session a passkey signed in is not recorded, so a
 * removal ends every other session of the person, in the same transaction; this one gets a new ID (the credentials changed).
 * Another person's passkey, or one that doesn't exist, is 404 alike.
 */
export async function removePasskey(ctx: Ctx, credentialId: string): Promise<Response> {
  const { env, deps, session } = ctx;
  if (!session) return unauthorized();
  const now = deps.now();
  if (now - session.signedInAt > LIMITS.reauthMs) {
    log(deps, "passkey_remove", { user: session.userId, org: session.orgId, result: "refused", ip: ctx.ip });
    return json({ error: "reauthentication_required" }, 403);
  }
  if (!CREDENTIAL_ID.test(credentialId)) return notFound();
  const mine = await env.DB.prepare("SELECT 1 AS found FROM passkey_credentials WHERE id = ?1 AND user_id = ?2")
    .bind(credentialId, session.userId)
    .first<{ found: number }>();
  if (!mine) return notFound();
  const results = await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM passkey_credentials WHERE id = ?1 AND user_id = ?2
         AND (SELECT count(*) FROM passkey_credentials WHERE user_id = ?2) > 1`,
    ).bind(credentialId, session.userId),
    // Only once the passkey is gone (it was the person's own, checked above): every other session of theirs goes with it.
    env.DB.prepare(
      `DELETE FROM sessions WHERE user_id = ?1 AND id_hash <> ?2
         AND NOT EXISTS (SELECT 1 FROM passkey_credentials WHERE id = ?3)`,
    ).bind(session.userId, session.idHash, credentialId),
  ]);
  if ((results[0]?.meta.changes ?? 0) === 0) {
    log(deps, "passkey_remove", { user: session.userId, org: session.orgId, result: "refused", ip: ctx.ip });
    return json({ error: "last_passkey" }, 409);
  }
  const row = await env.DB.prepare("SELECT expires_at FROM sessions WHERE id_hash = ?1")
    .bind(session.idHash)
    .first<{ expires_at: number }>();
  if (row) ctx.cookies.push((await rotate(env.DB, deps, session.idHash, row.expires_at, {})).cookie);
  log(deps, "passkey_remove", { user: session.userId, org: session.orgId, result: "ok", ip: ctx.ip });
  return json({ ok: true });
}

// --------------------------------------------------------------------------------------------------------------- sign-out

export async function signOut(ctx: Ctx): Promise<Response> {
  const { env, deps, session, linkOnly } = ctx;
  const signedIn = session ?? linkOnly;
  if (signedIn) {
    await env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?1").bind(signedIn.idHash).run();
    log(deps, "signout", { user: signedIn.userId, org: session?.orgId, result: "ok", ip: ctx.ip });
  }
  ctx.cookies.push(clearedCookie());
  return json({ ok: true });
}

export async function signOutEverywhere(ctx: Ctx): Promise<Response> {
  const { env, deps, session, linkOnly } = ctx;
  const signedIn = session ?? linkOnly;
  if (!signedIn) return unauthorized();
  // Everywhere includes the agents the person allowed (ADR-0011): each is a way in on their behalf.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1").bind(signedIn.userId),
    ...(agentsOn(env) ? endPersonGrants(env.DB, signedIn.userId, "signed-out", deps.now()) : []),
  ]);
  ctx.cookies.push(clearedCookie());
  log(deps, "signout_everywhere", { user: signedIn.userId, org: session?.orgId, result: "ok", ip: ctx.ip });
  return json({ ok: true });
}
