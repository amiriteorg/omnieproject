# The operator's recovery

The portal sends some recoveries to the platform operator instead of letting an organization's administrator complete them
(W4, `docs/plans/w4-microsoft-signin.md`, "Recovering a person who has any link"):
- **Several tenants:** a person linked with Microsoft in more than one tenant.
- **An unlinked bound membership:** a person who belongs to an Entra-bound organization without a Microsoft link there,
  when the recovery is started from another organization.

In both cases the portal answers `operator_recovery`, and the person is told to contact Omnie. A recovery made this way may
be completed with a passkey, in these two cases only: the script refuses anyone else, and the portal asks a person who can
recover with Microsoft (one link) to do so even with an operator's link.

Completing it revokes every session and passkey the person had, as any recovery does. **Their Microsoft links stay:** so the
new passkey gets them into each Entra-bound organization where they are linked, for as long as that link's grant passes the
24-hour check. An organization with passkeys off still needs a Microsoft sign-in. The links are kept on purpose: clearing
them would let whoever holds the new passkey link their own identity instead.

## Before making the link: who is asking

The recovery link takes over the account, so the operator makes it only after checking, outside the portal, that the person
asking is the account's owner. Do all of these:

1. **The request:** comes from the person, or from an organization administrator on their behalf. Note where it came from.
2. **A second channel:** confirm with the person on a channel you already had before this request. That means a phone number
   or address on record with the organization, not one given in the request.
3. **The organization:** an organization administrator who isn't the person confirms in writing that the person should get
   access back. For a person in several organizations, each one they belong to confirms. This is the ADR's W3 deploy blocker
   3, consent across organizations.
4. **The record:** give the case a reference of your own, such as `OR-2027-001`. Keep what was checked under that reference,
   outside the portal. Never put a name or an address in the reference.

If any step fails, don't make the link. These checks are what stands between a convincing caller and someone else's
account: the script only limits whom it can be made for.

## Making the link

Locally (until W7):

```sh
bun apps/portal/scripts/operator-recovery.ts --org <organization id> --email <member's address> --case OR-2027-001
```

- **First without `--confirm`:** the script shows who that is (their name, every organization they belong to with its role,
  whether it is bound to a tenant and whether they are linked there) and why the portal sends them to the operator. It
  makes nothing. Check it against step 3: every organization listed confirms.
- **Then with `--confirm`:** it makes the recovery, only for one member of that organization with that address who isn't
  suspended there, and only in the two cases above. It lives 24 hours, and the link is printed once with the invitation's ID.
  There is one at a time per person: while one is still usable, the script makes no other. The link is made only on the
  portal's own origin (`https://app.omnie.dk`, or `https://localhost` locally).
- **The link** goes to the person directly, on the channel confirmed in step 2. It is never sent to whoever asked, if that
  wasn't the person.
- **The database** keeps only the token's SHA-256. The invitation row says it was the operator's and names the case
  (`invited_by = 'operator:OR-2027-001'`, `by_operator = 1`). Completing it is logged as `operator_recovery_complete`.
- **Your record:** keep the case reference, the invitation's ID and what was checked, outside the portal.

The script works on the local D1 only. It applies the migrations to it first, which must never be done unreviewed against
the deployed database. How the operator makes a recovery there (and who may) is decided with W7, with the owner's
approval.

## Refusals

- **What the script checks:** it makes no link for a person whose recovery an organization refused in the portal in the
  last 72 hours (W3c).
- **A known edge:** a refusal is kept with the recovery it refused. If the organization that started that recovery is
  deleted, the recovery and its refusal go with it. Organizations are deleted only by the operator, so check the operator
  record too.

## After

- **When the person has completed it:** they are signed in with the new passkey. Their links still count, as above.
- **If they didn't:** the link expires after 24 hours. Nothing else changes.
