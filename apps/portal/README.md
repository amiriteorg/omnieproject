# Omnie portal (ADR-0009 W3)

A Cloudflare Worker that serves the built web app (`apps/desktop/dist-web`) only to a signed-in session and owns sign-in.
It runs locally with Wrangler and D1 in local mode, and in production at https://app.omnie.dk (`--env production`, W7). The owner
approved going live on 2026-12-18, with invitations by email; each later deploy needs the owner's approval again.

## Run it

```sh
bun run portal:bootstrap -- --org "Testfirma ApS" --email admin@example.test   # local D1: the organization and a one-time link
bun run portal:dev                                                            # builds the files, then wrangler dev --local over https
```

Open the link `portal:bootstrap` prints (https://localhost:8787/invite#...) and register a passkey. The browser will warn about
wrangler's self-signed certificate; accept it for localhost.

## Local https and cookies

The session cookie is `__Host-omnie_session` (Secure, HttpOnly, SameSite=Lax, Path=/), and `__Host-` needs Secure, so the Worker
is run over https locally (`wrangler dev --local-protocol https`, which makes its own certificate for localhost). Nothing is
weakened for local use: there is no insecure-cookie mode, in tests or anywhere. The unit tests call the Worker in-process (no
socket), and the e2e makes its own certificate with openssl and tells only its own browser to accept it.
`PORTAL_ORIGIN` and `RP_ID` in `wrangler.jsonc` are `https://localhost:8787` and `localhost`; production is
`https://app.omnie.dk` and `app.omnie.dk`, set at deploy time.

## Tests

- `bun run portal:test`: Vitest on Node (not `@cloudflare/vitest-pool-workers`), calling the Worker's `handle()` in-process with a real
  D1 from `wrangler`'s `getPlatformProxy` (workerd, local mode). The migrations are applied by `wrangler d1 migrations apply --local`.
  The passkeys are a software authenticator written for the tests. The files are `*.ptest.ts`, so the root `vitest run` and `bun test`
  don't pick them up.
- `bun run portal:e2e`: Playwright (Chromium, CDP virtual authenticator) against `wrangler dev --local`, running `e2e/worker.ts`: the
  Worker, with the stores reached without the EU jurisdiction, which the local runtime doesn't have. Four people share a workbook in it.
  WebKit and Firefox have no CDP, so no virtual authenticator: not run.
- `node apps/portal/e2e/company-e2e.mjs`: a whole job through the same portal, eight people of the different roles in a browser each: priced,
  won, approved, budgeted, planned, staffed, changed, invoiced, closed; two saving at once, and one suspended while signed in. About a minute.

## What is where

- `migrations/0001_init.sql`: the schema. `src/`: the Worker. `web/`: the sign-in and invitation pages and their one script (bundled
  by `scripts/build.ts` into `.assets/_portal/`, with the web app beside it). `scripts/bootstrap.ts`: the first organization.
- The EU jurisdiction of the production D1 is chosen when it is created (`wrangler d1 create omnie-portal --jurisdiction eu`), a
  deploy-time step this repository does not take.
- Email (`src/mail.ts`) goes through Cloudflare Email Sending, a `send_email` binding (MAIL), from noreply@omnie.dk. The owner chose it on
  2026-12-18 so that no processor is added beyond Cloudflare (COMP-001). With MAIL bound, an invitation or recovery link goes only to its
  address and never in the API response. A local portal (https://localhost, RP ID localhost) has no MAIL, and the link is the answer, for
  the administrator to pass on; anywhere else without MAIL, no link is made (503 `email_unavailable`).

## Sign-in limits, and what a shared address costs

Sign-in starts carry no address (a passkey sign-in needs none), so ADR-0009's "5 per address per 10 minutes" has nothing to key on and is not
implemented; the limit is per truncated IP address. Only a real ceremony that fails counts: one whose challenge was issued and is consumed,
and whose verification then fails. Junk posted to `/api/auth/verify` counts for nothing. A failure delays that credential from that /24 (1 s,
2 s, 4 s, up to 15 minutes) and, if the credential exists, counts towards a cap of 10 failed ceremonies per /24 per 10 minutes, after which starts from that /24 are
refused until the window ends. Failures with a credential ID the portal doesn't know have their own cap of 100 per /24 per 10 minutes, and junk is throttled at 300 per /24
per 10 minutes (only the junk itself is refused). Nothing locks an account, and another /24 is never affected.

The trade-off is shared addresses: people behind one NAT (an office) share the /24, so one person who fails ten real ceremonies in ten
minutes delays the others' sign-in starts for up to ten minutes, and a person who knows another's credential ID could delay that credential
from that /24. IPv4-mapped IPv6 addresses count as their IPv4 /24.

Inviting, starting a recovery and changing a role need a passkey sign-in in the last five minutes (`reauthentication_required`, which the
page says as "Log ind igen for at fortsætte").

## Deploying (W7)

Each deploy needs the owner's approval. From the repository root:

```sh
bun run portal:build                                                                          # a fresh web build and the sign-in page
cd apps/portal
bunx wrangler d1 migrations apply DB --remote --env production                                  # the production D1 (EU jurisdiction)
bunx wrangler deploy --env production                                                           # app.omnie.dk
```

AI agents (`/mcp`, ADR-0011) are off in production: `AGENTS` is unset, so none of their routes answer, Indstillinger has no
Agenter, and migration 0009's tables are never touched. The portal can therefore be deployed before 0009 is applied. Turning
agents on is two steps, each with the owner's approval: apply 0009, then deploy with `"AGENTS": "on"` in production's `vars`.
While it is off, leave 0009 out: `migrations apply` applies everything that is waiting.

Once, at go-live: Email Sending enabled for omnie.dk (`wrangler email sending enable omnie.dk`, which adds its DNS records),
`CONNECT_TOKEN_KEY` set with `wrangler secret put --env production`, and the first organization made with
`bun run portal:bootstrap -- --env production --org "…" --org-id <its ID in Connect> --email <first administrator>`, which mails the
first administrator's invitation. Everyone else is invited from the web app, under Brugere (Indstillinger → Brugere).

## Onboarding clients (Kunder)

The platform operator sets up a client from the web app, under **Kunder** (Indstillinger → Kunder), in one step (`src/operator.ts`):

1. The portal makes a new organization ID and asks Omnie Connect's onboarding route to name it and issue its first token
   (`POST /api/v1/onboarding/organizations/<id>`, with `CONNECT_ONBOARDING_KEY`). Connect refuses an organization it knows already,
   so the key can't touch an existing one.
2. The token is sealed at once with `CONNECT_TOKEN_KEY` and stored as an administrator's pasted token is. Nobody sees or copies it.
3. In one batch: the organization, its token, the operator's own administrator membership (if asked for), and the first administrator's
   invitation, which is mailed as any invitation is.

The client's administrator then accepts the invitation, connects their own e-conomic under Indstillinger → e-conomic (Forbind
e-conomic, approved inside e-conomic), and invites their colleagues under Brugere. The operator can invite an administrator into any
organization from the same page (`POST /api/operator/organizations/<id>/invitations`), e.g. after setting one up for themself.

Who is an operator: the user IDs in `OPERATORS`, a secret (comma separated), so no ID is in the repository. Anyone else gets a 404 on every
operator route. Making anything needs a sign-in in the last five minutes, at most 20 onboardings per operator per day, and a write from
another site is refused. The list shows counts only, never a member's name or address. Logged by IDs only.

Once, to turn it on (the owner's approval): make the onboarding key, give Connect its SHA-256 and the portal the key, and name the
operators. The key is never printed:

```sh
KEY="omnie-ok-$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"
printf %s "$KEY" | shasum -a 256 | cut -d' ' -f1 | bunx wrangler secret put ONBOARDING_KEY_SHA256   # in Omnie Connect's checkout
printf %s "$KEY" | bunx wrangler secret put CONNECT_ONBOARDING_KEY --env production                # here, apps/portal
printf %s "<operator user ID>" | bunx wrangler secret put OPERATORS --env production
```

## Deploy blockers for W7, and where they stand

1. Links go only to their target address, by email (COMP-001), never in the API response. **Done** (`src/mail.ts`).
2. A recovery tells the person's address. **Done**: a completed recovery mails the address on the account.
3. The recovery of an account that has other organizations needs those organizations' consent: it revokes the account's sessions and passkeys
   in all of them. **Built** (W3c), and their administrators are now told by email that a recovery waits. **Still open:** the owner's sign-off
   on its lockout policy (one refusing or silent organization keeps the recovery from completing everywhere). It matters only for a person
   in more than one organization.

## Rollback

Redeploy the previous version (`wrangler rollback --env production`), or withdraw the portal as ADR-0009 says: revoke every session,
delete the D1's personal data after the retention period, and leave people's browser files to them. The desktop app and the web build
don't depend on the portal.
