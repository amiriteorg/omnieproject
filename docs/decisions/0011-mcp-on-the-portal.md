# ADR-0011: Other agents read an organization's records through the portal, read-only

- **Status:** accepted. The owner approved the plan; the technical choices within it (lifetimes, limits, what is kept)
  are the implementer's, and open to the owner's review.
- **Date:** 2026-12-21
- **Decided by:** the product owner, 2026-12-21: "module 10 approved", which approves the plan in
  [m10-mcp.md](../plans/m10-mcp.md) as recommended. That plan said an ADR records the decision before the code; this is
  it.
- **Deploying it** is a production change of its own. Migration 0009 and the first deploy that serves `/mcp` each need
  the owner's go-ahead.
- **Amends:** [ADR-0008](0008-rust-tauri-desktop-app.md) decision 8, which has the desktop app's binary as the only MCP
  server. The desktop's stays, for the Budgetarks on that machine; the records are served by the portal.
- **Keeps:**
  - [ADR-0010](0010-organization-store-on-durable-objects.md): the store is reached only by `storeOf()`, for the
    organization the caller is admitted to, never one named in a request.
  - FIN-014: no integration or agent changes, approves or sends anything.
  - [ADR-0002](0002-live-reads-no-parallel-database.md) and D-5: nothing read from e-conomic goes to an agent. The
    records hold nothing from e-conomic, so the tools need none of it.

## Context

- The records of modules 1 to 9 live in the portal's store, one per organization (ADR-0010). Only a person signed in at
  app.omnie.dk reaches them, with the roles set per kind.
- The desktop app's MCP server (`crates/omnie-ai/src/mcp.rs`) runs on stdio and reads the Budgetarks on its machine. It
  has no portal sign-in, so it can't read the records. A person who only uses app.omnie.dk has no MCP at all.
- An agent sends what it reads to its own model provider, usually outside the EU. Each answer is a disclosure, so
  what goes out is decided here, not per tool.
- The MCP specification's transport for a server on the network is Streamable HTTP. Its authorization is OAuth 2.1 with
  PKCE, protected resource metadata (RFC 9728), authorization server metadata (RFC 8414), resource indicators
  (RFC 8707), and dynamic client registration (RFC 7591) for clients the server has never seen.

## Decision

### 1. The endpoint

- `https://app.omnie.dk/mcp`, served by the portal's Worker over Streamable HTTP. A POST carries one JSON-RPC request
  and gets one JSON answer. There is no event stream, no message from the server unasked, and no MCP session: each call
  stands alone.
- It answers `initialize`, `ping`, `tools/list` and `tools/call`. Anything else is JSON-RPC's "method not found".
- A request with an `Origin` header is refused unless it is the portal's own, as the specification asks of servers
  that a browser could reach (DNS rebinding). Agents call from their own servers or the person's machine, with none.
- The protocol version is negotiated: the client's, where the server knows it, otherwise the newest the server knows.
  The versions are listed in code with the tests that cover them.

### 2. The portal is its own authorization server

- **Discovery.**
  - `/.well-known/oauth-protected-resource` names the resource `https://app.omnie.dk/mcp` and its one authorization
    server, `https://app.omnie.dk`.
  - `/.well-known/oauth-authorization-server` gives the endpoints below, `S256` as the only PKCE method, `none` as the
    only client authentication, and the grant types `authorization_code` and `refresh_token`.
  - `/mcp` without a valid token answers 401 with `WWW-Authenticate: Bearer resource_metadata="…"`.
- **Registration** (`/oauth/register`, RFC 7591).
  - Public clients only. A client is given an ID and no secret.
  - Redirect URIs are matched exactly. Each is `https`, or `http` to a loopback address (`127.0.0.1`, `[::1]`,
    `localhost`) on any port, as RFC 8252 has for apps on the person's machine. Nothing else is accepted.
  - The name a client gives is shown as what it calls itself, never as verified.
  - Limited per IP address. A registration no one has authorized within 24 hours is deleted.
- **Authorization** (`/oauth/authorize`).
  - It needs `response_type=code`, an `S256` code challenge, a registered redirect URI, and `resource` naming
    `https://app.omnie.dk/mcp`. A request that fails before the redirect URI is known is answered on the portal's own
    page, never redirected. One that fails after is said on the page too, with a button back to the agent's host:
    anyone can register an address, so going there is the person's own press (RFC 9700 section 4.11.2).
  - The person must be signed in as they always are (passkey, or Microsoft where their organization uses it), and
    recently (`LIMITS.reauthMs`, as for a new passkey). Otherwise they sign in first and come back.
  - A consent page then shows:
    - the agent's name, as it calls itself;
    - where it will be sent back (the redirect URI's host);
    - the organization;
    - what the agent can read, and what it never gets (below).
    _Tillad_ makes a code, and _Afvis_ redirects with `access_denied`.
- **The code.** 256 random bits, stored as its SHA-256. It is single-use and lives 60 seconds. It is bound to:
  - the client and the redirect URI;
  - the code challenge;
  - the person and the organization;
  - the resource.
- **Tokens** (`/oauth/token`).
  - An access token is 256 random bits, stored as its SHA-256. It lives 1 hour and is good only at `/mcp`.
  - A refresh token is the same, and lives 30 days from its last use.
  - Each refresh gives a new refresh token and ends the old one. An old refresh token used again ends the whole grant.
  - Tokens are opaque, not signed claims. Every call is looked up, so a revocation holds at the next call.
- **A grant ends**, and its tokens with it, at the next call, when:
  - the person removes the agent;
  - an administrator removes it;
  - the organization withdraws its consent;
  - the person's membership is suspended or removed (and stays ended if they come back: they allow the agent again);
  - the person's account is recovered, as whoever had it may have allowed an agent;
  - the person signs out everywhere.
  The last two were added by the implementer after the security review of 2026-12-21; they end the person's grants in
  every organization. Each end is written over the set of grants, in the same transaction as its cause, and a token is
  issued only to a grant still live in a consenting organization whose person is still an active member there.

### 3. Consent, twice

- **The organization:** an administrator turns on _Agenter (MCP)_ in Indstillinger. It is recorded with who and when.
  Until then, an authorization stops at a page that says who can turn it on. Turning it off ends every grant in the
  organization.
- **The person:** each grant is one person, one organization and one agent. Indstillinger › Agenter lists the
  person's agents: name, when allowed, when last used, and _Fjern_. An administrator sees the organization's agents
  and can remove any of them.

### 4. An agent reads as its person, and less

- Every call reads the person's membership again: the role, and whether they are suspended. The kinds' read rules
  apply as they would to the person. A fitter's agent reads only what the fitter reads.
- What goes out is less than the person sees (the plan's decision 3):
  - hours as totals per project and week, never per person;
  - who approved a record by role, never by name;
  - no customer's personal details;
  - never a fitter's name, a score or a ranking.
- Each figure is an exact decimal string with its source, or missing with its reason, as the desktop's MCP has them.
  Never a zero for something unknown.
- **No tool writes.** The tools get a read-only view of the store, with no method that saves, approves or makes a
  record. A Worker test calls every tool and finds the store unchanged.

### 5. What is kept

- **D1 (migration 0009)** keeps:
  - the registered clients;
  - the codes;
  - the grants (person, organization, client, when allowed, when last used, when ended and why);
  - the tokens' hashes;
  - the organization's consent.
  The store keeps nothing new.
- **Every call is logged** with:
  - the time;
  - the organization, the person and the client;
  - the tool and the outcome.
  Never the arguments' values and never the answer.
- **Limits:**
  - calls per grant per minute;
  - registrations and token requests per IP address;
  - a cap on each answer's size.

## Alternatives

- **Cloudflare's `workers-oauth-provider`.** Rejected. It keeps grants in Workers KV, which takes up to a minute to
  reach every location, so a withdrawn consent could still be served after the next call. It would also add a
  dependency and a store beside D1.
- **The desktop signs in to the portal** (the plan's option B). Rejected by the owner's decision: it is only for people
  with the desktop app, and it puts a long-lived session on a machine.
- **No MCP for the records** (option C). Rejected by the owner's decision: agents would read exported files, which are
  not live.
- **Signed access tokens (JWT).** Rejected. Revocation at the next call needs a lookup either way, and an opaque token
  leaks nothing if it is logged by mistake.
- **The MCP SDK.** Not taken for now. The server answers four methods over one transport. Writing them, with tests
  against the specification's messages, is smaller than the SDK's dependency tree. Revisit if the server grows
  streaming or server-sent requests.

## Consequences

- app.omnie.dk gets a second way in that is not a browser. It is held to the same rules as the first: the organization
  from the grant, never the request; the role read on every call; nothing written.
- Agents' answers leave the EU with their provider. Before an organization turns agents on, the compliance plan's
  record of processing ([eu-denmark-plan.md](../compliance/eu-denmark-plan.md)) names that, and the consent page says it.
- The desktop's MCP points agents to the portal's for the records (10c). With the owner's 2026-12-21 decision to focus
  on the web build, that step waits.
- Not decided here: write tools; e-conomic's data, until D-5 is answered; Client ID Metadata Documents, which a later
  revision of the specification prefers to registration. Each needs its own decision.
