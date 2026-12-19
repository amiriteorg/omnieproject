import { connectOrigin } from "./connect.ts";
import { parseKey, seal, TOKEN } from "./connect-token.ts";
import { LIMITS } from "./constants.ts";
import { badRequest, type Ctx, forbidden, readJson, tooMany, unauthorized } from "./ctx.ts";
import type { Env } from "./env.ts";
import { hit } from "./limits.ts";
import { log } from "./log.ts";
import { delivery, invitationMail, send } from "./mail.ts";
import { isOrgId, json, normalizeEmail, normalizeName, randomToken, sha256Hex } from "./util.ts";

// The platform operator (the Kunder page): onboards a client in one step, and invites an administrator into any organization.
//
// Who: the user IDs in OPERATORS (a deploy-time var, comma separated), signed in with a passkey; making anything also needs a sign-in in
// the last five minutes, as inviting does. Anyone else gets a 404 for every operator route, as for a route that doesn't exist.
//
// Onboarding a client: a new organization ID, then Omnie Connect's onboarding route (CONNECT_ONBOARDING_KEY, a secret) names it there and
// issues its first token, which is sealed at once with CONNECT_TOKEN_KEY and stored as any administrator's token is (connect.ts). Nobody
// sees or copies it. Then, in one batch, the organization, its token, the operator's own membership if asked for, and the first
// administrator's invitation, mailed as any invitation is. Connect refuses an organization it knows already, so the key can't touch an
// existing one. Logged by IDs only.

/** Whether the user is one of the deploy's operators. */
export function isOperator(env: Env, userId: string | undefined): boolean {
  if (!userId || !env.OPERATORS) return false;
  return env.OPERATORS.split(",")
    .map((id) => id.trim().toLowerCase())
    .some((id) => isOrgId(id) && id === userId.toLowerCase());
}

/** Onboardings started: 20 per operator per day. */
const ONBOARD_LIMIT = { limit: 20, windowMs: 24 * 60 * 60 * 1000 };
const ONBOARDING_KEY = /^omnie-ok-[A-Za-z0-9_-]{20,200}$/;
const TIMEOUT_MS = 10_000;

async function requireOperator(ctx: Ctx, recent: boolean): Promise<Response | null> {
  const { session } = ctx;
  if (!session) return unauthorized();
  if (!isOperator(ctx.env, session.userId)) {
    log(ctx.deps, "operator", { user: session.userId, result: "refused", ip: ctx.ip });
    return json({ error: "not_found" }, 404);
  }
  if (recent && ctx.deps.now() - session.signedInAt > LIMITS.reauthMs) {
    log(ctx.deps, "operator", { user: session.userId, result: "refused", ip: ctx.ip });
    return json({ error: "reauthentication_required" }, 403);
  }
  // A write must come from this page (the browser says so for fetch); GETs change nothing.
  const site = ctx.request.headers.get("sec-fetch-site");
  if (ctx.request.method !== "GET" && site !== null && site !== "same-origin") return forbidden();
  return null;
}

interface OrganizationRow {
  id: string;
  name: string;
  created_at: number;
  members: number;
  admins: number;
  invitations: number;
  connect: number;
  mine: number;
}

/** GET /api/operator/organizations: every organization with counts only (members, administrators, open invitations), whether it has a
 * Connect token, and whether the operator is a member. Never a member's name or address. */
export async function listOrganizations(ctx: Ctx): Promise<Response> {
  const denied = await requireOperator(ctx, false);
  if (denied) return denied;
  const { results } = await ctx.env.DB.prepare(
    `SELECT o.id, o.name, o.created_at,
            (SELECT COUNT(*) FROM memberships m WHERE m.org_id = o.id AND m.suspended_at IS NULL) AS members,
            (SELECT COUNT(*) FROM memberships m WHERE m.org_id = o.id AND m.suspended_at IS NULL AND m.role = 'organization-admin') AS admins,
            (SELECT COUNT(*) FROM invitations i WHERE i.org_id = o.id AND i.purpose = 'invite' AND i.used_at IS NULL
               AND i.voided_at IS NULL AND i.expires_at > ?2) AS invitations,
            EXISTS (SELECT 1 FROM connect_tokens c WHERE c.org_id = o.id) AS connect,
            EXISTS (SELECT 1 FROM memberships m WHERE m.org_id = o.id AND m.user_id = ?1) AS mine
       FROM organizations o ORDER BY o.created_at DESC, o.name LIMIT 500`,
  )
    .bind(ctx.session?.userId, ctx.deps.now())
    .all<OrganizationRow>();
  return json({
    organizations: results.map((r) => ({
      id: r.id,
      name: r.name,
      createdAt: new Date(r.created_at).toISOString(),
      members: r.members,
      admins: r.admins,
      invitations: r.invitations,
      connect: r.connect === 1,
      member: r.mine === 1,
    })),
  });
}

/** Omnie Connect names the new organization and issues its first token, or null if it didn't (not configured, refused, unreachable). */
async function connectOnboard(ctx: Ctx, orgId: string, name: string): Promise<string | null> {
  const origin = connectOrigin(ctx.env.CONNECT_ORIGIN);
  const key = ctx.env.CONNECT_ONBOARDING_KEY;
  if (!origin || !key || !ONBOARDING_KEY.test(key)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ctx.deps.connectTimeoutMs ?? TIMEOUT_MS);
  try {
    const response = await (ctx.deps.fetch ?? fetch)(`${origin}/api/v1/onboarding/organizations/${orgId}`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ name }),
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.status !== 201) {
      await response.body?.cancel();
      return null;
    }
    const text = await response.text();
    if (text.length > 4096) return null;
    const body = JSON.parse(text) as { organizationId?: unknown; token?: unknown };
    return body.organizationId === orgId && typeof body.token === "string" && TOKEN.test(body.token) ? body.token : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The invitation row for an organization's administrator, and its one-time token (only its hash is stored). */
async function adminInvitation(
  ctx: Ctx,
  orgId: string,
  email: string,
): Promise<{ id: string; token: string; statement: D1PreparedStatement }> {
  const now = ctx.deps.now();
  const token = randomToken(32);
  const id = crypto.randomUUID();
  const statement = ctx.env.DB.prepare(
    `INSERT INTO invitations (id, token_hash, purpose, org_id, email, role, invited_by, created_at, expires_at)
     VALUES (?1, ?2, 'invite', ?3, ?4, 'organization-admin', ?5, ?6, ?7)`,
  ).bind(id, await sha256Hex(token), orgId, email, ctx.session?.userId ?? null, now, now + LIMITS.invitationMs);
  return { id, token, statement };
}

/** Mails the invitation, or, on a local portal without mail, gives the link back. A mail that didn't go deletes its invitation. */
async function deliver(
  ctx: Ctx,
  invitation: { id: string; token: string },
  organization: string,
  email: string,
): Promise<{ invitation: "sent" | "failed" | "link"; link?: string }> {
  const link = `${ctx.env.PORTAL_ORIGIN}/invite#${invitation.token}`;
  if (delivery(ctx.env) !== "email") return { invitation: "link", link };
  const mail = invitationMail({ organization, inviter: ctx.session?.displayName ?? null, role: "organization-admin", link });
  if (await send(ctx.env, email, mail)) return { invitation: "sent" };
  await ctx.env.DB.prepare("DELETE FROM invitations WHERE id = ?1 AND used_at IS NULL").bind(invitation.id).run();
  return { invitation: "failed" };
}

/** POST /api/operator/organizations {name, adminEmail?, addMe?}: onboards a client. At least one of an administrator's address (who is
 * invited) and addMe (the operator becomes an administrator at once). */
export async function createOrganization(ctx: Ctx): Promise<Response> {
  const denied = await requireOperator(ctx, true);
  if (denied) return denied;
  const { env, deps, session } = ctx;
  const body = await readJson(ctx.request);
  const name = normalizeName(body?.name);
  const hasEmail = body?.adminEmail !== undefined && body?.adminEmail !== null && body?.adminEmail !== "";
  const email = hasEmail ? normalizeEmail(body?.adminEmail) : null;
  const addMe = body?.addMe === true;
  if (!body || !name || [...name].some((c) => c.charCodeAt(0) < 32) || (hasEmail && !email) || (!email && !addMe)) {
    return badRequest("invalid_organization");
  }
  // Everything that can be checked is checked before Connect is asked: a refusal after it would leave a name there for nothing.
  const tokenKey = await parseKey(env.CONNECT_TOKEN_KEY);
  if (!tokenKey || !connectOrigin(env.CONNECT_ORIGIN) || !env.CONNECT_ONBOARDING_KEY || (email && !delivery(env))) {
    log(deps, "operator_onboard", { user: session?.userId, result: "failed", ip: ctx.ip });
    return json({ error: "onboarding_unavailable" }, 503);
  }
  const quota = await hit(env.DB, `onboard:${session?.userId}`, ONBOARD_LIMIT.limit, ONBOARD_LIMIT.windowMs, deps.now());
  if (!quota.allowed) {
    log(deps, "operator_onboard", { user: session?.userId, result: "limited", ip: ctx.ip });
    return tooMany(quota.retryAfter);
  }
  const orgId = crypto.randomUUID().toLowerCase();
  const token = await connectOnboard(ctx, orgId, name);
  if (!token) {
    log(deps, "operator_onboard", { user: session?.userId, org: orgId, result: "failed", ip: ctx.ip });
    return json({ error: "connect_failed" }, 502);
  }
  const sealed = await seal(tokenKey, orgId, token);
  const now = deps.now();
  const invitation = email ? await adminInvitation(ctx, orgId, email) : null;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO organizations (id, name, created_at) VALUES (?1, ?2, ?3)").bind(orgId, name, now),
    env.DB.prepare("INSERT INTO connect_tokens (org_id, kid, nonce, ct, created_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(
      orgId,
      sealed.kid,
      sealed.nonce,
      sealed.ct,
      session?.userId ?? null,
      now,
    ),
    ...(addMe
      ? [
          env.DB.prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'organization-admin', ?3)").bind(
            session?.userId,
            orgId,
            now,
          ),
        ]
      : []),
    ...(invitation ? [invitation.statement] : []),
  ]);
  const sent = invitation && email ? await deliver(ctx, invitation, name, email) : null;
  log(deps, "operator_onboard", { user: session?.userId, org: orgId, result: "ok", ip: ctx.ip });
  return json({ organization: { id: orgId, name }, member: addMe, ...(sent ?? { invitation: null }) }, 201);
}

/** POST /api/operator/organizations/:org/invitations {email}: invites an administrator into an organization, e.g. the client's own after
 * the operator onboarded it for themself, or again after a mail that didn't go. */
export async function inviteAdministrator(ctx: Ctx, orgId: string): Promise<Response> {
  const denied = await requireOperator(ctx, true);
  if (denied) return denied;
  const { env, deps, session } = ctx;
  const body = await readJson(ctx.request);
  const email = normalizeEmail(body?.email);
  if (!email) return badRequest("invalid_invitation");
  const org = isOrgId(orgId)
    ? await env.DB.prepare("SELECT name FROM organizations WHERE id = ?1").bind(orgId).first<{ name: string }>()
    : null;
  if (!org) return json({ error: "not_found" }, 404);
  if (!delivery(env)) return json({ error: "email_unavailable" }, 503);
  const quota = await hit(env.DB, `invites:${orgId}`, LIMITS.invitationsPerOrg.limit, LIMITS.invitationsPerOrg.windowMs, deps.now());
  if (!quota.allowed) return tooMany(quota.retryAfter);
  const invitation = await adminInvitation(ctx, orgId, email);
  await invitation.statement.run();
  const sent = await deliver(ctx, invitation, org.name, email);
  log(deps, "operator_invite", { user: session?.userId, org: orgId, result: sent.invitation === "failed" ? "failed" : "ok", ip: ctx.ip });
  return sent.invitation === "failed" ? json({ error: "email_failed" }, 502) : json(sent, 201);
}
