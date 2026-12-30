import { describe, expect, it } from "vitest";
import {
  addPasskey,
  type Connecting,
  changeRole,
  clientOrganizations,
  connectingStatus,
  decideRecovery,
  documentsOn,
  follower,
  invite,
  inviteClientAdministrator,
  members,
  onboardClient,
  passkeys,
  pendingInvitations,
  portalAgents,
  portalSession,
  recover,
  removeAgent,
  removeMember,
  removePasskey,
  removeToken,
  resendInvitation,
  saveToken,
  setAgentConsent,
  signInHere,
  signOut,
  signOutEverywhere,
  startConnecting,
  suspendMember,
  switchOrganization,
  tokenState,
  waitingRecoveries,
  withdrawInvitation,
} from "./portal.ts";

// The web build's page against the portal's own API (W5b, slice 3), with a fake portal: what it asks and how, and each
// answer in the page's words. Invented tokens and IDs only.

const ORG = "11111111-1111-4111-8111-111111111111";
const TOKEN = `omnie-pt-${"a".repeat(43)}`;
const OTHER = "22222222-2222-4222-8222-222222222222";
const json = (body: unknown, status = 200, org: string | null = ORG) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...(org ? { "omnie-organization": org } : {}) },
  });

function portal(answer: (url: string, init: RequestInit) => Response) {
  const asked: { url: string; init: RequestInit }[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    asked.push({ url, init });
    return answer(url, init);
  };
  return { asked, fetch };
}

describe("portalSession", () => {
  it("is the person's organization and role, and whether the role may connect", async () => {
    for (const [role, admin] of [
      ["organization-admin", true],
      ["integration-admin", true],
      ["finance", false],
      ["project-manager", false],
      // Module 7: a fitter reaches their own hours, never Connect.
      ["fitter", false],
    ] as const) {
      const p = portal(() => json({ user: { id: "u1", displayName: "Ida Testesen" }, organization: { id: ORG, name: "Alfa" }, role }));
      expect(await portalSession(p.fetch)).toEqual({
        userId: "u1",
        userName: "Ida Testesen",
        orgId: ORG,
        orgName: "Alfa",
        role,
        admin,
        organizations: [{ id: ORG, name: "Alfa" }],
        operator: false,
        agents: false,
      });
    }
  });

  it("remembers whether the portal keeps documents, and takes only a plain yes for one", async () => {
    const who = { user: { id: "u1", displayName: "Ida" }, organization: { id: ORG, name: "Alfa" }, role: "finance" };
    for (const [documents, on] of [
      [undefined, false],
      ["on", false],
      [true, true],
      [false, false],
    ] as const) {
      await portalSession(portal(() => json({ ...who, documents })).fetch);
      expect(documentsOn()).toBe(on);
    }
  });

  it("is null without the portal, without a session, or for an answer that isn't the portal's", async () => {
    for (const answer of [
      () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } }),
      () => json({ error: "unauthorized" }, 401),
      () => json({ user: { id: "u1" }, organization: { id: "x", name: "Alfa" }, role: "finance" }),
      () => json({ organization: { id: ORG, name: "Alfa" }, role: "finance" }),
    ]) {
      expect(await portalSession(portal(answer).fetch)).toBeNull();
    }
  });
});

describe("the token", () => {
  it("is read, saved and removed at the organization's own address, same origin, never cached", async () => {
    const p = portal((_url, init) =>
      init.method === "GET" || init.method === undefined
        ? json({ connected: true, since: "2026-12-12T10:00:00.000Z" })
        : json(undefined, 204),
    );
    expect(await tokenState(ORG, p.fetch)).toEqual({ connected: true, since: "2026-12-12T10:00:00.000Z" });
    await saveToken(ORG, `  ${TOKEN}  `, p.fetch);
    await removeToken(ORG, p.fetch);
    expect(p.asked.map((a) => `${a.init.method ?? "GET"} ${a.url}`)).toEqual([
      `GET /api/organizations/${ORG}/connect-token`,
      `PUT /api/organizations/${ORG}/connect-token`,
      `DELETE /api/organizations/${ORG}/connect-token`,
    ]);
    expect(JSON.parse(String(p.asked[1]?.init.body))).toEqual({ token: TOKEN });
    for (const a of p.asked) expect(a.init).toMatchObject({ credentials: "same-origin", cache: "no-store", redirect: "error" });
  });

  it("refuses what isn't a token before anything is sent", async () => {
    const p = portal(() => json(undefined, 204));
    for (const bad of ["", "omnie-pt-short", `omnie-pt-${"a".repeat(42)}!`, `${TOKEN}x`]) {
      await expect(saveToken(ORG, bad, p.fetch)).rejects.toBe("invalid-token");
    }
    await expect(tokenState("../x", p.fetch)).rejects.toBe("invalid-request");
    expect(p.asked).toHaveLength(0);
  });

  it("says each refusal in the page's words", async () => {
    for (const [status, body, code] of [
      [403, { error: "reauthentication_required" }, "reauthentication-required"],
      [403, { error: "forbidden" }, "forbidden"],
      [400, { error: "invalid_token" }, "invalid-token"],
      [503, { error: "not_configured" }, "portal-not-configured"],
      [401, { error: "unauthorized" }, "signed-out"],
      [500, { error: "internal" }, "unexpected"],
    ] as const) {
      await expect(saveToken(ORG, TOKEN, portal(() => json(body, status)).fetch)).rejects.toBe(code);
    }
    const offline = async () => {
      throw new TypeError("offline");
    };
    await expect(removeToken(ORG, offline)).rejects.toBe("network");
  });
});

describe("connecting e-conomic", () => {
  it("starts a connect session and follows it", async () => {
    const p = portal((url) =>
      url.endsWith("/connect-sessions")
        ? json({ id: "sess-1", url: "https://connect.test/connect/abc", expiresAt: "2026-12-12T10:15:00Z" })
        : json({ status: "connected", connectionId: "e-conomic-1", expiresAt: "2026-12-12T10:15:00Z" }),
    );
    expect(await startConnecting(ORG, p.fetch)).toEqual({ id: "sess-1", url: "https://connect.test/connect/abc" });
    expect(await connectingStatus("sess-1", ORG, p.fetch)).toEqual({
      status: "connected",
      connectionId: "e-conomic-1",
      expiresAt: "2026-12-12T10:15:00Z",
    });
    expect(p.asked.map((a) => `${a.init.method ?? "GET"} ${a.url}`)).toEqual([
      "POST /connect/v1/connect-sessions",
      "GET /connect/v1/connect-sessions/sess-1",
    ]);
  });

  it("never offers a link that isn't https, and refuses a session ID that isn't one", async () => {
    const p = portal(() => json({ id: "sess-1", url: "javascript:alert(1)", expiresAt: "x" }));
    await expect(startConnecting(ORG, p.fetch)).rejects.toBe("unexpected");
    await expect(connectingStatus("../x", ORG, p.fetch)).rejects.toBe("invalid-request");
  });

  it("says a missing token and a refused one in words", async () => {
    await expect(startConnecting(ORG, portal(() => json({ error: "not_connected" }, 409)).fetch)).rejects.toBe("not-connected");
    await expect(startConnecting(ORG, portal(() => json({ error: "connect_unavailable" }, 502)).fetch)).rejects.toBe("connect-unavailable");
  });

  it("never takes a connect-session answer for another organization than the page's", async () => {
    const other = portal(() => json({ id: "sess-1", url: "https://connect.test/connect/abc", expiresAt: "x" }, 200, OTHER));
    await expect(startConnecting(ORG, other.fetch)).rejects.toBe("organization-changed");
    const none = portal(() => json({ status: "connected", connectionId: null, expiresAt: "x" }, 200, null));
    await expect(connectingStatus("sess-1", ORG, none.fetch)).rejects.toBe("organization-changed");
  });
});

describe("signOut", () => {
  it("asks the portal to end the session", async () => {
    const p = portal(() => json({ ok: true }));
    await signOut(p.fetch);
    expect(p.asked[0]).toMatchObject({ url: "/api/session/signout", init: { method: "POST" } });
  });
});

describe("follower", () => {
  /** A scheduler run by hand: each step runs what is due, then lets the answer it started arrive. */
  function harness(answers: (Connecting | string)[]) {
    const queue: { work: () => void; ms: number }[] = [];
    const seen: { kind: "status" | "error"; value: string }[] = [];
    const asked: string[] = [];
    let i = 0;
    const f = follower(
      {
        status: (id) => {
          asked.push(id);
          const answer = answers[Math.min(i, answers.length - 1)];
          i += 1;
          return typeof answer === "string" ? Promise.reject(answer) : Promise.resolve(answer as Connecting);
        },
        schedule: (work, ms) => {
          const item = { work, ms };
          queue.push(item);
          return () => {
            const at = queue.indexOf(item);
            if (at >= 0) queue.splice(at, 1);
          };
        },
        onStatus: (s) => seen.push({ kind: "status", value: s.status }),
        onError: (code) => seen.push({ kind: "error", value: code }),
      },
      { waitMs: 10, maxAsks: 5, maxWaitMs: 40 },
    );
    const step = async () => {
      const next = queue.shift();
      next?.work();
      await new Promise((r) => setTimeout(r, 0));
      return next?.ms;
    };
    return { f, seen, asked, queue, step };
  }
  const pending: Connecting = { status: "pending", connectionId: null, expiresAt: "2000-01-01T00:00:00Z" };
  const connected: Connecting = { status: "connected", connectionId: "c", expiresAt: "2000-01-01T00:00:00Z" };

  it("follows a pending link until the portal decides, whatever the expiry says to this page's clock", async () => {
    const h = harness([pending, pending, connected]);
    h.f.start("s1");
    for (let n = 0; n < 3; n++) await h.step();
    expect(h.seen).toEqual([
      { kind: "status", value: "pending" },
      { kind: "status", value: "pending" },
      { kind: "status", value: "connected" },
    ]);
    expect(h.queue).toHaveLength(0);
  });

  it("asks again after a transient failure, waiting longer each time; stops at one that won't change", async () => {
    const h = harness(["network", "rate-limited", connected]);
    h.f.start("s1");
    expect(await h.step()).toBe(10);
    expect(await h.step()).toBe(20);
    expect(await h.step()).toBe(40);
    expect(h.seen).toEqual([{ kind: "status", value: "connected" }]);
    const refused = harness(["reauthentication-required"]);
    refused.f.start("s1");
    await refused.step();
    expect(refused.seen).toEqual([{ kind: "error", value: "reauthentication-required" }]);
    expect(refused.queue).toHaveLength(0);
  });

  it("says a link asked about longer than it lives has expired, never leaves it without a word", async () => {
    const h = harness([pending]);
    h.f.start("s1");
    for (let n = 0; n < 5; n++) await h.step();
    expect(h.seen.at(-1)).toEqual({ kind: "status", value: "expired" });
    expect(h.queue).toHaveLength(0);
  });

  it("drops an older round's answer after a new start, and everything after a stop", async () => {
    const h = harness([pending, pending]);
    h.f.start("old");
    const first = h.queue.shift();
    h.f.start("new");
    first?.work();
    await new Promise((r) => setTimeout(r, 0));
    expect(h.seen).toEqual([]);
    expect(h.queue).toHaveLength(1);
    h.f.stop();
    expect(h.queue).toHaveLength(0);
  });
});

describe("recoveries waiting for consent (W3c)", () => {
  const ID = "33333333-3333-4333-8333-333333333333";
  it("lists what the portal answers, leaving out anything that isn't a recovery", async () => {
    const p = portal(() =>
      json({
        recoveries: [
          { id: ID, person: { id: "u", displayName: "Pia" }, startedAt: "2026-12-13T10:00:00.000Z", expiresAt: "2026-12-16T10:00:00.000Z" },
          { id: "../x", person: { displayName: "X" }, startedAt: "a", expiresAt: "b" },
          { id: ID, person: {}, startedAt: "a", expiresAt: "b" },
          { id: ID, person: { displayName: "Bad date" }, startedAt: "not a date", expiresAt: "2026-12-16T10:00:00.000Z" },
        ],
      }),
    );
    expect(await waitingRecoveries(ORG, p.fetch)).toEqual([
      { id: ID, person: "Pia", startedAt: "2026-12-13T10:00:00.000Z", expiresAt: "2026-12-16T10:00:00.000Z" },
    ]);
    expect(p.asked[0]?.url).toBe(`/api/organizations/${ORG}/recovery-consents`);
  });

  it("sends a decision to that recovery, and says a closed one in words", async () => {
    const p = portal(() => json({ ok: true, decision: "consent" }));
    await decideRecovery(ORG, ID, "consent", p.fetch);
    expect(p.asked[0]).toMatchObject({ url: `/api/organizations/${ORG}/recovery-consents/${ID}`, init: { method: "POST" } });
    expect(JSON.parse(String(p.asked[0]?.init.body))).toEqual({ decision: "consent" });
    await expect(decideRecovery(ORG, ID, "refuse", portal(() => json({ error: "not_found" }, 404)).fetch)).rejects.toBe("recovery-closed");
    // Only this route's 404 means a closed recovery: a server error stays one.
    await expect(decideRecovery(ORG, ID, "refuse", portal(() => json({ error: "internal" }, 500)).fetch)).rejects.toBe("unexpected");
    await expect(decideRecovery(ORG, ID, "refuse", portal(() => json({ error: "reauthentication_required" }, 403)).fetch)).rejects.toBe(
      "reauthentication-required",
    );
    await expect(decideRecovery(ORG, "../x", "consent", p.fetch)).rejects.toBe("invalid-request");
  });
});

describe("people (W7)", () => {
  const ORIGIN = "https://portal.test";
  const USER = "33333333-3333-4333-8333-333333333333";

  it("lists the members the portal gives, and leaves out anything that isn't one", async () => {
    const p = portal(() =>
      json({
        members: [
          { id: USER, displayName: "Pia Invented", email: "pia@example.test", role: "finance", suspended: false },
          { id: OTHER, displayName: "Bo Invented", email: "bo@example.test", role: "organization-admin", suspended: true },
          { id: "../x", displayName: "X", email: "x@example.test", role: "finance", suspended: false },
          { id: USER, displayName: "Y", email: "y@example.test", role: "owner", suspended: false },
          null,
        ],
      }),
    );
    expect(await members(ORG, p.fetch)).toEqual([
      { id: USER, name: "Pia Invented", email: "pia@example.test", role: "finance", suspended: false },
      { id: OTHER, name: "Bo Invented", email: "bo@example.test", role: "organization-admin", suspended: true },
    ]);
    expect(p.asked[0]?.url).toBe(`/api/organizations/${ORG}/members`);
  });

  it("invites with one POST of the address and role, and says the portal mailed it", async () => {
    const p = portal(() => json({ sent: true, email: "pia@example.test", role: "finance", expiresAt: 1 }, 201));
    expect(await invite(ORG, "pia@example.test", "finance", p.fetch, ORIGIN)).toEqual({ mailed: true });
    expect(p.asked).toHaveLength(1);
    expect(p.asked[0]?.url).toBe(`/api/organizations/${ORG}/invitations`);
    expect(p.asked[0]?.init.method).toBe("POST");
    expect(JSON.parse(String(p.asked[0]?.init.body))).toEqual({ email: "pia@example.test", role: "finance" });
  });

  it("shows a link only from a local portal without mail, and only one to this portal's invitation page", async () => {
    const link = `${ORIGIN}/invite#${"t".repeat(43)}`;
    const local = portal(() => json({ link, email: "pia@example.test" }, 201));
    expect(await invite(ORG, "pia@example.test", "finance", local.fetch, ORIGIN)).toEqual({ mailed: false, link });
    for (const other of ["https://evil.test/invite#x", `${ORIGIN}/elsewhere#x`, 42]) {
      const p = portal(() => json({ link: other }, 201));
      await expect(invite(ORG, "pia@example.test", "finance", p.fetch, ORIGIN)).rejects.toBe("unexpected");
    }
  });

  it("says each refusal in the page's words", async () => {
    for (const [status, error, code] of [
      [503, "email_unavailable", "email-unavailable"],
      [502, "email_failed", "email-failed"],
      [400, "invalid_invitation", "invalid-email"],
      [403, "reauthentication_required", "reauthentication-required"],
      [403, "forbidden", "forbidden"],
      [429, "too_many_attempts", "rate-limited"],
    ] as const) {
      const p = portal(() => json({ error }, status));
      await expect(invite(ORG, "pia@example.test", "finance", p.fetch, ORIGIN)).rejects.toBe(code);
    }
    await expect(recover(ORG, "pia@example.test", portal(() => json({ error: "recovery_open" }, 409)).fetch, ORIGIN)).rejects.toBe(
      "recovery-open",
    );
    await expect(removeMember(ORG, USER, portal(() => json({ error: "last_administrator" }, 409)).fetch)).rejects.toBe(
      "last-administrator",
    );
  });

  it("starts a recovery by the member's address, and removes a member by ID", async () => {
    const r = portal(() => json({ sent: true, email: "pia@example.test", expiresAt: 1 }, 201));
    expect(await recover(ORG, "pia@example.test", r.fetch, ORIGIN)).toEqual({ mailed: true });
    expect(r.asked[0]?.url).toBe(`/api/organizations/${ORG}/recovery`);
    expect(JSON.parse(String(r.asked[0]?.init.body))).toEqual({ email: "pia@example.test" });
    const d = portal(() => json({ ok: true }));
    await removeMember(ORG, USER, d.fetch);
    expect(d.asked[0]?.url).toBe(`/api/organizations/${ORG}/members/${USER}`);
    expect(d.asked[0]?.init.method).toBe("DELETE");
  });

  it("asks nothing for an organization or member that isn't an ID", async () => {
    const p = portal(() => json({}));
    await expect(members("../x", p.fetch)).rejects.toBe("invalid-request");
    await expect(invite("x", "pia@example.test", "finance", p.fetch, ORIGIN)).rejects.toBe("invalid-request");
    await expect(removeMember(ORG, "../../x", p.fetch)).rejects.toBe("invalid-request");
    expect(p.asked).toHaveLength(0);
  });
});

describe("open invitations (W7)", () => {
  const ORIGIN = "https://portal.test";
  const ID = "66666666-6666-4666-8666-666666666666";
  const open = {
    id: ID,
    email: "pia@example.test",
    role: "finance",
    invitedAt: "2026-12-18T10:00:00.000Z",
    expiresAt: "2026-12-21T10:00:00.000Z",
  };

  it("lists those the portal gives, and leaves out anything that isn't one", async () => {
    const p = portal(() =>
      json({ invitations: [open, { ...open, id: "../x" }, { ...open, role: "owner" }, { ...open, expiresAt: "soon" }, null] }),
    );
    expect(await pendingInvitations(ORG, p.fetch)).toEqual([open]);
    expect(p.asked[0]?.url).toBe(`/api/organizations/${ORG}/invitations`);
  });

  it("withdraws one by DELETE, and says one that has gone as that", async () => {
    const d = portal(() => json({ ok: true }));
    await withdrawInvitation(ORG, ID, d.fetch);
    expect(d.asked[0]?.url).toBe(`/api/organizations/${ORG}/invitations/${ID}`);
    expect(d.asked[0]?.init.method).toBe("DELETE");
    await expect(withdrawInvitation(ORG, ID, portal(() => json({ error: "not_found" }, 404)).fetch)).rejects.toBe("invitation-gone");
    await expect(withdrawInvitation(ORG, "../x", d.fetch)).rejects.toBe("invalid-request");
  });

  it("sends one again by POST, says it was mailed, and says the portal's refusals in words", async () => {
    const r = portal(() => json({ sent: true, email: "pia@example.test", role: "finance", expiresAt: 1 }, 201));
    expect(await resendInvitation(ORG, ID, r.fetch, ORIGIN)).toEqual({ mailed: true });
    expect(r.asked[0]?.url).toBe(`/api/organizations/${ORG}/invitations/${ID}/resend`);
    expect(r.asked[0]?.init.method).toBe("POST");
    for (const [status, error, code] of [
      [404, "not_found", "invitation-gone"],
      [403, "reauthentication_required", "reauthentication-required"],
      [502, "email_failed", "email-failed"],
    ] as const) {
      await expect(resendInvitation(ORG, ID, portal(() => json({ error }, status)).fetch, ORIGIN)).rejects.toBe(code);
    }
  });
});

describe("the person's own account", () => {
  const OPTIONS = { challenge: "c2FtcGxl", rp: { id: "portal.example.test", name: "Omnie" } };
  const named = (name: string) => Object.assign(new Error(name), { name });

  it("signs out everywhere by POST, and says a portal out of reach as that", async () => {
    const p = portal(() => json({ ok: true }));
    await signOutEverywhere(p.fetch);
    expect(p.asked.map((a) => [a.url, a.init.method])).toEqual([["/api/session/signout-everywhere", "POST"]]);
    expect(p.asked[0]?.init).toMatchObject({ credentials: "same-origin", cache: "no-store", redirect: "error" });
    await expect(signOutEverywhere(portal(() => json({ error: "unauthorized" }, 401)).fetch)).rejects.toBe("signed-out");
    const offline = async () => {
      throw new TypeError("offline");
    };
    await expect(signOutEverywhere(offline)).rejects.toBe("network");
  });

  it("adds a passkey: the portal's options to the browser, and the browser's answer back to the portal", async () => {
    const p = portal((url) => (url === "/api/passkeys/options" ? json({ options: OPTIONS }) : json({ ok: true })));
    const given: unknown[] = [];
    await addPasskey(p.fetch, async (options) => {
      given.push(options);
      return { id: "credential", type: "public-key" };
    });
    expect(given).toEqual([OPTIONS]);
    expect(p.asked.map((a) => [a.url, a.init.method])).toEqual([
      ["/api/passkeys/options", "POST"],
      ["/api/passkeys/verify", "POST"],
    ]);
    expect(JSON.parse(String(p.asked[1]?.init.body))).toEqual({ response: { id: "credential", type: "public-key" } });
  });

  it("asks the browser for nothing when the portal refuses to start, and says why", async () => {
    for (const [status, body, code] of [
      [403, { error: "reauthentication_required" }, "reauthentication-required"],
      [401, { error: "unauthorized" }, "signed-out"],
      [429, { error: "rate_limited" }, "rate-limited"],
      [200, { nothing: true }, "unexpected"],
    ] as const) {
      let asked = 0;
      const create = async () => {
        asked += 1;
        return {};
      };
      await expect(addPasskey(portal(() => json(body, status)).fetch, create)).rejects.toBe(code);
      expect(asked).toBe(0);
    }
  });

  it("says the browser's refusal in words and sends the portal nothing more", async () => {
    for (const [error, code] of [
      [named("InvalidStateError"), "passkey-exists"],
      [named("NotAllowedError"), "passkey-cancelled"],
      [named("AbortError"), "passkey-cancelled"],
      [named("UnknownError"), "passkey-failed"],
    ] as const) {
      const p = portal(() => json({ options: OPTIONS }));
      await expect(
        addPasskey(p.fetch, async () => {
          throw error;
        }),
      ).rejects.toBe(code);
      expect(p.asked.map((a) => a.url)).toEqual(["/api/passkeys/options"]);
    }
  });

  it("says a passkey the portal didn't accept as not added", async () => {
    for (const error of ["registration_failed", "challenge_invalid"]) {
      const p = portal((url) => (url === "/api/passkeys/options" ? json({ options: OPTIONS }) : json({ error }, 400)));
      await expect(addPasskey(p.fetch, async () => ({}))).rejects.toBe("passkey-failed");
    }
  });
});

describe("the person's passkeys", () => {
  const key = { id: "Y3JlZC0x_-", createdAt: "2026-12-12T10:00:00.000Z", lastUsedAt: null, synced: true };

  it("lists them from GET /api/passkeys, leaving out anything that isn't one", async () => {
    const used = { ...key, id: "Y3JlZC0y", lastUsedAt: "2026-12-18T08:00:00.000Z", synced: false };
    const p = portal(() =>
      json({
        passkeys: [
          key,
          used,
          { ...key, id: "../x" },
          { ...key, createdAt: "soon" },
          { ...key, synced: "yes" },
          { ...key, lastUsedAt: 1 },
          null,
        ],
      }),
    );
    expect(await passkeys(p.fetch)).toEqual([key, used]);
    expect(p.asked[0]?.url).toBe("/api/passkeys");
    expect(p.asked[0]?.init).toMatchObject({ credentials: "same-origin", cache: "no-store", redirect: "error" });
    expect(await passkeys(portal(() => json({})).fetch)).toEqual([]);
    await expect(passkeys(portal(() => json({ error: "unauthorized" }, 401)).fetch)).rejects.toBe("signed-out");
  });

  it("removes one by DELETE, and says each refusal in words", async () => {
    const d = portal(() => json({ ok: true }));
    await removePasskey(key.id, d.fetch);
    expect(d.asked.map((a) => [a.url, a.init.method])).toEqual([[`/api/passkeys/${key.id}`, "DELETE"]]);
    for (const [status, body, code] of [
      [404, { error: "not_found" }, "passkey-gone"],
      [409, { error: "last_passkey" }, "last-passkey"],
      [403, { error: "reauthentication_required" }, "reauthentication-required"],
      [401, { error: "unauthorized" }, "signed-out"],
    ] as const) {
      await expect(removePasskey(key.id, portal(() => json(body, status)).fetch)).rejects.toBe(code);
    }
    await expect(removePasskey("../x", d.fetch)).rejects.toBe("invalid-request");
    expect(d.asked).toHaveLength(1);
  });
});

describe("a member's role and suspension (W7)", () => {
  const MEMBER = "33333333-3333-4333-8333-333333333333";

  it("changes a role by PATCH with the role, and says the portal's refusals in words", async () => {
    const p = portal(() => json({ ok: true }));
    await changeRole(ORG, MEMBER, "finance", p.fetch);
    expect(p.asked.map((a) => [a.url, a.init.method])).toEqual([[`/api/organizations/${ORG}/members/${MEMBER}`, "PATCH"]]);
    expect(JSON.parse(String(p.asked[0]?.init.body))).toEqual({ role: "finance" });
    for (const [status, error, code] of [
      [403, "reauthentication_required", "reauthentication-required"],
      [409, "last_administrator", "last-administrator"],
      [404, "not_found", "member-gone"],
      [403, "forbidden", "forbidden"],
    ] as const) {
      await expect(changeRole(ORG, MEMBER, "sales", portal(() => json({ error }, status)).fetch)).rejects.toBe(code);
    }
  });

  it("gives an administrator an office role beside it, and reads it back of a member and of oneself", async () => {
    const p = portal(() => json({ ok: true }));
    await changeRole(ORG, MEMBER, "organization-admin+management", p.fetch);
    await changeRole(ORG, MEMBER, "organization-admin", p.fetch);
    expect(p.asked.map((a) => JSON.parse(String(a.init.body)))).toEqual([
      { role: "organization-admin", officeRole: "management" },
      { role: "organization-admin" },
    ]);
    await expect(changeRole(ORG, MEMBER, "sales+management" as never, p.fetch)).rejects.toBe("invalid-request");
    await expect(changeRole(ORG, MEMBER, "organization-admin+fitter" as never, p.fetch)).rejects.toBe("invalid-request");
    expect(p.asked).toHaveLength(2);

    const who = { id: MEMBER, displayName: "Ada", email: "ada@example.test", suspended: false };
    const read = async (role: string, officeRole?: string) => [
      (await members(ORG, portal(() => json({ members: [{ ...who, role, officeRole }] })).fetch))[0]?.officeRole,
      (await portalSession(portal(() => json({ user: { id: MEMBER }, organization: { id: ORG, name: "A" }, role, officeRole })).fetch))
        ?.officeRole,
    ];
    expect(await read("organization-admin", "management")).toEqual(["management", "management"]);
    // Only an administrator has one, and only one of the office's.
    expect(await read("sales", "management")).toEqual([undefined, undefined]);
    expect(await read("organization-admin", "auditor")).toEqual([undefined, undefined]);
    expect(await read("organization-admin")).toEqual([undefined, undefined]);
  });

  it("sends nothing for a role or an ID that isn't one", async () => {
    const p = portal(() => json({ ok: true }));
    await expect(changeRole(ORG, MEMBER, "owner" as never, p.fetch)).rejects.toBe("invalid-request");
    await expect(changeRole(ORG, "../x", "sales", p.fetch)).rejects.toBe("invalid-request");
    await expect(suspendMember(ORG, "../x", true, p.fetch)).rejects.toBe("invalid-request");
    expect(p.asked).toHaveLength(0);
  });

  it("suspends and lifts it by POST, and says the two-administrator rule in words", async () => {
    const p = portal(() => json({ ok: true }));
    await suspendMember(ORG, MEMBER, true, p.fetch);
    await suspendMember(ORG, MEMBER, false, p.fetch);
    expect(p.asked.map((a) => [a.url, a.init.method])).toEqual([
      [`/api/organizations/${ORG}/members/${MEMBER}/suspend`, "POST"],
      [`/api/organizations/${ORG}/members/${MEMBER}/unsuspend`, "POST"],
    ]);
    await expect(suspendMember(ORG, MEMBER, true, portal(() => json({ error: "last_administrator" }, 409)).fetch)).rejects.toBe(
      "last-administrator",
    );
    await expect(suspendMember(ORG, MEMBER, true, portal(() => json({ error: "not_found" }, 404)).fetch)).rejects.toBe("member-gone");
  });
});

describe("organizations: switching, and the operator's Kunder", () => {
  const ORIGIN = "https://app.omnie.test";
  it("lists the person's organizations, says an operator is one, and leaves out what isn't an organization", async () => {
    const p = portal(() =>
      json({
        user: { id: "u1" },
        organization: { id: ORG, name: "Alfa" },
        role: "finance",
        organizations: [{ id: ORG, name: "Alfa" }, { id: OTHER, name: "Beta" }, { id: "not-a-uuid", name: "X" }, "junk"],
        operator: true,
        agents: false,
      }),
    );
    const s = await portalSession(p.fetch);
    expect(s?.organizations).toEqual([
      { id: ORG, name: "Alfa" },
      { id: OTHER, name: "Beta" },
    ]);
    expect(s?.operator).toBe(true);
    // Only a literal true is an operator.
    const q = portal(() => json({ user: { id: "u1" }, organization: { id: ORG, name: "Alfa" }, role: "finance", operator: "yes" }));
    expect((await portalSession(q.fetch))?.operator).toBe(false);
  });

  it("switches by posting the organization, and refuses anything that isn't one before asking", async () => {
    const p = portal(() => json({ ok: true }));
    await switchOrganization(OTHER, p.fetch);
    expect(p.asked[0]?.url).toBe("/api/session/organization");
    expect(p.asked[0]?.init.method).toBe("POST");
    expect(JSON.parse(String(p.asked[0]?.init.body))).toEqual({ organizationId: OTHER });
    await expect(switchOrganization("../x", p.fetch)).rejects.toBe("invalid-request");
    expect(p.asked).toHaveLength(1);
    await expect(switchOrganization(OTHER, portal(() => json({ error: "forbidden" }, 403)).fetch)).rejects.toBe("forbidden");
  });

  it("lists the organizations with counts only, and leaves out what isn't one", async () => {
    const p = portal(() =>
      json({
        organizations: [
          {
            id: ORG,
            name: "Alfa",
            createdAt: "2026-12-19T09:00:00.000Z",
            members: 2,
            admins: 1,
            invitations: 1,
            connect: true,
            member: true,
          },
          { id: OTHER, name: "Beta", createdAt: "2026-12-18T09:00:00.000Z", members: -1, admins: "x", connect: "yes" },
          { id: "bad", name: "Gamma", createdAt: "2026-12-18T09:00:00.000Z" },
        ],
      }),
    );
    expect(await clientOrganizations(p.fetch)).toEqual([
      { id: ORG, name: "Alfa", createdAt: "2026-12-19T09:00:00.000Z", members: 2, admins: 1, invitations: 1, connect: true, member: true },
      {
        id: OTHER,
        name: "Beta",
        createdAt: "2026-12-18T09:00:00.000Z",
        members: 0,
        admins: 0,
        invitations: 0,
        connect: false,
        member: false,
      },
    ]);
    expect(p.asked[0]?.url).toBe("/api/operator/organizations");
  });

  it("onboards a client: sends the name, the address only if given, and whether to add the operator; says what became of the invitation", async () => {
    const created = (extra: Record<string, unknown>) =>
      json({ organization: { id: OTHER, name: "Beta A/S" }, member: true, ...extra }, 201);
    const p = portal(() => created({ invitation: "sent" }));
    expect(await onboardClient({ name: "Beta A/S", adminEmail: " ejer@beta.test ", addMe: true }, p.fetch, ORIGIN)).toEqual({
      id: OTHER,
      name: "Beta A/S",
      member: true,
      invitation: "sent",
    });
    expect(JSON.parse(String(p.asked[0]?.init.body))).toEqual({ name: "Beta A/S", adminEmail: "ejer@beta.test", addMe: true });
    const me = portal(() => created({ invitation: null }));
    expect((await onboardClient({ name: "Beta A/S", adminEmail: "", addMe: true }, me.fetch, ORIGIN)).invitation).toBe("none");
    expect(JSON.parse(String(me.asked[0]?.init.body))).toEqual({ name: "Beta A/S", addMe: true });
    const failed = portal(() => created({ invitation: "failed" }));
    expect((await onboardClient({ name: "Beta A/S", adminEmail: "a@b.test", addMe: false }, failed.fetch, ORIGIN)).invitation).toBe(
      "failed",
    );
    // A link only to this portal's own invitation page.
    const local = portal(() => created({ invitation: "link", link: `${ORIGIN}/invite#tok` }));
    expect((await onboardClient({ name: "B", adminEmail: "a@b.test", addMe: false }, local.fetch, ORIGIN)).invitation).toEqual({
      link: `${ORIGIN}/invite#tok`,
    });
    const elsewhere = portal(() => created({ invitation: "link", link: "https://evil.test/invite#tok" }));
    expect((await onboardClient({ name: "B", adminEmail: "a@b.test", addMe: false }, elsewhere.fetch, ORIGIN)).invitation).toBe("none");
  });

  it("says the portal's refusals in the page's words", async () => {
    for (const [status, error, code] of [
      [400, "invalid_organization", "invalid-organization"],
      [503, "onboarding_unavailable", "onboarding-unavailable"],
      [502, "connect_failed", "connect-failed"],
      [403, "reauthentication_required", "reauthentication-required"],
      [404, "not_found", "unexpected"],
    ] as const) {
      await expect(
        onboardClient({ name: "B", adminEmail: "", addMe: true }, portal(() => json({ error }, status)).fetch, ORIGIN),
      ).rejects.toBe(code);
    }
  });

  it("invites an administrator into an organization", async () => {
    const p = portal(() => json({ invitation: "sent" }, 201));
    expect(await inviteClientAdministrator(OTHER, "admin@beta.test", p.fetch, ORIGIN)).toEqual({ mailed: true });
    expect(p.asked[0]?.url).toBe(`/api/operator/organizations/${OTHER}/invitations`);
    expect(JSON.parse(String(p.asked[0]?.init.body))).toEqual({ email: "admin@beta.test" });
    const local = portal(() => json({ invitation: "link", link: `${ORIGIN}/invite#tok` }, 201));
    expect(await inviteClientAdministrator(OTHER, "admin@beta.test", local.fetch, ORIGIN)).toEqual({
      mailed: false,
      link: `${ORIGIN}/invite#tok`,
    });
    await expect(inviteClientAdministrator("x/../y", "a@b.test", p.fetch, ORIGIN)).rejects.toBe("invalid-request");
  });
});

describe("Indstillinger › Agenter (module 10a)", () => {
  const AGENT = "44444444-4444-4444-8444-444444444444";
  const PERSON = "55555555-5555-4555-8555-555555555555";
  const listed = {
    consent: { at: "2026-12-21T09:00:00.000Z", by: "Ada Admin" },
    administrator: true,
    agents: [
      {
        id: AGENT,
        name: "Kodeeditoren",
        person: { id: PERSON, name: "Bo Bygger" },
        mine: false,
        createdAt: "2026-12-21T09:05:00.000Z",
        lastUsedAt: null,
      },
    ],
  };

  it("reads the consent, the role and the agents as the portal says them", async () => {
    const p = portal(() => json(listed, 200, null));
    expect(await portalAgents(p.fetch)).toEqual(listed);
    expect(p.asked.map((a) => [a.url, a.init.method ?? "GET"])).toEqual([["/api/agents", "GET"]]);
  });

  it("leaves out what isn't an agent, and reads no consent from a date that isn't one", async () => {
    const odd = {
      consent: { at: "not a date", by: "Ada Admin" },
      administrator: "yes",
      agents: [
        listed.agents[0],
        { ...listed.agents[0], id: "../x" },
        { ...listed.agents[0], createdAt: 1766307900000 },
        { ...listed.agents[0], lastUsedAt: "soon" },
        { ...listed.agents[0], person: null },
        null,
      ],
    };
    expect(await portalAgents(portal(() => json(odd, 200, null)).fetch)).toEqual({
      consent: null,
      administrator: false,
      agents: [listed.agents[0]],
    });
    expect(await portalAgents(portal(() => json(null, 200, null)).fetch)).toEqual({ consent: null, administrator: false, agents: [] });
  });

  it("turns agents on by PUT and off by DELETE, and says the portal's refusals in words", async () => {
    const on = portal(() => json(listed, 200, null));
    expect(await setAgentConsent(true, on.fetch)).toEqual(listed);
    const off = portal(() => json({ ...listed, consent: null, agents: [] }, 200, null));
    expect((await setAgentConsent(false, off.fetch)).consent).toBeNull();
    expect([...on.asked, ...off.asked].map((a) => [a.url, a.init.method])).toEqual([
      ["/api/agents/consent", "PUT"],
      ["/api/agents/consent", "DELETE"],
    ]);
    for (const [status, error, code] of [
      [403, "reauthentication_required", "reauthentication-required"],
      [403, "forbidden", "forbidden"],
      [401, "unauthorized", "signed-out"],
    ] as const) {
      await expect(setAgentConsent(true, portal(() => json({ error }, status, null)).fetch)).rejects.toBe(code);
    }
  });

  it("removes one by DELETE, says one already gone as such, and sends nothing for an ID that isn't one", async () => {
    const p = portal(() => json({ ...listed, agents: [] }, 200, null));
    expect((await removeAgent(AGENT, p.fetch)).agents).toEqual([]);
    expect(p.asked.map((a) => [a.url, a.init.method])).toEqual([[`/api/agents/${AGENT}`, "DELETE"]]);
    await expect(removeAgent(AGENT, portal(() => json({ error: "not_found" }, 404, null)).fetch)).rejects.toBe("agent-gone");
    await expect(removeAgent(AGENT, portal(() => json({ error: "unauthorized" }, 401, null)).fetch)).rejects.toBe("signed-out");
    await expect(removeAgent("../x", p.fetch)).rejects.toBe("invalid-request");
    expect(p.asked).toHaveLength(1);
  });
});

describe("signInHere", () => {
  const signed = { userId: "u1", orgId: ORG };
  /** A portal whose next sign-in is `user`'s, with their organizations, the first of them active. */
  const letting = (user: string, organizations: readonly string[], verify = 200) =>
    portal((url) => {
      if (url === "/api/auth/options") return json({ options: { challenge: "c" } });
      if (url === "/api/auth/verify") return json(verify === 200 ? { ok: true } : { error: "signin_failed" }, verify);
      if (url === "/api/session")
        return json({
          user: { id: user, displayName: "Ida Testesen" },
          organization: { id: organizations[0], name: "Alfa" },
          role: "finance",
          organizations: organizations.map((id) => ({ id, name: "Alfa" })),
        });
      return json({ ok: true });
    });
  const use = async () => ({ id: "credential" });
  const urls = (p: ReturnType<typeof portal>) => p.asked.map((a) => a.url);

  it("signs the person in where they are", async () => {
    const p = letting("u1", [ORG]);
    await signInHere(signed, use, p.fetch);
    expect(urls(p)).toEqual(["/api/auth/options", "/api/auth/verify", "/api/session"]);
    expect(JSON.parse(String(p.asked[1]?.init.body))).toEqual({ response: { id: "credential" } });
  });

  it("goes back to the organization the page shows, where the portal opened another of theirs", async () => {
    const p = letting("u1", [OTHER, ORG]);
    await signInHere(signed, use, p.fetch);
    expect(p.asked.at(-1)?.url).toBe("/api/session/organization");
    expect(JSON.parse(String(p.asked.at(-1)?.init.body))).toEqual({ organizationId: ORG });
  });

  it("signs someone else out again: what is on the page isn't theirs to save", async () => {
    const p = letting("u2", [ORG]);
    await expect(signInHere(signed, use, p.fetch)).rejects.toBe("another-person");
    expect(p.asked.at(-1)?.url).toBe("/api/session/signout");
  });

  it("says why it didn't: no longer in the organization, a passkey refused, the person's no", async () => {
    await expect(signInHere(signed, use, letting("u1", [OTHER]).fetch)).rejects.toBe("forbidden");
    await expect(signInHere(signed, use, letting("u1", [ORG], 401).fetch)).rejects.toBe("passkey-failed");
    const no = async () => {
      throw Object.assign(new Error("no"), { name: "NotAllowedError" });
    };
    await expect(signInHere(signed, no, letting("u1", [ORG]).fetch)).rejects.toBe("passkey-cancelled");
  });
});
