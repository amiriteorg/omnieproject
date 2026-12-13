# The operator's recovery

The portal sends some recoveries to the platform operator instead of letting an organization's administrator complete them
(W4, `docs/plans/w4-microsoft-signin.md`, "Recovering a person who has any link"):
- **Several tenants:** a person linked with Microsoft in more than one tenant.
- **An unlinked bound membership:** a person who belongs to an Entra-bound organization without a Microsoft link there,
  when the recovery is started from another organization.

In both cases the portal answers `operator_recovery`, and the person is told to contact Omnie. A recovery made this way may
be completed with a passkey. Completing it revokes every session and passkey the person had, as any recovery does. Their
Microsoft links stay.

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

If any step fails, don't make the link.

## Making the link

Locally (until W7):

```sh
bun apps/portal/scripts/operator-recovery.ts --org <organization id> --email <member's address> --case OR-2027-001
```

- **The script** makes the recovery only for a member of that organization with that address, valid 72 hours, and prints the
  link once.
- **The link** goes to the person directly, on the channel confirmed in step 2. It is never sent to whoever asked, if that
  wasn't the person.
- **The database** keeps only the token's SHA-256. The invitation row says it was the operator's (`invited_by = 'operator'`,
  `by_operator = 1`).

Against the deployed portal, the same insert runs on the remote D1. How the operator reaches it (and who may) is decided with
W7, with the owner's approval.

## After

- **When the person has completed it:** they add a passkey, and link Microsoft again where an organization needs it.
- **If they didn't:** the link expires after 72 hours. Nothing else changes.
