-- W4b (docs/plans/w4-microsoft-signin.md): accepting an invitation with Microsoft makes a new person with the display name they
-- typed on the invitation page, as a passkey acceptance does. The name waits on the login row for the 10 minutes it lives; the
-- ID token's own name claims are never used (the portal asks Microsoft for no profile).
ALTER TABLE oidc_logins ADD COLUMN display_name TEXT CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 100);
