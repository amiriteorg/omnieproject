// The 24-hour check of the Microsoft refresh tokens (W4c, docs/plans/w4-microsoft-signin.md), against the fake Microsoft: what a
// redemption, a refusal that ends access, an outage and a sign-in racing the check each leave behind. Invented tenants, people and
// keys only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openText, parseKey, sealText } from "../src/connect-token.ts";
import worker from "../src/index.ts";
import { refreshContext } from "../src/microsoft.ts";
import { forgetKeys } from "../src/oidc.ts";
import { checkGrants } from "../src/refresh-check.ts";
import { CLIENT_ID, FakeMicrosoft, THUMBPRINT } from "./microsoft.ts";
import { type Client, createWorld, type World } from "./world.ts";

const TID = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const OID = "1c2d3e4f-5a6b-4c7d-8e9f-a0b1c2d3e4f5";
const MS_TOKEN_KEY = `m1:${"D".repeat(42)}A`;
const HOUR = 3600_000;

let world: World;
let ms: FakeMicrosoft;
beforeAll(async () => {
  world = await createWorld();
  ms = await FakeMicrosoft.create();
  await ms.tenant(TID);
});
afterAll(() => world.close());
beforeEach(async () => {
  await world.reset();
  ms.reset();
  forgetKeys();
  Object.assign(world.env, { MS_CLIENT_ID: CLIENT_ID, MS_CLIENT_KEY: ms.clientKeyPem, MS_CLIENT_CERT_SHA256: THUMBPRINT, MS_TOKEN_KEY });
  delete world.env.MS_TOKEN_KEY_PREVIOUS;
  world.deps.msFetch = ms.fetch(() => world.time);
});

const db = () => world.env.DB;

/** An organization bound to TID whose administrator is linked to OID and signed in with Microsoft: a grant with a refresh token the
 * fake Microsoft knows. */
async function signedIn(): Promise<{ browser: Client; userId: string }> {
  const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
  const userId = (await admin.client.get("/api/session")).json.user.id as string;
  await db().batch([
    db().prepare("UPDATE organizations SET entra_tid = ?2 WHERE id = ?1").bind(orgId, TID),
    db()
      .prepare("INSERT INTO microsoft_identities (tid, oid, user_id, created_at) VALUES (?1, ?2, ?3, ?4)")
      .bind(TID, OID, userId, world.time),
  ]);
  const browser = world.anonymous();
  const start = await browser.post("/api/auth/microsoft/start", {});
  const authorize = String(start.json.url);
  const code = ms.authorize(authorize, { tid: TID, oid: OID });
  const back = await browser.get(`/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`);
  if (back.headers.get("location") !== "/") throw new Error("the Microsoft sign-in didn't work");
  ms.calls = [];
  return { browser, userId };
}

/** The grant last checked `hours` ago (and any lease long run out, as it would have in that time). */
const age = (hours: number) =>
  db()
    .prepare("UPDATE microsoft_grants SET ok_at = ?1, leased_until = NULL")
    .bind(world.time - hours * HOUR)
    .run();
const grant = () =>
  db().prepare("SELECT kid, nonce, ct, generation, ok_at, failing_since, suspended_at, leased_until FROM microsoft_grants").first<{
    kid: string;
    nonce: ArrayBuffer;
    ct: ArrayBuffer;
    generation: number;
    ok_at: number;
    failing_since: number | null;
    suspended_at: number | null;
    leased_until: number | null;
  }>();
const storedRefresh = async () => {
  const row = await grant();
  const key = await parseKey(MS_TOKEN_KEY);
  if (!row || !key) return null;
  return openText([key], refreshContext(TID, OID), { kid: row.kid, nonce: new Uint8Array(row.nonce), ct: new Uint8Array(row.ct) });
};
const redemptions = () => ms.calls.filter((c) => c.method === "POST" && c.form?.get("grant_type") === "refresh_token");
/** The person's sessions after signedIn(): the passkey one they signed up with, and the Microsoft one. */
const BOTH = 2;
const sessions = async (userId: string) =>
  (await db().prepare("SELECT count(*) AS n FROM sessions WHERE user_id = ?1").bind(userId).first<{ n: number }>())?.n ?? 0;

describe("the 24-hour check", () => {
  it("redeems a grant over 23 hours old at its own tenant, and stores the rotated refresh token", async () => {
    const { browser } = await signedIn();
    const before = await storedRefresh();
    await age(23.5);
    const result = await checkGrants(world.env, world.deps);
    expect(result).toMatchObject({ checked: 1, ok: 1, suspended: 0, failing: 0, left: 0 });
    expect(redemptions().map((c) => c.url)).toEqual([`https://login.microsoftonline.com/${TID}/oauth2/v2.0/token`]);
    const after = await storedRefresh();
    expect(after).not.toBe(before);
    expect(ms.refreshTokens.has(after ?? "")).toBe(true);
    expect((await grant())?.ok_at).toBe(world.time);
    expect((await browser.get("/api/session")).status).toBe(200);
  });

  it("leaves a grant checked under 23 hours ago alone", async () => {
    await signedIn();
    await age(22);
    expect((await checkGrants(world.env, world.deps)).checked).toBe(0);
    expect(redemptions()).toHaveLength(0);
  });

  for (const refusal of ["invalid_grant", "interaction_required"] as const) {
    it(`${refusal} ends every session of the person and suspends the grant; a Microsoft sign-in lifts it`, async () => {
      const { browser, userId } = await signedIn();
      await age(24);
      ms.refused.set(`${TID}/${OID}`, refusal);
      expect((await checkGrants(world.env, world.deps)).suspended).toBe(1);
      expect(await sessions(userId)).toBe(0);
      expect((await grant())?.suspended_at).toBe(world.time);
      expect((await browser.get("/api/session")).status).toBe(401);
      ms.refused.clear();
      const start = await browser.post("/api/auth/microsoft/start", {});
      const authorize = String(start.json.url);
      const code = ms.authorize(authorize, { tid: TID, oid: OID });
      await browser.get(`/api/auth/microsoft/return?code=${code}&state=${new URL(authorize).searchParams.get("state")}`);
      expect((await browser.get("/api/session")).status).toBe(200);
      expect((await grant())?.suspended_at).toBeNull();
    });
  }

  it("Microsoft out of reach: the grant is failing, tried again by a later run, and admits until 48 hours from its last check", async () => {
    const { browser, userId } = await signedIn();
    await age(24);
    ms.tokenAnswer = () => new Response("busy", { status: 503 });
    expect((await checkGrants(world.env, world.deps)).failing).toBe(1);
    const failing = await grant();
    expect(failing?.failing_since).toBe(world.time);
    expect(failing?.suspended_at).toBeNull();
    expect(await sessions(userId)).toBe(BOTH);
    // Not again in the same run, nor in one 10 minutes later; again after 30 minutes.
    expect((await checkGrants(world.env, world.deps)).checked).toBe(0);
    world.advance(30 * 60_000);
    await browser.get("/api/session");
    expect((await checkGrants(world.env, world.deps)).failing).toBe(1);
    expect((await grant())?.failing_since).toBe(failing?.failing_since);
    expect(redemptions()).toHaveLength(2);
    // Still failing 48 hours after the last successful check: admission has ended, without the check ending anything itself.
    await age(48);
    expect((await browser.get("/api/session")).status).toBe(401);
  });

  it("a refusal about the registration itself (invalid_client) is no verdict on the person: failing, not suspended", async () => {
    const { userId } = await signedIn();
    await age(24);
    ms.tokenAnswer = () => Response.json({ error: "invalid_client" }, { status: 401 });
    expect((await checkGrants(world.env, world.deps)).failing).toBe(1);
    expect((await grant())?.suspended_at).toBeNull();
    expect(await sessions(userId)).toBe(BOTH);
  });

  it("a sign-in that renewed the grant while it was checked wins: nothing is suspended or ended", async () => {
    const { browser, userId } = await signedIn();
    await age(24);
    ms.tokenAnswer = async () => {
      // The person signs in with Microsoft meanwhile: a new generation of the grant.
      await db().prepare("UPDATE microsoft_grants SET generation = generation + 1, ok_at = ?1").bind(world.time).run();
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    };
    expect((await checkGrants(world.env, world.deps)).superseded).toBe(1);
    expect((await grant())?.suspended_at).toBeNull();
    expect(await sessions(userId)).toBe(BOTH);
    expect((await browser.get("/api/session")).status).toBe(200);
  });

  it("two runs at once redeem a grant once", async () => {
    await signedIn();
    await age(24);
    const [a, b] = await Promise.all([checkGrants(world.env, world.deps), checkGrants(world.env, world.deps)]);
    expect(a.checked + b.checked).toBe(1);
    expect(redemptions()).toHaveLength(1);
  });

  it("a refresh token that can't be opened (its key is gone) is failing, and Microsoft isn't asked", async () => {
    await signedIn();
    await age(24);
    world.env.MS_TOKEN_KEY = `m2:${"E".repeat(42)}A`;
    expect((await checkGrants(world.env, world.deps)).failing).toBe(1);
    expect(redemptions()).toHaveLength(0);
    expect((await grant())?.suspended_at).toBeNull();
  });

  it("during a key rotation, a token sealed under the previous key is opened, and stored again under the new one", async () => {
    await signedIn();
    await age(24);
    world.env.MS_TOKEN_KEY = `m2:${"E".repeat(42)}A`;
    world.env.MS_TOKEN_KEY_PREVIOUS = MS_TOKEN_KEY;
    expect((await checkGrants(world.env, world.deps)).ok).toBe(1);
    expect((await grant())?.kid).toBe("m2");
  });

  it("without the registration nothing is checked: an error where there are grants to check, quiet where there are none", async () => {
    delete world.env.MS_CLIENT_ID;
    expect(await checkGrants(world.env, world.deps)).toMatchObject({ checked: 0, errors: 0 });
    world.env.MS_CLIENT_ID = CLIENT_ID;
    await signedIn();
    await age(24);
    delete world.env.MS_CLIENT_ID;
    expect(await checkGrants(world.env, world.deps)).toMatchObject({ checked: 0, errors: 1 });
    expect(redemptions()).toHaveLength(0);
  });

  it("checks every due grant in one run, and says how many are left; never logs an identity or a token", async () => {
    await signedIn();
    // Two more people in the tenant, linked, with grants as old (whose sealed tokens don't open: they stay failing, so due).
    for (const oid of ["2d3e4f5a-6b7c-4d8e-9f0a-b1c2d3e4f5a6", "3e4f5a6b-7c8d-4e9f-8a0b-c1d2e3f4a5b6"]) {
      const user = crypto.randomUUID();
      await db().batch([
        db()
          .prepare("INSERT INTO users (id, email, display_name, created_at) VALUES (?1, ?2, 'X', ?3)")
          .bind(user, `${user}@alpha.test`, world.time),
        db()
          .prepare("INSERT INTO microsoft_identities (tid, oid, user_id, created_at) VALUES (?1, ?2, ?3, ?4)")
          .bind(TID, oid, user, world.time),
        db()
          .prepare("INSERT INTO microsoft_grants (tid, oid, kid, nonce, ct, ok_at) VALUES (?1, ?2, 'm1', ?3, ?4, ?5)")
          .bind(TID, oid, new Uint8Array(12), new Uint8Array(32), world.time),
      ]);
    }
    await age(24);
    world.logs.length = 0;
    const result = await checkGrants(world.env, world.deps);
    expect(result.checked).toBe(3);
    expect(result.left).toBe(2);
    const all = world.logs.join("\n");
    expect(all).toContain('"count":3');
    expect(all).toContain('"count":2');
    for (const secret of [TID, OID, "refresh-"]) expect(all).not.toContain(secret);
  });
});

describe("after the security review", () => {
  const bump = async () => db().prepare("UPDATE microsoft_grants SET generation = generation + 1, ok_at = ?1").bind(world.time).run();

  it("a sign-in during a successful redemption keeps its own refresh token; one during an outage isn't marked failing", async () => {
    await signedIn();
    const before = await storedRefresh();
    await age(24);
    ms.tokenAnswer = async () => {
      await bump();
      return Response.json({ refresh_token: "refresh-from-the-check" });
    };
    expect((await checkGrants(world.env, world.deps)).superseded).toBe(1);
    expect(await storedRefresh()).toBe(before);
    await age(24);
    ms.tokenAnswer = async () => {
      await bump();
      return new Response("busy", { status: 503 });
    };
    expect((await checkGrants(world.env, world.deps)).superseded).toBe(1);
    expect((await grant())?.failing_since).toBeNull();
  });

  it("suspending one person leaves everyone else's sessions alone", async () => {
    const { userId } = await signedIn();
    const { admin: other } = await world.organization("Beta", "admin@beta.test");
    await age(24);
    ms.refused.set(`${TID}/${OID}`, "invalid_grant");
    await checkGrants(world.env, world.deps);
    expect(await sessions(userId)).toBe(0);
    expect((await other.client.get("/api/session")).status).toBe(200);
  });

  it("an answer without a new refresh token keeps the old one; one with neither token is failing", async () => {
    await signedIn();
    const before = await storedRefresh();
    await age(24);
    ms.tokenAnswer = () => Response.json({ id_token: "a.b.c" });
    expect((await checkGrants(world.env, world.deps)).ok).toBe(1);
    expect(await storedRefresh()).toBe(before);
    await age(24);
    ms.tokenAnswer = () => Response.json({ token_type: "Bearer" });
    expect((await checkGrants(world.env, world.deps)).failing).toBe(1);
  });

  it("consent withdrawn in the tenant is no verdict on the person: failing, not suspended", async () => {
    const { userId } = await signedIn();
    await age(24);
    ms.tokenAnswer = () => Response.json({ error: "invalid_grant", suberror: "consent_required" }, { status: 400 });
    expect((await checkGrants(world.env, world.deps)).failing).toBe(1);
    expect(await sessions(userId)).toBe(BOTH);
  });

  /** `n` more people linked in TID with grants over 23 hours old, holding refresh tokens the fake Microsoft never issued. */
  async function more(n: number, from = 0) {
    const key = await parseKey(MS_TOKEN_KEY);
    if (!key) throw new Error("no key");
    for (let i = from; i < from + n; i++) {
      const user = crypto.randomUUID();
      const oid = `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`;
      const sealed = await sealText(key, refreshContext(TID, oid), `refresh-unknown-${i}`);
      await db().batch([
        db()
          .prepare("INSERT INTO users (id, email, display_name, created_at) VALUES (?1, ?2, 'X', ?3)")
          .bind(user, `${user}@alpha.test`, world.time),
        db()
          .prepare("INSERT INTO microsoft_identities (tid, oid, user_id, created_at) VALUES (?1, ?2, ?3, ?4)")
          .bind(TID, oid, user, world.time),
        db()
          .prepare("INSERT INTO microsoft_grants (tid, oid, kid, nonce, ct, ok_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
          .bind(TID, oid, sealed.kid, sealed.nonce, sealed.ct, world.time - 24 * HOUR),
      ]);
    }
  }

  it("suspends at most 10 people in one run: reaching that pauses suspensions until the operator clears it", async () => {
    await more(12);
    const result = await checkGrants(world.env, world.deps);
    expect(result).toMatchObject({ checked: 12, suspended: 10, failing: 2 });
    expect(world.logs.join("\n")).toContain('"event":"ms_check_suspensions_paused"');
    // The next runs suspend no one, however many refusals: the pause holds, not just the rate.
    await more(3, 12);
    world.advance(31 * 60_000);
    const later = await checkGrants(world.env, world.deps);
    expect(later.suspended).toBe(0);
    expect(later.failing).toBeGreaterThan(0);
    // The operator has looked, and clears it: suspensions resume.
    await db().prepare("DELETE FROM portal_flags").run();
    world.advance(31 * 60_000);
    expect((await checkGrants(world.env, world.deps)).suspended).toBeGreaterThan(0);
  });

  it("consent_required is failing whichever error carries it", async () => {
    const { userId } = await signedIn();
    await age(24);
    ms.tokenAnswer = () => Response.json({ error: "interaction_required", suberror: "consent_required" }, { status: 400 });
    expect((await checkGrants(world.env, world.deps)).failing).toBe(1);
    expect(await sessions(userId)).toBe(BOTH);
  });

  it("Microsoft asking for less (429) stops the run: the rest waits", async () => {
    await more(3);
    ms.tokenAnswer = () => new Response("slow down", { status: 429 });
    const result = await checkGrants(world.env, world.deps);
    expect(result).toMatchObject({ checked: 1, failing: 1 });
    expect(redemptions()).toHaveLength(1);
  });

  it("a database error stops the run as an error, never as a sign-in that won", async () => {
    await signedIn();
    await age(24);
    ms.tokenAnswer = async () => {
      await db().prepare("ALTER TABLE microsoft_grants RENAME TO microsoft_grants_away").run();
      return new Response("busy", { status: 503 });
    };
    const result = await checkGrants(world.env, world.deps);
    await db().prepare("ALTER TABLE microsoft_grants_away RENAME TO microsoft_grants").run();
    expect(result.superseded).toBe(0);
    expect(result.errors).toBeGreaterThan(0);
    expect(world.logs.join("\n")).toContain('"event":"ms_check_errors","result":"failed"');
  });

  it("the Cron Trigger's handler runs the check, and fails visibly when the check stopped on an error", async () => {
    const controller = {} as ScheduledController;
    const { MS_CLIENT_ID: _unset, ...quiet } = world.env;
    await expect(worker.scheduled?.(controller, quiet)).resolves.toBeUndefined();
    const broken = {
      ...world.env,
      DB: {
        prepare: () => {
          throw new Error("D1 is down");
        },
      } as unknown as D1Database,
    };
    await expect(worker.scheduled?.(controller, broken)).rejects.toThrow("stopped on an error");
  });
});
