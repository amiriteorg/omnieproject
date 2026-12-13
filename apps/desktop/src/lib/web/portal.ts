// The portal's own API, from the web build's page (ADR-0009 W5b, slice 3): who is signed in and with what role, the
// organization's Connect token (pasted once, kept encrypted by the portal, never shown again), and connecting e-conomic
// (Connect's page, opened from a connect session). Same origin only, with the session's cookie; the browser adds the
// portal's Origin to every write, which the portal requires. Nothing here is kept: the token goes from the field to the
// portal in one request.

/** A signed-in person as the portal says: the active organization and the person's role in it. */
export interface PortalSession {
  readonly orgId: string;
  readonly orgName: string;
  readonly role: string;
  /** Whether the role may paste the token, connect and disconnect (the portal checks it again on every request). */
  readonly admin: boolean;
}

/** The token's state for the organization: whether one is stored, and since when. */
export interface TokenState {
  readonly connected: boolean;
  readonly since: string | null;
}

/** A connect session as the desktop's `Connecting` says it. */
export interface Connecting {
  readonly status: "pending" | "connected" | "expired" | "failed";
  readonly connectionId: string | null;
  readonly expiresAt: string;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ADMIN_ROLES: ReadonlySet<string> = new Set(["integration-admin", "organization-admin"]);
/** Connect's `omnie-pt-` token: the portal refuses anything else, and so does the page before it sends it. */
export const TOKEN = /^omnie-pt-[A-Za-z0-9_-]{43}$/;
const SESSION_ID = /^[A-Za-z0-9_-]{1,64}$/;

const base: RequestInit = { credentials: "same-origin", cache: "no-store", redirect: "error" };

/** A refusal in the page's words: the portal's error, else the status. */
function codeOf(status: number, body: unknown): string {
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  if (status === 401) return "signed-out";
  if (error === "reauthentication_required") return "reauthentication-required";
  if (error === "invalid_token") return "invalid-token";
  if (error === "not_configured") return "portal-not-configured";
  if (error === "not_connected") return "not-connected";
  if (error === "connect_unavailable") return "connect-unavailable";
  if (status === 403) return "forbidden";
  if (status === 429) return "rate-limited";
  if (status === 503) return "source-unavailable";
  return "unexpected";
}

/** A request to the portal: its answer's body, and the organization a pass-through answer says it is for. */
async function request(
  fetcher: Fetch,
  url: string,
  init: RequestInit = {},
): Promise<{ readonly body: unknown; readonly org: string | null }> {
  let response: Response;
  try {
    response = await fetcher(url, { ...base, ...init });
  } catch {
    throw "network";
  }
  const text = await response.text().catch(() => "");
  let body: unknown = null;
  try {
    body = text === "" ? null : JSON.parse(text);
  } catch {
    body = null;
  }
  if (response.status >= 200 && response.status < 300) return { body, org: response.headers.get("omnie-organization") };
  throw codeOf(response.status, body);
}

const call = async (fetcher: Fetch, url: string, init: RequestInit = {}): Promise<unknown> => (await request(fetcher, url, init)).body;

/** A connect-session answer must be for the organization the page shows: the portal answers for the session's active one,
 * which another tab may have switched. */
function forOrganization(answer: { readonly org: string | null }, orgId: string): void {
  if (answer.org !== orgId) throw "organization-changed";
}

/** The signed-in person, or null where the page isn't served by the portal (or no one is signed in). */
export async function portalSession(fetcher: Fetch = fetch): Promise<PortalSession | null> {
  try {
    const response = await fetcher("/api/session", base);
    if (response.status !== 200 || !(response.headers.get("content-type") ?? "").includes("application/json")) return null;
    const body = (await response.json()) as { organization?: { id?: unknown; name?: unknown }; role?: unknown };
    const id = body.organization?.id;
    const name = body.organization?.name;
    const role = body.role;
    if (typeof id !== "string" || !UUID.test(id) || typeof name !== "string" || typeof role !== "string") return null;
    return { orgId: id, orgName: name, role, admin: ADMIN_ROLES.has(role) };
  } catch {
    return null;
  }
}

const tokenUrl = (orgId: string) => {
  if (!UUID.test(orgId)) throw "invalid-request";
  return `/api/organizations/${orgId}/connect-token`;
};

export async function tokenState(orgId: string, fetcher: Fetch = fetch): Promise<TokenState> {
  const body = (await call(fetcher, tokenUrl(orgId))) as { connected?: unknown; since?: unknown } | null;
  return { connected: body?.connected === true, since: typeof body?.since === "string" ? body.since : null };
}

/** Stores the organization's token, replacing any; refused before it is sent if it isn't one. */
export async function saveToken(orgId: string, token: string, fetcher: Fetch = fetch): Promise<void> {
  const trimmed = token.trim();
  if (!TOKEN.test(trimmed)) throw "invalid-token";
  await call(fetcher, tokenUrl(orgId), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: trimmed }),
  });
}

export async function removeToken(orgId: string, fetcher: Fetch = fetch): Promise<void> {
  await call(fetcher, tokenUrl(orgId), { method: "DELETE" });
}

/** Starts connecting e-conomic: the connect session's ID and the link to Connect's page, which the person opens. The
 * portal has checked the link is on Connect's own https origin; it is checked here to be https again, and never kept. */
export async function startConnecting(orgId: string, fetcher: Fetch = fetch): Promise<{ readonly id: string; readonly url: string }> {
  const answer = await request(fetcher, "/connect/v1/connect-sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  forOrganization(answer, orgId);
  const body = answer.body as { id?: unknown; url?: unknown } | null;
  const id = body?.id;
  const url = body?.url;
  if (typeof id !== "string" || !SESSION_ID.test(id) || typeof url !== "string" || !url.startsWith("https://")) throw "unexpected";
  return { id, url };
}

export async function connectingStatus(id: string, orgId: string, fetcher: Fetch = fetch): Promise<Connecting> {
  if (!SESSION_ID.test(id)) throw "invalid-request";
  const answer = await request(fetcher, `/connect/v1/connect-sessions/${id}`);
  forOrganization(answer, orgId);
  const body = answer.body as Partial<Connecting> | null;
  const status = body?.status;
  if (status !== "pending" && status !== "connected" && status !== "expired" && status !== "failed") throw "unexpected";
  return {
    status,
    connectionId: typeof body?.connectionId === "string" ? body.connectionId : null,
    expiresAt: typeof body?.expiresAt === "string" ? body.expiresAt : "",
  };
}

/** A recovery waiting for this organization's consent (W3c): whose, started and expiring when. Never which organization
 * started it: the portal doesn't say. */
export interface WaitingRecovery {
  readonly id: string;
  readonly person: string;
  readonly startedAt: string;
  readonly expiresAt: string;
}

const recoveryConsents = (orgId: string) => {
  if (!UUID.test(orgId)) throw "invalid-request";
  return `/api/organizations/${orgId}/recovery-consents`;
};

/** The recoveries waiting for this organization's consent, for its administrators. Anything that isn't one is left out. */
export async function waitingRecoveries(orgId: string, fetcher: Fetch = fetch): Promise<WaitingRecovery[]> {
  const body = (await call(fetcher, recoveryConsents(orgId))) as { recoveries?: unknown } | null;
  const list = Array.isArray(body?.recoveries) ? (body.recoveries as unknown[]) : [];
  return list.flatMap((r) => {
    const item = (typeof r === "object" && r !== null ? r : {}) as {
      id?: unknown;
      person?: { displayName?: unknown };
      startedAt?: unknown;
      expiresAt?: unknown;
    };
    const name = item.person?.displayName;
    const when = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));
    return typeof item.id === "string" && UUID.test(item.id) && typeof name === "string" && when(item.startedAt) && when(item.expiresAt)
      ? [{ id: item.id, person: name, startedAt: item.startedAt, expiresAt: item.expiresAt }]
      : [];
  });
}

/** Consents to, or refuses, a recovery waiting for this organization. A refusal voids it. */
export async function decideRecovery(orgId: string, id: string, decision: "consent" | "refuse", fetcher: Fetch = fetch): Promise<void> {
  if (!UUID.test(id)) throw "invalid-request";
  let response: Response;
  try {
    response = await fetcher(`${recoveryConsents(orgId)}/${id}`, {
      ...base,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    });
  } catch {
    throw "network";
  }
  if (response.ok) return;
  // The portal's one answer for a recovery that may not be decided (W3c, 404 for every case): here, that it no longer waits.
  if (response.status === 404) throw "recovery-closed";
  const body: unknown = await response.json().catch(() => null);
  throw codeOf(response.status, body);
}

/** Signs out, so the portal's sign-in page asks for the passkey again: the way to a recent sign-in. */
export async function signOut(fetcher: Fetch = fetch): Promise<void> {
  await call(fetcher, "/api/session/signout", { method: "POST" });
}

/** Codes worth asking again for: the way to the portal, or the portal or Connect busy for a moment (as the desktop's
 * connect card retries, views/connect.tsx). */
const TRANSIENT: ReadonlySet<string> = new Set(["network", "rate-limited", "unexpected", "source-unavailable"]);

export interface FollowerDeps {
  readonly status: (id: string) => Promise<Connecting>;
  /** Runs `work` after `ms`; answers how to cancel it. */
  readonly schedule: (work: () => void, ms: number) => () => void;
  /** A pending answer, then the last one: connected, failed, or expired (also when asked for longer than a link lives). */
  readonly onStatus: (status: Connecting) => void;
  /** Why it stopped, where it wasn't decided: a code that asking again won't change. */
  readonly onError: (code: string) => void;
}

/**
 * Follows a connect session until the portal decides it: every `waitMs` while pending, a transient failure asked again
 * after a longer wait (up to `maxWaitMs`), at most `maxAsks` times in all, which is longer than a link lives; never by this
 * page's clock, which may be ahead of the portal's. Only the newest `start` counts: an answer for an older round, or after
 * `stop`, is dropped.
 */
export function follower(deps: FollowerDeps, { waitMs = 3000, maxAsks = 400, maxWaitMs = 30_000 } = {}) {
  let round = 0;
  let cancel: (() => void) | null = null;
  const stop = () => {
    round += 1;
    cancel?.();
    cancel = null;
  };
  const start = (id: string) => {
    stop();
    const mine = round;
    let left = maxAsks;
    let failures = 0;
    const ask = (delay: number) => {
      cancel = deps.schedule(() => {
        left -= 1;
        deps.status(id).then(
          (s) => {
            if (mine !== round) return;
            failures = 0;
            if (s.status === "pending" && left > 0) {
              deps.onStatus(s);
              ask(waitMs);
            } else {
              cancel = null;
              deps.onStatus(s.status === "pending" ? { ...s, status: "expired" } : s);
            }
          },
          (e: unknown) => {
            if (mine !== round) return;
            const code = typeof e === "string" ? e : "unexpected";
            if (TRANSIENT.has(code) && left > 0) {
              failures += 1;
              ask(Math.min(waitMs * 2 ** failures, maxWaitMs));
            } else {
              cancel = null;
              deps.onError(code);
            }
          },
        );
      }, delay);
    };
    ask(waitMs);
  };
  return { start, stop };
}
