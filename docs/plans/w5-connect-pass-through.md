# W5: e-conomic in the web portal, through the portal's Worker

The plan for ADR-0009 step W5, written before the code. W3 (passkey sign-in, `apps/portal`) comes first. This step
gives a signed-in person the e-conomic figures the desktop shows, without the Connect token ever reaching the
browser. ADR-0009 §5 is the rule; this note is how.

## What the page asks for

The web build already talks to Connect the way the desktop does, through the Connect API v1. The shape lives in
`packages/connect-client` and the contract is vendored from Omnie Connect. The clients make exactly these requests,
all `GET`:

| Path (after `/v1/`) | Query |
|---|---|
| `connections` | none |
| `connections/{connection}/projects` | none |
| `connections/{connection}/projects/{project}/cost-totals` | `from`, `to` |
| `connections/{connection}/projects/{project}/invoiced` | `from`, `to` |
| `connections/{connection}/projects/{project}/entries` | `from`, `to`, optional `cursor` (≤ 200 characters) |

`{connection}` and `{project}` match `^[A-Za-z0-9_-]{1,64}$`, the clients' own `SEGMENT`. The page sends these to
its own origin as `/connect/v1/…`.

## What the Worker does

1. **Who:** it reads the session (`apps/portal/src/session.ts`). There is no session, or no live membership in the
   session's active organization? Then 401, and nothing is forwarded.
2. **The allowlist:**
   - The path must be exactly one of the five shapes above, `GET` only.
   - The query may hold only that route's keys, each once: `from` and `to` as `YYYY-MM-DD` (`from` ≤ `to`), and
     `cursor` at most 200 characters, as the contract's `PeriodQuery` and `EntriesQuery` say.
   - The path is checked before any decoding is trusted. An encoded `/`, `.` or `\` (`%2f`, `%2e`, `%5c`) is
     refused, as is `..`, an empty segment or a trailing slash.
   - Anything else is a 404 the page can't tell apart from a missing route.
   - Connect's raw e-conomic proxy (`/api/v1/agreements/*`) and the connect and disconnect flows are not on this
     list.
3. **What it sends:** a new request to Connect's origin with only these headers:
   - `Authorization: Bearer <the organization's omnie-pt- token>`;
   - `Omnie-Organization: <the session's active organization ID>`;
   - `Accept: application/json`.
   Nothing from the page's request is copied: no `Cookie`, `Authorization`, `Omnie-Organization`, `Host`, `Origin`,
   `X-Forwarded-*` or body. The organization always comes from the session, never from the page.
4. **What it answers:**
   - Connect's status and JSON body, unchanged, with `Cache-Control: no-store` and ADR-0009 §7's headers.
   - `redirect: "error"`: Connect never redirects, and following one would send the token elsewhere.
   - A timeout (10 s) gives 504.
   - Connect's 5xx gives 502 with no body from Connect.
   - Nothing is stored, logged or cached. ADR-0002 holds: e-conomic's figures live in the page's memory only.
5. **Rate:** a quota per organization per minute on `/connect/v1/*`, kept in D1 like W3's counters, so one looping
   tab can't use up e-conomic's limit for everyone in the organization.

## The tokens

- One Connect token per organization (`omnie-pt-…`, scoped by Connect to that organization). It's stored in D1,
  encrypted with AES-GCM under a key held as a Worker secret (`CONNECT_TOKEN_KEY`, 256 bits, from the secure prompt
  at deploy). A fresh random nonce is used per encryption, and the organization ID is the additional authenticated
  data, so a token copied to another organization's row fails to decrypt.
- It's decrypted per request and held only for that request. It's never logged and never in an answer.
- **Rotation:**
  - Rotating the key re-encrypts every row, in one migration script run by the owner.
  - Rotating a token replaces one row, done by an integration administrator in the portal: the person pastes the
    new setup code once, and the code is never shown again.

## Connecting e-conomic

Connect already has the flow: e-conomic's own grant page, ending in an organization token. From the portal:
- only a person with the `integration-admin` (or `organization-admin`) role starts it;
- it's a `POST`, under W3's same-origin rule and the recent-sign-in rule;
- disconnecting is the same.

The flow's own pages are Connect's. The portal only starts it and stores the token it ends with.

## Tests (each a negative where it can be)

- **Cross-organization:**
  - a person of organization A, with a valid session, asks for organization B's connection and project IDs: 404,
    and Connect is never called. The fake Connect records every request;
  - a page-supplied `Omnie-Organization`, `Authorization` or `Cookie` header changes nothing;
  - a token row copied to another organization fails to decrypt.
- **The allowlist:**
  - every route, plus a list of near misses, gives 404 with no Connect call;
  - near misses include extra segments, `..`, encoded slashes, `POST`, unknown or duplicated query keys, the raw
    proxy path and the connect flow.
- **Headers:** exactly the three, captured at the fake Connect.
- **No storage:** after a session, nothing of Connect's answer is in D1, the Cache API or a log line.
- **Failures:** a timeout (504), a 5xx (502, no body), a redirect (refused), a non-JSON answer (502).
- **The quota:** per organization, and one organization's use doesn't limit another's.

## Not in this step

- Writing to e-conomic (Omnie Connect is read-only).
- Caching Connect's answers in the Worker.
- Microsoft sign-in (later; passkeys first, the owner's choice of 2026-12-12).
- Deploying. W7 is the deploy, with the owner's approval and W3's deploy blockers solved.
