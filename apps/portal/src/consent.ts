import { LIMITS } from "./constants.ts";
import { badRequest, type Ctx, notFound, readJson, tooMany, unauthorized } from "./ctx.ts";
import { hit } from "./limits.ts";
import { log } from "./log.ts";
import { isOrgId, json } from "./util.ts";

// Consent to a recovery (W3c, docs/plans/w3c-recovery-consent.md): a recovery of a person who belongs to other organizations
// completes only once an administrator of each has consented (the claim checks it, admission.ts CONSENTED). These are the other
// organizations' two routes: the recoveries waiting for them, and a decision. Whether a recovery exists is never told to anyone
// who may not decide it: every such refusal is the same 404.

const DAY = 24 * 60 * 60 * 1000;
const DECISIONS_PER_ORG = { limit: 100, windowMs: DAY };

interface Waiting {
  id: string;
  user_id: string;
  display_name: string;
  membership_created_at: number;
  created_at: number;
  expires_at: number;
}

/** The caller administers `orgId` now (admitted there, the role read again): else null. */
async function administers(ctx: Ctx, orgId: string): Promise<boolean> {
  const session = ctx.session;
  if (!session || !isOrgId(orgId) || !session.organizations.some((o) => o.id === orgId)) return false;
  const row = await ctx.env.DB.prepare(
    "SELECT 1 AS x FROM memberships WHERE user_id = ?1 AND org_id = ?2 AND role = 'organization-admin' AND suspended_at IS NULL",
  )
    .bind(session.userId, orgId)
    .first();
  return row !== null;
}

/** Recoveries waiting for `orgId`'s consent, never one about the caller: another organization's, open, not the operator's, for a
 * member here whose current membership has no consent yet. With `id`, only that one. */
async function waiting(ctx: Ctx, orgId: string, id?: string): Promise<Waiting[]> {
  const { results } = await ctx.env.DB.prepare(
    `SELECT i.id, i.user_id, u.display_name, m.created_at AS membership_created_at, i.created_at, i.expires_at
       FROM invitations i
       JOIN memberships m ON m.user_id = i.user_id AND m.org_id = ?1
       JOIN users u ON u.id = i.user_id
      WHERE i.purpose = 'recovery' AND i.by_operator = 0 AND i.used_at IS NULL AND i.voided_at IS NULL AND i.expires_at > ?2
        AND i.org_id <> ?1 AND i.user_id <> ?3 AND (?4 IS NULL OR i.id = ?4)
        AND NOT EXISTS (SELECT 1 FROM recovery_consents c
                         WHERE c.invitation_id = i.id AND c.org_id = ?1 AND c.decision = 'consent'
                           AND c.membership_created_at = m.created_at)
      ORDER BY i.created_at`,
  )
    .bind(orgId, ctx.deps.now(), ctx.session?.userId ?? "", id ?? null)
    .all<Waiting>();
  return results;
}

/** GET /api/organizations/:org/recovery-consents: for its administrators, the recoveries waiting for this organization. The
 * organization that started each isn't named: that would tell of the person's other membership. */
export async function listConsents(ctx: Ctx, orgId: string): Promise<Response> {
  if (!ctx.session) return unauthorized();
  if (!(await administers(ctx, orgId))) return notFound();
  const list = await waiting(ctx, orgId);
  return json({
    recoveries: list.map((r) => ({
      id: r.id,
      person: { id: r.user_id, displayName: r.display_name },
      startedAt: new Date(r.created_at).toISOString(),
      expiresAt: new Date(r.expires_at).toISOString(),
    })),
  });
}

/** POST /api/organizations/:org/recovery-consents/:id {decision: "consent" | "refuse"}. Eligibility first, the same 404 for every
 * refusal of it; then, for an eligible administrator, a sign-in under 5 minutes old; then the organization's daily limit. A
 * refusal voids the recovery at once. */
export async function decideConsent(ctx: Ctx, orgId: string, id: string): Promise<Response> {
  const { env, deps, session } = ctx;
  if (!session) return unauthorized();
  const target = (await administers(ctx, orgId)) && /^[0-9a-f-]{36}$/.test(id) ? (await waiting(ctx, orgId, id))[0] : undefined;
  if (!target) {
    log(deps, "recovery_decision", { user: session.userId, result: "refused", ip: ctx.ip });
    return notFound();
  }
  if (deps.now() - session.signedInAt > LIMITS.reauthMs) return json({ error: "reauthentication_required" }, 403);
  const body = await readJson(ctx.request);
  const decision = body?.decision;
  if (decision !== "consent" && decision !== "refuse") return badRequest("invalid_decision");
  const limited = await hit(env.DB, `consents:${orgId}`, DECISIONS_PER_ORG.limit, DECISIONS_PER_ORG.windowMs, deps.now());
  if (!limited.allowed) return tooMany(limited.retryAfter);
  const now = deps.now();
  const record = env.DB.prepare(
    `INSERT INTO recovery_consents (invitation_id, org_id, membership_created_at, decision, decided_by, decided_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT (invitation_id, org_id) DO UPDATE SET membership_created_at = excluded.membership_created_at,
       decision = excluded.decision, decided_by = excluded.decided_by, decided_at = excluded.decided_at
       WHERE recovery_consents.decision <> 'refuse'`,
  ).bind(target.id, orgId, target.membership_created_at, decision, session.userId, now);
  // Either decision only while the recovery is still open (a guard fails the batch otherwise): a consent can't land on a recovery a
  // refusal has just voided, nor overwrite that refusal's row (the upsert leaves a refusal as it is).
  const open = env.DB.prepare(
    "SELECT json(CASE WHEN EXISTS (SELECT 1 FROM invitations WHERE id = ?1 AND used_at IS NULL AND voided_at IS NULL) THEN '{}' ELSE 'recovery no longer open' END)",
  ).bind(target.id);
  const statements =
    decision === "consent"
      ? [open, record]
      : [
          env.DB.prepare("UPDATE invitations SET voided_at = ?2 WHERE id = ?1 AND used_at IS NULL AND voided_at IS NULL").bind(
            target.id,
            now,
          ),
          env.DB.prepare("SELECT json(CASE WHEN changes() = 0 THEN 'recovery no longer open' ELSE '{}' END)"),
          record,
        ];
  try {
    await env.DB.batch(statements);
  } catch (error) {
    // The guard's own error (SQLite's "malformed JSON"): decided or closed meanwhile, the same 404 as any ineligible decision. Any
    // other error is the database's, and goes up as one (the Worker answers 500 and logs it).
    if (!(error instanceof Error && /malformed JSON/i.test(error.message))) throw error;
    log(deps, "recovery_decision", { user: session.userId, org: orgId, result: "refused", ip: ctx.ip });
    return notFound();
  }
  log(deps, decision === "consent" ? "recovery_consent" : "recovery_refuse", {
    user: target.user_id,
    org: orgId,
    result: "ok",
    ip: ctx.ip,
  });
  return json({ ok: true, decision });
}
