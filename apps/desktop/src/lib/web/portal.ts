// The portal's own API, from the web build's page (ADR-0009 W5b, slice 3): who is signed in and with what role, the
// organization's Connect token (pasted once, kept encrypted by the portal, never shown again), and connecting e-conomic
// (Connect's page, opened from a connect session). Same origin only, with the session's cookie; the browser adds the
// portal's Origin to every write, which the portal requires. Nothing here is kept: the token goes from the field to the
// portal in one request.

import { isOfficeRole, OFFICE_ROLES, type OfficeRole } from "../held.ts";

/** A signed-in person as the portal says: the active organization and the person's role in it. */
export interface PortalSession {
  /** The signed-in person's ID: how the page knows which member is "you". */
  readonly userId: string;
  /** Their name as the portal has it ("" where it has none): what their own timesheet is kept under (module 7). */
  readonly userName: string;
  readonly orgId: string;
  readonly orgName: string;
  readonly role: string;
  /** What an administrator is as well, if anything. */
  readonly officeRole?: OfficeRole;
  /** Whether the role may paste the token, connect and disconnect (the portal checks it again on every request). */
  readonly admin: boolean;
  /** Every organization the person belongs to, the active one included: more than one, and the page offers to switch. */
  readonly organizations: readonly { readonly id: string; readonly name: string }[];
  /** The platform operator, who sees Kunder (the portal checks it again on every request). */
  readonly operator: boolean;
  /** Whether this portal lets AI agents in at all (module 10a): without it, Indstillinger has no Agenter. */
  readonly agents: boolean;
}

/** Whether this portal keeps projects' documents (ADR-0013), as it said with the session: until then, and without it, no page
 * asks for them. The portal's own, the same for every organization. */
let keepsDocuments = false;
export const documentsOn = (): boolean => keepsDocuments;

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
  if (error === "email_unavailable") return "email-unavailable";
  if (error === "email_failed") return "email-failed";
  if (error === "invalid_invitation" || error === "invalid_recovery") return "invalid-email";
  if (error === "last_administrator") return "last-administrator";
  if (error === "recovery_open") return "recovery-open";
  if (error === "registration_failed" || error === "challenge_invalid") return "passkey-failed";
  if (error === "last_passkey") return "last-passkey";
  if (error === "invalid_organization") return "invalid-organization";
  if (error === "onboarding_unavailable") return "onboarding-unavailable";
  if (error === "connect_failed") return "connect-failed";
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

let unsure: string | null = null;
/** Why the last `portalSession` doesn't say who is signed in though the page is the portal's: signed out since, or not to be
 * reached. Null where it said, or where the page isn't the portal's. What the office shares is then not known, never empty. */
export const sessionProblem = (): string | null => unsure;

/** The signed-in person, or null where the page isn't served by the portal (or no one is signed in). */
export async function portalSession(fetcher: Fetch = fetch): Promise<PortalSession | null> {
  unsure = "shared-not-read";
  try {
    const response = await fetcher("/api/session", base);
    unsure = response.status === 401 ? "signed-out" : response.status >= 500 ? "shared-not-read" : null;
    if (response.status !== 200 || !(response.headers.get("content-type") ?? "").includes("application/json")) return null;
    const body = (await response.json()) as {
      user?: { id?: unknown; displayName?: unknown };
      organization?: { id?: unknown; name?: unknown };
      role?: unknown;
      officeRole?: unknown;
      organizations?: unknown;
      operator?: unknown;
      agents?: unknown;
      documents?: unknown;
    };
    keepsDocuments = body.documents === true;
    const user = body.user?.id;
    const id = body.organization?.id;
    const name = body.organization?.name;
    const role = body.role;
    if (typeof user !== "string" || typeof id !== "string" || !UUID.test(id) || typeof name !== "string" || typeof role !== "string")
      return null;
    const organizations = (Array.isArray(body.organizations) ? (body.organizations as unknown[]) : []).flatMap((o) => {
      const item = (typeof o === "object" && o !== null ? o : {}) as { id?: unknown; name?: unknown };
      return typeof item.id === "string" && UUID.test(item.id) && typeof item.name === "string" ? [{ id: item.id, name: item.name }] : [];
    });
    const userName = body.user?.displayName;
    return {
      userId: user,
      userName: typeof userName === "string" ? userName : "",
      orgId: id,
      orgName: name,
      role,
      ...(role === "organization-admin" && isOfficeRole(body.officeRole) ? { officeRole: body.officeRole } : {}),
      admin: ADMIN_ROLES.has(role),
      organizations: organizations.some((o) => o.id === id) ? organizations : [{ id, name }, ...organizations],
      operator: body.operator === true,
      agents: body.agents === true,
    };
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

// ------------------------------------------------------------------------------------------------ people (W7)

/** The roles of plan section 6.3, in the order the page offers them. */
export const ROLES = [
  "organization-admin",
  "management",
  "finance",
  "project-manager",
  "sales",
  "auditor",
  "integration-admin",
  "fitter",
] as const;
export type PortalRole = (typeof ROLES)[number];
const isRole = (value: unknown): value is PortalRole => typeof value === "string" && (ROLES as readonly string[]).includes(value);

/** A role a member can be given: one of them, or an administrator's with an office role beside it. */
export type HeldRole = PortalRole | `organization-admin+${OfficeRole}`;
export const HELD_ROLES: readonly HeldRole[] = ROLES.flatMap((r): HeldRole[] =>
  r === "organization-admin" ? [r, ...OFFICE_ROLES.map((o) => `${r}+${o}` as const)] : [r],
);

/** A member of the organization, as its administrators see them. */
export interface Member {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: PortalRole;
  /** What an administrator is as well, if anything. */
  readonly officeRole?: OfficeRole;
  readonly suspended: boolean;
}

/** What inviting (or starting a recovery) did: mailed to the address, or, on a local portal without mail, the link to pass on. */
export type Sent = { readonly mailed: true } | { readonly mailed: false; readonly link: string };

/** A member's ID as it may go into a path: the portal's are UUIDs, and it checks them again. */
const MEMBER_ID = /^[A-Za-z0-9-]{1,64}$/;

const orgArea = (orgId: string, area: "invitations" | "recovery" | "members") => {
  if (!UUID.test(orgId)) throw "invalid-request";
  return `/api/organizations/${orgId}/${area}`;
};

const post = (fetcher: Fetch, url: string, body: unknown) =>
  call(fetcher, url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** The page's own origin: a link is shown only if it is to this portal's invitation page. */
const here = (): string => globalThis.location?.origin ?? "";

function sentOf(body: unknown, origin: string): Sent {
  const answer = (typeof body === "object" && body !== null ? body : {}) as { sent?: unknown; link?: unknown };
  if (answer.sent === true) return { mailed: true };
  if (origin !== "" && typeof answer.link === "string" && answer.link.startsWith(`${origin}/invite#`)) {
    return { mailed: false, link: answer.link };
  }
  throw "unexpected";
}

/** The organization's members, for its administrators. Anything that isn't one is left out. */
export async function members(orgId: string, fetcher: Fetch = fetch): Promise<Member[]> {
  const body = (await call(fetcher, orgArea(orgId, "members"))) as { members?: unknown } | null;
  const list = Array.isArray(body?.members) ? (body.members as unknown[]) : [];
  return list.flatMap((m) => {
    const item = (typeof m === "object" && m !== null ? m : {}) as Record<string, unknown>;
    return typeof item.id === "string" &&
      MEMBER_ID.test(item.id) &&
      typeof item.displayName === "string" &&
      typeof item.email === "string" &&
      isRole(item.role)
      ? [
          {
            id: item.id,
            name: item.displayName,
            email: item.email,
            role: item.role,
            ...(item.role === "organization-admin" && isOfficeRole(item.officeRole) ? { officeRole: item.officeRole } : {}),
            suspended: item.suspended === true,
          },
        ]
      : [];
  });
}

/** Invites an address with a role. The portal mails the link; the page never sees it, unless the portal is a local one without mail. */
export async function invite(orgId: string, email: string, role: PortalRole, fetcher: Fetch = fetch, origin = here()): Promise<Sent> {
  return sentOf(await post(fetcher, orgArea(orgId, "invitations"), { email, role }), origin);
}

/** Lets a member make a new passkey: the portal mails them a recovery link, which removes their old passkeys when used. */
export async function recover(orgId: string, email: string, fetcher: Fetch = fetch, origin = here()): Promise<Sent> {
  return sentOf(await post(fetcher, orgArea(orgId, "recovery"), { email }), origin);
}

/** An invitation nobody has used yet: to whom, with what role, and when it was sent and runs out. */
export interface PendingInvitation {
  readonly id: string;
  readonly email: string;
  readonly role: PortalRole;
  readonly invitedAt: string;
  readonly expiresAt: string;
}

/** The open invitations, for the organization's administrators. Anything that isn't one is left out. */
export async function pendingInvitations(orgId: string, fetcher: Fetch = fetch): Promise<PendingInvitation[]> {
  const body = (await call(fetcher, orgArea(orgId, "invitations"))) as { invitations?: unknown } | null;
  const list = Array.isArray(body?.invitations) ? (body.invitations as unknown[]) : [];
  const when = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));
  return list.flatMap((i) => {
    const item = (typeof i === "object" && i !== null ? i : {}) as Record<string, unknown>;
    return typeof item.id === "string" &&
      MEMBER_ID.test(item.id) &&
      typeof item.email === "string" &&
      isRole(item.role) &&
      when(item.invitedAt) &&
      when(item.expiresAt)
      ? [{ id: item.id, email: item.email, role: item.role, invitedAt: item.invitedAt, expiresAt: item.expiresAt }]
      : [];
  });
}

/** A request about one open invitation: the portal's 404 (used, withdrawn, expired or not this organization's) is said as that. */
async function aboutInvitation(fetcher: Fetch, url: string, init: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetcher(url, { ...base, ...init });
  } catch {
    throw "network";
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) return body;
  if (response.status === 404) throw "invitation-gone";
  throw codeOf(response.status, body);
}

/** Withdraws an open invitation: its link stops working. */
export async function withdrawInvitation(orgId: string, id: string, fetcher: Fetch = fetch): Promise<void> {
  if (!MEMBER_ID.test(id)) throw "invalid-request";
  await aboutInvitation(fetcher, `${orgArea(orgId, "invitations")}/${id}`, { method: "DELETE" });
}

/** Sends an open invitation again, with a new link; the old one stops working. */
export async function resendInvitation(orgId: string, id: string, fetcher: Fetch = fetch, origin = here()): Promise<Sent> {
  if (!MEMBER_ID.test(id)) throw "invalid-request";
  const body = await aboutInvitation(fetcher, `${orgArea(orgId, "invitations")}/${id}/resend`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  return sentOf(body, origin);
}

/** Removes a member from the organization. Their sessions in it end at once. */
export async function removeMember(orgId: string, userId: string, fetcher: Fetch = fetch): Promise<void> {
  if (!MEMBER_ID.test(userId)) throw "invalid-request";
  await call(fetcher, `${orgArea(orgId, "members")}/${userId}`, { method: "DELETE" });
}

/** A request about one member: the portal's 404 (no longer a member of the organization) is said as that. */
async function aboutMember(fetcher: Fetch, url: string, init: RequestInit): Promise<void> {
  let response: Response;
  try {
    response = await fetcher(url, { ...base, ...init });
  } catch {
    throw "network";
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) return;
  if (response.status === 404) throw "member-gone";
  throw codeOf(response.status, body);
}

/** Gives a member another role, and an administrator an office role as well (or, without one, none). The portal wants a sign-in in
 * the last five minutes for it, keeps two active administrators where there are two (`last-administrator`), and gives the member's
 * sessions a new ID with the new role. */
export async function changeRole(orgId: string, userId: string, held: HeldRole, fetcher: Fetch = fetch): Promise<void> {
  if (!MEMBER_ID.test(userId) || !HELD_ROLES.includes(held)) throw "invalid-request";
  const [role, officeRole] = held.split("+");
  await aboutMember(fetcher, `${orgArea(orgId, "members")}/${userId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role, officeRole }),
  });
}

/** Suspends a member (their sessions in the organization end at once; nothing is deleted), or lifts it. Suspending keeps two active
 * administrators where there are two, as removing does. */
export async function suspendMember(orgId: string, userId: string, suspend: boolean, fetcher: Fetch = fetch): Promise<void> {
  if (!MEMBER_ID.test(userId)) throw "invalid-request";
  await aboutMember(fetcher, `${orgArea(orgId, "members")}/${userId}/${suspend ? "suspend" : "unsuspend"}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}

/** Signs out, so the portal's sign-in page asks for the passkey again: the way to a recent sign-in. */
export async function signOut(fetcher: Fetch = fetch): Promise<void> {
  await call(fetcher, "/api/session/signout", { method: "POST" });
}

/** Ends every session of the signed-in person, this browser's included (ADR-0009 §3): for a lost or shared device. */
export async function signOutEverywhere(fetcher: Fetch = fetch): Promise<void> {
  await call(fetcher, "/api/session/signout-everywhere", { method: "POST" });
}

/** The browser's passkey ceremony: the portal's registration options in, the authenticator's answer out. */
export type CreatePasskey = (options: unknown) => Promise<unknown>;

// The sign-in page's own library (apps/portal/web/signin.ts), loaded only when a passkey is added: no other build pays for it.
const createPasskey: CreatePasskey = async (options) => {
  const { startRegistration } = await import("@simplewebauthn/browser");
  return startRegistration({ optionsJSON: options as never });
};

/** Signs the page's person in again where they are, with their passkey (lib/sign-in-again.ts), to the organization the page shows. Someone
 * else's passkey is signed out again and refused ("another-person"): what is on the page is not theirs to save. Throws a code. */
export async function signInHere(
  signed: { readonly userId: string; readonly orgId: string },
  use: CreatePasskey,
  fetcher: Fetch = fetch,
): Promise<void> {
  const send = (url: string, body: unknown) =>
    call(fetcher, url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const started = (await send("/api/auth/options", {})) as { options?: unknown } | null;
  if (typeof started?.options !== "object" || started.options === null) throw "unexpected";
  let response: unknown;
  try {
    response = await use(started.options);
  } catch (e) {
    throw ceremonyCode(e);
  }
  try {
    await send("/api/auth/verify", { response });
  } catch (e) {
    // The portal's 401 here is a passkey it doesn't take.
    throw e === "signed-out" ? "passkey-failed" : e;
  }
  const now = await portalSession(fetcher);
  if (now?.userId === signed.userId && now.orgId === signed.orgId) return;
  if (now?.userId === signed.userId && now.organizations.some((o) => o.id === signed.orgId))
    return switchOrganization(signed.orgId, fetcher);
  if (now && now.userId !== signed.userId) {
    await signOut(fetcher);
    throw "another-person";
  }
  throw "forbidden";
}

/** Why the browser made no passkey, in the page's words (the WebAuthn errors, as @simplewebauthn/browser names them). */
function ceremonyCode(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "InvalidStateError") return "passkey-exists"; // this authenticator has one for Omnie already
  if (name === "NotAllowedError" || name === "AbortError") return "passkey-cancelled";
  if (typeof window !== "undefined" && typeof window.PublicKeyCredential === "undefined") return "passkey-unsupported";
  return "passkey-failed";
}

/** One of the signed-in person's passkeys, as the portal lists them: when it was made and last used, and whether it syncs between the
 * person's devices (a password manager's) or lives on one device or security key. */
export interface Passkey {
  readonly id: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
  readonly synced: boolean;
}

/** A credential ID as WebAuthn makes it (base64url, at most 1,023 bytes); the portal refuses anything else too. */
const CREDENTIAL_ID = /^[A-Za-z0-9_-]{1,1364}$/;

/** The signed-in person's own passkeys, oldest first. Anything that isn't one is left out. */
export async function passkeys(fetcher: Fetch = fetch): Promise<Passkey[]> {
  const body = (await call(fetcher, "/api/passkeys")) as { passkeys?: unknown } | null;
  const list = Array.isArray(body?.passkeys) ? (body.passkeys as unknown[]) : [];
  const when = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));
  return list.flatMap((p) => {
    const item = (typeof p === "object" && p !== null ? p : {}) as Record<string, unknown>;
    return typeof item.id === "string" &&
      CREDENTIAL_ID.test(item.id) &&
      when(item.createdAt) &&
      (item.lastUsedAt === null || when(item.lastUsedAt)) &&
      typeof item.synced === "boolean"
      ? [{ id: item.id, createdAt: item.createdAt, lastUsedAt: item.lastUsedAt, synced: item.synced }]
      : [];
  });
}

/** Removes one of the person's passkeys. The portal ends their other sessions with it, never takes the last one ("last-passkey"),
 * and says one that is gone already as 404 ("passkey-gone"). */
export async function removePasskey(id: string, fetcher: Fetch = fetch): Promise<void> {
  if (!CREDENTIAL_ID.test(id)) throw "invalid-request";
  let response: Response;
  try {
    response = await fetcher(`/api/passkeys/${id}`, { ...base, method: "DELETE" });
  } catch {
    throw "network";
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) return;
  if (response.status === 404) throw "passkey-gone";
  throw codeOf(response.status, body);
}

/** Adds a passkey for the signed-in person (ADR-0009 §3: it needs a sign-in in the last five minutes, which the portal checks). The
 * portal's options exclude the person's passkeys, so an authenticator that holds one already refuses ("passkey-exists"). */
export async function addPasskey(fetcher: Fetch = fetch, create: CreatePasskey = createPasskey): Promise<void> {
  const started = await call(fetcher, "/api/passkeys/options", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  const options = typeof started === "object" && started !== null ? (started as { options?: unknown }).options : undefined;
  if (typeof options !== "object" || options === null) throw "unexpected";
  let response: unknown;
  try {
    response = await create(options);
  } catch (e) {
    throw ceremonyCode(e);
  }
  await call(fetcher, "/api/passkeys/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ response }),
  });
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

// ------------------------------------------------------------------------------------------------ organizations

/** Makes another of the person's organizations the active one. The page is loaded again after it: everything on it is that
 * organization's. */
export async function switchOrganization(orgId: string, fetcher: Fetch = fetch): Promise<void> {
  if (!UUID.test(orgId)) throw "invalid-request";
  await post(fetcher, "/api/session/organization", { organizationId: orgId });
}

/** An organization as the operator's Kunder page lists it: counts only, never a member's name or address. */
export interface ClientOrganization {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly members: number;
  readonly admins: number;
  readonly invitations: number;
  /** Whether Omnie Connect's token is stored, so its administrators can connect e-conomic themselves. */
  readonly connect: boolean;
  /** Whether the operator is a member, and can switch to it. */
  readonly member: boolean;
}

const count = (value: unknown): number => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);

/** Every organization, for the operator. Anything that isn't one is left out. */
export async function clientOrganizations(fetcher: Fetch = fetch): Promise<ClientOrganization[]> {
  const body = (await call(fetcher, "/api/operator/organizations")) as { organizations?: unknown } | null;
  const list = Array.isArray(body?.organizations) ? (body.organizations as unknown[]) : [];
  return list.flatMap((o) => {
    const item = (typeof o === "object" && o !== null ? o : {}) as Record<string, unknown>;
    return typeof item.id === "string" && UUID.test(item.id) && typeof item.name === "string" && typeof item.createdAt === "string"
      ? [
          {
            id: item.id,
            name: item.name,
            createdAt: item.createdAt,
            members: count(item.members),
            admins: count(item.admins),
            invitations: count(item.invitations),
            connect: item.connect === true,
            member: item.member === true,
          },
        ]
      : [];
  });
}

/** What onboarding did: the new organization, whether the operator is in it, and the administrator's invitation (mailed, not sent, a
 * link on a local portal without mail, or none asked for). */
export interface Onboarded {
  readonly id: string;
  readonly name: string;
  readonly member: boolean;
  readonly invitation: "sent" | "failed" | "none" | { readonly link: string };
}

/** Onboards a client: the portal makes the organization, has Omnie Connect name it and issue its key (stored by the portal, never
 * shown), adds the operator if asked, and mails the administrator's invitation. */
export async function onboardClient(
  input: { readonly name: string; readonly adminEmail: string; readonly addMe: boolean },
  fetcher: Fetch = fetch,
  origin = here(),
): Promise<Onboarded> {
  const adminEmail = input.adminEmail.trim();
  const body = (await post(fetcher, "/api/operator/organizations", {
    name: input.name,
    ...(adminEmail === "" ? {} : { adminEmail }),
    addMe: input.addMe,
  })) as { organization?: { id?: unknown; name?: unknown }; member?: unknown; invitation?: unknown; link?: unknown } | null;
  const id = body?.organization?.id;
  const name = body?.organization?.name;
  if (typeof id !== "string" || !UUID.test(id) || typeof name !== "string") throw "unexpected";
  const link = body?.link;
  const invitation =
    body?.invitation === "sent" || body?.invitation === "failed"
      ? body.invitation
      : body?.invitation === "link" && typeof link === "string" && origin !== "" && link.startsWith(`${origin}/invite#`)
        ? { link }
        : "none";
  return { id, name, member: body?.member === true, invitation };
}

/** Invites an administrator into an organization, for the operator. */
export async function inviteClientAdministrator(orgId: string, email: string, fetcher: Fetch = fetch, origin = here()): Promise<Sent> {
  if (!UUID.test(orgId)) throw "invalid-request";
  const body = (await post(fetcher, `/api/operator/organizations/${orgId}/invitations`, { email })) as {
    invitation?: unknown;
    link?: unknown;
  } | null;
  if (body?.invitation === "sent") return { mailed: true };
  if (body?.invitation === "link" && typeof body.link === "string" && origin !== "" && body.link.startsWith(`${origin}/invite#`)) {
    return { mailed: false, link: body.link };
  }
  throw "unexpected";
}

/** An agent allowed in the organization (module 10a, ADR-0011): what it calls itself (never verified), whose it is, and when it was
 * allowed and last used. */
export interface PortalAgent {
  readonly id: string;
  readonly name: string;
  readonly person: { readonly id: string; readonly name: string };
  readonly mine: boolean;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}

/** Indstillinger › Agenter: the organization's consent (who gave it and when, or null), whether the person administers it, and the
 * agents they may see (their own; an administrator, every one in the organization). */
export interface PortalAgents {
  readonly consent: { readonly at: string; readonly by: string | null } | null;
  readonly administrator: boolean;
  readonly agents: readonly PortalAgent[];
}

/** The portal's answer read as PortalAgents: anything that isn't one is left out, never guessed at. */
function agentsOf(body: unknown): PortalAgents {
  const o = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const when = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));
  const c = (typeof o.consent === "object" && o.consent !== null ? o.consent : null) as Record<string, unknown> | null;
  const list = Array.isArray(o.agents) ? (o.agents as unknown[]) : [];
  return {
    consent: c && when(c.at) ? { at: c.at, by: typeof c.by === "string" ? c.by : null } : null,
    administrator: o.administrator === true,
    agents: list.flatMap((a) => {
      const i = (typeof a === "object" && a !== null ? a : {}) as Record<string, unknown>;
      const p = (typeof i.person === "object" && i.person !== null ? i.person : {}) as Record<string, unknown>;
      return typeof i.id === "string" &&
        UUID.test(i.id) &&
        typeof i.name === "string" &&
        typeof p.id === "string" &&
        typeof p.name === "string" &&
        when(i.createdAt) &&
        (i.lastUsedAt === null || when(i.lastUsedAt))
        ? [
            {
              id: i.id,
              name: i.name,
              person: { id: p.id, name: p.name },
              mine: i.mine === true,
              createdAt: i.createdAt,
              lastUsedAt: i.lastUsedAt as string | null,
            },
          ]
        : [];
    }),
  };
}

export async function portalAgents(fetcher: Fetch = fetch): Promise<PortalAgents> {
  return agentsOf(await call(fetcher, "/api/agents"));
}

/** An administrator turns agents on or off for the organization (on needs a sign-in in the last five minutes; off ends every agent
 * in it). The list as it is after. */
export async function setAgentConsent(on: boolean, fetcher: Fetch = fetch): Promise<PortalAgents> {
  return agentsOf(await call(fetcher, "/api/agents/consent", { method: on ? "PUT" : "DELETE" }));
}

/** Ends an agent's access: the person's own, or any in the organization for an administrator. One gone already is "agent-gone". */
export async function removeAgent(id: string, fetcher: Fetch = fetch): Promise<PortalAgents> {
  if (!UUID.test(id)) throw "invalid-request";
  let response: Response;
  try {
    response = await fetcher(`/api/agents/${id}`, { ...base, method: "DELETE" });
  } catch {
    throw "network";
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) return agentsOf(body);
  if (response.status === 404) throw "agent-gone";
  throw codeOf(response.status, body);
}
