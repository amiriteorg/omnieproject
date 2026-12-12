import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../src/util.ts";
import { createWorld, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

const MINUTE = 60_000;
const failures = async (key: string): Promise<number> =>
  (await world.env.DB.prepare("SELECT failures FROM failure_counters WHERE key = ?1").bind(key).first<{ failures: number }>())?.failures ??
  0;

describe("sign-in starts", () => {
  it("are 20 per truncated address per 10 minutes, then refused with a wait time, and another /24 is unaffected", async () => {
    const client = world.anonymous();
    for (let i = 0; i < 20; i++) expect((await client.post("/api/auth/options", {})).status).toBe(200);
    const refused = await client.post("/api/auth/options", {});
    expect(refused.status).toBe(429);
    expect(refused.json.error).toBe("too_many_attempts");
    expect(refused.json.retryAfter).toBeGreaterThan(0);
    expect(refused.json.retryAfter).toBeLessThanOrEqual(600);
    expect(refused.headers.get("retry-after")).toBe(String(refused.json.retryAfter));
    client.ip = "203.0.114.9";
    expect((await client.post("/api/auth/options", {})).status).toBe(200);
    client.ip = "203.0.113.200"; // the first /24 again
    expect((await client.post("/api/auth/options", {})).status).toBe(429);
    world.advance(10 * MINUTE);
    expect((await client.post("/api/auth/options", {})).status).toBe(200);
  });

  it("answer every caller alike, with an address in the body or without", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const answer = async (body: object) => {
      const r = await world.anonymous().post("/api/auth/options", body);
      return [r.status, Object.keys(r.json).sort().join(), Object.keys(r.json.options).sort().join()];
    };
    expect(await answer({ email: admin.email })).toEqual(await answer({ email: "nobody@alpha.test" }));
    expect(await answer({})).toEqual(await answer({ email: admin.email }));
  });
});

describe("failed sign-ins", () => {
  const key = (ip: string, credentialId: string) => sha256Hex(credentialId).then((h) => `fail:${ip}:${h}`);

  it("add a growing delay for the failing credential from the failing address: 1 s, 2 s, 4 s ... and never block anyone else", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    admin.client = world.anonymous();
    const waits: number[] = [];
    for (let i = 0; i < 5; i++) {
      expect((await admin.signIn({ badSignature: true })).status).toBe(401);
      const start = await admin.client.post("/api/auth/options", {});
      expect(start.status).toBe(200);
      const held = await admin.client.post("/api/auth/verify", { response: await admin.auth.get(start.json.options) });
      expect(held.status).toBe(429);
      waits.push(held.json.retryAfter);
      world.advance(held.json.retryAfter * 1000);
    }
    expect(waits).toEqual([1, 2, 4, 8, 16]);
    // Another address signs in at once, with the very credential the first address failed with.
    const elsewhere = world.anonymous();
    elsewhere.ip = "198.51.77.7";
    admin.client = elsewhere;
    expect((await admin.signIn()).status).toBe(200);
  });

  it("never lock the account: after the wait, the right passkey signs in from the same address, and the delay is forgotten", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    admin.client = world.anonymous();
    for (let i = 0; i < 6; i++) {
      await admin.signIn({ badSignature: true });
      world.advance(61_000);
    }
    expect((await admin.signIn()).status).toBe(200);
    expect(await failures(await key("203.0.113.0", admin.auth.id))).toBe(0);
    // Right after a failure the same credential from the same address has to wait, and so does the verify step of a second try.
    admin.client = world.anonymous();
    expect((await admin.signIn({ badSignature: true })).status).toBe(401);
    expect((await admin.signIn()).status).toBe(429);
    world.advance(1000);
    expect((await admin.signIn()).status).toBe(200);
  });

  it("are forgotten after an hour without one, and the delay stops at 15 minutes", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    admin.client = world.anonymous();
    // Pretend 20 failures of this credential have come in.
    await world.env.DB.prepare("INSERT INTO failure_counters (key, failures, last_failure_at) VALUES (?1, 20, ?2)")
      .bind(await key("203.0.113.0", admin.auth.id), world.time)
      .run();
    const refused = await admin.signIn();
    expect(refused.status).toBe(429);
    expect(refused.json.retryAfter).toBe(900);
    world.advance(60 * MINUTE + 1);
    expect((await admin.signIn()).status).toBe(200);
  });

  it("count a real ceremony that fails for any reason alike: an unknown passkey, a wrong origin, a wrong signature", async () => {
    await world.organization("Alpha", "admin@alpha.test");
    const stranger = world.person("x@x.test");
    expect((await stranger.signIn()).status).toBe(401);
    expect(await failures(await key("203.0.113.0", stranger.auth.id))).toBe(1);
    expect((await stranger.signIn()).status).toBe(429);
  });
});
