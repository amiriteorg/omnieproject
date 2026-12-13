# The 24-hour check's state, and clearing its pause

For the platform operator. The portal checks every Microsoft grant once a day with Microsoft (W4c,
`apps/portal/src/refresh-check.ts`). This page covers seeing how that is going, and ending the pause the check sets when
many people are refused at once.

## Seeing it

```sh
bun apps/portal/scripts/check-status.ts
```

**What it prints:** counts and tenant IDs only, never a person.
- **The pause:** whether suspensions are paused, and since when.
- **The grants:**
  - **Checked by the hour:** not suspended.
  - **Failing:** Microsoft couldn't be reached, or answered with something other than a verdict on the person.
  - **Due:** their last good check is over 23 hours old.
  - **Past 48 hours:** these people have no access until they sign in with Microsoft again (admission ends it).
  - **Suspended:** Microsoft said the person no longer has access.
- **The same per tenant,** for each tenant with any failing, past 48 hours or suspended.
  - Many in one tenant point at the tenant, not at the people: consent withdrawn there, or the app registration changed.

**Its exit code:**
- **0:** nothing needs looking at.
- **3:** something does: the pause is set, or a grant is failing or past 48 hours.
- **1 or 2:** it couldn't tell, or was used wrongly.

So it can be run on a schedule that tells someone.

## The pause

- **When it is set:** one run of the check reaches 10 suspensions. From then on no run suspends anyone until the pause is
  cleared.
- **Why:** that many at once points at something other than the people, such as consent withdrawn in a tenant or a change
  of scope.
- **Access while it is paused:** it still ends 48 hours after each grant's last good check, so the pause fails closed.

**Before clearing it:**
1. Find out why. Look at which tenants the refusals came from (the per-tenant lines), and ask that tenant's
   administrator what changed.
2. If it was a mistake in the tenant (consent withdrawn by accident, say), have it put right first. Otherwise the next
   run suspends the same people again, up to the cap, and pauses again.
3. If the people really did lose access (they left, the organization moved tenant), clearing is right.
   - **What the next run does:** it suspends ten of them. If an eleventh is refused in that run, the pause is set again.
   - **So with more than ten:** check again after each hourly run, and clear again, until they are through.
   - **Whatever happens,** their access ends 48 hours after their last good check. Clearing only lets it end sooner:
     their sessions are ended and their grant is marked suspended.

**Clearing it:**

```sh
bun apps/portal/scripts/check-status.ts --clear-pause --case OR-2027-002            # says what it would do
bun apps/portal/scripts/check-status.ts --clear-pause --case OR-2027-002 --confirm  # clears it
```

- **`--case`:** your reference for this, never a name or an address.
- **What it prints:** the line with the case, when the pause was set and when it was cleared. Keep that line with your
  record of the case, outside the portal.

## Where it works

- **Only on the local D1** (wrangler's local mode). It applies the migrations to it first, as the operator's recovery
  does, and refuses `--remote`.
- **The deployed database:** how the operator reaches it, with which token, is decided with W7, with the owner's
  approval (`docs/plans/w7-logs-and-alerts.md`).
