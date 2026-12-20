-- Module 7 (docs/plans/m7-hours.md): the role `fitter` (montør), who registers their own hours on the projects they are on
-- and reaches nothing else. A role is in the CHECK of memberships and invitations, and SQLite can't change a CHECK in place,
-- so both tables are made again with it, every row and column kept.
--
-- D1 enforces foreign keys while a migration runs. Dropping a table first deletes its rows, and that delete runs the ON
-- DELETE actions of the tables that reference it: recovery_consents references invitations ON DELETE CASCADE, so its rows
-- are kept aside and the table made again too, after invitations, never dropped while it would cascade. Nothing references
-- memberships. The checks themselves wait for the end of the migration.
PRAGMA defer_foreign_keys = true;

-- memberships, as 0001 made it, with the role added.
CREATE TABLE memberships_next (
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  org_id       TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  role         TEXT NOT NULL CHECK (role IN ('organization-admin', 'management', 'finance', 'project-manager', 'sales', 'auditor', 'integration-admin', 'fitter')),
  suspended_at INTEGER,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (user_id, org_id)
) STRICT;
INSERT INTO memberships_next (user_id, org_id, role, suspended_at, created_at)
  SELECT user_id, org_id, role, suspended_at, created_at FROM memberships;
DROP TABLE memberships;
ALTER TABLE memberships_next RENAME TO memberships;
CREATE INDEX memberships_org ON memberships (org_id);

-- recovery_consents' rows, aside while invitations is made again.
CREATE TABLE recovery_consents_kept AS SELECT * FROM recovery_consents;
DROP TABLE recovery_consents;

-- invitations, as 0001, 0006 and 0007 made it, with the role added.
CREATE TABLE invitations_next (
  id          TEXT PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,
  purpose     TEXT NOT NULL CHECK (purpose IN ('invite', 'recovery')),
  org_id      TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  email       TEXT NOT NULL CHECK (email = lower(email)),
  role        TEXT CHECK (role IN ('organization-admin', 'management', 'finance', 'project-manager', 'sales', 'auditor', 'integration-admin', 'fitter')),
  user_id     TEXT REFERENCES users (id) ON DELETE CASCADE,
  invited_by  TEXT,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER,
  by_operator INTEGER NOT NULL DEFAULT 0 CHECK (by_operator IN (0, 1) AND (by_operator = 0 OR purpose = 'recovery')),
  voided_at   INTEGER,
  CHECK ((purpose = 'invite' AND role IS NOT NULL AND user_id IS NULL) OR (purpose = 'recovery' AND user_id IS NOT NULL))
) STRICT;
INSERT INTO invitations_next (id, token_hash, purpose, org_id, email, role, user_id, invited_by, created_at, expires_at, used_at,
    by_operator, voided_at)
  SELECT id, token_hash, purpose, org_id, email, role, user_id, invited_by, created_at, expires_at, used_at, by_operator, voided_at
  FROM invitations;
DROP TABLE invitations;
ALTER TABLE invitations_next RENAME TO invitations;
CREATE INDEX invitations_org_created ON invitations (org_id, created_at);

-- recovery_consents, as 0007 made it, and its rows back.
CREATE TABLE recovery_consents (
  invitation_id         TEXT NOT NULL REFERENCES invitations (id) ON DELETE CASCADE,
  org_id                TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  membership_created_at INTEGER NOT NULL,
  decision              TEXT NOT NULL CHECK (decision IN ('consent', 'refuse')),
  decided_by            TEXT NOT NULL,
  decided_at            INTEGER NOT NULL,
  PRIMARY KEY (invitation_id, org_id)
) STRICT;
INSERT INTO recovery_consents (invitation_id, org_id, membership_created_at, decision, decided_by, decided_at)
  SELECT invitation_id, org_id, membership_created_at, decision, decided_by, decided_at FROM recovery_consents_kept;
DROP TABLE recovery_consents_kept;
