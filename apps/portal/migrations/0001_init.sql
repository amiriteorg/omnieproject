-- The portal's records (ADR-0009 decision 4). Times are Unix milliseconds. Every secret is stored as a hash: session IDs,
-- invitation tokens and challenges are never kept in the clear. No e-conomic figure and no Budgetark ever reaches this database.

-- A person. The identity is the ID, never the email (an email is a contact address; accounts are not merged by it).
CREATE TABLE users (
  id           TEXT PRIMARY KEY,
  email        TEXT NOT NULL CHECK (email = lower(email)),
  display_name TEXT NOT NULL,
  created_at   INTEGER NOT NULL
) STRICT;
CREATE INDEX users_email ON users (email);

-- Public keys and flags only. id is the credential ID (base64url); public_key is the COSE key.
CREATE TABLE passkey_credentials (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  public_key   BLOB NOT NULL,
  counter      INTEGER NOT NULL DEFAULT 0 CHECK (counter >= 0),
  device_type  TEXT NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
  backed_up    INTEGER NOT NULL CHECK (backed_up IN (0, 1)),
  transports   TEXT NOT NULL DEFAULT '[]',
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER
) STRICT;
CREATE INDEX passkey_credentials_user ON passkey_credentials (user_id);

-- The organization's ID is the lower-case UUID Omnie Connect and the control plane already use. D1 holds the mapping to it,
-- not a second registry.
CREATE TABLE organizations (
  id         TEXT PRIMARY KEY CHECK (length(id) = 36 AND id = lower(id)),
  name       TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

-- One role per person per organization (plan section 6.3). suspended_at set: the person has no access to that organization.
CREATE TABLE memberships (
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  org_id       TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  role         TEXT NOT NULL CHECK (role IN ('organization-admin', 'management', 'finance', 'project-manager', 'sales', 'auditor', 'integration-admin')),
  suspended_at INTEGER,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (user_id, org_id)
) STRICT;
CREATE INDEX memberships_org ON memberships (org_id);

-- An invitation (purpose 'invite': names one email and one role) or a recovery (purpose 'recovery': names the person whose
-- sessions and passkeys it will revoke). Only the SHA-256 of the 128-bit-or-longer random token is stored. Single-use, 72 hours.
CREATE TABLE invitations (
  id         TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  purpose    TEXT NOT NULL CHECK (purpose IN ('invite', 'recovery')),
  org_id     TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  email      TEXT NOT NULL CHECK (email = lower(email)),
  role       TEXT CHECK (role IN ('organization-admin', 'management', 'finance', 'project-manager', 'sales', 'auditor', 'integration-admin')),
  user_id    TEXT REFERENCES users (id) ON DELETE CASCADE,
  invited_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER,
  CHECK ((purpose = 'invite' AND role IS NOT NULL AND user_id IS NULL) OR (purpose = 'recovery' AND user_id IS NOT NULL))
) STRICT;
CREATE INDEX invitations_org_created ON invitations (org_id, created_at);

-- id_hash is the SHA-256 of the random 256-bit cookie value. The active organization lives on the row.
-- signed_in_at is when the person last proved a passkey (a rotation keeps it); rotate=1 asks the next request to issue a new ID
-- (set when the person's role changes while they are signed in elsewhere).
CREATE TABLE sessions (
  id_hash       TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  active_org_id TEXT REFERENCES organizations (id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  signed_in_at  INTEGER NOT NULL,
  rotate        INTEGER NOT NULL DEFAULT 0 CHECK (rotate IN (0, 1))
) STRICT;
CREATE INDEX sessions_user ON sessions (user_id);

-- A WebAuthn challenge: single-use (consumed with DELETE ... RETURNING) and valid for 5 minutes. hash is the SHA-256 of the
-- challenge; binding is JSON naming what the challenge was issued for.
CREATE TABLE challenges (
  hash       TEXT PRIMARY KEY,
  purpose    TEXT NOT NULL CHECK (purpose IN ('authenticate', 'accept', 'add-passkey')),
  binding    TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX challenges_expires ON challenges (expires_at);

-- Fixed-window counters (sign-in starts, invitation attempts, invitations sent). The key holds a hash or a truncated IP, never
-- an email address.
CREATE TABLE rate_limits (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL
) STRICT;

-- Failed sign-ins per truncated address: a growing delay, never a lock. A different address is never affected.
CREATE TABLE failure_counters (
  key             TEXT PRIMARY KEY,
  failures        INTEGER NOT NULL,
  last_failure_at INTEGER NOT NULL
) STRICT;
