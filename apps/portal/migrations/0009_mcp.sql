-- Module 10a (ADR-0011): other agents read an organization's records, read-only, at /mcp, authorized with OAuth 2.1. Every code
-- and token is kept as the SHA-256 of a 256-bit random value, never as itself.

-- The organization's consent to agents: given by an administrator, recorded with who and when. No row, no agent reaches it, and
-- withdrawing it (the row deleted) ends every grant in the organization.
CREATE TABLE mcp_consents (
  org_id       TEXT PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  consented_by TEXT NOT NULL,
  consented_at INTEGER NOT NULL
) STRICT;

-- An agent as it registered (RFC 7591): a public client, its name as it gives it (never verified), and its redirect URIs, matched
-- exactly. One no one authorized within 24 hours is deleted.
CREATE TABLE oauth_clients (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  redirect_uris TEXT NOT NULL,
  created_at    INTEGER NOT NULL
) STRICT;

-- A person's "Tillad": single-use (consumed with DELETE ... RETURNING), 60 seconds, bound to the client, its redirect URI, the PKCE
-- challenge, the person, the organization and how the person signed in (the admission's proof, admission.ts).
CREATE TABLE oauth_codes (
  hash         TEXT PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES oauth_clients (id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  challenge    TEXT NOT NULL,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  org_id       TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  method       TEXT NOT NULL CHECK (method IN ('passkey', 'microsoft')),
  ms_tid       TEXT,
  expires_at   INTEGER NOT NULL
) STRICT;

-- One person, one organization, one agent. Ended (never deleted, so the list can say when and why) by the person, an
-- administrator, the organization's consent withdrawn, a refresh token used twice, a new grant for the same three, the person's
-- membership suspended or removed, their account recovered, or their signing out everywhere (grants.ts).
CREATE TABLE oauth_grants (
  id           TEXT PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES oauth_clients (id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  org_id       TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  method       TEXT NOT NULL CHECK (method IN ('passkey', 'microsoft')),
  ms_tid       TEXT,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  ended_at     INTEGER,
  ended_why    TEXT CHECK (ended_why IN ('person', 'administrator', 'organization', 'reused', 'replaced', 'membership', 'recovery',
                                         'signed-out')),
  CHECK ((ended_at IS NULL) = (ended_why IS NULL))
) STRICT;
CREATE INDEX oauth_grants_org ON oauth_grants (org_id);
CREATE INDEX oauth_grants_user ON oauth_grants (user_id);

-- A grant's tokens: an access token (1 hour, only at /mcp) or a refresh token (30 days from its last use). A refresh token once
-- used is kept with used_at, so using it again is seen, and ends the grant.
CREATE TABLE oauth_tokens (
  hash       TEXT PRIMARY KEY,
  grant_id   TEXT NOT NULL REFERENCES oauth_grants (id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
  expires_at INTEGER NOT NULL,
  used_at    INTEGER,
  CHECK (kind = 'refresh' OR used_at IS NULL)
) STRICT;
CREATE INDEX oauth_tokens_grant ON oauth_tokens (grant_id);
