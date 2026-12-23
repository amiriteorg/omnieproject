import type { OfficeRole, Role } from "./constants.ts";

// Who is admitted to which organization (W4b, docs/plans/w4-microsoft-signin.md, "Who is admitted where"), decided in one place
// and read by readSession on every request, so every route sees the same answer. An organization bound to an Entra tenant admits
// a person only with a link in that tenant whose refresh token was redeemed in the last 48 hours (24 hours due, plus 24 of
// retrying) and isn't suspended; with passkeys off, only a session signed in with Microsoft in that tenant. A missing grant, or a
// check that never ran, ends access rather than never: it fails closed.

const HOUR = 60 * 60 * 1000;
/** How long a grant admits after its last successful redemption or sign-in. */
export const GRANT_ADMITS_MS = 48 * HOUR;

export interface MembershipRow {
  readonly id: string;
  readonly name: string;
  readonly role: Role;
  /** What an administrator is as well; null for everyone else, whatever the row holds. */
  readonly office_role: OfficeRole | null;
  readonly entra_tid: string | null;
  readonly passkeys_off: number;
}

/** A person's link in a tenant, and its grant (null where none is stored). */
export interface LinkRow {
  readonly tid: string;
  readonly ok_at: number | null;
  readonly suspended_at: number | null;
}

export interface Proof {
  readonly method: "passkey" | "microsoft";
  readonly msTid: string | null;
}

export type Verdict = "admitted" | "link-required" | "refused";

export function verdict(org: MembershipRow, links: readonly LinkRow[], proof: Proof, now: number): Verdict {
  const tid = org.entra_tid;
  if (tid === null) return "admitted";
  const link = links.find((l) => l.tid === tid);
  if (!link) return "link-required";
  if (link.ok_at === null || link.suspended_at !== null || now - link.ok_at >= GRANT_ADMITS_MS) return "refused";
  if (org.passkeys_off === 1 && !(proof.method === "microsoft" && proof.msTid === tid)) return "refused";
  return "admitted";
}

export interface Admission {
  readonly admitted: MembershipRow[];
  /** Organizations the person belongs to that admit them once they link with Microsoft in the organization's tenant. */
  readonly linkRequired: MembershipRow[];
}

/** The person's organizations as admission sorts them. `fresh` is a tenant whose grant counts as just redeemed (a sign-in storing
 * it in the same batch). */
export async function admissionOf(
  db: D1Database,
  userId: string,
  proof: Proof,
  now: number,
  fresh: string | null = null,
): Promise<Admission> {
  const [memberships, links] = await Promise.all([
    db
      .prepare(
        `SELECT m.org_id AS id, o.name, m.role, CASE m.role WHEN 'organization-admin' THEN m.office_role END AS office_role,
                o.entra_tid, o.passkeys_off
           FROM memberships m JOIN organizations o ON o.id = m.org_id
          WHERE m.user_id = ?1 AND m.suspended_at IS NULL ORDER BY m.created_at, m.org_id`,
      )
      .bind(userId)
      .all<MembershipRow>(),
    db
      .prepare(
        `SELECT i.tid, g.ok_at, g.suspended_at FROM microsoft_identities i
           LEFT JOIN microsoft_grants g ON g.tid = i.tid AND g.oid = i.oid WHERE i.user_id = ?1`,
      )
      .bind(userId)
      .all<LinkRow>(),
  ]);
  const held = links.results.map((l) => (l.tid === fresh ? { tid: l.tid, ok_at: now, suspended_at: null } : l));
  const admitted: MembershipRow[] = [];
  const linkRequired: MembershipRow[] = [];
  for (const org of memberships.results) {
    const v = verdict(org, held, proof, now);
    if (v === "admitted") admitted.push(org);
    else if (v === "link-required") linkRequired.push(org);
  }
  return { admitted, linkRequired };
}

/**
 * Whether an invitation must be accepted with Microsoft (W4b): an invitation into an Entra-bound organization, or the recovery of a
 * person with a link (admission checks the person, not the session, so a new passkey would reach every Entra-bound organization of
 * theirs). Only links in a tenant some organization is still bound to count: a link left from an old binding admits nothing.
 * The operator recovers:
 * - a person linked in more than one tenant (the plan's "a sign-in matching each link", made stricter);
 * - a person who belongs to an Entra-bound organization without a link there, other than the one that started the recovery: a
 *   passkey from it would let whoever holds it link their own identity there and enter as that person. In the organization that
 *   started it, that is no more than its administrator can do already (give that role to whom they invite), so a passkey will do.
 * null: a passkey will do. So it will for a recovery the operator issued (`by_operator`, migration 0006) in exactly those two cases:
 * the operator checked who is asking outside the portal (docs/operations/operator-recovery.md).
 */
export async function microsoftRequirement(
  db: D1Database,
  invitation: {
    readonly purpose: "invite" | "recovery";
    readonly org_id: string;
    readonly user_id: string | null;
    readonly by_operator?: number;
  },
): Promise<"microsoft_required" | "operator_recovery" | null> {
  if (invitation.purpose === "invite") {
    const org = await db
      .prepare("SELECT entra_tid FROM organizations WHERE id = ?1")
      .bind(invitation.org_id)
      .first<{ entra_tid: string | null }>();
    return org?.entra_tid ? "microsoft_required" : null;
  }
  const counts = await db
    .prepare(
      `SELECT
         (SELECT count(*) FROM microsoft_identities i
           WHERE i.user_id = ?1 AND EXISTS (SELECT 1 FROM organizations o WHERE o.entra_tid = i.tid)) AS links,
         (SELECT count(*) FROM memberships m JOIN organizations o ON o.id = m.org_id
           WHERE m.user_id = ?1 AND m.suspended_at IS NULL AND o.entra_tid IS NOT NULL AND m.org_id <> ?2
             AND NOT EXISTS (SELECT 1 FROM microsoft_identities i WHERE i.user_id = ?1 AND i.tid = o.entra_tid)) AS unlinked`,
    )
    .bind(invitation.user_id, invitation.org_id)
    .first<{ links: number; unlinked: number }>();
  const links = counts?.links ?? 0;
  // The operator's recovery stands in only where the portal itself sends the person to the operator: a person who can recover
  // with Microsoft (one link) still must, whoever issued the link.
  if (links > 1 || (counts?.unlinked ?? 0) > 0) return invitation.by_operator === 1 ? null : "operator_recovery";
  return links === 1 ? "microsoft_required" : null;
}

/**
 * The consent rule of a recovery (W3c, docs/plans/w3c-recovery-consent.md), as SQL over the invitation row `invitations`: true
 * where nothing waits. An invitation, and the operator's recovery (its consent collected outside the portal), never wait;
 * otherwise every membership of the person other than in the starting organization, suspended or not, needs a consent row for
 * its current created_at. Used inside each claim, so a refusal or a new membership can't slip in between a check and the claim.
 */
export const CONSENTED = `(invitations.purpose <> 'recovery' OR invitations.by_operator = 1 OR NOT EXISTS (
  SELECT 1 FROM memberships m
   WHERE m.user_id = invitations.user_id AND m.org_id <> invitations.org_id
     AND NOT EXISTS (SELECT 1 FROM recovery_consents c
                      WHERE c.invitation_id = invitations.id AND c.org_id = m.org_id AND c.decision = 'consent'
                        AND c.membership_created_at = m.created_at)))`;

/** Whether a recovery still waits for some organization's consent (checked before a ceremony starts, and again in the claim). */
export async function consentPending(db: D1Database, invitationId: string): Promise<boolean> {
  const row = await db.prepare(`SELECT ${CONSENTED} AS ok FROM invitations WHERE id = ?1`).bind(invitationId).first<{ ok: number }>();
  return row?.ok !== 1;
}
