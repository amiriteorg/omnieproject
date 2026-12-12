# W5b: e-conomic in the web build, through the portal

The plan for the page side of ADR-0009 step W5, written before the code. The Worker side
([w5-connect-pass-through.md](w5-connect-pass-through.md)) comes first: it forwards `/connect/v1/…` for a signed-in person,
with the organization's token, and keeps nothing. This step makes the web build use it, so a person in a browser sees what the
desktop shows from e-conomic, pairs projects, and (an administrator) connects e-conomic. ADR-0002 and ADR-0009 hold
throughout.

## What the person gets

The same as on the desktop, and in the same places:

- **The list:** each Budgetark project beside its e-conomic project (Faktureret and Brugt from e-conomic's card), and the
  e-conomic projects without a Budgetark.
- **Pairing:** automatically by number (001 is 1), or by a person, as the desktop pairs.
- **A project's page:** Fra e-conomic (costs by type, invoiced, entries), where the connection grants them.
- **Kilder:**
  - whether e-conomic is connected;
  - for an integration or organization administrator: pasting the organization's Connect token, connecting e-conomic
    (Connect's own page, opened from a connect session), and disconnecting.

## Where each thing lives

- **e-conomic's figures:** the worker's memory, for as long as the page is open, and never anywhere else:
  - not in OPFS;
  - not in IndexedDB;
  - not in the Cache API;
  - not in the portal's D1.
  A reload reads them again. They are read when the person opens or refreshes a view, never in the background (ADR-0002).
- **The pairings:** in OPFS, in the person's directory beside their other records, written whole (atomic.ts).
  - **Pairing by number:** the module answers the pairings it made, not a file. The worker applies them
    (`apply_by_number`) to the file as it is when it writes, under the file's Web Lock, each checked again as the desktop
    checks it under its lock, so a pairing a person saved while e-conomic was being read wins.
  - **What a pairing holds:** project numbers and Connect's IDs, never a figure.
  - **The format:** the desktop's `FileLinks` (crates/omnie-workspace/src/links.rs), so a file can move between them later.
  - **Why not D1:** ADR-0009 §4 keeps D1 free of any mapping from Connect's IDs to organizations, so they aren't shared
    through the portal. Sharing pairings across an organization is a later decision of its own.
- **The token:** only in the portal's D1, encrypted (the Worker side). The page never sees it after it is pasted.

## How the worker reads e-conomic

- **The route:** the worker fetches its own origin's `/connect/v1/…`. It is same-origin, so the session cookie goes with it
  and the CSP's `connect-src 'self'` allows it. Nothing else is fetched.
- **Checking the answers:** the WebAssembly module, with the desktop's code:
  - each answer is parsed with omnie-core's contract types;
  - each must answer the question asked, as the desktop's client checks (packages/connect-client and crates/omnie-connect
    do the same).
  An answer that fails the check is the connection's problem, never a figure.
- **The list:** made by `omnie_core::overview::portfolio(plans, sources, pairing_of, currency)` in the module, the function
  the desktop calls.
  - **The rules:** the pairing rules (by number, one to one, a person's pairing kept over a number's) move from
    omnie-workspace to a crate without file access, as W2b moved the records' rules (crates/omnie-local).
  - **The desktop:** it calls the moved code, unchanged in behaviour.
  - **The proof:** parity tests on invented cases, native against wasm.
- **The portal's answers, as the page shows them:**

  | The portal answers | What the page shows |
  |---|---|
  | 401 | The session has ended: the page says so and offers to sign in. Nothing is retried. |
  | 409 `not_connected` | e-conomic isn't connected yet. Kilder says so, and offers connecting to an administrator. |
  | 502 `connect_unavailable` | The organization's token is revoked or wrong. An administrator is asked to paste a new one. |
  | 429 | Too many reads just now. The page waits `Retry-After` before it offers to read again. |
  | Other 5xx, 504 | e-conomic can't be read right now. Budgetark figures are shown on their own, said so. |

## What the page offers, and when

- **`capabilities.connect`:** true only where the page is served by the portal.
  - **How it's told:** the worker asks `GET /api/session` once at start. A 200 with a session means the portal; anything
    else means the plain web build, as `vite preview` serves it in the tests, and nothing of e-conomic is offered.
  - **Never** the hostname, and never the browser.
- **The administrator's actions:** shown by the role `/api/session` gives. The Worker checks it again on every request; the
  page's check is only for what it shows.
  - **Paste token:** `PUT /api/organizations/{org}/connect-token`.
  - **Connect:** `POST /connect/v1/connect-sessions`. The page opens the answer's `url` in a new tab with `noopener`, then
    asks `GET /connect/v1/connect-sessions/{id}`:
    - when the person comes back, or every 5 s while the page is visible;
    - for no longer than the session's `expiresAt`.
  - **Disconnect:** `DELETE /api/organizations/{org}/connect-token`. The page says that revoking the token in Connect is the
    owner's step there.
  - **Sign-in age:** each of these needs a passkey sign-in in the last 5 minutes. On `reauthentication_required` the page
    asks the person to sign in again, then lets them repeat the action. It never repeats it for them.

## Slices, each its own pull request and review

1. **The module:**
   - the pairing rules moved to a crate without file access;
   - `omnie-wasm` exports for checking Connect's answers into source rows, and for the list with pairings;
   - parity tests;
   - the desktop unchanged.
2. **The worker and the transport:**
   - reading through `/connect/v1`, with figures in memory only;
   - pairings in OPFS;
   - `pair` and `unpair`, `economic_project`, and `capabilities.connect`.
   - **Tests:** unit tests with a fake fetch, and the web e2e with Playwright routing `/api/session` and `/connect/v1` to
     invented answers.
3. **Kilder for administrators:**
   - token paste, connect and disconnect, and the reauthentication path.
   - **Tests:** the portal e2e (apps/portal/e2e) against the Worker with a fake Connect.

## Tests that matter most

- **No figure leaves memory:** after reading, OPFS, IndexedDB and the Cache API are listed, and no e-conomic figure or name
  is in them.
- **Same-origin only:** the worker fetches nothing but its own origin's `/connect/v1/…` and `/api/session`.
- **Expected failures:**
  - a 401 mid-session leaves the Budgetark figures shown and offers sign-in;
  - a 409 offers connecting;
  - a 502 asks for a new token;
  - none of them is shown as "Noget gik galt".
- **A wrong answer is never a figure:** one for another connection, project or period, or later than the clock allows, is
  the connection's problem.
- **Pairing parity:** the same pairings give the same list on the desktop and in the browser.

## Not in this step

- Writing to e-conomic (Connect is read-only).
- Sharing pairings across an organization (a later decision).
- Microsoft sign-in (W4).
- Deploying (W7, with the owner's approval).
