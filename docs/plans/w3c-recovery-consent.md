# W3c: a recovery needs every organization's consent

The plan for ADR-0009's W7 deploy blocker 3 ("W3 status"), written before the code:

> The recovery of an account that has other organizations needs those organizations' consent, because it revokes the
> account's sessions and passkeys in all of them.

## The gap

- **What happens today:** `POST /api/organizations/:org/recovery` lets an administrator of any one organization make a
  recovery link for a member (`apps/portal/src/admin.ts`, `startRecovery`).
- **What completing it does:** every session and passkey the person has is revoked (`auth.ts`, `acceptVerify`).
- **Why that's a problem:** the person may belong to other organizations. Their administrators aren't asked, yet the person
  loses access there too, and whoever completes the link gets in there with the new passkey.
- **What W4b already covers:** a person with a Microsoft link recovers with Microsoft, and an unlinked member of another
  Entra-bound organization goes to the operator. This plan covers the rest: passkey recoveries of people in several
  organizations.

## What changes

- **A recovery waits for consent:** when the person belongs to other organizations, the recovery is made "awaiting
  consent".
  - The other organizations are the person's memberships that aren't suspended, apart from the one starting it, as they
    stand at that moment.
  - The link is made and handed over as today (W3; email comes with COMP-001). Until every one of those organizations has
    consented, both acceptance steps (options and verify) answer 409 `consent_pending`, and nothing is revoked.
- **Who consents:** an `organization-admin` of each of those organizations, with a sign-in under 5 minutes old, the same
  rule as for starting a recovery.
  - **`GET /api/organizations/:org/recovery-consents`** lists the recoveries waiting for that organization. For each it
    shows the person (a member there, so its administrators can see them already), the organization that started it,
    when, and when it expires.
  - **`POST /api/organizations/:org/recovery-consents/:id {decision: "consent" | "refuse"}`** records a decision.
  - **One refusal voids the recovery:** the invitation is used up, so the link can never complete, and the starting
    organization sees why.
  - A decision is final and is logged with the person's and organization's IDs, the event and the result.
- **Expiry:** the 72 hours run from the start, consent included. An organization that never answers lets the recovery
  expire.
- **Changes meanwhile:**
  - **An organization added** after the start (the person invited somewhere else) also needs to consent. The check at
    acceptance asks for consent from every organization the person belongs to then.
  - **An organization left** (the person removed there) no longer needs to.
- **The operator's recovery** (`by_operator`) is not held by the portal: the procedure's step 3 already gets every
  organization's consent in writing, outside the portal.
- **A person in one organization only:** nothing changes.

## Records (migration `0007_recovery_consents.sql`)

```
recovery_consents (
  invitation_id  REFERENCES invitations ON DELETE CASCADE,
  org_id         REFERENCES organizations ON DELETE CASCADE,
  decision       'consent' | 'refuse' | NULL (waiting),
  decided_by     a user ID or NULL,
  decided_at     a time or NULL,
  PRIMARY KEY (invitation_id, org_id)
)
```

- **Rows are made at the start**, one per other organization, in the same batch as the invitation.
- **The acceptance check** asks: is every organization the person belongs to now, apart from the starting one, a row
  with `consent`?
  - A missing row (an organization added later) counts as waiting. It is made when one of its administrators lists the
    consents.
  - A `refuse` voids.

## Tests

- **No other organizations:** completed as today.
- **Two other organizations:**
  - Acceptance is refused with `consent_pending` until both consent, at options and at verify. It completes after.
  - Nothing is revoked before then.
- **A refusal:** voids it. The link never completes, even after the other consents.
- **Who may decide:**
  - an administrator of another organization, or of the starting one for itself: refused;
  - a non-administrator: refused;
  - a sign-in over 5 minutes old: refused with `reauthentication_required`;
  - a decision on a recovery that isn't waiting for that organization: refused, and the answer doesn't tell whether it
    exists.
- **Changes meanwhile:** an organization joined after the start needs to consent; one left no longer does.
- **Expiry:** an expired recovery isn't listed and can't be decided.
- **The operator's recovery:** not held.
- **Logging:** no email or name is logged.

## Not in this step

- Telling an organization's administrators by email that a consent waits: that comes with COMP-001 (blocker 1). Until
  then, the web build's Indstillinger shows waiting consents to an administrator, as a step of its own.
- Telling the person's old address (blocker 2), also with COMP-001.
