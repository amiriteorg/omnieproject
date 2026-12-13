# W4: Microsoft sign-in for the portal

The plan for ADR-0009 step W4, written before the code. ADR-0009 §4 is the rule; this note says how, decides the one
question §4 leaves to W4, and names what only the owner can give.

## What exists

- **The portal (W3)** signs people in with passkeys only. A session row holds the person, the active organization and
  `signed_in_at`, the last passkey proof. Administrator actions, connecting e-conomic and adding a passkey need that proof
  to be under 5 minutes old (`LIMITS.reauthMs`).
- **`readSession`** (`apps/portal/src/session.ts`) reads the session and the person's organizations on every request, and
  feeds `switchOrganization`, the administrator routes and the Connect pass-through.
- **Nothing about Microsoft** is in D1 or the Worker yet. The session cookie is already `SameSite=Lax` so the OIDC return
  can arrive with a pre-login cookie.

## What §4 already decides

- OpenID Connect, the authorization code flow, PKCE (`S256`), `state` and `nonce`. `state` is bound to a short-lived
  `__Host-` pre-login cookie. `response_mode=query`. The `redirect_uri` is an exact match. A return path is accepted only as
  a relative path.
- **The ID token is checked:** the signature against Microsoft's published keys, the audience, the expiry, the issuer
  (`https://login.microsoftonline.com/<tid>/v2.0` with the token's own `tid`), and the `tid`, which must be an onboarded
  organization's.
- **A person is `tid` plus `oid`.** Never an email, `upn` or `preferred_username`, and accounts are never merged by email.
- **Entra-bound organizations** may turn passkeys off. Otherwise an invitation in one is accepted only after a Microsoft
  sign-in in its `tid`, and every passkey account in it is linked to an `oid`.
- **Every 24 hours** the Worker redeems the person's refresh token (`offline_access`, kept encrypted in D1).
  `invalid_grant` or `interaction_required` ends their sessions. A network error or a 5xx is retried and ends the sessions
  only after 24 more hours of failure.
- The app registration's credential expires and is rotated; a certificate is preferred over a secret.

## Decided here

### The registration and the authority

- **One multi-tenant app registration** in the owner's tenant, for work and school accounts only ("Accounts in any
  organizational directory"). A customer's tenant admin consents to it once, at onboarding.
- **The authority:**
  - **Plain sign-in** uses `https://login.microsoftonline.com/organizations/v2.0`, since the portal doesn't yet know the
    person's organization. The `tid` check is what limits it to onboarded tenants. Personal Microsoft accounts can't sign
    in.
  - **Accepting, linking and re-authenticating** use the organization's own tenant, `https://login.microsoftonline.com/<entra_tid>/v2.0`.
  - **A code** is redeemed at the authority it was issued by: `organizations` for a plain sign-in (the tenant isn't known until
    the ID token is read), the organization's tenant otherwise. **A refresh token** is always redeemed at its own tenant,
    `/<tid>/oauth2/v2.0/token`, never at `organizations`.
- **Guests are excluded in W4.**
  - The ID token's optional claim `acct` must be `0` (a member of the tenant). A guest (`1`) is refused at every flow, and
    so is a token without `acct`.
  - The reason is Microsoft's own statement that refresh tokens aren't revoked for B2B users in their resource tenant, so
    the 24-hour check would prove nothing for them.
  - An accountant or auditor from another firm gets a member account in the customer's tenant. In an organization with no
    tenant binding, they are invited with a passkey as today. The ADR's W4 status records the exclusion.
- **Scopes:** `openid offline_access`. No `profile` or `email`: the portal needs neither, and a display name comes from the
  invitation, as with passkeys. A refresh asks for the same scopes, and any access token Microsoft returns is thrown away
  unread.
- **Optional claims** turned on in the registration for the ID token: `auth_time` (see "Recent sign-in") and `acct`.
- **The client credential is a certificate:**
  - The Worker signs a `private_key_jwt` client assertion with RS256 in WebCrypto, using the certificate's private key.
  - The assertion carries the header `x5t#S256`, `aud` set to the token endpoint of the tenant it is sent to, a random
    single-use `jti`, and an `exp` 5 minutes out.
  - Whether Entra accepts an assertion whose `aud` is the `organizations` token endpoint is confirmed in W4d.
  - A client secret is the fallback only if the owner can't use a certificate.
  - Either is a Worker secret given through the secure prompt at deploy (W7), never in the repository.

### New records (migration `0003_microsoft.sql`)

- **`organizations.entra_tid`**, nullable, a lower-case GUID: the tenant an organization is bound to.
  - Several organizations may share one tenant.
  - It is set, changed or cleared by the platform operator, as a logged action, never by the page.
  - Setting, changing or clearing it deletes the sessions of that organization's members in the same transaction.
  - A link to the old tenant stays, but no longer admits anyone to that organization.
- **`organizations.passkeys_off`** (0 or 1): may be 1 only while `entra_tid` is set.
- **`microsoft_identities`**, `(tid, oid)` primary key, `user_id`, unique `(user_id, tid)`: at most one link per person per
  tenant, so someone in two Entra-bound organizations with different tenants has one link for each.
  - A link is created only by accepting an invitation with Microsoft or by linking while signed in. It is never created
    from an email match.
  - A second link in the same tenant is refused. Replacing a link is an operator action.
- **`oidc_logins`**: one row per started Microsoft sign-in, consumed atomically (`DELETE … RETURNING`), 10 minutes. It is
  keyed by the SHA-256 of `state`, and holds:
  - the hash of the pre-login cookie's value;
  - the PKCE verifier;
  - the SHA-256 of the nonce;
  - the purpose (`sign-in`, `accept`, `link`, `reauth` or `recover`);
  - the tenant the flow is for (except `sign-in`);
  - the invitation's ID, for `accept` and `recover`;
  - the session's hash and user, for `link` and `reauth`;
  - the return path.
- **`microsoft_grants`**: one row per `microsoft_identities` row.
  - The refresh token is sealed like the Connect tokens: AES-256-GCM, a random 96-bit nonce, and the additional data
    `omnie-ms-refresh|v1|<tid>|<oid>|<kid>`. Its key is its own, `MS_TOKEN_KEY` (`<kid>:<32 bytes base64url>`), with
    `MS_TOKEN_KEY_PREVIOUS` during a rotation.
  - Also `generation`, `leased_until`, `ok_at` (the last successful redemption), `failing_since` and `suspended_at`.
- **`sessions.method`** (`passkey` or `microsoft`) and **`sessions.ms_tid`** record the last proof's kind and tenant.

### Who is admitted where (one place: `readSession`)

- `readSession` filters the person's organizations before anything uses them: the list, the active organization,
  `switchOrganization` and the pass-through.
- **An Entra-bound organization admits a person only if all of these hold:**
  - they have a link in its `entra_tid`;
  - that link's grant isn't suspended;
  - that link's `ok_at` is under 48 hours old (24 hours due, plus §4's 24 hours of retrying).
- **An organization with passkeys off** also needs the session to be `method = microsoft` with `ms_tid` equal to its
  `entra_tid`.
- **The check fails closed:** a missing grant, a check that never ran, or a dead Cron Trigger ends access after 48 hours
  rather than never.
- **A member not admitted only because they have no link** is told `microsoft_link_required` for that organization, and the
  page offers the link. Every other reason is `forbidden`.
- **The link-only session:** today `readSession` deletes a session with no organization left. A session whose person
  has no admitted organization, but at least one that lacks only a link, is kept with no active organization.
  - It answers only `GET /api/session` (which names the organizations waiting for a link), the link flow and signing out.
  - Everything else is 403 `microsoft_link_required`.
  - A passkey sign-in of such a person (`signInVerify`) gives this session rather than refusing it, so the person can
    reach the link flow with a sign-in under 5 minutes old.

### The flows

- **Sign in with Microsoft** (`POST /api/auth/microsoft/start`, then `GET /api/auth/microsoft/return`):
  - **The start** counts against the existing sign-in start limit (20 per truncated IP per 10 minutes). It sets the
    pre-login cookie `__Host-omnie_oidc` (HttpOnly, Secure, SameSite=Lax, Path=/, 10 minutes), and answers the authorize
    URL, which the page goes to.
  - A second start in another tab replaces the cookie, so the first tab's return fails and is started again.
  - **The return** is a top-level GET. It always answers a 303 to the sign-in page with a generic outcome, or to the
    return path. It never shows Microsoft's `error` or `error_description`.
  - **What the return checks, in order:**
    1. the cookie;
    2. the `oidc_logins` row for `state`, consumed, whose cookie hash matches (then the cookie is cleared). Its failures from
       here on count against the truncated address that started the login, not the return's (a person's address may change
       in between), so logins started elsewhere can't be spent against a shared /24's caps;
    3. the code, redeemed with the verifier and the client assertion;
    4. the ID token, as below.
  - **Only an existing link signs in.** An unknown `(tid, oid)` gets the same outcome as a failed passkey sign-in, and
    nothing is created.
  - **A successful sign-in** issues a new session ID, sets `method = microsoft` and `ms_tid`, and stores the rotated
    refresh token as below.
- **Accept an invitation with Microsoft:**
  - The invitation page offers it only in an Entra-bound organization, and there it is the only way: a passkey acceptance
    there is refused. An organization without a tenant binding accepts with a passkey only, as today.
  - The flow uses the organization's tenant, and the token's `tid` must equal its `entra_tid`.
  - A new `(tid, oid)` becomes a new user.
  - A `(tid, oid)` already linked gets the membership added to the user it is linked to. This is safe because the
    identity is proven, not matched by email.
- **Link a signed-in account** (purpose `link`):
  - It needs a sign-in under 5 minutes old.
  - It names the tenant of an Entra-bound organization the person belongs to, and the token's `tid` must equal it.
  - At the return, the presented session's hash and user must equal the row's.
  - The `(tid, oid)` must not already be linked to anyone, and the person must not already have a link in that tenant.
- **Re-authenticate** (purpose `reauth`, `prompt=login`, `max_age=300`):
  - Offered when the session's active organization is Entra-bound and the person has a link in its tenant, and the flow
    uses that tenant. Otherwise a re-authentication is a passkey ceremony, as today.
  - At the return, the presented session's hash and user must equal the row's.
  - The `(tid, oid)` must be one of that user's own links.
  - Then `signed_in_at` moves (see below) and the session ID is reissued.
- **Recovering a person who has any link** (purpose `recover`), whichever organization started the recovery:
  - Completing it needs a Microsoft sign-in matching the person's link, since admission checks the person and not the
    session: a new passkey would otherwise reach every Entra-bound organization they belong to. It revokes every session and
    passkey they had; they add a passkey again from the Microsoft session.
  - Only links in a tenant some organization is still bound to count. A link left from an old binding admits nothing.
  - A recovery never creates or replaces a link, so a leaked recovery link alone takes over nothing.
  - **The operator recovers** (decided with W4b, stricter than "a sign-in matching each link"):
    - a person linked in more than one tenant;
    - a person who belongs to an Entra-bound organization without a link there, other than the one that started the
      recovery: a passkey from it would let whoever holds it link their own identity there and enter as that person. In the
      organization that started it, that is no more than its administrator can do already, so a passkey recovery is allowed.
  - **The operator's recovery** is written: `docs/operations/operator-recovery.md` (checking who is asking, outside the
    portal), `apps/portal/scripts/operator-recovery.ts` (local D1) and migration 0006 (`by_operator`, which only that script
    sets). How the operator reaches the remote D1, and who may, is decided with W7.
- **Turning passkeys off** in an organization deletes, in the same transaction, the sessions in it that aren't Microsoft
  sessions in its tenant.

### The ID token

- **Before any key fetch,** `tid` must be a lower-case GUID and an onboarded `entra_tid`.
- **Header:** `alg` must be `RS256`, and `kid` must be in that tenant's key set. `alg: none`, HMAC and any key outside the
  set are refused.
- **Claims:**
  - `ver` is `2.0`;
  - `aud` is the client ID;
  - `iss` is `https://login.microsoftonline.com/<tid>/v2.0`;
  - `exp` is in the future, and `nbf` and `iat` aren't, each with 5 minutes of allowed clock skew;
  - `nonce` hashes to the row's;
  - `acct` is present and `0`;
  - for every purpose except `sign-in`, `tid` is the row's tenant.
- **Keys** come from `https://login.microsoftonline.com/<tid>/discovery/v2.0/keys`.
  - They are cached per isolate for at most 24 hours, in a cache bounded to the onboarded tenants.
  - An unknown `kid` fetches the set again, at most once per 5 minutes per tenant.

### Recent sign-in (the question §4 leaves to W4)

- **Decision:** a Microsoft re-authentication counts as a recent sign-in when the ID token's `auth_time` is under 5
  minutes old and its `(tid, oid)` is the session user's own link.
- **Why:** an organization with passkeys off would otherwise have no way to invite, recover or connect e-conomic.
- **How:**
  - `prompt=login` and `max_age=300`, with the Worker checking `auth_time` itself rather than trusting the prompt.
  - A token without `auth_time` signs in but never counts as recent.
  - `signed_in_at` becomes the time of the last proof of either kind, and `method` and `ms_tid` follow it.
  - In an organization with passkeys off, only a Microsoft proof in its tenant counts as recent. A passkey proof never
    does.
- **To confirm in W4d:** `auth_time` is an optional claim Microsoft documents for the ID token, but Microsoft's pages don't
  say how Entra handles `max_age`. W4d checks against a real test tenant that a re-authentication moves `auth_time`. If it
  doesn't, Microsoft sign-ins don't count as recent, and passkeys can't be turned off until that is solved.

### The 24-hour check

- **A Cron Trigger** runs hourly. Each run takes the grants whose `ok_at` is over 23 hours old, oldest first, and works
  through them until a time budget of 20 seconds is spent; whatever is left goes first in the next run.
- **Leases and races:**
  - A grant is leased before Microsoft is called: `leased_until` is set 2 minutes out, by a conditional update, so two
    runs never redeem one grant.
  - Every write of the run's result, including the suspension below, is conditioned on `generation` being unchanged, inside
    the same transaction (as the invitation claim guard in `auth.ts`). A sign-in that stored a new refresh token in the
    meantime bumped it, so the run drops its result entirely: the newer sign-in proved the identity.
- **Successful redemption:** the rotated refresh token is stored, `ok_at` is set, and `failing_since` is cleared.
- **Every Microsoft sign-in** (plain, accept, link, reauth, recover) stores the refresh token it received, sets `ok_at` to
  now, clears `failing_since` and `suspended_at`, and bumps `generation`.
- **`invalid_grant` or `interaction_required`:** in one transaction, conditioned on the generation, the grant is marked
  `suspended_at` and the person's sessions are deleted. Signing in with Microsoft again stores a new grant and lifts the
  suspension.
- **The backlog:** each run logs how many due grants it left (a number, no IDs), so a check falling behind is seen before
  anyone reaches 48 hours. It also logs how many were redeemed, suspended, failing, superseded and stopped by an error.
- **Limits (decided with W4c's review):**
  - At most 10 suspensions per run. Reaching that sets the `ms_suspensions_paused` flag (migration 0005), and no run
    suspends anyone until the operator has looked and cleared it: many at once points at something other than the people.
    Meanwhile admission still ends access at 48 hours from each grant's last check, so the pause fails closed.
  - The suberror `consent_required` (consent withdrawn in the tenant), whichever error carries it, is failing, not a
    suspension.
  - Without the registration or the token key, a run with grants to check is an error the Cron event shows.
  - A 429 from Microsoft stops the run; the rest waits for the next.
  - At most 250 grants per run (about three subrequests each), and 20 seconds.
  - Any error other than the generation guard stops the run, and the Cron event shows it failed.
- **Deploy blocker for W7:** Cloudflare's own logs are off for the portal, so the check's counts are seen only by someone
  watching. Before W7, decide how a failing check (`ms_check_errors`, a growing `ms_check_left`) reaches the operator.
- **A network error, a timeout (10 s) or a 5xx:** `failing_since` is set if it wasn't, and the next run tries again.
  Admission ends at 48 hours from `ok_at`, as above, without any run having to notice.
- **What the check doesn't catch:** Microsoft's revocation table shows a confidential client's refresh token survives a
  password change and a password reset by the user or by an admin in the Entra admin center. Only "Revoke sessions" (and
  disabling or deleting the person, to be confirmed) ends it.
  - So for a suspected compromise, the customer's admin revokes the person's sessions in Entra, or an organization
    administrator suspends the membership in the portal.
  - W4d confirms against the test tenant which of these the check catches.

### Failures and rate limits

- **Starts** count in the existing sign-in start limit per truncated IP.
- **A return with a valid row and a token whose `(tid, oid)` isn't linked** counts in the unknown-ceremony cap (100 per /24
  per 10 minutes), never in the cap of 10 per /24 that can refuse a neighbour's start.
- **A return with a valid row whose code or token then fails a check** (signature, `acct`, nonce, tenant) also counts in
  the unknown-ceremony cap: it proves nothing about an account of ours.
- **A return with Microsoft's `error=`, a missing or foreign cookie, or no row** counts only as junk (300 per /24). Each of
  these is either the person cancelling, or a request that proves nothing about any account.
- **A failed `reauth` or `link`** for a signed-in person counts against that person's failure delay, as a failed passkey
  ceremony of theirs does.
- Nothing locks an account.

### The return path

- It must match `^/[A-Za-z0-9/_-]*$` and must not start with `//`, so `%`, `\`, `.`, `?`, `#` and control characters are
  refused before any decoding.
- Anything else returns to `/`. A deep link's query string is dropped; the app's pages don't need one to open.

### Logging

- Logged as for passkeys: the portal's user ID, the organization ID, the event, its result and the time.
- Never logged: the `code`, `state`, nonce, verifier, any token, a `tid`/`oid` pair, an email or a name, or Microsoft's
  `error_description`.

## Tests

- **A fake Microsoft** in the portal tests, through `Deps.fetch` as the fake Connect in W5. It has its own RSA keys, an
  authorize endpoint the test drives, and a token endpoint and keys endpoint per tenant. Invented tenants and people only.
- **The flows:** sign-in, accept, link, reauth and recover, each end to end, with the session and records they leave.
- **Negative, one test each:**
  - **the token:**
    - a bad signature, `alg: none`, HS256 with the public key, or an unknown `kid`;
    - the wrong audience, an expired token, or a future `nbf` beyond the skew;
    - an issuer with another tenant than the token's `tid`, a `tid` that isn't a GUID (no key fetch is made), or a `tid` no
      organization is bound to;
    - a wrong nonce, `ver` other than `2.0`, a guest (`acct` = 1), or no `acct`;
  - **the return:**
    - no pre-login cookie, another sign-in's cookie, a replayed `state`, or an expired row;
    - a code Microsoft refuses, or an `error=` return (303, nothing shown from Microsoft);
    - return paths that are absolute, start with `//`, or contain `/\`, `%5C`, `%2F` or a control character;
  - **identity:**
    - two identities with the same email stay two users;
    - an unknown `(tid, oid)` creates nothing;
    - an invitation accepted in the wrong tenant is refused, and a passkey acceptance in an Entra-bound organization is
      refused;
    - an already-linked identity accepting a second organization in its tenant gets a membership, not a new user;
  - **link and reauth:**
    - a link with another tenant than the organization's;
    - a second link in the same tenant;
    - an identity linked to someone else;
    - a return presented with another session's cookie;
    - a reauth with another user's linked identity: none of these moves `signed_in_at` or links anything;
  - **recent sign-in:** a token without `auth_time`, or with one over 5 minutes old, doesn't count; in an organization with
    passkeys off, a passkey proof doesn't count;
  - **admission:**
    - a member without a link is told `microsoft_link_required`;
    - an unchecked grant stops admitting at 48 hours;
    - changing `entra_tid` ends the members' sessions;
    - turning passkeys off ends passkey sessions there;
  - **recovery:** a recovery of a linked person without the matching Microsoft sign-ins completes nothing, including one
    started in an organization without a tenant binding;
  - **the link-only session:** a passkey member whose only organization is Entra-bound and unlinked gets a session that
    reaches only the link flow, `/api/session` and signing out;
  - **the check:**
    - `invalid_grant` ends every session of the person;
    - `invalid_grant` for a grant a sign-in renewed during the run suspends nothing and ends nothing;
    - a new link or sign-in sets `ok_at`, so it is admitted at once;
    - a 5xx ends nothing before 48 hours from `ok_at`;
    - a rotated refresh token replaces the stored one;
    - a sign-in during a run keeps its newer token (the generation check);
    - two overlapping runs redeem a grant once;
    - the cron never running ends admission at 48 hours.
- **The browser:** the sign-in page's Microsoft button in Danish and English, against the fake Microsoft in the e2e.

## Slices

1. **W4a:** the records, the fake Microsoft, the token checks and sign-in for an existing link. No real registration is
   needed.
2. **W4b:** accepting, linking, re-authenticating and recovering with Microsoft, admission in `readSession`, Entra-bound
   organizations and passkeys off.
3. **W4c:** the refresh-token grants and the hourly check.
4. **W4d (needs the owner):**
   - the app registration: the client ID, and the certificate's thumbprint and private key through the secure prompt;
   - against a real test tenant: a sign-in, whether `max_age` moves `auth_time`, that `auth_time` and `acct` arrive for
    people from a customer's tenant (not only the owner's), which revocations the check catches, and that
    Microsoft's refresh tokens fit the 8192 characters the Worker accepts;
   - the ADR's W4 status.
   The Cron Trigger and the new secrets are deployed with W7, after the owner's approval.

## Not in this step

- Group or app-role claims from Entra deciding a person's role: roles stay the portal's.
- Guest (B2B) accounts signing in with Microsoft.
- Signing out of Microsoft itself when signing out of the portal.
- Any onboarding page for binding an organization to a tenant: it stays an operator action.
