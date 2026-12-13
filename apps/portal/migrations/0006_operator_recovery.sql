-- The operator's recovery (W4b's deploy blocker for W7, docs/operations/operator-recovery.md). A recovery the platform operator
-- issued, after checking who is asking outside the portal, may be completed with a passkey also where the portal would otherwise
-- ask for Microsoft (a person linked in several tenants, or one with an unlinked membership in an Entra-bound organization). Only
-- the operator's script (scripts/operator-recovery.ts) sets it: no route of the Worker writes it.
ALTER TABLE invitations ADD COLUMN by_operator INTEGER NOT NULL DEFAULT 0 CHECK (by_operator IN (0, 1) AND (by_operator = 0 OR purpose = 'recovery'));
