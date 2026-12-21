import { LIMITS } from "./constants.ts";
import { type Ctx, notFound } from "./ctx.ts";
import { endGrant, endOrganizationGrants } from "./grants.ts";
import { log } from "./log.ts";
import { consentOf } from "./oauth.ts";
import { json } from "./util.ts";

// Indstillinger › Agenter (module 10a, ADR-0011): the organization's consent to agents, given and withdrawn by an administrator,
// and the agents allowed in it. A person sees and removes their own; an administrator sees and removes every one in the
// organization. Ending one, or withdrawing the consent, holds at the agent's next call (oauth.ts reads both on every use).

const isAdministrator = (ctx: Ctx): boolean => ctx.session?.role === "organization-admin";

interface Listed {
  id: string;
  client_name: string;
  user_id: string;
  display_name: string;
  created_at: number;
  last_used_at: number | null;
}

/** GET /api/agents: the session's organization's consent, and its agents still allowed (an administrator's, all of them). */
export async function listAgents(ctx: Ctx): Promise<Response> {
  const session = ctx.session;
  if (!session) return json({ error: "unauthorized" }, 401);
  const admin = isAdministrator(ctx);
  const [consent, rows] = await Promise.all([
    consentOf(ctx.env.DB, session.orgId),
    ctx.env.DB.prepare(
      `SELECT g.id, c.name AS client_name, g.user_id, u.display_name, g.created_at, g.last_used_at
         FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_id JOIN users u ON u.id = g.user_id
        WHERE g.org_id = ?1 AND g.ended_at IS NULL AND (?2 = 1 OR g.user_id = ?3)
        ORDER BY g.created_at DESC`,
    )
      .bind(session.orgId, admin ? 1 : 0, session.userId)
      .all<Listed>(),
  ]);
  let consentedByName: string | null = null;
  if (consent) {
    const by = await ctx.env.DB.prepare("SELECT display_name FROM users WHERE id = ?1")
      .bind(consent.consentedBy)
      .first<{ display_name: string }>();
    consentedByName = by?.display_name ?? null;
  }
  const iso = (ms: number) => new Date(ms).toISOString();
  return json({
    consent: consent ? { at: iso(consent.consentedAt), by: consentedByName } : null,
    administrator: admin,
    agents: rows.results.map((r) => ({
      id: r.id,
      name: r.client_name,
      person: { id: r.user_id, name: r.display_name },
      mine: r.user_id === session.userId,
      createdAt: iso(r.created_at),
      lastUsedAt: r.last_used_at === null ? null : iso(r.last_used_at),
    })),
  });
}

/** PUT /api/agents/consent: an administrator turns agents on for the organization, signed in within the last few minutes. */
export async function giveConsent(ctx: Ctx): Promise<Response> {
  const session = ctx.session;
  if (!session) return json({ error: "unauthorized" }, 401);
  if (!isAdministrator(ctx)) return json({ error: "forbidden" }, 403);
  const now = ctx.deps.now();
  if (now - session.signedInAt > LIMITS.reauthMs) return json({ error: "reauthentication_required" }, 403);
  await ctx.env.DB.prepare(
    "INSERT INTO mcp_consents (org_id, consented_by, consented_at) VALUES (?1, ?2, ?3) ON CONFLICT (org_id) DO NOTHING",
  )
    .bind(session.orgId, session.userId, now)
    .run();
  log(ctx.deps, "mcp_consent", { user: session.userId, org: session.orgId, result: "ok" });
  return listAgents(ctx);
}

/** DELETE /api/agents/consent: an administrator turns agents off; every agent in the organization ends with it. */
export async function withdrawConsent(ctx: Ctx): Promise<Response> {
  const session = ctx.session;
  if (!session) return json({ error: "unauthorized" }, 401);
  if (!isAdministrator(ctx)) return json({ error: "forbidden" }, 403);
  const db = ctx.env.DB;
  const now = ctx.deps.now();
  // By sets, in one transaction: a grant made while this runs is ended with the rest, and one made after gets no token (oauth.ts).
  const results = await db.batch([
    db.prepare("DELETE FROM mcp_consents WHERE org_id = ?1").bind(session.orgId),
    ...endOrganizationGrants(db, session.orgId, now),
  ]);
  const ended = results.at(-1)?.meta.changes ?? 0;
  log(ctx.deps, "mcp_consent_withdrawn", { user: session.userId, org: session.orgId, count: ended, result: "ok" });
  return listAgents(ctx);
}

/** DELETE /api/agents/<grant>: a person removes their own agent, or an administrator any in the organization. Anything else is
 * the same 404, whether it exists or not. */
export async function removeAgent(ctx: Ctx, grantId: string): Promise<Response> {
  const session = ctx.session;
  if (!session) return json({ error: "unauthorized" }, 401);
  const grant = await ctx.env.DB.prepare("SELECT user_id, org_id FROM oauth_grants WHERE id = ?1 AND ended_at IS NULL")
    .bind(grantId)
    .first<{ user_id: string; org_id: string }>();
  if (!grant || grant.org_id !== session.orgId) return notFound();
  const own = grant.user_id === session.userId;
  if (!own && !isAdministrator(ctx)) return notFound();
  await ctx.env.DB.batch(endGrant(ctx.env.DB, grantId, own ? "person" : "administrator", ctx.deps.now()));
  log(ctx.deps, "mcp_agent_removed", { user: session.userId, org: session.orgId, result: "ok" });
  return listAgents(ctx);
}
