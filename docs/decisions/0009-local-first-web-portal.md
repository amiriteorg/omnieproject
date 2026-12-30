# ADR-0009: A local-first web version of Omnie Project, with sign-in on Cloudflare

- **Status:** accepted
- **Date:** 2026-12-11
- **Decided by:** the product owner, 2026-12-11: "build out a web portal/web version that's super performant
  webgpu optimised and secure login/connection with integrations like e-conomic". Asked how, the owner chose:
  - a **local-first web version**: the desktop app's UI and Rust core, the core compiled to WebAssembly, the
    Budgetarks and everything the person keeps staying in the browser;
  - sign-in with **both Microsoft (Entra ID) and passkeys**;
  - hosting on **Cloudflare**, under **omnie.dk** (the portal at `app.omnie.dk`, the marketing site staying at
    the apex);
  - **WebGPU only where it measurably helps** (Tidslinje and the charts), with a fallback.
- **Plan items:** WEB-001 (reopened as the web version of the desktop app), ID-001 (sign-in), DESK-001 (one UI)
- **Amends:**
  - [ADR-0008](0008-rust-tauri-desktop-app.md) decision 1, "the webview loads nothing from the network": the web
    build talks to its own origin, and nothing else.
  - ADR-0008's consequence that the web app is replaced: the web version returns, built from the desktop app's
    code, not from ADR-0006's `apps/web`. ADR-0006 decision 3, the same origin, the Origin check on writes and the
    strict CSP, is what this ADR reuses.
  - ADR-0008 decision 6, for the web build only. Until step 6 of ADR-0008, budget edits, phases, the crew plan
    and pairings are the browser's own files, as they already are the desktop's.
    - Those local files already depart from decision 6, which puts Omnie's records on the server and says the
      app never holds them. This ADR records that departure rather than passing over it.
    - If step 6 puts Omnie's records on the Project server, the web build becomes its client too, and step 6's
      own ADR says how the portal reaches it.
- **Extends:**
  - ADR-0008 decision 2, with a new crate, `crates/omnie-wasm`;
  - ADR-0008 decision 10, with the `wasm32-unknown-unknown` target and `wasm-bindgen` and its dependencies,
    under `cargo-deny`. `unsafe_code` stays forbidden in the shared crates. `omnie-wasm` is the one crate that
    may need an exception for the glue `wasm-bindgen` generates; it is recorded with an owner if W1 proves it
    necessary.
- **Holds unchanged:** ADR-0002 (e-conomic's figures in memory only), ADR-0003, ADR-0005, and ADR-0008
  decisions 3, 4, 5, 7, 8 and 9.

## Context

The desktop app (ADR-0008) is the product: a React webview over a Rust core. The webview reaches the core
through one seam, `apps/desktop/src/lib/ipc.ts`. The core's reading of Budgetarks and other files (`omnie-core`,
`omnie-files`) uses no operating-system service; both build for `wasm32-unknown-unknown` unchanged (checked
2026-12-11). The owner wants the same Omnie in a browser, signed in, connected to e-conomic, and fast.

## Decision

### 1. One app, two transports

- The web version is `apps/desktop/src`, built a second time for the browser. There is no second UI.
- `ipc.ts` becomes an interface with two implementations, chosen at build time, so neither build carries the
  other's:
  - the Tauri one, as today (it alone imports `@tauri-apps/api`);
  - the web one.
  Every command keeps its name, arguments and answer.
- `choose_budget_folder` opens the File System Access picker where `showDirectoryPicker` exists. It answers with
  an opaque folder ID, which the worker resolves to the kept handle. Where the picker is missing, it answers the
  code the UI already says, and the files are added instead.
- A command the web can't offer answers with a code the UI already says in words:
  - the MCP server;
  - installing an update;
  - the AI provider commands (`ai_set_key` and the rest);
  - Connect's setup by code (`connect_setup`, `connect_setup_check`).
  None of them ever carries a token through the page. Feature detection decides, never the browser's name.
- The e2e suites drive the UI against a fake backend. They run against both builds, the web one under the web
  build's exact CSP.

### 2. The Rust core in WebAssembly, in a worker

- The core is compiled with `wasm-bindgen` in a new crate, `crates/omnie-wasm`. It covers:
  - reading a Budgetark and its companions;
  - the plans and the overview's rows;
  - the xlsx writer;
  - checking Connect's answers against the contract (ADR-0008 decision 4). Unvalidated figures never reach a
    screen.
- Logic in `apps/desktop/src-tauri` that isn't bound to Tauri or the OS moves into a shared crate first: most of
  `plans.rs`, and the overview's assembly in `commands.rs`. It's a refactor, with the desktop's tests as its gate.
- **The worker:** the WASM core and all OPFS access run in a dedicated Web Worker, built as a file, never a
  `blob:`. The page talks to it by messages.
  - A large workbook never blocks the page.
  - OPFS's synchronous file handles, which only exist in a worker, are available.
- **Loading:** the module loads when a file is first read, not before the first screen.
- **Money:** amounts stay exact, as the same decimal strings as on the desktop, never JavaScript floats (ADR-0008
  decision 3).
- **Connect:** the browser fetches `/connect/v1/*` from its own origin (decision 5), and the worker validates the
  answers.

### 3. What the browser keeps, and where

- **Per person:** everything is kept under `/<organization id>/<user id>/` in the origin's storage.
  - A different person signing in on the same browser never sees the previous person's files.
  - Signing out offers to clear them.
  - The files are not encrypted, and the page says so. Sign-in guards the Connect calls, not the files on this
    computer.
- **Budgetarks** stay the customer's files, read in the page.
  - **Folder access (where the browser can pick a folder, today Chromium):** with the File System Access API, the
    person picks the folder, as on the desktop. The handle is kept in IndexedDB, under the same
    `/<organization id>/<user id>/` key, so the next person can't use it.
    - On a later visit the page shows "Tillad adgang til <mappe>" as a button. It never asks on load.
    - If the browser refuses a folder (some system folders), the page says why.
  - **Where it can't (today Safari and Firefox):** the files are added and copied into the origin's private file system
    (OPFS).
    - Every figure from a copied file says when the copy was made, and the page offers to add them again.
  - The page says which of the two it is doing.
- **Settings, budget edits, phases, the crew plan and pairings** go into OPFS as the same JSON files the desktop
  writes, with the same rules: bounded, validated, and a corrupt file reported, not emptied.
  - **Written whole or not at all:** a write goes to a temporary file, is flushed and closed, then is moved over
    the old one.
    - A failed write, a full quota included, leaves the old file.
    - On start-up the worker removes orphan temporary files.
    - W2 tests the move on each supported browser. Where a browser can't replace a file by `move()`, the worker
      keeps numbered generation files and a pointer file instead.
  - **Several tabs:** every read-modify-write holds a Web Lock named after its file. The other tabs hear of the
    change on a `BroadcastChannel` and read the file again.
- **Persistence:** the page asks the browser to keep this storage (`navigator.storage.persist()`).
  - It shows when the storage isn't persistent, and how much is used (`navigator.storage.estimate()`).
  - It explains a full quota in words.
- **Moving computers:** the person exports these files (a file they save) and imports them on the other one.
  - An export never includes e-conomic's figures.
  - Importing an older export over newer files asks first.
- **e-conomic's figures** live only in the page's and the worker's memory. They are never written to OPFS,
  IndexedDB, the Cache API, a service worker or the HTTP cache. A test fails if any appears there after a
  session.
- **A fitter's hours not sent yet** (2026-12-30, the owner's decision) are kept on their own device until the portal has
  them: written with no connection, they were lost when the phone closed the page.
  - What is kept: the months with hours not saved, with the project numbers and the notes on them, and the person's ID and name.
    Nothing else of the portal's records, never the office's corrections, and nothing in the demo.
  - Where: IndexedDB, under `/<organization id>/<user id>/`, so another person on the same device is never shown them. Not
    encrypted, as the files above.
  - Until when: deleted once they are saved, when the fitter signs out (which asks first), and after 60 days. A session that
    runs out leaves them, for the same person to sign in to.
  - Opened again they are sent by themselves. If someone else has changed the month, or had days approved, theirs stands, the
    fitter's days are on top, and it is said, to look over.
  - A browser may clear a site's storage: Safari does after 7 days of use without a visit, unless the site is on the home
    screen. The page can't be opened without a connection, as there is no offline shell.
- **No offline shell:** there is no service worker that would serve the app without a session.
  - The web build can be installed as an app of its own (2026-12-30): a manifest and three icons, with no service
    worker, so it opens on the portal as a tab does. The portal serves them with the sign-in page's files, to anyone:
    they hold Omnie's name and mark.
- **What reaches Omnie:** Budgetarks and e-conomic's figures are never sent to Omnie. The portal's server sees
  who signed in and the requests to Connect, and nothing else. At ADR-0008 step 6, Omnie's own records (approved
  budgets and the audit trail) would move to the Project server, as on the desktop.

### 4. Sign-in and the session (ID-001)

A Cloudflare Worker, `apps/portal`, serves the built app and owns sign-in.

**Where its records live:**
- Cloudflare D1, created in the EU jurisdiction.
- What D1 holds:
  - users;
  - passkey credentials (public keys and flags only);
  - memberships with a role;
  - invitations;
  - sessions, by hash.
- An organization's ID is the one Connect and the control plane already use: a lower-case UUID
  (`crates/omnie-connect/src/client.rs`). It is created once at onboarding. D1 holds the mapping to it, not a
  second registry.

**Microsoft (Entra ID):**
- OpenID Connect with the authorization code flow, PKCE, `state` and `nonce`. `state` is bound to a
  short-lived `__Host-` pre-login cookie.
- `response_mode=query`, so that cookie can stay SameSite=Lax.
- The `redirect_uri` is an exact match. A return path after sign-in is accepted only as a relative path.
- **Token checks:**
  - the signature, against Microsoft's published keys;
  - the audience and the expiry;
  - the issuer, which must equal `https://login.microsoftonline.com/<tid>/v2.0` with the token's own `tid`;
  - the `tid`, which must be an onboarded organization's.
- A person is `tid` plus `oid`, never an email, `upn` or `preferred_username`. Accounts are never merged by
  email.
- The app registration's secret has an expiry and is rotated. A certificate is preferred.

**Passkeys (WebAuthn):**
- The credential is discoverable, `userVerification: required`, `attestation: none`. The relying party is
  `app.omnie.dk`, so sibling hosts can't use these passkeys.
- The signature counter is checked only when it isn't 0, since synced passkeys report 0. The backup flags are
  stored.
- Every ceremony verifies the origin, the RP ID hash, the challenge and the signature.
- A challenge is single-use, lives 5 minutes, and is consumed atomically (D1 `DELETE … RETURNING`, or a
  Durable Object).
- Adding another passkey needs a sign-in in the last 5 minutes.
- A person sees their own passkeys (when each was made and last used, and whether it syncs) and can remove one, for a
  lost device. Removing needs a sign-in in the last 5 minutes and never takes the last passkey. Which session a passkey
  signed in is not recorded, so a removal ends every other session of the person. Added 2026-12-19 (PR "Indstillinger:
  see and remove your passkeys").
- **Recent passkey sign-in.** These also need a passkey sign-in in the last 5 minutes; otherwise the answer is 403
  `reauthentication_required`:
  - inviting, starting a recovery and changing a role. Added 2026-12-12 by W3's security review, and implemented in
    `apps/portal` (PR #2 on GitHub).
  - connecting and disconnecting e-conomic. Added 2026-12-12 with the W5 plan, `docs/plans/w5-connect-pass-through.md`.
  - Whether a Microsoft sign-in counts as well is decided with W4.
- **Entra-bound organizations:** an organization bound to an Entra tenant may turn passkeys off.
  - Otherwise, an invitation in it is accepted only after a Microsoft sign-in in the organization's `tid`. The
    `oid` of that sign-in becomes the person's identity, and every passkey account is linked to it.
  - It is checked against Microsoft every 24 hours, as Microsoft sessions are, and is suspended when that
    check fails.

**Invitations and recovery:**
- Only an organization administrator invites.
  - That is a membership role, `organization-admin`, that holds no financial approval.
  - Amended 2026-12-23 by the owner's decision: an administrator may hold one office role as well (management, finance,
    project manager or sales), and may then do what that role may, approvals included. In a small firm the owner is both. It
    is a second field, `office_role`, beside `organization-admin` (migration 0010), so the rules about administrators are
    unchanged. An approval records the office role that allowed it. An administrator can give it to themselves, with a
    sign-in in the last five minutes, so it is not a separation of duties: a firm that wants one keeps its administrators
    without an office role. AI agents (ADR-0011) are given only what the administrator's own role may.
  - An organization always has at least two.
  - The platform operator can restore an organization that has none, as a logged, time-limited action (plan
    §6.3).
- An invitation names one email address and one role. It is single-use and expires after 72 hours. Only a
  hash of its random token (128 bits or more) is stored.
- Recovery of an existing account is started by an administrator only. When it completes, all of that
  person's sessions and passkeys are revoked, and they are told at the old address.
- **Answers:** invitations, sign-in and recovery answer the same whether an address exists or not.
- **Email:** the email provider is named as a subprocessor (COMP-001).

**The session:**
- A random 256-bit ID in a `__Host-` cookie, HttpOnly, Secure, SameSite=Lax. Lax, not Strict, is what lets the
  OIDC return arrive with the pre-login cookie; Strict would drop it. Only its hash is stored.
- The session row holds the active organization.
  - Switching organization is a POST that checks membership.
  - A new session ID is issued at sign-in, and when the organization, the role or the credentials change.
- It ends after 12 hours idle and after 7 days in any case.
  - With work not saved on the page, the person signs in again over it with their passkey, and what was being saved is sent
    once more (2026-12-30). It is the same ceremony and the same endpoints as the sign-in page's, and a new session. Only the
    page's own person, in the page's own organization: anyone else is signed out again. A Microsoft sign-in leaves the page,
    so it isn't offered there.
- **Checking with Microsoft:**
  - At a Microsoft sign-in, the Worker keeps the person's refresh token (`offline_access`), encrypted in D1 like
    the Connect tokens.
  - At least every 24 hours it redeems the token.
  - `invalid_grant` or `interaction_required` ends the person's sessions. That is how a person disabled or
    removed in Entra loses access.
  - A network error or a 5xx from Microsoft is retried, and ends the sessions only after 24 more hours of
    failure.
  - A suspension caused by an expired token ends when the person signs in with Microsoft again.
- Removing a membership or suspending a person deletes their sessions in the same transaction.
- There is "Log ud overalt" (sign out everywhere). Signing out deletes the session on the server.

**Requests:**
- A request that isn't GET, HEAD or OPTIONS is refused unless `Origin` is the portal's origin, and
  `Sec-Fetch-Site` is `same-origin` where it is sent. A missing `Origin` is refused.
- There is no CORS.
- **Rate limits.** These are the defaults; W3 may only tighten them:
  - sign-in starts: 5 per address per 10 minutes, refused with a wait time;
  - failed sign-ins to one account add a growing delay for the address that failed, and never block other
    addresses;
  - attempts to accept an invitation: 10 per token per hour;
  - invitations sent: 20 per organization per day.
  The counters that matter (invitations, sign-in failures) are kept in D1 or a Durable Object, since Cloudflare's
  rate-limit binding is approximate. Failures slow a login down; they never lock an account, so nobody can lock
  out someone else.

**Logging:**
- Logged: the person's and organization's IDs, the event, its result and the time.
- Never logged: an email, a name, a token, an authorization `code` or `state`, or Connect's queries.
- IP addresses are truncated.
- Kept 90 days (plan §6.4).
- Cloudflare's own request and invocation logs are off for the portal.

### 5. e-conomic through Connect, with the token on the server

- The page talks only to its own origin. The Worker forwards `/connect/v1/*` to Omnie Connect.
- **Its own headers only:** the Worker sets the organization (from the session, never from the request) and
  that organization's `omnie-pt-` token. It drops any `Authorization`, `Cookie`, organization header or `Host`
  the page sent.
- **An allowlist of paths and methods**, normalized so that `..` and `%2e` can't escape it:
  - For everyone: the read routes of plan §4.3.
  - For an integration administrator only (plan §6.3), checked in the Worker: connecting and disconnecting
    e-conomic.
  - Never forwarded: Connect's raw e-conomic proxy (`/api/v1/agreements/*`).
- **Who binds what.** The Worker binds the organization: the token and the organization header always come from the
  session. Connect binds the IDs: it refuses a connection or project ID that isn't the organization's. D1 holds no
  mapping of Connect's IDs, so for IDs Connect is the only check.
  - A test holds that a person of organization A asking for organization B's connections gets 404 from Connect,
    which was called with A's token and A's organization only.
  - Amended 2026-12-12; the first wording called Connect's refusal "the second line of defense". See
    `docs/plans/w5-connect-pass-through.md`.
- **The tokens:** each organization's token is stored encrypted in D1, under a key held as a Worker secret (or
  in Cloudflare Secrets Store).
  - Decrypted per request, never logged.
  - Rotated by re-encrypting. The key's custody and rotation follow plan §6.4.
  - The token never reaches the browser.
- **Connect's answers** pass through unchanged, with `Cache-Control: no-store`. Cloudflare's cache is bypassed,
  and nothing is stored (ADR-0002).
- **Rate:** each organization gets a quota on `/connect/v1/*`, so one looping tab can't use up e-conomic's limit
  for everyone in the organization.
- **Connecting e-conomic** is Connect's existing flow (e-conomic's own grant page), started from the portal by
  an integration administrator.
- e-conomic's figures pass through the Worker. Plan §7.2 requires specific approval for sensitive payloads in
  Workers.
  - The owner gave it on 2026-12-11, asked exactly this: the figures pass through, and are never stored, cached
    or logged; `no-store`; Cloudflare's cache bypassed.
  - Connect already runs on Cloudflare Workers.

### 6. Performance first; WebGPU where measured

**Measured in CI, and a build over budget fails.** The setup:
- Playwright with `web-vitals`, 4× CPU throttling and a fast-3G-class network;
- the 75th percentile over 10 runs;
- the first screen, including the session check;
- "warm" is a second navigation with the cache kept, which also gives INP.

**Budgets:**
- JavaScript on the first screen: at most 200 kB, gzipped. The interface carries one language: Danish, the default,
  is in the first screen, and English is a chunk loaded when it is chosen (at start, before the first render, if it is
  the stored choice; otherwise on a switch, with no reload).
- LCP: at most 1.0 s warm and 2.5 s cold.
- CLS: at most 0.01.
- INP: at most 200 ms.

**WASM:**
- The module: at most 1.5 MB, brotli-compressed.
- From picking the folder to the overview: at most 3 s for 24 synthetic Budgetarks shaped like the pilot's,
  with peak memory at most 300 MB.
  - Memory is read from the browser's process figure through the Chrome DevTools Protocol, in the Playwright
    harness (Chromium).
  - Or, if the test build is served cross-origin isolated (`Cross-Origin-Opener-Policy: same-origin` and
    `Cross-Origin-Embedder-Policy: require-corp`), from `measureUserAgentSpecificMemory()`.
  - The test names which. The production headers don't change.

**Lists** are virtualized past 200 rows.

**Tidslinje: a WebGPU renderer for its month bars**, with Canvas 2D where WebGPU is missing or its device is
lost.
- The rows stay DOM buttons with their spoken names, so screen readers, the keyboard and forced colours keep
  working. Only the bars are drawn.
- It ships only if it is at least 20% better than the current DOM tracks:
  - measured on p95 frame time while scrolling, and on first render;
  - at 50 and 500 projects;
  - in Chromium and WebKit, on a named physical Apple Silicon machine, not on CI (headless WebGPU is usually
    software), with the numbers committed under `docs/`;
  - with no more memory.
- Otherwise it stays out, and the measurement is kept.

### 7. Security of the page

- **Content-Security-Policy:** `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self';
  style-src 'self'; font-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none';
  frame-ancestors 'none'; base-uri 'none'; form-action 'self'; upgrade-insecure-requests`.
  - Trusted Types is added if the app runs under it.
  - WebGPU needs no directive.
- **Where the headers go:** the CSP and the other headers are on every response the Worker serves, including the
  worker script and the `.wasm` file. A worker's script takes its CSP from its own response, not the page's.
- **Headers:**
  - HSTS `max-age=31536000; includeSubDomains` on `app.omnie.dk`. Preload is a separate owner decision, since it
    would cover `omnie.dk` and every subdomain;
  - `Referrer-Policy: no-referrer`;
  - `X-Content-Type-Options: nosniff`;
  - `.wasm` served as `application/wasm`;
  - caching:
    - hashed assets under `/assets/`: `public, max-age=31536000, immutable`;
    - every other response, `index.html`, `/api/*`, `/connect/*` and the sign-in routes included: `no-store`.
- **Cloudflare features off for the portal:** everything that injects script (Web Analytics, Rocket Loader,
  Email Obfuscation).
- No third-party scripts, fonts or analytics.
- **AI providers** are off in the web version until their keys can be held outside the page's storage.

## Order of work

1. **W1:** split `ipc.ts` into the interface and the Tauri implementation (desktop unchanged, all suites green).
   Move the shared Rust out of `src-tauri`. Then `crates/omnie-wasm` reads a Budgetark in a worker, with parity
   tests against the desktop's reader on the same synthetic sheets.
2. **W2:** the web backend over OPFS and the File System Access API, per person; the web build; the e2e suites
   against it under the web CSP; and the performance gate in CI.
3. **W3:** `apps/portal`:
   - the Worker, D1, invitations and passkeys;
   - the session;
   - rate limits with their numbers;
   - negative tests for every path.
   It runs locally with Wrangler and is not deployed.
4. **W4:** Microsoft sign-in. It needs the owner's app registration in their Entra tenant (client ID, and a
   secret or certificate, given through the secure prompt).
5. **W5:** the Connect pass-through, with its allowlist, the encrypted per-organization tokens and the
   cross-organization test. Then connecting e-conomic from the portal.
6. **W6:** the measured WebGPU Tidslinje.
7. **W7:** deploying on Cloudflare at `app.omnie.dk`. Each deploy needs the owner's approval.

### W3 status

W3 (`apps/portal`) is built and runs locally with Wrangler and D1 in local mode; it is not deployed. Where it differs from decision 4:
- **No per-address sign-in limit.** A passkey sign-in sends no address, so "5 per address per 10 minutes" has nothing to key on. The
  starts are limited per truncated IP address (20 per 10 minutes). Failed sign-ins add a growing delay (1 s, 2 s, 4 s, up to 15 minutes) for
  the failing credential from the failing truncated address only, and a looser cap of 10 failed ceremonies per /24 per 10 minutes refuses
  starts from that /24. A request that is not a real ceremony counts for nothing. Nothing locks an account. People on one shared /24 (an office
  network behind one address) share the /24 cap and the start limit.
- **Recent sign-in for administrator actions.** Inviting, starting a recovery and changing a role need a passkey sign-in in the last 5 minutes
  (the same rule as adding a passkey).

**Deploy blockers for W7** (W3 hands the link to the administrator in the API response, which is right only while nothing is deployed):
1. An invitation or recovery link goes only to its target address, by email (COMP-001), and is never in the API response.
2. A recovery tells the person's old address.
3. The recovery of an account that has other organizations needs those organizations' consent, because it revokes the account's sessions
   and passkeys in all of them.
   - **Built (W3c, 2026-12-13, `docs/plans/w3c-recovery-consent.md`):** such a recovery (not the operator's) completes only once an
     administrator of each other organization has consented, and one refusal voids it. The web build lists what waits for them under
     Indstillinger → Generelt.
   - **Still open:** the owner's sign-off on its lockout policy (one refusing or silent organization keeps the recovery from completing
     everywhere). Telling those administrators by email that a recovery waits was built with blocker 1's email.

### W7 status

On 2026-12-18 the owner asked for the portal to go live so that people can be given access by an email invitation, and approved the
deploy. Asked, the owner chose:
- **Email:** Cloudflare Email Sending (a `send_email` binding) from noreply@omnie.dk, so that no processor is added beyond Cloudflare
  (COMP-001). Blockers 1 and 2 are done: links go only by email, never in the API response, and a completed recovery tells the person's
  address. Without mail, a deployed portal makes no link at all.
- **The first organization** is the one already in Connect, with the same ID. The owner is its first administrator, and invites the rest
  from the web app (Brugere, in the sidebar and in Indstillinger).
- **Microsoft sign-in (W4)** stays off until the owner's app registration exists; passkeys only until then.

### W6 status

Measured on 2026-12-13 (`docs/measurements/w6-tidslinje-dom.md`), on a production build in headless Chrome and WebKit, which
paced frames at 60 Hz:
- **Scrolling** is at the frame rate: p95 17–18 ms in Chromium at 50 and 500 projects, and 17–21 ms in WebKit. A 20% better p95
  would be shorter than one frame, so no renderer can meet that half of the gate at 60 Hz. The frame floor is partly what decides
  this.
- **First render** at 500 projects is 202 ms (Chromium) and 354 ms (WebKit). How much of it the bars take, as opposed to the rows
  (which stay DOM either way), wasn't measured.
- **Decision, provisional on 60 Hz:** the WebGPU renderer stays out. A headed 120 Hz run that shows scrolling above its frame
  reopens it.
- **Not yet done:** the Tidslinje isn't virtualized past 200 rows, as "Lists" above requires; nothing in the app is yet.

## Consequences

- There is one UI to perfect: work on the desktop app's feel reaches the web version for free.
- The portal stores personal data: account emails and names, and sign-in events. This needs a privacy notice,
  and Cloudflare and the email provider as processors under a DPA (COMP-001).
- Browser storage can be cleared by the person or the browser. The page asks for persistence, says when it
  doesn't have it, and offers the export.
- Safari and Firefox users add Budgetarks as files, not a folder, until those browsers let a page pick a
  folder.

## Rollback

- The web build and `apps/portal` are separate from the desktop app. Removing them, or not deploying them,
  leaves the desktop app as it is.
- The seam in `ipc.ts` keeps its Tauri implementation.
- Withdrawing a deployed portal:
  - revokes every session;
  - deletes the D1 personal data after the retention period;
  - leaves people's browser files to them, with the export.
