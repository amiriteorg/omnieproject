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
2. **One open recovery per person per starting organization:** while one this organization started for the person is
   still usable or waiting, it starts no other.
   - It is one `INSERT … WHERE NOT EXISTS` statement, so two starts at once make one.
   - The slot is per organization, so no organization can hold another's, and the answer tells nothing about the person's
     other memberships.
   - Starts stay within the existing 20 per organization per day.
3. **The recovery is made.** It needs consent if the person has any membership other than in the starting organization.
   Suspended memberships count too: a suspended organization still holds the person's credentials.

### Who consents

- **Who:** an `organization-admin` of each other organization, admitted there now, with a sign-in under 5 minutes old, who
  is **not the person being recovered**. The person can't consent to their own recovery, whatever roles they hold.
- **An organization whose administrators can't be admitted** (each needs a Microsoft link, say) can't consent until one
  is. Until then the recovery waits, and expires if nothing changes.
- **A known weak separation:** one account may hold the starting organization's administrator role and another
  organization's. It may consent there, as that organization's administrator. That is legitimate, and noted here.
- **`GET /api/organizations/:org/recovery-consents`** lists the recoveries waiting for this organization, never one about
  the caller.
  - It shows the person (a member here, so already visible to these administrators), when it started and when it expires.
  - It does **not** name the starting organization: that would tell these administrators about the person's other
    membership.
- **`POST /api/organizations/:org/recovery-consents/:id {decision: "consent" | "refuse"}`** records a decision.
  - **Eligibility first:** every refusal of eligibility gets the same answer, 404 `not_found`. That covers an unknown ID,
    another organization's, decided already, expired, voided, the caller not an administrator here, and the caller being
    the person (even with a stale sign-in).
  - **Then the recent sign-in:** only an eligible administrator, deciding a recovery that waits for this organization,
    can get 403 `reauthentication_required`. That administrator can list the recovery already, so this tells them
    nothing new.
  - **Limit:** decisions are limited to 100 per organization per day.
- **Where "waiting" comes from:** the person's memberships as they are now. An organization is consented when its
  consent row names the membership's current `created_at`. So a membership removed and added again needs consent again,
  and one added during the wait needs it too. The decide route writes the row (an upsert). Listing writes nothing.

### Refusal, and what is accepted

- **One refusal voids the recovery:** it gets `voided_at`, a marker of its own, never `used_at`, so it is never logged as
  completed.
- **The starting organization** sees only that the recovery was refused, not by which organization.
- **A policy for the owner to sign off before W7:** a refusing or silent organization keeps a person's recovery from
  completing, in every organization they belong to. That is what consent means here. The ways out are outside the portal:
  - the refusing organization removes the membership, after which a new recovery doesn't need it; or
  - the operator's recovery, whose procedure asks every organization in writing. The operator's script reads the
    portal's refusals and makes no link for a person with a refusal in the last 72 hours.
- **A new start after a refusal** is allowed, from the starting organization, and asks every organization again.
- **Expiry:** 72 hours from the start, consent included. Until COMP-001 brings email, the other organizations' administrators
  learn of it only from the web build (a step of its own) or from the starting organization. A recovery that expires can
  be started again.

### Acceptance, atomically

- **Before revoking anything,** the claim checks consent itself, in one statement:

  ```sql
  UPDATE invitations SET used_at = …
   WHERE id = … AND used_at IS NULL AND voided_at IS NULL AND expires_at > …
     AND (by_operator = 1 OR NOT EXISTS (
       a membership of the person with m.org_id <> invitations.org_id,
       without a consent row for its current created_at))
  ```

  - The existing `changes()` guard follows it.
  - The operator's recovery is exempt: its consent was collected outside the portal.
  - The claim is the same in **every** completion path: the passkey acceptance (`auth.ts`) and the Microsoft one
    (`microsoft.ts`).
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
  - Everything that looks for a usable invitation also requires it to be NULL: `usable()` in `auth.ts`, and the operator
    script's check for a live link.
  - **A known edge:** a membership removed and added again in the same millisecond keeps its `created_at`, so an old
    consent would still count. This is inferred, not tested, and accepted.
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
- **A second recovery:** from the same organization, refused while one is open, also for two starts at once. From another
  organization it is allowed, and answered no differently.
- **The operator's recovery** of a person in several organizations completes without consent rows. A person with a portal
  refusal in the last 72 hours gets no operator link.
- **The decision limit** is reached at 100 per organization per day.
- **A voided recovery** isn't usable anywhere.
- **Expiry:** an expired recovery isn't listed and can't be decided.
- **Deleting an organization:** cascades its consent rows.
- **Logging:** no email or name is logged.

## Order

After #27 (the operator's recovery, migration 0006). The web build's view of waiting consents is a step of its own.

## Not in this step

- **Email to the administrators** that a consent waits: that comes with COMP-001, blocker 1.
- **Telling the person's old address,** blocker 2: also with COMP-001.
