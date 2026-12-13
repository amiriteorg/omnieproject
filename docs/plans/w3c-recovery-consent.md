# W3c: a recovery needs every organization's consent

The plan for ADR-0009's W7 deploy blocker 3 ("W3 status"), written before the code:

> The recovery of an account that has other organizations needs those organizations' consent, because it revokes the
> account's sessions and passkeys in all of them.

## The gap

- **What happens today:** `POST /api/organizations/:org/recovery` lets an administrator of any one organization make a
  recovery link for a member (`apps/portal/src/admin.ts`, `startRecovery`).
- **What completing it does:** every session and passkey the person has is revoked (`auth.ts`, `acceptVerify`; and
  `microsoft.ts` for a recovery done with Microsoft).
- **Why that's a problem:** the person may belong to other organizations. Their administrators aren't asked, yet the person
  loses access there too, and whoever completes the link holds the new credential.
- **Scope:** this covers **every recovery that revokes credentials**, passkey or Microsoft. A Microsoft recovery (W4b)
  proves the identity, but it still revokes the passkeys the other organizations' administrators rely on.

## What changes

### The order of checks at the start

1. **The requirement first:** W4b's `microsoftRequirement` runs first. An `operator_recovery` answer makes no recovery and
   no consent rows, since the operator's procedure collects every organization's consent in writing.
2. **One open recovery per person:** while one for the person is still usable or waiting, starting another is refused.
   Starts are also within the existing 20 per organization per day.
3. **The recovery is made.** It needs consent if the person has any membership other than in the starting organization.
   Suspended memberships count too: a suspended organization still holds the person's credentials.

### Who consents

- **Who:** an `organization-admin` of each other organization, with a sign-in under 5 minutes old, who is **not the person
  being recovered**. The person can't consent to their own recovery, whatever roles they hold.
- **A known weak separation:** one account may hold the starting organization's administrator role and another
  organization's. It may consent there, as that organization's administrator. That is legitimate, and noted here.
- **`GET /api/organizations/:org/recovery-consents`** lists the recoveries waiting for this organization.
  - It shows the person (a member here, so already visible to these administrators), when it started and when it expires.
  - It does **not** name the starting organization: that would tell these administrators about the person's other
    membership.
- **`POST /api/organizations/:org/recovery-consents/:id {decision: "consent" | "refuse"}`** records a decision.
  - Every refusal of the request gets the same answer, 404 `not_found`: an unknown ID, another organization's, decided
    already, expired, the caller not an administrator, or the caller being the person. A missing recent sign-in, for an
    administrator of this organization deciding a recovery that waits for it, gets 403 `reauthentication_required`.
- **Where "waiting" comes from:** the person's memberships as they are now. An organization is consented when its
  consent row names the membership's current `created_at`. So a membership removed and added again needs consent again,
  and one added during the wait needs it too. The decide route writes the row (an upsert). Listing writes nothing.

### Refusal, and what is accepted

- **One refusal voids the recovery:** it gets `voided_at`, a marker of its own, never `used_at`, so it is never logged as
  completed.
- **The starting organization** sees only that the recovery was refused, not by which organization.
- **Accepted, with its way out:** a refusing or silent organization keeps a person's recovery from completing. That is the
  point of consent. The way out is outside the portal:
  - the refusing organization removes the membership, after which a new recovery doesn't need it; or
  - the operator's recovery, whose procedure asks every organization in writing. A refusal recorded in the portal stands
    there too.
- **Expiry:** 72 hours from the start, consent included. Until COMP-001 brings email, the other organizations' administrators
  learn of it only from the web build (a step of its own) or from the starting organization. A recovery that expires can
  be started again.

### Acceptance, atomically

- **Before revoking anything,** the claim checks consent itself. It is one `UPDATE invitations SET used_at = … WHERE id = … AND
  used_at IS NULL AND voided_at IS NULL AND expires_at > … AND NOT EXISTS (a current membership of the person, other than in
  the starting organization, without a consent row for its current created_at)`, followed by the existing `changes()`
  guard.
- **No race:** a refusal, or a new membership, landing between any earlier check and the claim makes the batch fail whole.
  Nothing is revoked.
- **Before the claim:** both passkey steps and the Microsoft start answer 409 `consent_pending` while consent is missing.
  That tells the link holder the person has other organizations. It is accepted: the holder is the person, or the
  administrator who handed them the link.

## Records (migration after the operator's 0006)

- **`recovery_consents`:**
  - `invitation_id` references `invitations` ON DELETE CASCADE;
  - `org_id` references `organizations` ON DELETE CASCADE;
  - `membership_created_at` is the membership this decision was for;
  - `decision` is `consent` or `refuse`;
  - `decided_by` is the user who decided, and `decided_at` when;
  - the primary key is `(invitation_id, org_id)`.
- **`invitations.voided_at`:** the time a refusal voided the recovery.
- **Logged events:** `recovery_consent` and `recovery_refuse`, with the person's and organization's IDs and the result.
  Never a name or an email.

## Tests

- **Nothing to wait for:**
  - a person in one organization only: completed as today;
  - an operator case: no consent rows, and answered `operator_recovery` as before.
- **Two other organizations, one of them suspended:**
  - `consent_pending` at options, at verify and at the Microsoft start until both consent; it completes after;
  - nothing is revoked before then.
- **A refusal:** voids it. The link never completes, even after the other consents. The starter sees only "refused". No
  completion is logged.
- **The race:** a refusal, or a new membership, after the pre-check but before the claim makes the batch fail whole.
- **Who may decide:**
  - the person themselves as another organization's administrator: refused;
  - a non-administrator: refused;
  - an administrator of an organization the recovery isn't waiting for: refused;
  - a sign-in over 5 minutes old: refused with `reauthentication_required`.
- **One answer:** the decide route answers all five refusal cases the same.
- **Memberships changing:**
  - one joined during the wait needs consent;
  - one removed no longer does;
  - one removed and added again needs consent again.
- **A Microsoft recovery:** waits for consent too.
- **A second recovery:** refused while one is open.
- **Expiry:** an expired recovery isn't listed and can't be decided.
- **Deleting an organization:** cascades its consent rows.
- **Logging:** no email or name is logged.

## Order

After #27 (the operator's recovery, migration 0006). The web build's view of waiting consents is a step of its own.

## Not in this step

- **Email to the administrators** that a consent waits: that comes with COMP-001, blocker 1.
- **Telling the person's old address,** blocker 2: also with COMP-001.
