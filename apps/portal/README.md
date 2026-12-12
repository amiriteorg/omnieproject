# Omnie portal (ADR-0009 W3)

A Cloudflare Worker that serves the built web app (`apps/desktop/dist-web`) only to a signed-in session and owns sign-in.
It runs locally with Wrangler and D1 in local mode. It is not deployed (W7, with the owner's approval). Microsoft sign-in
(W4) and the Connect pass-through (W5) come later.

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
- `bun run portal:e2e`: Playwright (Chromium, CDP virtual authenticator) against `wrangler dev --local`. WebKit and Firefox have no CDP,
  so no virtual authenticator: not run.

## What is where

- `migrations/0001_init.sql`: the schema. `src/`: the Worker. `web/`: the sign-in and invitation pages and their one script (bundled
  by `scripts/build.ts` into `.assets/_portal/`, with the web app beside it). `scripts/bootstrap.ts`: the first organization.
- The EU jurisdiction of the production D1 is chosen when it is created (`wrangler d1 create omnie-portal --jurisdiction eu`), a
  deploy-time step this repository does not take.
- No email is sent yet: an administrator is shown an invitation or recovery link once, to pass on. An email provider is a subprocessor
  (COMP-001).

## Rollback

Not deployed, so there is nothing to roll back in production. Remove `apps/portal` and its scripts in the root `package.json`; the
desktop app and the web build don't depend on it.
