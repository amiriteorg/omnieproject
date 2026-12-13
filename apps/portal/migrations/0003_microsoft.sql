-- W4 (docs/plans/w4-microsoft-signin.md): Microsoft (Entra ID) sign-in. A person is a tenant plus an object ID, never an email,
-- and a link from one to a portal user is made only by accepting an invitation with Microsoft or by linking while signed in.
-- No token is stored in the clear: the refresh token is sealed like the Connect tokens, under its own key.

-- The tenant an organization is bound to (several organizations may share one), set by the platform operator only: a lower-case
-- GUID, never the tenant of personal Microsoft accounts. Passkeys can be turned off only for an organization that has one.
ALTER TABLE organizations ADD COLUMN entra_tid TEXT
  CHECK (entra_tid IS NULL OR (
    length(entra_tid) = 36
    AND substr(entra_tid, 9, 1) = '-' AND substr(entra_tid, 14, 1) = '-' AND substr(entra_tid, 19, 1) = '-' AND substr(entra_tid, 24, 1) = '-'
    AND length(replace(entra_tid, '-', '')) = 32
    AND ltrim(replace(entra_tid, '-', ''), '0123456789abcdef') = ''
    AND entra_tid <> '9188040d-6c67-4c5b-b112-36a304b66dad'));
ALTER TABLE organizations ADD COLUMN passkeys_off INTEGER NOT NULL DEFAULT 0
  CHECK (passkeys_off IN (0, 1) AND (passkeys_off = 0 OR entra_tid IS NOT NULL));
CREATE INDEX organizations_entra_tid ON organizations (entra_tid) WHERE entra_tid IS NOT NULL;

-- A Microsoft identity linked to a portal user: at most one link per person per tenant.
CREATE TABLE microsoft_identities (
  tid        TEXT NOT NULL CHECK (length(tid) = 36 AND tid = lower(tid)),
  oid        TEXT NOT NULL CHECK (length(oid) = 36 AND oid = lower(oid)),
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (tid, oid),
  UNIQUE (user_id, tid)
) STRICT;

-- A started Microsoft sign-in: single-use (consumed with DELETE ... RETURNING), 10 minutes. state_hash is the SHA-256 of `state`;
-- cookie_hash of the pre-login cookie's value; nonce_hash of the nonce. The PKCE verifier is kept only for those 10 minutes. ip is the
-- truncated address that started it: a return from another counts for nothing against that address's caps.
CREATE TABLE oidc_logins (
  state_hash   TEXT PRIMARY KEY,
  cookie_hash  TEXT NOT NULL,
  verifier     TEXT NOT NULL CHECK (length(verifier) BETWEEN 43 AND 128),
  nonce_hash   TEXT NOT NULL,
  purpose      TEXT NOT NULL CHECK (purpose IN ('sign-in', 'accept', 'link', 'reauth', 'recover')),
  tid          TEXT CHECK (tid IS NULL OR (length(tid) = 36 AND tid = lower(tid))),
  invitation_id TEXT,
  session_hash TEXT,
  user_id      TEXT,
  return_path  TEXT NOT NULL DEFAULT '/',
  ip           TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  CHECK ((purpose = 'sign-in') = (tid IS NULL))
) STRICT;
CREATE INDEX oidc_logins_expires ON oidc_logins (expires_at);

-- The refresh token of a linked identity, sealed: AES-256-GCM under MS_TOKEN_KEY, additional data
-- `omnie-ms-refresh|v1|<tid>|<oid>|<kid>`. generation is bumped by every sign-in that stores a new one, so the 24-hour check never
-- overwrites a newer token or suspends a newer sign-in; ok_at is the last successful redemption or sign-in.
CREATE TABLE microsoft_grants (
  tid           TEXT NOT NULL,
  oid           TEXT NOT NULL,
  kid           TEXT NOT NULL CHECK (length(kid) BETWEEN 1 AND 32),
  nonce         BLOB NOT NULL CHECK (length(nonce) = 12),
  ct            BLOB NOT NULL CHECK (length(ct) BETWEEN 17 AND 16384),
  generation    INTEGER NOT NULL DEFAULT 1,
  leased_until  INTEGER,
  ok_at         INTEGER NOT NULL,
  failing_since INTEGER,
  suspended_at  INTEGER,
  PRIMARY KEY (tid, oid),
  FOREIGN KEY (tid, oid) REFERENCES microsoft_identities (tid, oid) ON DELETE CASCADE
) STRICT;
CREATE INDEX microsoft_grants_ok_at ON microsoft_grants (ok_at);

-- How the session's last proof was made, and in which tenant for a Microsoft one.
ALTER TABLE sessions ADD COLUMN method TEXT NOT NULL DEFAULT 'passkey' CHECK (method IN ('passkey', 'microsoft'));
ALTER TABLE sessions ADD COLUMN ms_tid TEXT CHECK ((method = 'microsoft') = (ms_tid IS NOT NULL));
