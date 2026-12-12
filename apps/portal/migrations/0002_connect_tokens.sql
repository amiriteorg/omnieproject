-- W5 (docs/plans/w5-connect-pass-through.md): each organization's Omnie Connect token (`omnie-pt-…`), encrypted. Never the token
-- in the clear: AES-256-GCM under the key named by kid (a Worker secret), with a nonce random per encryption and the additional
-- data `omnie-connect-token|v1|<org_id>|<kid>`, so a row copied to another organization or relabelled to another key fails to
-- decrypt. No e-conomic figure is ever stored here: the pass-through keeps nothing of Connect's answers.
CREATE TABLE connect_tokens (
  org_id     TEXT PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  kid        TEXT NOT NULL CHECK (length(kid) BETWEEN 1 AND 32),
  nonce      BLOB NOT NULL CHECK (length(nonce) = 12),
  ct         BLOB NOT NULL CHECK (length(ct) BETWEEN 17 AND 1024),
  created_by TEXT,
  created_at INTEGER NOT NULL
) STRICT;
