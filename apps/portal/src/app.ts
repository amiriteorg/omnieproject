import {
  changeMember,
  createInvitation,
  listInvitations,
  listMembers,
  resendInvitation,
  sessionInfo,
  startRecovery,
  switchOrganization,
  withdrawInvitation,
} from "./admin.ts";
import { giveConsent, listAgents, removeAgent, withdrawConsent } from "./agents.ts";
import {
  acceptOptions,
  acceptVerify,
  addPasskeyOptions,
  addPasskeyVerify,
  listPasskeys,
  removePasskey,
  signInOptions,
  signInVerify,
  signOut,
  signOutEverywhere,
} from "./auth.ts";
import { connectForward, connectTokenState, deleteConnectToken, putConnectToken } from "./connect.ts";
import { decideConsent, listConsents } from "./consent.ts";
import { type Ctx, forbidden, notFound, unauthorized } from "./ctx.ts";
import { agentsOn, type Deps, type Env } from "./env.ts";
import { IMMUTABLE_MARK, secure } from "./headers.ts";
import { log, truncateIp } from "./log.ts";
import { mcp } from "./mcp.ts";
import { microsoftAcceptStart, microsoftLinkStart, microsoftReturn, microsoftStart, signInMethods } from "./microsoft.ts";
import { authorizationDecision, authorizationInfo, authorizationServer, protectedResource, register, token } from "./oauth.ts";
import { createOrganization, inviteAdministrator, listOrganizations } from "./operator.ts";
import { isRecordsPath, recordsRoute } from "./records.ts";
import { readSession } from "./session.ts";
import { json } from "./util.ts";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/** Every request that isn't GET, HEAD or OPTIONS is refused unless `Origin` is the portal's own and, where the browser sends it,
 * `Sec-Fetch-Site` is `same-origin`. A missing `Origin` is refused. There is no CORS: nothing here answers a preflight. */
export function sameOriginWrite(request: Request, env: Env): boolean {
  const origin = request.headers.get("origin");
  if (origin === null || origin !== env.PORTAL_ORIGIN) return false;
  const site = request.headers.get("sec-fetch-site");
  return site === null || site === "same-origin";
}

/** The Worker: the answer, with ADR-0009 decision 7's headers on every response. `deps` is the clock, which tests replace. */
export async function handle(request: Request, env: Env, deps: Deps = { now: Date.now }): Promise<Response> {
  const url = new URL(request.url);
  let response: Response;
  try {
    response = await route(request, env, deps, url);
  } catch {
    // The error itself is not logged: it could carry a value from the request.
    log(deps, "error", { result: "failed", ip: truncateIp(request.headers.get("cf-connecting-ip")) });
    response = json({ error: "internal" }, 500);
  }
  return secure(response, url.pathname);
}

/** Module 10a (ADR-0011): the agents' own ways in, which carry no cookie of the portal and are never given one: MCP, its OAuth
 * metadata, registration and the token endpoint. The rule against cross-site writes is for the browser's session, which none of
 * these reads; each has its own proof (a bearer token, a PKCE verifier) and its own limits. */
function agentRoute(request: Request, env: Env, deps: Deps, url: URL, ip: string): Promise<Response> | null {
  const path = url.pathname;
  if (path === "/mcp") return mcp(request, env, deps, ip);
  const get = request.method === "GET" || request.method === "HEAD";
  if (get && (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp")) {
    return Promise.resolve(protectedResource(env));
  }
  if (get && path === "/.well-known/oauth-authorization-server") return Promise.resolve(authorizationServer(env));
  if (request.method === "POST" && (path === "/oauth/register" || path === "/oauth/token")) {
    const ctx: Ctx = { request, env, deps, url, ip, session: null, linkOnly: null, cookies: [] };
    return path === "/oauth/register" ? register(ctx) : token(ctx);
  }
  return null;
}

async function route(request: Request, env: Env, deps: Deps, url: URL): Promise<Response> {
  const ip = truncateIp(request.headers.get("cf-connecting-ip"));
  const agents = agentsOn(env) ? agentRoute(request, env, deps, url, ip) : null;
  if (agents) return agents;
  if (!SAFE.has(request.method) && !sameOriginWrite(request, env)) {
    log(deps, "csrf_refused", { result: "refused", ip });
    return forbidden();
  }
  // No preflight is answered: without CORS headers the browser refuses any cross-origin use.
  if (request.method === "OPTIONS") return new Response(null, { status: 405, headers: { allow: "GET, HEAD, POST, PUT, PATCH, DELETE" } });

  const read = await readSession(request, env, deps);
  const ctx: Ctx = {
    request,
    env,
    deps,
    url,
    ip,
    session: read.session,
    linkOnly: read.linkOnly ?? null,
    cookies: read.setCookie ? [read.setCookie] : [],
  };
  let response: Response;
  try {
    response = await dispatch(ctx);
  } catch {
    // A cookie already chosen (a rotation, a cleared session) is still sent with the error: the old ID may be gone already, and
    // without the new one the person would be signed out. The error itself is not logged: it could carry a value from the request.
    log(deps, "error", { result: "failed", ip });
    response = json({ error: "internal" }, 500);
  }
  if (ctx.cookies.length === 0) return response;
  const headers = new Headers(response.headers);
  for (const cookie of ctx.cookies) headers.append("set-cookie", cookie);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const ORG_PATH =
  /^\/api\/organizations\/([^/]+)\/(invitations|recovery|recovery-consents|members|connect-token)(?:\/([^/]+)(?:\/(suspend|unsuspend|resend))?)?$/;

async function dispatch(ctx: Ctx): Promise<Response> {
  const { request, url } = ctx;
  const path = url.pathname;
  const method = request.method;
  const read = method === "GET" || method === "HEAD";

  // Public: the sign-in page's own files, the invitation page, and the ceremonies that start a session.
  if (read && path.startsWith("/_portal/")) return asset(ctx, path);
  if (read && path === "/invite") return asset(ctx, "/_portal/invite.html");
  if (method === "GET" && path === "/api/auth/microsoft/return") return microsoftReturn(ctx);
  if (method === "GET" && path === "/api/auth/methods") return signInMethods(ctx);
  if (method === "POST") {
    if (path === "/api/auth/microsoft/start") return microsoftStart(ctx);
    if (path === "/api/auth/options") return signInOptions(ctx);
    if (path === "/api/auth/verify") return signInVerify(ctx);
    if (path === "/api/invitations/accept/options") return acceptOptions(ctx);
    if (path === "/api/invitations/accept/verify") return acceptVerify(ctx);
    if (path === "/api/invitations/accept/microsoft/start") return microsoftAcceptStart(ctx);
    if (path === "/api/session/signout") return signOut(ctx);
  }

  // A person who must link with Microsoft first (W4b): who they are, the link and signing out everywhere; nothing else. The page is the
  // sign-in page, which offers the link.
  if (!ctx.session && ctx.linkOnly) {
    if (method === "GET" && path === "/api/session") return sessionInfo(ctx);
    if (method === "POST" && path === "/api/auth/microsoft/link/start") return microsoftLinkStart(ctx);
    if (method === "POST" && path === "/api/session/signout-everywhere") return signOutEverywhere(ctx);
    if (path.startsWith("/api/") || path === "/connect" || path.startsWith("/connect/")) {
      return json({ error: "microsoft_link_required" }, 403);
    }
    return read ? asset(ctx, "/_portal/signin.html") : notFound();
  }

  // The app and the rest of the API are for a signed-in session only.
  if (!ctx.session) {
    if (path.startsWith("/api/") || path === "/connect" || path.startsWith("/connect/")) return unauthorized();
    const wantsPage = read && (path === "/" || path === "/index.html" || request.headers.get("accept")?.includes("text/html"));
    return wantsPage ? asset(ctx, "/_portal/signin.html") : unauthorized();
  }

  // An agent's authorization request (module 10a): the consent page, which reads the request through /api/oauth/authorize. Signed
  // out, the sign-in page above is served at this address and comes back to it.
  if (agentsOn(ctx.env) && read && path === "/oauth/authorize") return asset(ctx, "/_portal/authorize.html");

  // The Connect pass-through (W5): its own allowlist, which answers 404 for anything it doesn't list.
  if (path === "/connect" || path.startsWith("/connect/")) return connectForward(ctx);

  if (path.startsWith("/api/")) {
    if (method === "GET" && path === "/api/session") return sessionInfo(ctx);
    if (method === "GET" && path === "/api/passkeys") return listPasskeys(ctx);
    if (method === "DELETE" && path.startsWith("/api/passkeys/")) return removePasskey(ctx, decode(path.slice("/api/passkeys/".length)));
    if (method === "POST") {
      if (path === "/api/auth/microsoft/link/start") return microsoftLinkStart(ctx);
      if (path === "/api/session/organization") return switchOrganization(ctx);
      if (path === "/api/session/signout-everywhere") return signOutEverywhere(ctx);
      if (path === "/api/passkeys/options") return addPasskeyOptions(ctx);
      if (path === "/api/passkeys/verify") return addPasskeyVerify(ctx);
    }
    if (path === "/api/operator/organizations") {
      if (method === "GET") return listOrganizations(ctx);
      if (method === "POST") return createOrganization(ctx);
    }
    if (isRecordsPath(path)) return recordsRoute(ctx);
    // Module 10a: the consent page's two calls, and Indstillinger › Agenter.
    const agents = agentsOn(ctx.env);
    if (agents && path === "/api/oauth/authorize") {
      if (method === "GET") return authorizationInfo(ctx);
      if (method === "POST") return authorizationDecision(ctx);
    }
    if (agents && path === "/api/agents" && method === "GET") return listAgents(ctx);
    if (agents && path === "/api/agents/consent") {
      if (method === "PUT") return giveConsent(ctx);
      if (method === "DELETE") return withdrawConsent(ctx);
    }
    if (agents && method === "DELETE" && path.startsWith("/api/agents/"))
      return removeAgent(ctx, decode(path.slice("/api/agents/".length)));
    const operatorInvite = /^\/api\/operator\/organizations\/([^/]+)\/invitations$/.exec(path);
    if (operatorInvite && method === "POST") return inviteAdministrator(ctx, decode(operatorInvite[1]));
    const match = ORG_PATH.exec(path);
    if (match) return organizationRoute(ctx, decode(match[1]), match[2], decode(match[3]), match[4]);
    return notFound();
  }
  if (!read) return notFound();
  return asset(ctx, path === "/" ? "/index.html" : path, path.startsWith("/assets/") ? "immutable" : "file");
}

const decode = (part: string | undefined): string => {
  try {
    return decodeURIComponent(part ?? "");
  } catch {
    return "";
  }
};

function organizationRoute(
  ctx: Ctx,
  orgId: string,
  area: string | undefined,
  userId: string,
  action: string | undefined,
): Promise<Response> {
  const method = ctx.request.method;
  if (area === "invitations" && !userId && method === "POST") return createInvitation(ctx, orgId);
  if (area === "invitations" && !userId && method === "GET") return listInvitations(ctx, orgId);
  if (area === "invitations" && userId && !action && method === "DELETE") return withdrawInvitation(ctx, orgId, userId);
  if (area === "invitations" && userId && action === "resend" && method === "POST") return resendInvitation(ctx, orgId, userId);
  if (area === "recovery" && !userId && method === "POST") return startRecovery(ctx, orgId);
  if (area === "members" && !userId && method === "GET") return listMembers(ctx, orgId);
  if (area === "recovery-consents" && !action) {
    if (!userId && method === "GET") return listConsents(ctx, orgId);
    if (userId && method === "POST") return decideConsent(ctx, orgId, userId);
  }
  if (area === "connect-token" && !userId && !action) {
    if (method === "PUT") return putConnectToken(ctx, orgId);
    if (method === "DELETE") return deleteConnectToken(ctx, orgId);
    if (method === "GET") return connectTokenState(ctx, orgId);
  }
  if (area === "members" && userId) {
    if (!action && method === "PATCH") return changeMember(ctx, orgId, userId, "role");
    if (!action && method === "DELETE") return changeMember(ctx, orgId, userId, "remove");
    if (action === "suspend" && method === "POST") return changeMember(ctx, orgId, userId, "suspend");
    if (action === "unsuspend" && method === "POST") return changeMember(ctx, orgId, userId, "unsuspend");
  }
  return Promise.resolve(notFound());
}

/** A file of the built app (or of the sign-in page) from the assets binding. `serve` marks a file of the app, sent to a signed-in session. Paths with `..`, encoded dots or backslashes are refused. */
async function asset(ctx: Ctx, path: string, serve?: "immutable" | "file"): Promise<Response> {
  if (/(^|\/)\.\.?(\/|$)|\\|%2e|%2f|%5c/i.test(path)) return notFound();
  const target = new URL(ctx.url);
  target.pathname = path;
  target.search = "";
  const response = await ctx.env.ASSETS.fetch(new Request(target, { method: ctx.request.method === "HEAD" ? "HEAD" : "GET" }));
  if (response.status !== 200) return notFound();
  // The marker is the Worker's own: whatever the assets service sent with it (a _headers file, say) is removed first, and it is put back only
  // below, for a real file served to a signed-in session (see secure()).
  const headers = new Headers(response.headers);
  headers.delete(IMMUTABLE_MARK);
  if (!serve) return new Response(response.body, { status: 200, headers });
  headers.set(IMMUTABLE_MARK, serve);
  return new Response(response.body, { status: 200, headers });
}
