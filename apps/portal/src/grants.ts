// How an agent's grant ends (module 10a, ADR-0011): never deleted, so Indstillinger › Agenter can say when and why, and its
// tokens taken away in the same transaction. Each is a set of statements for the caller's own batch (a D1 batch is one
// transaction), written over sets rather than a list read first, so a grant made while they run is ended with the rest; and the
// token endpoint issues tokens only to a grant still live in a consenting organization (oauth.ts), so one made after is refused.
// Here, not in oauth.ts, so the membership, recovery and sign-out code can end grants without importing the OAuth endpoints.

/** Why a grant ended (oauth_grants.ended_why, migration 0009). */
export type EndedWhy = "person" | "administrator" | "organization" | "reused" | "replaced" | "membership" | "recovery" | "signed-out";

const end = (db: D1Database, where: string, binds: unknown[], why: EndedWhy, now: number): D1PreparedStatement[] => {
  const at = binds.length + 1;
  return [
    // The tokens first, while the grants they belong to are still the live ones the condition finds.
    db
      .prepare(`DELETE FROM oauth_tokens WHERE grant_id IN (SELECT id FROM oauth_grants WHERE ended_at IS NULL AND ${where})`)
      .bind(...binds),
    db
      .prepare(`UPDATE oauth_grants SET ended_at = ?${at}, ended_why = ?${at + 1} WHERE ended_at IS NULL AND ${where}`)
      .bind(...binds, now, why),
  ];
};

/** One grant, by its ID. */
export const endGrant = (db: D1Database, grantId: string, why: EndedWhy, now: number): D1PreparedStatement[] =>
  end(db, "id = ?1", [grantId], why, now);

/** The grant an agent had for the same person and organization, where a new one takes its place. */
export const endReplacedGrants = (db: D1Database, clientId: string, userId: string, orgId: string, now: number): D1PreparedStatement[] =>
  end(db, "client_id = ?1 AND user_id = ?2 AND org_id = ?3", [clientId, userId, orgId], "replaced", now);

/** Every grant in an organization: its consent withdrawn. */
export const endOrganizationGrants = (db: D1Database, orgId: string, now: number): D1PreparedStatement[] =>
  end(db, "org_id = ?1", [orgId], "organization", now);

/** Every grant a person has, in every organization: an account recovered, or signed out everywhere. */
export const endPersonGrants = (db: D1Database, userId: string, why: "recovery" | "signed-out", now: number): D1PreparedStatement[] =>
  end(db, "user_id = ?1", [userId], why, now);

/** A person's grants in one organization, where (after the statement before it in the batch) they are no longer an active member
 * there: suspended or removed. A guard that held the change back (the last administrators) leaves them. */
export const endMembershipGrants = (db: D1Database, userId: string, orgId: string, now: number): D1PreparedStatement[] =>
  end(
    db,
    `user_id = ?1 AND org_id = ?2 AND NOT EXISTS
       (SELECT 1 FROM memberships m WHERE m.user_id = ?1 AND m.org_id = ?2 AND m.suspended_at IS NULL)`,
    [userId, orgId],
    "membership",
    now,
  );
