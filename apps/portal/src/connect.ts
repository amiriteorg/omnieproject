import { open, parseKey, seal, TOKEN, type TokenKey } from "./connect-token.ts";
import { LIMITS, type Role } from "./constants.ts";
import { badRequest, type Ctx, forbidden, notFound, readJson, tooMany, unauthorized } from "./ctx.ts";
import { hit } from "./limits.ts";
import { log } from "./log.ts";
import { isOrgId, json } from "./util.ts";

// W5, the Connect pass-through (docs/plans/w5-connect-pass-through.md). The page asks its own origin for `/connect/v1/…`; the
// Worker checks the session, matches the request against a fixed list of routes, and sends Connect a new request built from the
// validated values alone, with the token and the organization of the session, never anything the page sent. Connect's answer is
// rebuilt, never passed on as it came, and nothing of it is kept or cached: e-conomic's figures live in the page's memory only
// (ADR-0002).

/** The names the log uses for the routes: fixed words, never the IDs in a path. */
export type ConnectRoute =
  | "connections"
  | "projects"
  | "cost-totals"
  | "invoiced"
  | "invoices"
  | "entries"
  | "connect-session-create"
  | "connect-session-status";

const ID = Symbol("id");
type Part = string | typeof ID;

interface RouteSpec {
  readonly name: ConnectRoute;
  readonly method: "GET" | "POST";
  readonly parts: readonly Part[];
  /** The query keys the route takes, and which of them are required. */
  readonly query: readonly ("from" | "to" | "cursor")[];
  readonly required: readonly ("from" | "to")[];
  /** Starts or follows connecting e-conomic: an integration or organization administrator, signed in within 5 minutes. */
  readonly admin: boolean;
}

const PERIOD = ["from", "to"] as const;
const ROUTES: readonly RouteSpec[] = [
  { name: "connections", method: "GET", parts: ["connections"], query: [], required: [], admin: false },
  { name: "projects", method: "GET", parts: ["connections", ID, "projects"], query: [], required: [], admin: false },
  {
    name: "cost-totals",
    method: "GET",
    parts: ["connections", ID, "projects", ID, "cost-totals"],
    query: PERIOD,
    required: PERIOD,
    admin: false,
  },
  {
    name: "invoiced",
    method: "GET",
    parts: ["connections", ID, "projects", ID, "invoiced"],
    query: PERIOD,
    required: PERIOD,
    admin: false,
  },
  {
    name: "invoices",
    method: "GET",
    parts: ["connections", ID, "projects", ID, "invoices"],
    query: PERIOD,
    required: PERIOD,
    admin: false,
  },
  {
    name: "entries",
    method: "GET",
    parts: ["connections", ID, "projects", ID, "entries"],
    query: ["from", "to", "cursor"],
    required: PERIOD,
    admin: false,
  },
  { name: "connect-session-create", method: "POST", parts: ["connect-sessions"], query: [], required: [], admin: true },
  { name: "connect-session-status", method: "GET", parts: ["connect-sessions", ID], query: [], required: [], admin: true },
];

/** The clients' SEGMENT rule (packages/connect-client): an ID in a path. */
const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;
const PREFIX = "/connect/v1/";
const ADMIN_ROLES: readonly Role[] = ["integration-admin", "organization-admin"];
/** Roles that reach no route of Connect: a fitter (module 7) registers their own hours, and no figure from the
 * organization's accounting system is theirs to read. */
const NO_CONNECT: readonly Role[] = ["fitter"];

export interface Matched {
  readonly spec: RouteSpec;
  /** The path after `/v1/` as Connect is sent it. */
  readonly path: string;
  /** The query as Connect is sent it, re-encoded in a fixed order; "" for none. */
  readonly search: string;
}

/** A real calendar date, YYYY-MM-DD (what the contract's z.iso.date() takes). */
function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [y, m, d] = text.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** A cursor as the clients send it, percent-encoded (packages/connect-client encodes it with encodeURIComponent): decoded once, it
 * must be at most 200 characters (contract.ts) of printable ASCII, without `&`, `#` or `%`. A raw `+` (a space in a form) is
 * refused, never guessed at. Connect doesn't document its character set yet; this is narrower than its contract until it does.
 * The decoded value, or null. */
function cursorOf(raw: string): string | null {
  if (raw.includes("+")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return /^[!-~]{1,200}$/.test(decoded) && !/[&#%]/.test(decoded) ? decoded : null;
}

/**
 * The route a request is for, or null: the pathname must match one route exactly (lower-case route words, IDs by SEGMENT, no
 * `%`, `\`, `;`, `//` or trailing slash), the method must be the route's, and the query must hold only the route's keys, each
 * once, the required ones present, dates real with `from` ≤ `to`. The raw query is never forwarded: it is rebuilt here.
 */
export function matchRoute(method: string, url: URL): Matched | null {
  const path = url.pathname;
  if (!path.startsWith(PREFIX) || /[%\\;]|\/\//.test(path) || path.endsWith("/")) return null;
  const segments = path.slice(PREFIX.length).split("/");
  const spec = ROUTES.find(
    (r) =>
      r.method === method &&
      r.parts.length === segments.length &&
      r.parts.every((part, i) => (part === ID ? SEGMENT.test(segments[i] ?? "") : part === segments[i])),
  );
  if (!spec) return null;
  // The query, parsed once. A key outside the route's, a repeated one, or one without its value is refused.
  const values = new Map<string, string>();
  const raw = url.search.startsWith("?") ? url.search.slice(1) : url.search;
  if (raw !== "") {
    for (const pair of raw.split("&")) {
      const at = pair.indexOf("=");
      if (at < 1) return null;
      const key = pair.slice(0, at);
      const value = pair.slice(at + 1);
      if (!(spec.query as readonly string[]).includes(key) || values.has(key)) return null;
      // A date as it is written (no decoding); a cursor decoded once and checked, then encoded again below.
      const checked = key === "cursor" ? cursorOf(value) : isDate(value) ? value : null;
      if (checked === null) return null;
      values.set(key, checked);
    }
  }
  if (!spec.required.every((key) => values.has(key))) return null;
  const from = values.get("from");
  const to = values.get("to");
  if (from !== undefined && to !== undefined && from > to) return null;
  const search = spec.query
    .filter((key) => values.has(key))
    .map((key) => `${key}=${encodeURIComponent(values.get(key) ?? "")}`)
    .join("&");
  return { spec, path: segments.join("/"), search: search === "" ? "" : `?${search}` };
}

/** Connect's origin, from the deploy-time variable: https, a host and an optional port, nothing else (no userinfo, no path). */
export function connectOrigin(value: string | undefined): string | null {
  if (!value || !/^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.origin === value ? url.origin : null;
  } catch {
    return null;
  }
}

/** The keys the Worker holds: the current one first, then the previous one during a rotation. */
async function tokenKeys(ctx: Ctx): Promise<TokenKey[]> {
  const keys = await Promise.all([parseKey(ctx.env.CONNECT_TOKEN_KEY), parseKey(ctx.env.CONNECT_TOKEN_KEY_PREVIOUS)]);
  return keys.filter((k): k is TokenKey => k !== null);
}

const badGateway = (error = "bad_gateway") => json({ error }, 502);
const MAX_ANSWER_BYTES = 1024 * 1024;
const TIMEOUT_MS = 10_000;

/** The link a connect session answers with, as the page is given it: https, on Connect's own origin, with no userinfo, normalised
 * by the URL parser (so a `\` or the like can't mean one thing here and another in the browser). Null otherwise. */
function sessionLink(link: unknown, origin: string): string | null {
  if (typeof link !== "string") return null;
  try {
    const url = new URL(link);
    if (url.protocol !== "https:" || url.origin !== origin || url.username !== "" || url.password !== "") return null;
    return url.href;
  } catch {
    return null;
  }
}

/** The body read to the cap, or null past it. */
async function boundedBody(response: Response, signal: AbortSignal): Promise<Uint8Array | null> {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    if (signal.aborted) throw new DOMException("timed out", "AbortError");
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_ANSWER_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/** Connect's error codes (packages/connect-client contract.ts `ErrorCode`). */
const CONNECT_CODES: ReadonlySet<string> = new Set([
  "unauthorized",
  "not_found",
  "bad_request",
  "capability_missing",
  "needs_reconnect",
  "source_unavailable",
  "rate_limited",
  "internal",
]);

/** The code of Connect's error answer, where the body is one (`{"error": {"code": …, "message": …}}`); null otherwise. */
function connectErrorCode(bytes: Uint8Array): string | null {
  try {
    const body = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes)) as {
      error?: { code?: unknown; message?: unknown };
    };
    const code = body?.error?.code;
    return typeof code === "string" && CONNECT_CODES.has(code) && typeof body.error?.message === "string" ? code : null;
  } catch {
    return null;
  }
}

/** GET or POST `/connect/v1/…` for a signed-in session (W5 plan, "What the Worker does with a request"). */
export async function connectForward(ctx: Ctx): Promise<Response> {
  const { session, deps, request } = ctx;
  // 1. Who. The session and its membership were read from D1 for this request (session.ts), never cached.
  if (!session) return unauthorized();
  const at = { user: session.userId, org: session.orgId, ip: ctx.ip };
  // 2. The allowlist. Anything refused is a 404 the page can't tell apart from a missing route.
  const matched = matchRoute(request.method, ctx.url);
  if (!matched) return notFound();
  const route = matched.spec.name;
  if (NO_CONNECT.includes(session.role)) {
    log(deps, "connect_forward", { ...at, route, result: "refused" });
    return forbidden();
  }
  if (matched.spec.admin) {
    // A GET has no Origin to check; where the browser says where it came from, it must be this page.
    const site = request.headers.get("sec-fetch-site");
    if (site !== null && site !== "same-origin") {
      log(deps, "connect_forward", { ...at, route, result: "refused" });
      return forbidden();
    }
    if (!ADMIN_ROLES.includes(session.role)) {
      log(deps, "connect_forward", { ...at, route, result: "refused" });
      return forbidden();
    }
    // Starting a connect session needs a recent sign-in; asking how one is going changes nothing, and takes longer than
    // five minutes when the person approves in e-conomic at their own pace, so it needs the role only.
    if (route === "connect-session-create" && deps.now() - session.signedInAt > LIMITS.reauthMs) {
      log(deps, "connect_forward", { ...at, route, result: "refused" });
      return json({ error: "reauthentication_required" }, 403);
    }
  }
  const origin = connectOrigin(ctx.env.CONNECT_ORIGIN);
  if (!origin) {
    log(deps, "connect_forward", { ...at, route, result: "failed" });
    return badGateway();
  }
  // 6. The organization's quota, counted only for requests that got this far, so refused ones can't use it up.
  const quota = await hit(ctx.env.DB, `connect:${session.orgId}`, LIMITS.connectPerOrg.limit, LIMITS.connectPerOrg.windowMs, deps.now());
  if (!quota.allowed) {
    log(deps, "connect_forward", { ...at, route, result: "limited" });
    return tooMany(quota.retryAfter);
  }
  // 3. The token of the session's organization.
  const row = await ctx.env.DB.prepare("SELECT kid, nonce, ct FROM connect_tokens WHERE org_id = ?1")
    .bind(session.orgId)
    .first<{ kid: string; nonce: ArrayBuffer; ct: ArrayBuffer }>();
  if (!row) {
    log(deps, "connect_forward", { ...at, route, result: "refused" });
    return json({ error: "not_connected" }, 409, { "omnie-organization": session.orgId });
  }
  const token = await open(await tokenKeys(ctx), session.orgId, {
    kid: row.kid,
    nonce: new Uint8Array(row.nonce),
    ct: new Uint8Array(row.ct),
  });
  if (!token) {
    log(deps, "connect_token_unreadable", { ...at, result: "failed" });
    return badGateway();
  }
  // 4. A new request from the validated values: nothing of the page's request is copied.
  const headers = new Headers({
    authorization: `Bearer ${token}`,
    "omnie-organization": session.orgId,
    accept: "application/json",
    "accept-encoding": "identity",
  });
  let body: string | undefined;
  if (route === "connect-session-create") {
    headers.set("content-type", "application/json");
    body = JSON.stringify({ organizationName: session.orgName });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.connectTimeoutMs ?? TIMEOUT_MS);
  let status: number;
  let bytes: Uint8Array | null;
  try {
    const answer = await (deps.fetch ?? fetch)(`${origin}/v1/${matched.path}${matched.search}`, {
      method: matched.spec.method,
      headers,
      ...(body !== undefined ? { body } : {}),
      // Connect never redirects; one is never followed, since it would carry the token elsewhere: "manual" hands the 3xx back,
      // and it is answered 502 below. (The plan said "error"; "manual" has the same effect and works the same in every runtime.)
      redirect: "manual",
      signal: controller.signal,
      cf: { cacheTtl: 0, cacheEverything: false },
    } as RequestInit);
    status = answer.status;
    bytes = await boundedBody(answer, controller.signal);
  } catch (error) {
    const timedOut = controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError");
    log(deps, "connect_forward", { ...at, route, result: "failed", status: timedOut ? 504 : 502 });
    return timedOut ? json({ error: "connect_timeout" }, 504) : badGateway();
  } finally {
    clearTimeout(timer);
  }
  // 5. The answer, built fresh.
  const sessions = route === "connect-session-create" || route === "connect-session-status";
  // Connect's own error answer (contract.ts ErrorBody), where the body is one: its code says what it is, whatever the
  // status Connect sent it with (needs_reconnect, capability_missing).
  const connectCode = bytes === null ? null : connectErrorCode(bytes);
  if ((status === 401 || status === 403) && (connectCode === null || connectCode === "unauthorized")) {
    // The stored token is revoked or wrong; the person is still signed in.
    log(deps, "connect_forward", { ...at, route, result: "failed", status });
    return badGateway("connect_unavailable");
  }
  const passes =
    status === 200 ||
    status === 400 ||
    status === 404 ||
    status === 429 ||
    (sessions && status === 503) ||
    ((status === 403 || status === 409 || status === 503) && connectCode !== null);
  if (!passes) {
    log(deps, "connect_forward", { ...at, route, result: "failed", status });
    return new Response(null, { status: 502 });
  }
  let parsed: unknown;
  try {
    if (bytes === null) throw new Error("too large");
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    log(deps, "connect_forward", { ...at, route, result: "failed", status });
    return badGateway();
  }
  if (route === "connect-session-create" && status === 200) {
    // The link the person opens must be Connect's own page: https on Connect's origin. It carries a secret: never logged.
    const link = sessionLink((parsed as { url?: unknown } | null)?.url, origin);
    if (link === null) {
      log(deps, "connect_forward", { ...at, route, result: "failed", status });
      return badGateway();
    }
    parsed = { ...(parsed as Record<string, unknown>), url: link };
  }
  // Which organization this was answered for (W5b): the page's worker refuses an answer for another organization than
  // the one it started reading for, as when the person switches organization in another tab meanwhile.
  const out = new Headers({ "omnie-organization": session.orgId });
  if (status === 429) {
    // In Connect's own error answer (contract.ts ErrorBody); beside it in an answer that isn't one.
    const said = parsed as { error?: { retryAfterSeconds?: unknown } | null; retryAfterSeconds?: unknown } | null;
    const wait = said?.error?.retryAfterSeconds ?? said?.retryAfterSeconds;
    if (typeof wait === "number" && Number.isInteger(wait) && wait > 0 && wait <= 86_400) out.set("retry-after", String(wait));
  }
  log(deps, "connect_forward", { ...at, route, result: status === 200 ? "ok" : "refused", status });
  return json(parsed, status, out);
}

// ---------------------------------------------------------------------------------------------- the organization's token

/** An integration or organization administrator of the organization in the path, by a fresh look at the memberships table, signed
 * in within 5 minutes. Anyone else gets the same 403 whether the organization exists or not. */
async function requireTokenAdmin(ctx: Ctx, orgId: string): Promise<Response | null> {
  const { session } = ctx;
  if (!session) return unauthorized();
  // Admitted there now (readSession's admission, W4b), and an administrator by a fresh look at the memberships table.
  const member =
    isOrgId(orgId) && session.organizations.some((o) => o.id === orgId)
      ? await ctx.env.DB.prepare(
          `SELECT 1 AS x FROM memberships WHERE user_id = ?1 AND org_id = ?2 AND suspended_at IS NULL
           AND role IN ('integration-admin', 'organization-admin')`,
        )
          .bind(session.userId, orgId)
          .first()
      : null;
  if (!member) {
    log(ctx.deps, "connect_token", { user: session.userId, org: isOrgId(orgId) ? orgId : undefined, result: "refused", ip: ctx.ip });
    return forbidden();
  }
  if (ctx.deps.now() - session.signedInAt > LIMITS.reauthMs) {
    log(ctx.deps, "connect_token", { user: session.userId, org: orgId, result: "refused", ip: ctx.ip });
    return json({ error: "reauthentication_required" }, 403);
  }
  return null;
}

/** PUT /api/organizations/{org}/connect-token {token}: stores the organization's `omnie-pt-` token, encrypted, replacing any it
 * had. The token is never shown again. Revoking an old one is the owner's step in Connect. */
export async function putConnectToken(ctx: Ctx, orgId: string): Promise<Response> {
  const refused = await requireTokenAdmin(ctx, orgId);
  if (refused) return refused;
  const body = await readJson(ctx.request);
  const token = body?.token;
  if (typeof token !== "string" || !TOKEN.test(token)) return badRequest("invalid_token");
  const key = await parseKey(ctx.env.CONNECT_TOKEN_KEY);
  if (!key) {
    log(ctx.deps, "connect_token", { user: ctx.session?.userId, org: orgId, result: "failed", ip: ctx.ip });
    return json({ error: "not_configured" }, 503);
  }
  const sealed = await seal(key, orgId, token);
  await ctx.env.DB.prepare(
    `INSERT INTO connect_tokens (org_id, kid, nonce, ct, created_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT (org_id) DO UPDATE SET kid = ?2, nonce = ?3, ct = ?4, created_by = ?5, created_at = ?6`,
  )
    .bind(orgId, sealed.kid, sealed.nonce, sealed.ct, ctx.session?.userId ?? null, ctx.deps.now())
    .run();
  log(ctx.deps, "connect_token", { user: ctx.session?.userId, org: orgId, result: "ok", ip: ctx.ip });
  return new Response(null, { status: 204 });
}

/** DELETE /api/organizations/{org}/connect-token: disconnects the portal from Connect for the organization. Connect isn't called;
 * revoking the token there is the owner's step in Connect's admin. */
export async function deleteConnectToken(ctx: Ctx, orgId: string): Promise<Response> {
  const refused = await requireTokenAdmin(ctx, orgId);
  if (refused) return refused;
  const result = await ctx.env.DB.prepare("DELETE FROM connect_tokens WHERE org_id = ?1").bind(orgId).run();
  log(ctx.deps, "connect_token", { user: ctx.session?.userId, org: orgId, result: result.meta.changes > 0 ? "ok" : "noop", ip: ctx.ip });
  return new Response(null, { status: 204 });
}

/** GET /api/organizations/{org}/connect-token: whether the organization has a token stored, for any member; never the token. */
export async function connectTokenState(ctx: Ctx, orgId: string): Promise<Response> {
  const { session } = ctx;
  if (!session) return unauthorized();
  if (!session.organizations.some((o) => o.id === orgId)) return forbidden();
  const row = await ctx.env.DB.prepare("SELECT created_at FROM connect_tokens WHERE org_id = ?1")
    .bind(orgId)
    .first<{ created_at: number }>();
  return json({ connected: row !== null, since: row ? new Date(row.created_at).toISOString() : null });
}
