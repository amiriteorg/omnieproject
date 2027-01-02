# W5: e-conomic in the web portal, through the portal's Worker

The plan for ADR-0009 step W5, written before the code. W3 (passkey sign-in, `apps/portal`) comes first. This step
gives a signed-in person the e-conomic figures the desktop shows, and the Connect token never reaches the browser.
ADR-0009 §5 is the rule; this note says how, and where it amends §5.

## Who binds what

- The Worker knows the session, and the session's active organization. D1 holds no mapping from Connect's
  connection or project IDs to organizations (ADR-0009 §4), so the Worker can't tell by itself that an ID belongs to
  another organization.
- **The first line** is what the Worker sends: the token and the `Omnie-Organization` header of the session's
  organization, never anything the page sent.
- **The second line** is Connect itself. It answers 404 for another tenant's IDs (`contract.ts`).
- This amends ADR-0009 §5's wording ("Connect's own refusal … is the second line of defense, not the first"): it
  holds for the organization, and for IDs Connect is the only check. §5's "403 or 404" test narrows to 404.

## What the page asks for

The web build talks to Connect the way the desktop does, through the Connect API v1. The shape lives in
`packages/connect-client` and the contract is vendored from Omnie Connect. The page sends these to its own origin as
`/connect/v1/…`.

**Read routes:** for every signed-in member, `GET` only.

| Path (after `/v1/`) | Query (from the contract) |
|---|---|
| `connections` | none |
| `connections/{connection}/projects` | none |
| `connections/{connection}/projects/{project}/cost-totals` | `from`, `to` (`PeriodQuery`) |
| `connections/{connection}/projects/{project}/invoiced` | `from`, `to` (`PeriodQuery`) |
| `connections/{connection}/projects/{project}/entries` | `from`, `to`, optional `cursor` (`EntriesQuery`) |

**Admin routes:** for a person with the `integration-admin` or `organization-admin` role in the session's
organization, checked in the Worker.

| Method and path (after `/v1/`) | What |
|---|---|
| `POST connect-sessions` | Starts connecting e-conomic. Connect answers `{id, url, expiresAt}`, and the page opens `url` (e-conomic's grant page) |
| `GET connect-sessions/{session}` | The status of that connecting |

- **Checks:** these also need W3's same-origin rule; starting one (`POST`) needs a passkey sign-in in the last 5 minutes.
  Asking how one is going (`GET`) changes nothing and takes longer than 5 minutes when the person approves at their own
  pace, so it needs the role only (W5b review).
  - This plan adds the recent-sign-in rule. It isn't yet in ADR-0009 §4, and is added there with this plan.
  - W3 (`apps/portal`, PR #2) provides it in its session and admin modules.
- **Disconnecting** has no Connect call. It's a portal route under W3's `/api` (not under `/connect/v1`) that deletes
  the organization's token row in D1, after the same checks. Whether the token is also revoked on Connect's side is the owner's step in Connect's admin. The portal
  says so.

## What the Worker does with a request

1. **Who:**
   - It reads the session (`apps/portal/src/session.ts`); the membership is read from D1 on every request, never
     cached, so a person removed meanwhile loses access at once.
   - No session, or no live membership: 401, and nothing is forwarded.
2. **The allowlist:**
   - The pathname must match one route exactly. Segments match the clients' `SEGMENT`, `^[A-Za-z0-9_-]{1,64}$`.
   - Any `%`, `\`, `;`, `//`, an upper-case route word (`Connections`, `Projects`) or a trailing slash is refused.
     IDs may hold upper case, as `SEGMENT` allows.
   - `HEAD`, `OPTIONS` and any other method is refused.
   - **The query:**
     - It's parsed once. A repeated key, or a key outside the route's set, is refused.
     - `from` and `to` must be real calendar dates (`YYYY-MM-DD`, as `z.iso.date()` requires), with `from` ≤ `to`.
     - `cursor` is at most 200 UTF-16 units (`contract.ts`). The clients send it percent-encoded, so it is decoded once,
       must then be printable ASCII without `&`, `#` or `%` (a raw `+` is refused), and is encoded again. Its character set
       is checked against what Connect issues, once Connect documents it; until then this note records that it isn't.
   - Anything refused is a 404 the page can't tell apart from a missing route.
   - **An admin route** also needs the role (otherwise 403), the same-origin rule, and the recent sign-in (otherwise
     403 `reauthentication_required`).
   - Connect's raw e-conomic proxy (`/api/v1/agreements/*`) is never forwarded.
3. **The token:**
   - No token row for the session's organization: 409 `not_connected`, and no Connect call.
   - A row that doesn't decrypt: 502 with no detail, and an event logged with the organization ID and no token.
4. **What it sends:** a new request, built from the validated values only.
   - **The URL:** the outgoing URL is Connect's origin plus the matched route, with the query re-encoded with
     `encodeURIComponent`, as both clients do. The raw query string is never forwarded.
   - **Connect's origin** is a deploy-time variable, validated at startup with the clients' `BASE_URL` rule: https
     only, no userinfo. It's never taken from a request, header or query.
   - **Headers set by the Worker:** only `Authorization: Bearer <the organization's omnie-pt- token>`,
     `Omnie-Organization: <the session's organization ID>` and `Accept: application/json`, plus
     `Accept-Encoding: identity` if the body cap needs it. The runtime adds its own (`Host` and the rest).
   - **Nothing from the page's request is copied:** no `Cookie`, `Authorization`, `Omnie-Organization`, `Host`,
     `Origin`, `X-Forwarded-*`, body, `Content-Length` or `Transfer-Encoding`.
   - **For `POST connect-sessions` only**, the Worker builds the body `{organizationName}` from the organization's
     name in D1, never from the page, and adds `Content-Type: application/json`.
   - **Fetch options:** `redirect: "manual"`, and any 3xx answered 502: Connect never redirects, and following one would
     send the token elsewhere. (Written first as `redirect: "error"`; "manual" has the same effect in every runtime.)
     `cf: { cacheTtl: 0, cacheEverything: false }`, so Cloudflare caches nothing.
   - **A timeout of 10 s:** 504.
5. **What it answers:** built fresh, never Connect's response object.
   - **Body:** read to a cap of 1 MiB and parsed as JSON; anything else is 502.
   - **Status:**
     - Connect's 200, 400, 404 and 429 pass through with their body; on `connect-sessions`, 503
       (`source_unavailable`: connecting isn't open on this Connect) does too. So does any 403, 409 or 503 whose body is
       Connect's own error answer (`{"error": {"code", "message"}}`, contract.ts), whatever status Connect sends its
       `needs_reconnect` or `capability_missing` with (W5b review).
     - Connect's 401 and 403 mean the stored token is revoked or wrong, not that the person is signed out. They
       become 502 `connect_unavailable`, logged without the token: Connect's own `unauthorized`, or a 401 or 403 that
       isn't Connect's error answer.
     - Any other status becomes 502.
   - **The `connect-sessions` answer:** its `url` must be https on Connect's own origin, or the Worker answers 502.
     The `url` carries a secret: it's never logged or stored.
   - **Headers:** only the status, `Content-Type: application/json`, `Cache-Control: no-store`, ADR-0009 §7's
     headers, and `Retry-After` on 429, set from Connect's `error.retryAfterSeconds`. Nothing else from Connect is copied: no `Set-Cookie`, `Location`, `Link` or
     `Content-Encoding`.
   - Nothing of Connect's answer is stored or cached. ADR-0002 holds: e-conomic's figures live in the page's memory
     only.
6. **Rate:**
   - **The limit:** 240 requests per organization per minute. It was 60 until 2027-01-02, "below e-conomic's 100": that
     number is Dinero's (ADR-0002), not e-conomic's.
     - **What e-conomic allows:** each app has a bucket of tokens per agreement, for example 2,000, filled up by, for
       example, 30 a second (e-conomic's help article "Rate limiting on the e-conomic public API", updated 2026-09-16). A call says
       what it cost in `X-CallCost`: 2 to 5 for those Connect makes, on the public demo agreement (2027-01-02), some 13 for
       a page of booked invoices by the article. So one request here takes some 8 to 15 tokens.
     - **Why 60 was too few:** opening the list reads two requests for each project whose Budgetark and e-conomic disagree, and
       a monthly close two for every project. With four people opening Omnie at once, 12 of 72 were refused; a close of 96 projects
       was refused 132 of 192, and kept as not read for 66 of them.
   - **Over it, the page waits:** a project's figures refused with 429 are asked for again once `Retry-After` has passed, up to
     three times (`apps/desktop/src/lib/web/economic.ts`), and every other read of that tab waits with it. They were dropped,
     with the Budgetark's own figure shown in their place.
   - **How it's counted:** one `INSERT … ON CONFLICT DO UPDATE … RETURNING` per request, so parallel requests can't
     race past it. It's counted only after steps 1 and 2, so unauthenticated or refused requests can't use it up.
   - Over the limit: 429 with `Retry-After`.
7. **Logged** (ADR-0009 §4): the event (`connect_forward`), the route's name (not the IDs in it), the status, the
   time and the person's and organization's IDs. Never logged: tokens, query strings or bodies.

## The tokens

- **One per organization:** `omnie-pt-…`, scoped by Connect to that organization. Stored in D1 as `kid`, `nonce`
  and `ct`:
  - **AES-GCM** with a 256-bit key and a 96-bit nonce, random per encryption and never reused.
  - **Additional data:** the byte string `omnie-connect-token|v1|<lower-case organization UUID>|<kid>`. A row copied
    to another organization, or relabelled to another key, fails to decrypt.
  - At this volume (far below 2³² encryptions per key), random nonces are safe.
- **Keys:** the Worker holds the current key and the previous one as secrets (`CONNECT_TOKEN_KEY`,
  `CONNECT_TOKEN_KEY_PREVIOUS`, given through the secure prompt at deploy), and picks by `kid`.
- **Key rotation:**
  1. Add the new key and deploy.
  2. Re-encrypt row by row, each in its own transaction, so the run can resume.
  3. Remove the old key.
- **Where a token comes from:** Connect's administrator issues the `omnie-pt-` token; a connect session doesn't
  create it. It binds e-conomic to the organization in Connect. An integration administrator pastes the token once
  into the portal, which encrypts it and never shows it again.
- **Token rotation:** the same paste replaces the row. Revoking the old token is the owner's step in Connect, and the portal says so.
- **Use:** decrypted per request, held only for that request, never logged and never in an answer.

## Tests (each a negative where it can be)

- **Cross-organization:**
  - A person of organization A asks for organization B's connection and project IDs. The fake Connect, which
    refuses any ID not bound to the organization it's sent, answers 404. It was called with A's token and A's
    organization ID, and never with B's.
  - A page-supplied `Omnie-Organization`, `Authorization` or `Cookie` header changes nothing at the fake Connect.
  - A token row copied to another organization, relabelled to another `kid`, or with a flipped bit, fails to
    decrypt.
  - A row for a deleted organization isn't used.
  - A membership removed mid-session gets 401 on the next request.
- **The allowlist:**
  - every route passes;
  - near misses give 404 with no Connect call: extra segments, `..`, `%2f`, a doubly encoded `%252e`, `;`, `//`, a
    trailing slash, an upper-case route word, `POST` on a read route, `HEAD` and `OPTIONS`, unknown or repeated query keys, a
    `cursor` with `&`, `#`, `%00` or CRLF, an over-long `cursor`, an impossible date, `from` after `to`, the raw proxy
    path;
  - an admin route without the role gives 403; without a recent sign-in, 403 `reauthentication_required`.
- **Requests and answers:**
  - **What arrives at the fake Connect:** the three headers with their values, and none of the page's.
  - **Answer headers:** a `Set-Cookie`, `Location` or `Link` from the fake Connect never reaches the page.
  - **Failures:**
    - a timeout gives 504;
    - a 5xx gives 502 with no body;
    - a 401 or 403 gives 502 `connect_unavailable`;
    - a redirect is refused, and nothing reaches the redirect's target;
    - a non-JSON or over-1-MiB body gives 502;
    - a `connect-sessions` 503 passes through, and a `url` that isn't https on Connect's origin gives 502;
    - the `connect-sessions` body is built from D1, and a body the page sends is ignored;
    - no token row gives 409; a row that doesn't decrypt gives 502.
- **No storage:** after a session, nothing of Connect's answer is in D1, the Cache API or a log line.
- **The quota:** per organization; one organization's use doesn't limit another's; refused requests don't count.
- **Not asserted:** equal timing. A missing route answers sooner than an unknown ID, which waits for Connect. Both
  concern the caller's own organization.

## Not in this step

- Writing to e-conomic (Omnie Connect is read-only).
- Caching Connect's answers in the Worker.
- Microsoft sign-in (later; passkeys first, the owner's choice of 2026-12-12).
- Deploying. W7 is the deploy, with the owner's approval and W3's deploy blockers solved.
