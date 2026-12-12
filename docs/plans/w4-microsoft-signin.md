# W4: Microsoft sign-in for the portal

The plan for ADR-0009 step W4, written before the code. ADR-0009 §4 is the rule; this note says how, decides the one
question §4 leaves to W4, and names what only the owner can give.

## What exists

- **The portal (W3)** signs people in with passkeys only. A session row holds the person, the active organization and
  `signed_in_at`, the last passkey proof. Administrator actions, connecting e-conomic and adding a passkey need that proof
  to be under 5 minutes old (`LIMITS.reauthMs`).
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
- **The authority is `https://login.microsoftonline.com/organizations/v2.0`**, since at sign-in the portal doesn't yet know
  the person's organization. The `tid` check above is what limits it to onboarded tenants. Personal Microsoft accounts
  can't sign in.
- **Scopes:** `openid offline_access`. No `profile` or `email`: the portal needs neither, and a display name comes from the
  invitation, as with passkeys.
- **The ID token's optional claim `auth_time`** is turned on in the registration (see "Recent sign-in").
- **The client credential is a certificate:** the Worker signs a `private_key_jwt` client assertion (RS256, WebCrypto) with
  the certificate's private key. A client secret is the fallback only if the owner can't use a certificate. Either is a
  Worker secret given through the secure prompt at deploy (W7), never in the repository.

### New records (migration `0003_microsoft.sql`)

- **`organizations.entra_tid`**, nullable: the tenant an organization is bound to. Several organizations may share one
  tenant. Set by the platform operator at onboarding as a logged action, never by the page. `organizations.passkeys_off`
  (0 or 1, only settable when `entra_tid` is set).
- **`microsoft_identities`** `(tid, oid)` primary key, `user_id` unique: the link from a Microsoft identity to a portal
  user. Created only by accepting an invitation with Microsoft or by linking while signed in with a passkey, never from an
  email match.
- **`oidc_logins`**: one row per started Microsoft sign-in, consumed atomically (`DELETE … RETURNING`), 10 minutes.
  Keyed by the SHA-256 of `state`; holds the hash of the pre-login cookie's value, the PKCE verifier, the SHA-256 of the
  nonce, the purpose (`sign-in`, `accept`, `link`, `reauth`), the invitation's ID for `accept`, the session's hash for
  `link` and `reauth`, and the return path.
- **`microsoft_grants`**: per `microsoft_identities` row, the refresh token sealed like the Connect tokens (AES-256-GCM,
  a random 96-bit nonce, additional data `omnie-ms-refresh|v1|<tid>|<oid>|<kid>`) under its own key, `MS_TOKEN_KEY`
  (`<kid>:<32 bytes base64url>`, and `MS_TOKEN_KEY_PREVIOUS` during a rotation). Also `checked_at`, `failing_since` and
  `suspended_at`.
- **`sessions.method`** (`passkey` or `microsoft`) and **`sessions.ms_tid`**: how the session was signed in, so an
  organization with passkeys off admits only a Microsoft session in its own tenant.

### The flows

- **Sign in with Microsoft** (`POST /api/auth/microsoft/start`, then `GET /api/auth/microsoft/return`):
  - The start counts against the existing sign-in start limit (20 per truncated IP per 10 minutes). It sets the pre-login
    cookie `__Host-omnie-oidc` (HttpOnly, Secure, SameSite=Lax, 10 minutes) and answers the authorize URL; the page goes
    there.
  - The return requires the cookie, consumes the `oidc_logins` row for `state` whose cookie hash matches, clears the cookie,
    redeems the code with the verifier and the client assertion, and checks the ID token as above and its `nonce`.
  - Only an existing `microsoft_identities` link signs in. An unknown `(tid, oid)` gets the same answer as a failed passkey
    sign-in, and no account is created.
  - A failure counts in the same per-address failure counters as a failed passkey ceremony (a delay, never a lock).
- **Accept an invitation with Microsoft:** the invitation page offers it; in an Entra-bound organization it is the only way.
  The token's `tid` must equal the organization's `entra_tid`. The `(tid, oid)` becomes the new user's identity. An
  invitation for a person already linked to another user is refused rather than merged.
- **Link a passkey account:** signed in with a passkey (under 5 minutes old), the person signs in with Microsoft once with
  the purpose `link`. Required before a passkey account in an Entra-bound organization reaches that organization again:
  until linked, its requests there get 403 `microsoft_link_required`, and the page offers the link.
- **Turning passkeys off** in an organization ends the sessions in it that weren't signed in with Microsoft in its tenant,
  in the same transaction.
- **Every new Microsoft sign-in** issues a new session ID, as a passkey sign-in does.

### Recent sign-in (the question §4 leaves to W4)

- **Decision:** a Microsoft sign-in counts as a recent sign-in when the ID token's `auth_time` is under 5 minutes old.
- **Why:** an organization with passkeys off would otherwise have no way to invite, recover or connect e-conomic.
- **How:** re-authenticating asks Microsoft with `prompt=login` and `max_age=300`, and the Worker checks `auth_time` itself
  rather than trusting the prompt. A token without `auth_time` signs in but never counts as recent.
- **To confirm in W4d:** `auth_time` is an optional claim Microsoft documents for the ID token, but Microsoft's pages don't
  say how Entra handles `max_age`. W4d checks against a real test tenant that a re-authentication moves `auth_time`. If it
  doesn't, Microsoft sign-ins don't count as recent, and passkeys can't be turned off until that is solved.
- `signed_in_at` becomes the time of the last proof of either kind; the session's `method` says which.

### The 24-hour check

- **A Cron Trigger** runs the check hourly. Each run redeems the grants whose `checked_at` is over 24 hours old, at most 50
  per run, and stores the refresh token Microsoft rotates in its answer.
- `invalid_grant` or `interaction_required`: the person's sessions are deleted and the grant is marked `suspended_at`, in one
  transaction. Signing in with Microsoft again lifts it.
- A network error, a timeout (10 s) or a 5xx: `failing_since` is set if it wasn't, and the next run tries again. After 24
  hours of failure the sessions end as above.
- A suspended grant also suspends the person's passkey sign-in into Entra-bound organizations, since §4 says the link is
  checked as Microsoft sessions are.

### Microsoft's keys

- Fetched from `https://login.microsoftonline.com/<tid>/discovery/v2.0/keys` for the token's `tid`, cached per isolate for
  at most 24 hours, and fetched again on an unknown `kid` at most once per 5 minutes per tenant.
- Only `RS256` is accepted. `alg: none`, HMAC and any key outside the set are refused.

### Logging

- Logged as for passkeys: the portal's user ID, the organization ID, the event, its result and the time.
- Never logged: the `code`, `state`, nonce, verifier, any token, a `tid`/`oid` pair, an email or a name.

## Tests

- **A fake Microsoft** in the portal tests (through `Deps.fetch`, as the fake Connect in W5): its own RSA keys, an
  authorize endpoint the test drives, a token endpoint and a keys endpoint. Invented tenants and people only.
- **The flow:** sign-in, accept, link and reauth each end to end, with the session and records they leave.
- **Negative, one test each:**
  - the token: a bad signature, `alg: none`, HS256 with the public key, an unknown `kid`, the wrong audience, expired, an
    issuer with another tenant than the token's `tid`, a `tid` no organization is bound to, a wrong nonce;
  - the return: no pre-login cookie, another sign-in's cookie, a replayed `state`, an expired row, a code Microsoft
    refuses, an absolute or `//` return path;
  - identity: two identities with the same email stay two users; an unknown `(tid, oid)` creates nothing; an invitation
    accepted in the wrong tenant is refused;
  - recent sign-in: a token without `auth_time`, or with one over 5 minutes old, doesn't count;
  - the check: `invalid_grant` ends every session of the person; a 5xx for under 24 hours ends nothing, and for over 24
    hours ends them; a rotated refresh token replaces the stored one.
- **The browser:** the sign-in page's Microsoft button in Danish and English, against the fake Microsoft in the e2e.

## Slices

1. **W4a:** the records, the fake Microsoft, the token checks and sign-in for an existing link. No real registration.
2. **W4b:** accepting with Microsoft, linking a passkey account, Entra-bound organizations and passkeys off.
3. **W4c:** the refresh-token grants and the hourly check.
4. **W4d (needs the owner):** the app registration (client ID, the certificate's thumbprint and private key through the
   secure prompt), a sign-in against a real test tenant, and the ADR's W4 status. The Cron Trigger and the new secrets are
   deployed with W7, after the owner's approval.

## Not in this step

- Group or app-role claims from Entra deciding a person's role: roles stay the portal's.
- Signing out of Microsoft itself when signing out of the portal.
- Any onboarding page for binding an organization to a tenant: it stays an operator action.
