import type { Role } from "./constants.ts";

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
        `SELECT m.org_id AS id, o.name, m.role, o.entra_tid, o.passkeys_off FROM memberships m JOIN organizations o ON o.id = m.org_id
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
 * theirs). A person linked in more than one tenant is recovered by the operator. null: a passkey will do.
 */
export async function microsoftRequirement(
  db: D1Database,
  invitation: { readonly purpose: "invite" | "recovery"; readonly org_id: string; readonly user_id: string | null },
): Promise<"microsoft_required" | "operator_recovery" | null> {
  if (invitation.purpose === "invite") {
    const org = await db
      .prepare("SELECT entra_tid FROM organizations WHERE id = ?1")
      .bind(invitation.org_id)
      .first<{ entra_tid: string | null }>();
    return org?.entra_tid ? "microsoft_required" : null;
  }
  const links = await db
    .prepare("SELECT count(*) AS n FROM microsoft_identities WHERE user_id = ?1")
    .bind(invitation.user_id)
    .first<{ n: number }>();
  const n = links?.n ?? 0;
  return n === 0 ? null : n === 1 ? "microsoft_required" : "operator_recovery";
}
