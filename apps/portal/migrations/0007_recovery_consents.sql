-- W3c (docs/plans/w3c-recovery-consent.md): a recovery of a person who belongs to other organizations completes only once an
-- administrator of each has consented. Waiting is worked out from the person's memberships as they are; a row is a decision,
-- for one membership (its created_at), so a membership removed and added again needs consent again.
CREATE TABLE recovery_consents (
  invitation_id         TEXT NOT NULL REFERENCES invitations (id) ON DELETE CASCADE,
  org_id                TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  membership_created_at INTEGER NOT NULL,
  decision              TEXT NOT NULL CHECK (decision IN ('consent', 'refuse')),
  decided_by            TEXT NOT NULL,
  decided_at            INTEGER NOT NULL,
  PRIMARY KEY (invitation_id, org_id)
) STRICT;

-- A recovery a refusal voided: never usable again, and never logged as completed (used_at stays NULL).
ALTER TABLE invitations ADD COLUMN voided_at INTEGER;
