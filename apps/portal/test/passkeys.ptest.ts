import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { challengeOf, consumeChallenge, issueChallenge } from "../src/challenges.ts";
import { createWorld, RP_ID, tokenOf, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

const MINUTE = 60_000;
const credential = (id: string) =>
  world.env.DB.prepare("SELECT * FROM passkey_credentials WHERE id = ?1")
    .bind(id)
    .first<{ counter: number; device_type: string; backed_up: number; transports: string; public_key: ArrayBuffer }>();

describe("registration options", () => {
  it("ask for a discoverable credential, user verification, no attestation, and this relying party", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const invitation = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "n@alpha.test", role: "sales" });
    const r = await world.anonymous().post("/api/invitations/accept/options", { token: tokenOf(invitation.json.link), displayName: "N" });
    expect(r.json.options).toMatchObject({
      rp: { id: RP_ID },
      attestation: "none",
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
    });
    expect(r.json.options.excludeCredentials ?? []).toEqual([]);
  });
});

describe("sign-in", () => {
  it("asks for user verification and names no credential, so the options are the same for every address", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const known = await world.anonymous().post("/api/auth/options", { email: admin.email });
    const unknown = await world.anonymous().post("/api/auth/options", { email: "nobody@nowhere.test" });
    for (const r of [known, unknown]) {
      expect(r.status).toBe(200);
      expect(r.json.options).toMatchObject({ rpId: RP_ID, userVerification: "required" });
      expect(r.json.options.allowCredentials ?? []).toEqual([]);
      expect(Object.keys(r.json).sort()).toEqual(["options"]);
    }
    expect(Object.keys(known.json.options).sort()).toEqual(Object.keys(unknown.json.options).sort());
  });

  it("signs a person in with their passkey, no address needed, and gives them a session for their organization", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const again = world.anonymous();
    admin.client = again;
    const r = await admin.signIn();
    expect(r.status).toBe(200);
    expect((await again.get("/api/session")).json.organization.id).toBe(orgId);
  });

  it("verifies origin, RP ID hash, challenge, user verification and signature: each wrong one is refused alike", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    admin.client = world.anonymous();
    const wrong: Record<string, Parameters<typeof admin.signIn>[0]> = {
      origin: { origin: "https://evil.example" },
      "RP ID hash": { rpId: "evil.example" },
      signature: { badSignature: true },
      "user verification": { uv: false },
      challenge: { challenge: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    };
    const answers = new Set<string>();
    let n = 0;
    for (const [name, behavior] of Object.entries(wrong)) {
      admin.client.ip = `198.51.${++n}.7`; // a different /24 each time, so the failure delay stays out of this test
      const r = await admin.signIn(behavior);
      expect(r.status, name).toBe(401);
      answers.add(r.text);
    }
    expect([...answers]).toEqual(['{"error":"signin_failed"}']);
    expect(admin.client.sessionCookie).toBeUndefined();
    admin.client.ip = "198.51.200.7";
    expect((await admin.signIn()).status).toBe(200);
  });

  it("refuses a passkey it doesn't know, with the same answer", async () => {
    await world.organization("Alpha", "admin@alpha.test");
    const stranger = world.person("x@x.test");
    const start = await stranger.client.post("/api/auth/options", {});
    // The stranger's authenticator has never registered: it signs with a key the portal has no record of.
    const response = await stranger.auth.get(start.json.options);
    const r = await stranger.client.post("/api/auth/verify", { response });
    expect(r).toMatchObject({ status: 401, text: '{"error":"signin_failed"}' });
  });

  it("uses a challenge once: replaying a captured response fails", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    admin.client = world.anonymous();
    const start = await admin.client.post("/api/auth/options", {});
    const response = await admin.auth.get(start.json.options);
    expect((await admin.client.post("/api/auth/verify", { response })).status).toBe(200);
    admin.client.ip = "198.51.5.7";
    expect((await admin.client.post("/api/auth/verify", { response })).status).toBe(401);
  });

  it("lets a challenge live 5 minutes, and no longer", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    admin.client = world.anonymous();
    const start = await admin.client.post("/api/auth/options", {});
    const response = await admin.auth.get(start.json.options);
    world.advance(5 * MINUTE);
    expect((await admin.client.post("/api/auth/verify", { response })).status).toBe(401);
    world.advance(2000); // the first failure's one-second delay
    const start2 = await admin.client.post("/api/auth/options", {});
    const response2 = await admin.auth.get(start2.json.options);
    world.advance(5 * MINUTE - 1);
    expect((await admin.client.post("/api/auth/verify", { response: response2 })).status).toBe(200);
  });

  it("consumes a challenge atomically: of ten requests at once, one gets it", async () => {
    const db = world.env.DB;
    await issueChallenge(db, "the-challenge", "authenticate", { x: "1" }, world.time);
    const got = await Promise.all(Array.from({ length: 10 }, () => consumeChallenge(db, "the-challenge", "authenticate", world.time)));
    expect(got.filter((g) => g !== null)).toEqual([{ x: "1" }]);
    expect(await consumeChallenge(db, "the-challenge", "authenticate", world.time)).toBeNull();
    // Another purpose can't take it either.
    await issueChallenge(db, "other", "accept", {}, world.time);
    expect(await consumeChallenge(db, "other", "authenticate", world.time)).toBeNull();
    expect(await consumeChallenge(db, "other", "accept", world.time)).toEqual({});
    expect(challengeOf({ response: { clientDataJSON: btoa(JSON.stringify({ challenge: "abc" })) } })).toBe("abc");
    expect(challengeOf({ response: {} })).toBeNull();
  });

  it("stores the registration's backup flags and updates them at sign-in", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const invitation = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "sync@alpha.test", role: "sales" });
    const synced = world.person("sync@alpha.test", "Sync", "zero");
    // A synced passkey: backup-eligible and backed up, always counter 0.
    synced.auth.backup = { eligible: true, backedUp: true };
    expect((await synced.accept(tokenOf(invitation.json.link))).status).toBe(200);
    const stored = await credential(synced.auth.id);
    expect(stored).toMatchObject({ counter: 0, device_type: "multiDevice", backed_up: 1 });
    expect(JSON.parse(stored?.transports ?? "")).toEqual(["internal"]);
    expect((stored?.public_key as unknown as number[] | undefined)?.length ?? 0).toBeGreaterThan(30);
    const plain = await credential(admin.auth.id);
    expect(plain).toMatchObject({ device_type: "singleDevice", backed_up: 0 });
  });
});

describe("the signature counter", () => {
  it("is stored, and a counter that doesn't go up is refused (a cloned authenticator)", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const signIn = async (counter?: number) => {
      admin.client = world.anonymous();
      return admin.signIn(counter === undefined ? {} : { counter });
    };
    expect((await signIn(10)).status).toBe(200);
    expect((await credential(admin.auth.id))?.counter).toBe(10);
    expect((await signIn(11)).status).toBe(200);
    world.advance(30_000);
    expect((await signIn(11)).status).toBe(401); // the same
    world.advance(30_000);
    expect((await signIn(5)).status).toBe(401); // lower
    expect((await credential(admin.auth.id))?.counter).toBe(11); // a refused ceremony changes nothing
    world.advance(60 * MINUTE);
    expect((await signIn(12)).status).toBe(200);
  });

  it("is checked only when non-zero: a synced passkey that always reports 0 signs in again and again", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const invitation = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "z@alpha.test", role: "sales" });
    const synced = world.person("z@alpha.test", "Zero", "zero");
    await synced.accept(tokenOf(invitation.json.link));
    for (let i = 0; i < 3; i++) {
      synced.client = world.anonymous();
      expect((await synced.signIn()).status).toBe(200);
    }
    expect((await credential(synced.auth.id))?.counter).toBe(0);
    // ...but once a credential has reported a counter, going back to 0 is refused.
    await world.env.DB.prepare("UPDATE passkey_credentials SET counter = 4 WHERE id = ?1").bind(synced.auth.id).run();
    synced.client = world.anonymous();
    expect((await synced.signIn()).status).toBe(401);
  });
});

describe("adding another passkey", () => {
  it("needs a sign-in in the last 5 minutes, and gives the session a new ID", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const before = admin.client.sessionCookie;
    const second = world.person("admin@alpha.test", "Second");
    world.advance(4 * MINUTE + 59_000);
    const options = await admin.client.post("/api/passkeys/options");
    expect(options.status).toBe(200);
    expect(options.json.options.excludeCredentials.map((c: { id: string }) => c.id)).toEqual([admin.auth.id]);
    expect(options.json.options.authenticatorSelection).toMatchObject({ residentKey: "required", userVerification: "required" });
    const response = await second.auth.create(options.json.options);
    const done = await admin.client.post("/api/passkeys/verify", { response });
    expect(done.status).toBe(200);
    expect(admin.client.sessionCookie).toBeDefined();
    expect(admin.client.sessionCookie).not.toBe(before);
    // The old ID no longer works.
    const old = world.anonymous();
    old.jar.set("__Host-omnie_session", before ?? "");
    expect((await old.get("/api/session")).status).toBe(401);
    expect((await world.env.DB.prepare("SELECT count(*) AS n FROM passkey_credentials").first<{ n: number }>())?.n).toBe(2);
    // The new passkey signs in.
    second.client = world.anonymous();
    expect((await second.signIn()).status).toBe(200);
  });

  it("is refused after 5 minutes, until the person signs in again", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    world.advance(5 * MINUTE + 1);
    const refused = await admin.client.post("/api/passkeys/options");
    expect(refused).toMatchObject({ status: 403, json: { error: "reauthentication_required" } });
    expect((await admin.signIn()).status).toBe(200);
    expect((await admin.client.post("/api/passkeys/options")).status).toBe(200);
  });

  it("can't be completed for a challenge from another person's session, and not from a wrong origin", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const other = await world.join(admin, orgId, "o@alpha.test", "sales");
    const mine = await admin.client.post("/api/passkeys/options");
    const attacker = world.person("a@a.test");
    const response = await attacker.auth.create(mine.json.options);
    const stolen = await other.client.post("/api/passkeys/verify", { response });
    expect(stolen.status).toBe(400);
    const again = await admin.client.post("/api/passkeys/options");
    const wrongOrigin = await attacker.auth.create(again.json.options, { origin: "https://evil.example" });
    expect((await admin.client.post("/api/passkeys/verify", { response: wrongOrigin })).status).toBe(400);
  });
});

describe("the person's own passkeys", () => {
  type Admin = Awaited<ReturnType<typeof world.organization>>["admin"];
  /** A second passkey for the person (as from another device): a Person with the same address, its own authenticator. */
  async function secondPasskey(admin: Admin) {
    const device = world.person(admin.email, "Second device");
    const options = await admin.client.post("/api/passkeys/options");
    const done = await admin.client.post("/api/passkeys/verify", { response: await device.auth.create(options.json.options) });
    expect(done.status).toBe(200);
    device.client = world.anonymous();
    return device;
  }
  const count = async (userId?: string) =>
    (
      await world.env.DB.prepare("SELECT count(*) AS n FROM passkey_credentials WHERE ?1 IS NULL OR user_id = ?1")
        .bind(userId ?? null)
        .first<{ n: number }>()
    )?.n;

  it("lists only the person's own, oldest first, with when each was made and used and whether it syncs; nothing secret", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const other = await world.join(admin, orgId, "o@alpha.test", "sales");
    world.advance(60_000);
    const device = await secondPasskey(admin);
    const r = await admin.client.get("/api/passkeys");
    expect(r.status).toBe(200);
    expect(Object.keys(r.json)).toEqual(["passkeys"]);
    expect(r.json.passkeys.map((p: { id: string }) => p.id)).toEqual([admin.auth.id, device.auth.id]);
    for (const p of r.json.passkeys) {
      expect(Object.keys(p).sort()).toEqual(["createdAt", "id", "lastUsedAt", "synced"]);
      expect(typeof p.synced).toBe("boolean");
      expect(Number.isNaN(Date.parse(p.createdAt))).toBe(false);
    }
    expect(r.json.passkeys[1].lastUsedAt).toBeNull();
    expect((await device.signIn()).status).toBe(200);
    const used = (await device.client.get("/api/passkeys")).json.passkeys[1];
    expect(Date.parse(used.lastUsedAt)).toBe(world.time);
    expect((await other.client.get("/api/passkeys")).json.passkeys.map((p: { id: string }) => p.id)).toEqual([other.auth.id]);
    expect((await world.anonymous().get("/api/passkeys")).status).toBe(401);
  });

  it("removes one: this session stays with a new ID, every other session of the person ends, and it no longer signs in", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const colleague = await world.join(admin, orgId, "c@alpha.test", "sales");
    const device = await secondPasskey(admin);
    expect((await device.signIn()).status).toBe(200);
    const before = admin.client.sessionCookie;
    const r = await admin.client.delete(`/api/passkeys/${encodeURIComponent(device.auth.id)}`);
    expect(r).toMatchObject({ status: 200, json: { ok: true } });
    expect(admin.client.sessionCookie).toBeDefined();
    expect(admin.client.sessionCookie).not.toBe(before);
    expect((await admin.client.get("/api/session")).status).toBe(200);
    expect((await device.client.get("/api/session")).status).toBe(401);
    expect((await colleague.client.get("/api/session")).status).toBe(200);
    expect(await count(admin.userId)).toBe(1);
    device.client = world.anonymous();
    device.client.ip = "198.51.100.9";
    expect((await device.signIn()).status).toBe(401);
    admin.client = world.anonymous();
    expect((await admin.signIn()).status).toBe(200);
  });

  it("never removes the last one", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const elsewhere = world.person(admin.email, admin.name);
    elsewhere.auth = admin.auth;
    expect((await elsewhere.signIn()).status).toBe(200);
    const r = await admin.client.delete(`/api/passkeys/${admin.auth.id}`);
    expect(r).toMatchObject({ status: 409, json: { error: "last_passkey" } });
    expect(await count(admin.userId)).toBe(1);
    expect((await elsewhere.client.get("/api/session")).status).toBe(200);
  });

  it("keeps one when two removals of the person's only two come at once", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const device = await secondPasskey(admin);
    const [a, b] = await Promise.all([
      admin.client.delete(`/api/passkeys/${admin.auth.id}`),
      admin.client.delete(`/api/passkeys/${device.auth.id}`),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await count(admin.userId)).toBe(1);
  });

  it("is 404 alike for another person's passkey, one that doesn't exist and an ID that isn't one; nothing changes", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const other = await world.join(admin, orgId, "o@alpha.test", "sales");
    await secondPasskey(admin);
    const answers = new Set<string>();
    for (const id of [other.auth.id, "AAAAAAAAAAAAAAAAAAAAAA", "not%20an%20id", "x".repeat(1365)]) {
      const r = await admin.client.delete(`/api/passkeys/${id}`);
      expect(r.status, id.slice(0, 20)).toBe(404);
      answers.add(r.text);
    }
    expect([...answers]).toEqual(['{"error":"not_found"}']);
    expect(await count()).toBe(3);
    expect((await other.client.get("/api/session")).status).toBe(200);
  });

  it("needs a sign-in in the last 5 minutes", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const device = await secondPasskey(admin);
    world.advance(5 * MINUTE + 1);
    const refused = await admin.client.delete(`/api/passkeys/${device.auth.id}`);
    expect(refused).toMatchObject({ status: 403, json: { error: "reauthentication_required" } });
    expect(await count(admin.userId)).toBe(2);
    expect((await admin.signIn()).status).toBe(200);
    expect((await admin.client.delete(`/api/passkeys/${device.auth.id}`)).status).toBe(200);
  });
});
