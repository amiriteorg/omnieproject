# W3b: each person's own storage in the web build

The plan for finishing ADR-0009 §3's "per person" rule, written before the code.

## The gap

- **What §3 promises:** the web build keeps everything under `/<organization id>/<user id>/` in the origin's storage, so
  a different person signing in on the same browser never sees the previous person's files.
- **What the code does:** `apps/desktop/src/lib/web/layout.ts` still uses the fixed scope `local/local` from before
  sign-in existed. Its comment says W3 would set the scope from the session; W3 didn't.
- **Who it affects today:**
  - **The plain web build** (no portal) has one person by design.
  - **Served by the portal,** two people who share a browser share settings, budget edits, phases and the crew plan.
    Only the e-conomic pairings are kept per organization (W5b).
- **Nothing to move:** the portal hasn't been deployed (W7), so no one's files are under `local/local` there yet.

## What changes

- **The scope comes from the session:**
  - The worker asks `GET /api/session` before it opens its storage.
  - Served by the portal for a signed-in person, the scope is `[organization id, user id]`, both checked as the
    portal's IDs (a lower-case UUID for the organization, the portal's ID form for the user).
  - The plain web build keeps `local/local`.
  - No session: the worker opens no storage, and the page shows the portal's sign-in.
- **One scope for the worker's life:**
  - The worker binds its storage, Web Lock names, BroadcastChannel name and IndexedDB key to the scope once.
  - Before each command, it compares the session's scope with the bound one. If they differ (the person switched
    organization in another tab, or someone else signed in), the command is refused with `organization-changed` and
    nothing is read or written. The page says "Indlæs siden igen", and a reload starts a worker for the new scope.
- **No moving:**
  - `local/local` is never moved into a person's scope, since a shared browser's files must not become someone's.
  - The plain web build keeps its files where they are.
- **Signing out:** §3's "signing out offers to clear them" is a later step of its own. Clearing a person's files means
  removing their directory and their IndexedDB entry, after asking. This plan only scopes the storage.

## Tests

- **Unit tests:** the scope from a session, from no portal, and from a session whose IDs aren't valid (refused, never
  used as a path).
- **In the browser (web checks):** with the portal stood in for:
  - person A sets a phase;
  - person B signs in on the same browser, sees no phase, and sets their own;
  - A signs in again and sees only theirs.

  The storage then holds two directories, `/<org>/<A>/` and `/<org>/<B>/`, and nothing new under `local/local`.
- **A switch mid-session:** a command after the session's scope has changed is refused with `organization-changed`, and
  nothing is written to either scope.
- **Unchanged:** the plain web build's checks keep `local/local`.

## Not in this step

- Clearing a person's files at sign-out.
- Encrypting the files at rest. §3 says they aren't encrypted, and the page says so.
