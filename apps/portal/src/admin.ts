import { LIMITS, OFFICE_ROLES, type OfficeRole, ROLES, type Role } from "./constants.ts";
import { badRequest, type Ctx, forbidden, notFound, readJson, tooMany, unauthorized } from "./ctx.ts";
import { agentsOn, documentsOn } from "./env.ts";
import { endMembershipGrants } from "./grants.ts";
import { hit } from "./limits.ts";
import { log } from "./log.ts";
import { consentMail, type Delivery, delivery, invitationMail, recoveryMail, send } from "./mail.ts";
import { isOperator } from "./operator.ts";
import { rotate } from "./session.ts";
import { isOrgId, json, normalizeEmail, randomToken, sha256Hex } from "./util.ts";

const isRole = (value: unknown): value is Role => typeof value === "string" && (ROLES as readonly string[]).includes(value);
const isOfficeRole = (value: unknown): value is OfficeRole =>
  typeof value === "string" && (OFFICE_ROLES as readonly string[]).includes(value);

// ------------------------------------------------------------------------------------------------------------ the session

/** GET /api/session: who is signed in, for the web app. Never the session ID. A person who must link with Microsoft first is told
 * which organizations wait for that, and has no active organization. */
export function sessionInfo(ctx: Ctx): Response {
  const s = ctx.session;
  const pending = ctx.linkOnly;
  if (!s && pending) {
    return json({
      user: { id: pending.userId, displayName: pending.displayName },
      organization: null,
      role: null,
      organizations: [],
      linkRequired: pending.linkRequired,
    });
  }
  if (!s) return unauthorized();
  return json({
    user: { id: s.userId, displayName: s.displayName },
    organization: { id: s.orgId, name: s.orgName },
    role: s.role,
    ...(s.officeRole ? { officeRole: s.officeRole } : {}),
    organizations: s.organizations,
    ...(isOperator(ctx.env, s.userId) ? { operator: true } : {}),
    ...(agentsOn(ctx.env) ? { agents: true } : {}),
    ...(documentsOn(ctx.env) ? { documents: true } : {}),
  });
}

/** POST /api/session/organization {organizationId}: the active organization is changed only to one the person belongs to (and isn't
 * suspended in). Whether the organization exists at all is not told: both answers are 403. The session gets a new ID. */
export async function switchOrganization(ctx: Ctx): Promise<Response> {
  const { env, deps, session } = ctx;
  if (!session) return unauthorized();
  const body = await readJson(ctx.request);
  if (!body) return badRequest();
  const target = session.organizations.find((o) => o.id === body.organizationId);
  if (!isOrgId(body.organizationId) || !target) {
    log(deps, "org_switch", { user: session.userId, result: "refused", ip: ctx.ip });
    return forbidden();
  }
  const row = await env.DB.prepare("SELECT expires_at FROM sessions WHERE id_hash = ?1")
    .bind(session.idHash)
    .first<{ expires_at: number }>();
  if (!row) return unauthorized();
  ctx.cookies.push((await rotate(env.DB, deps, session.idHash, row.expires_at, { orgId: target.id })).cookie);
  log(deps, "org_switch", { user: session.userId, org: target.id, result: "ok", ip: ctx.ip });
  return json({ ok: true, organization: { id: target.id, name: target.name }, role: target.role });
}

// -------------------------------------------------------------------------------------------------- organization admin

/** The caller must be an `organization-admin` of the organization named in the path, by a fresh look at the memberships table (never the
 * request, never the active organization alone). Anyone else, an administrator of another organization included, gets the same 403
 * whether the organization exists or not. */
async function requireAdmin(ctx: Ctx, orgId: string, recent = false): Promise<Response | null> {
  const { session } = ctx;
  if (!session) return unauthorized();
  // Admitted there now (readSession's admission, W4b), and an administrator by a fresh look at the memberships table.
  const admin =
    isOrgId(orgId) && session.organizations.some((o) => o.id === orgId)
      ? await ctx.env.DB.prepare(
          "SELECT 1 AS x FROM memberships WHERE user_id = ?1 AND org_id = ?2 AND role = 'organization-admin' AND suspended_at IS NULL",
        )
          .bind(session.userId, orgId)
          .first()
      : null;
  if (!admin) {
    log(ctx.deps, "org_admin", { user: session.userId, org: isOrgId(orgId) ? orgId : undefined, result: "refused", ip: ctx.ip });
    return forbidden();
  }
  // Inviting, starting a recovery and changing a role need a passkey sign-in in the last 5 minutes. An administrator of this organization is
  // told so (the page says "Log ind igen for at fortsætte"); anyone else was refused above and learns nothing from the difference.
  if (recent && ctx.deps.now() - session.signedInAt > LIMITS.reauthMs) {
    log(ctx.deps, "org_admin", { user: session.userId, org: orgId, result: "refused", ip: ctx.ip });
    return json({ error: "reauthentication_required" }, 403);
  }
  return null;
}

/** An organization's quota of invitations and recoveries: 20 per day. */
async function inviteQuota(ctx: Ctx, orgId: string): Promise<Response | null> {
  const r = await hit(ctx.env.DB, `invites:${orgId}`, LIMITS.invitationsPerOrg.limit, LIMITS.invitationsPerOrg.windowMs, ctx.deps.now());
  if (r.allowed) return null;
  log(ctx.deps, "invitation_create", { user: ctx.session?.userId, org: orgId, result: "limited", ip: ctx.ip });
  return tooMany(r.retryAfter);
}

/** The link, mailed to its address (or, on a local portal without mail, shown once to the administrator): the token is in the fragment,
 * so it never reaches a server log or a Referer. */
function linkFor(ctx: Ctx, token: string): string {
  return `${ctx.env.PORTAL_ORIGIN}/invite#${token}`;
}

/** How links reach people here (src/mail.ts), or the 503 a deployed portal without mail answers, before anything is made. */
function deliveryOr503(ctx: Ctx, orgId: string, event: string): Delivery | Response {
  const via = delivery(ctx.env);
  if (via) return via;
  log(ctx.deps, event, { user: ctx.session?.userId, org: orgId, result: "failed", ip: ctx.ip });
  return json({ error: "email_unavailable" }, 503);
}

const orgName = (ctx: Ctx, orgId: string): string => ctx.session?.organizations.find((o) => o.id === orgId)?.name ?? "";

/** An invitation or recovery whose mail didn't go is deleted: nobody has its link, and the administrator is told to try again. */
async function undeliverable(ctx: Ctx, id: string, orgId: string, event: string): Promise<Response> {
  await ctx.env.DB.prepare("DELETE FROM invitations WHERE id = ?1 AND used_at IS NULL").bind(id).run();
  log(ctx.deps, event, { user: ctx.session?.userId, org: orgId, result: "failed", ip: ctx.ip });
  return json({ error: "email_failed" }, 502);
}

/** POST /api/organizations/:org/invitations {email, role}. The link is mailed to the address (src/mail.ts); only a local portal without
 * mail answers with it. */
export async function createInvitation(ctx: Ctx, orgId: string): Promise<Response> {
  const denied = await requireAdmin(ctx, orgId, true);
  if (denied) return denied;
  const { env, deps, session } = ctx;
  const body = await readJson(ctx.request);
  const email = normalizeEmail(body?.email);
  if (!body || !email || !isRole(body.role)) return badRequest("invalid_invitation");
  const via = deliveryOr503(ctx, orgId, "invitation_create");
  if (via instanceof Response) return via;
  const limited = await inviteQuota(ctx, orgId);
  if (limited) return limited;
  const now = deps.now();
  const token = randomToken(32);
  const expiresAt = now + LIMITS.invitationMs;
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO invitations (id, token_hash, purpose, org_id, email, role, invited_by, created_at, expires_at)
     VALUES (?1, ?2, 'invite', ?3, ?4, ?5, ?6, ?7, ?8)`,
  )
    .bind(id, await sha256Hex(token), orgId, email, body.role, session?.userId ?? null, now, expiresAt)
    .run();
  if (via === "email") {
    const mail = invitationMail({
      organization: orgName(ctx, orgId),
      inviter: session?.displayName ?? null,
      role: body.role,
      link: linkFor(ctx, token),
    });
    if (!(await send(env, email, mail))) return undeliverable(ctx, id, orgId, "invitation_create");
  }
  log(deps, "invitation_create", { user: session?.userId, org: orgId, result: "ok", ip: ctx.ip });
  // The same answer for an address that already has an account anywhere and for one that doesn't.
  return via === "email"
    ? json({ sent: true, email, role: body.role, expiresAt }, 201)
    : json({ link: linkFor(ctx, token), email, role: body.role, expiresAt }, 201);
}

// ------------------------------------------------------------------------------------------------ open invitations

/** An invitation that can still be used: not used, withdrawn or expired, and for an address that isn't a member here yet. */
const OPEN_INVITE = `i.purpose = 'invite' AND i.used_at IS NULL AND i.voided_at IS NULL AND i.expires_at > ?2
  AND NOT EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = i.org_id AND u.email = i.email)`;

/** GET /api/organizations/:org/invitations: the invitations nobody has used yet, for the organization's administrators. Never a link: only
 * its hash is stored. */
export async function listInvitations(ctx: Ctx, orgId: string): Promise<Response> {
  const denied = await requireAdmin(ctx, orgId);
  if (denied) return denied;
  const { results } = await ctx.env.DB.prepare(
    `SELECT i.id, i.email, i.role, i.created_at, i.expires_at FROM invitations i WHERE i.org_id = ?1 AND ${OPEN_INVITE}
      ORDER BY i.created_at DESC LIMIT 200`,
  )
    .bind(orgId, ctx.deps.now())
    .all<{ id: string; email: string; role: Role; created_at: number; expires_at: number }>();
  return json({
    invitations: results.map((r) => ({
      id: r.id,
      email: r.email,
      role: r.role,
      invitedAt: new Date(r.created_at).toISOString(),
      expiresAt: new Date(r.expires_at).toISOString(),
    })),
  });
}

/** DELETE /api/organizations/:org/invitations/:id: an administrator withdraws an open invitation; its link stops working at once. The same
 * 404 for one that doesn't exist, is another organization's, or can't be used any more. */
export async function withdrawInvitation(ctx: Ctx, orgId: string, id: string): Promise<Response> {
  const denied = await requireAdmin(ctx, orgId);
  if (denied) return denied;
  const now = ctx.deps.now();
  const done = await ctx.env.DB.prepare(`UPDATE invitations AS i SET voided_at = ?2 WHERE i.id = ?3 AND i.org_id = ?1 AND ${OPEN_INVITE}`)
    .bind(orgId, now, id)
    .run();
  log(ctx.deps, "invitation_withdraw", {
    user: ctx.session?.userId,
    org: orgId,
    result: done.meta.changes === 1 ? "ok" : "refused",
    ip: ctx.ip,
  });
  return done.meta.changes === 1 ? json({ ok: true }) : notFound();
}

/** POST /api/organizations/:org/invitations/:id/resend: a new link for an open invitation, mailed to its address, valid 72 hours from now.
 * The old link stops working. Like inviting, it needs a recent sign-in and counts towards the organization's daily quota. */
export async function resendInvitation(ctx: Ctx, orgId: string, id: string): Promise<Response> {
  const denied = await requireAdmin(ctx, orgId, true);
  if (denied) return denied;
  const { env, deps, session } = ctx;
  const via = deliveryOr503(ctx, orgId, "invitation_resend");
  if (via instanceof Response) return via;
  const now = deps.now();
  const row = await env.DB.prepare(`SELECT i.email, i.role FROM invitations i WHERE i.id = ?3 AND i.org_id = ?1 AND ${OPEN_INVITE}`)
    .bind(orgId, now, id)
    .first<{ email: string; role: Role }>();
  if (!row) return notFound();
  const limited = await inviteQuota(ctx, orgId);
  if (limited) return limited;
  const token = randomToken(32);
  const expiresAt = now + LIMITS.invitationMs;
  const swapped = await env.DB.prepare(
    `UPDATE invitations AS i SET token_hash = ?4, expires_at = ?5 WHERE i.id = ?3 AND i.org_id = ?1 AND ${OPEN_INVITE}`,
  )
    .bind(orgId, now, id, await sha256Hex(token), expiresAt)
    .run();
  if (swapped.meta.changes !== 1) return notFound();
  if (via === "email") {
    const mail = invitationMail({
      organization: orgName(ctx, orgId),
      inviter: session?.displayName ?? null,
      role: row.role,
      link: linkFor(ctx, token),
    });
    if (!(await send(env, row.email, mail))) {
      // The new link reached nobody, and the old one is gone: the invitation stays listed, to be sent again.
      log(deps, "invitation_resend", { user: session?.userId, org: orgId, result: "failed", ip: ctx.ip });
      return json({ error: "email_failed" }, 502);
    }
  }
  log(deps, "invitation_resend", { user: session?.userId, org: orgId, result: "ok", ip: ctx.ip });
  return via === "email"
    ? json({ sent: true, email: row.email, role: row.role, expiresAt }, 201)
    : json({ link: linkFor(ctx, token), email: row.email, role: row.role, expiresAt }, 201);
}

/** POST /api/organizations/:org/recovery {email}: an administrator starts the recovery of a member. The link is mailed to a member's address;
 * for an address that is not a member nothing is sent, and the answer is the same, so it doesn't tell whether the address exists. A local
 * portal without mail answers with the link in either case (for a non-member, one that will never work). */
export async function startRecovery(ctx: Ctx, orgId: string): Promise<Response> {
  const denied = await requireAdmin(ctx, orgId, true);
  if (denied) return denied;
  const { env, deps, session } = ctx;
  const body = await readJson(ctx.request);
  const email = normalizeEmail(body?.email);
  if (!body || !email) return badRequest("invalid_recovery");
  const via = deliveryOr503(ctx, orgId, "recovery_start");
  if (via instanceof Response) return via;
  const limited = await inviteQuota(ctx, orgId);
  if (limited) return limited;
  const now = deps.now();
  const token = randomToken(32);
  const expiresAt = now + LIMITS.invitationMs;
  const member = await env.DB.prepare(
    "SELECT u.id FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.org_id = ?1 AND u.email = ?2",
  )
    .bind(orgId, email)
    .first<{ id: string }>();
  if (member) {
    // One open recovery per person per starting organization (W3c), in one statement so two starts at once make one. Another
    // organization's open recovery doesn't count, so no organization can hold this one's, and the answer says nothing about the
    // person's other memberships.
    const id = crypto.randomUUID();
    const made = await env.DB.prepare(
      `INSERT INTO invitations (id, token_hash, purpose, org_id, email, user_id, invited_by, created_at, expires_at)
       SELECT ?1, ?2, 'recovery', ?3, ?4, ?5, ?6, ?7, ?8
        WHERE NOT EXISTS (SELECT 1 FROM invitations WHERE purpose = 'recovery' AND org_id = ?3 AND user_id = ?5
                             AND used_at IS NULL AND voided_at IS NULL AND expires_at > ?7)`,
    )
      .bind(id, await sha256Hex(token), orgId, email, member.id, session?.userId ?? null, now, expiresAt)
      .run();
    if (made.meta.changes !== 1) {
      log(deps, "recovery_start", { user: member.id, org: orgId, result: "refused", ip: ctx.ip });
      return json({ error: "recovery_open" }, 409);
    }
    if (via === "email") {
      const mail = recoveryMail({ organization: orgName(ctx, orgId), link: linkFor(ctx, token) });
      if (!(await send(env, email, mail))) return undeliverable(ctx, id, orgId, "recovery_start");
      await askForConsent(ctx, member.id, orgId);
    }
  }
  log(deps, "recovery_start", { user: member?.id, org: orgId, result: member ? "ok" : "noop", ip: ctx.ip });
  return via === "email" ? json({ sent: true, email, expiresAt }, 201) : json({ link: linkFor(ctx, token), email, expiresAt }, 201);
}

/** The administrators of the person's other organizations are told that a recovery waits for their decision (W3c). A mail that doesn't go
 * is logged and nothing more: the recovery waits on their page all the same. */
async function askForConsent(ctx: Ctx, userId: string, startedIn: string): Promise<void> {
  const { results } = await ctx.env.DB.prepare(
    `SELECT DISTINCT a.email, o.name AS org_name, p.display_name AS person
       FROM memberships pm
       JOIN memberships am ON am.org_id = pm.org_id AND am.role = 'organization-admin' AND am.suspended_at IS NULL AND am.user_id <> pm.user_id
       JOIN users a ON a.id = am.user_id
       JOIN users p ON p.id = pm.user_id
       JOIN organizations o ON o.id = pm.org_id
      WHERE pm.user_id = ?1 AND pm.org_id <> ?2`,
  )
    .bind(userId, startedIn)
    .all<{ email: string; org_name: string; person: string }>();
  for (const row of results) {
    const sent = await send(
      ctx.env,
      row.email,
      consentMail({ organization: row.org_name, person: row.person, origin: ctx.env.PORTAL_ORIGIN }),
    );
    if (!sent) log(ctx.deps, "recovery_consent_mail", { user: userId, result: "failed", ip: ctx.ip });
  }
}

/** GET /api/organizations/:org/members: administrators only. */
export async function listMembers(ctx: Ctx, orgId: string): Promise<Response> {
  const denied = await requireAdmin(ctx, orgId);
  if (denied) return denied;
  const { results } = await ctx.env.DB.prepare(
    `SELECT u.id, u.display_name AS displayName, u.email, m.role, m.suspended_at IS NOT NULL AS suspended,
            CASE m.role WHEN 'organization-admin' THEN m.office_role END AS officeRole
       FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ?1 ORDER BY m.created_at, u.email`,
  )
    .bind(orgId)
    .all<{ id: string; displayName: string; email: string; role: Role; suspended: number; officeRole: OfficeRole | null }>();
  return json({
    members: results.map(({ officeRole, ...r }) => ({ ...r, suspended: r.suspended === 1, ...(officeRole ? { officeRole } : {}) })),
  });
}

// The last-admin rule. An organization with two administrators keeps two: an administrator can be removed, demoted or suspended only while
// MORE than two are active, so the number never falls below two once it has reached it, and the last one can never go. The rule is
// in the statement itself, so two requests at once can't both pass it.
const ACTIVE_ADMINS = "(SELECT count(*) FROM memberships WHERE org_id = ?2 AND role = 'organization-admin' AND suspended_at IS NULL)";

type Change = "remove" | "role" | "suspend" | "unsuspend";

/** One membership change and, in the same transaction, its consequence for the person's sessions. */
export async function changeMember(ctx: Ctx, orgId: string, userId: string, change: Change): Promise<Response> {
  const denied = await requireAdmin(ctx, orgId, change === "role");
  if (denied) return denied;
  const { env, deps } = ctx;
  if (!isOrgId(userId)) return notFound();
  const target = await env.DB.prepare("SELECT role, suspended_at FROM memberships WHERE org_id = ?1 AND user_id = ?2")
    .bind(orgId, userId)
    .first<{ role: Role; suspended_at: number | null }>();
  if (!target) return notFound();
  const now = deps.now();
  const guard = `(role <> 'organization-admin' OR suspended_at IS NOT NULL OR ${ACTIVE_ADMINS} > 2)`;
  let statements: D1PreparedStatement[];
  if (change === "role") {
    const body = await readJson(ctx.request);
    if (!body || !isRole(body.role)) return badRequest("invalid_role");
    // An administrator's office role: said each time, and gone where it isn't. No other role has one.
    const office = body.officeRole ?? null;
    if (office !== null && !(body.role === "organization-admin" && isOfficeRole(office))) return badRequest("invalid_role");
    statements = [
      env.DB.prepare(
        `UPDATE memberships SET role = ?3, office_role = ?4 WHERE user_id = ?1 AND org_id = ?2 AND (role = ?3 OR ?3 = 'organization-admin' OR ${guard})`,
      ).bind(userId, orgId, body.role, office),
      // The person's sessions get a new ID on their next request (the role changed); one's own, the one asking, with this answer.
      env.DB.prepare("UPDATE sessions SET rotate = 1 WHERE user_id = ?1").bind(userId),
    ];
  } else if (change === "unsuspend") {
    statements = [env.DB.prepare("UPDATE memberships SET suspended_at = NULL WHERE user_id = ?1 AND org_id = ?2").bind(userId, orgId)];
  } else {
    const first =
      change === "remove"
        ? env.DB.prepare(`DELETE FROM memberships WHERE user_id = ?1 AND org_id = ?2 AND ${guard}`).bind(userId, orgId)
        : env.DB.prepare(
            `UPDATE memberships SET suspended_at = ?3 WHERE user_id = ?1 AND org_id = ?2 AND suspended_at IS NULL AND ${guard}`,
          ).bind(userId, orgId, now);
    // Same transaction: if the membership is gone (or suspended) after the first statement, every session of the person goes with it,
    // and every agent they allowed in this organization (ADR-0011): unsuspended later, they allow an agent again themselves.
    statements = [
      first,
      env.DB.prepare(
        `DELETE FROM sessions WHERE user_id = ?1 AND NOT EXISTS
           (SELECT 1 FROM memberships WHERE user_id = ?1 AND org_id = ?2 AND suspended_at IS NULL)`,
      ).bind(userId, orgId),
      ...(agentsOn(env) ? endMembershipGrants(env.DB, userId, orgId, now) : []),
    ];
  }
  const results = await env.DB.batch(statements);
  const changed = (results[0]?.meta.changes ?? 0) > 0;
  if (!changed && change !== "unsuspend" && !(change === "suspend" && target.suspended_at !== null)) {
    // The statement's guard held it back: removing, demoting or suspending this administrator would leave fewer than two.
    log(deps, `member_${change}`, { user: userId, org: orgId, result: "refused", ip: ctx.ip });
    return json({ error: "last_administrator" }, 409);
  }
  // One's own role: this session's new ID comes with this answer. Left to the next request, as another person's is, the page
  // opening again right after could cancel the request that carried it, and the person was signed out.
  if (change === "role" && ctx.session?.userId === userId) {
    const row = await env.DB.prepare("SELECT expires_at FROM sessions WHERE id_hash = ?1")
      .bind(ctx.session.idHash)
      .first<{ expires_at: number }>();
    if (row) ctx.cookies.push((await rotate(env.DB, deps, ctx.session.idHash, row.expires_at, {})).cookie);
  }
  log(deps, `member_${change}`, { user: userId, org: orgId, result: "ok", ip: ctx.ip });
  return json({ ok: true });
}
