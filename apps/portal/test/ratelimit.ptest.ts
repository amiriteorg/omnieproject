import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
  it("are 5 per address per 10 minutes, then refused with a wait time, and another address is unaffected", async () => {
    const client = world.anonymous();
    for (let i = 0; i < 5; i++) expect((await client.post("/api/auth/options", { email: "limited@alpha.test" })).status).toBe(200);
    const refused = await client.post("/api/auth/options", { email: "limited@alpha.test" });
    expect(refused.status).toBe(429);
    expect(refused.json.error).toBe("too_many_attempts");
    expect(refused.json.retryAfter).toBeGreaterThan(0);
    expect(refused.json.retryAfter).toBeLessThanOrEqual(600);
    expect(refused.headers.get("retry-after")).toBe(String(refused.json.retryAfter));
    expect((await client.post("/api/auth/options", { email: "other@alpha.test" })).status).toBe(200);
    // The same address in other spellings is the same address.
    expect((await client.post("/api/auth/options", { email: "  LIMITED@alpha.test " })).status).toBe(429);
    world.advance(10 * MINUTE);
    expect((await client.post("/api/auth/options", { email: "limited@alpha.test" })).status).toBe(200);
  });

  it("answer a known and an unknown address alike, including when they are refused", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const shape = async (email: string) => {
      const client = world.anonymous();
      client.ip = email === admin.email ? "198.51.1.1" : "198.51.2.2";
      const out = [];
      for (let i = 0; i < 6; i++) {
        const r = await client.post("/api/auth/options", { email });
        out.push([r.status, Object.keys(r.json).sort().join(), r.json.error ?? ""]);
      }
      return out;
    };
    expect(await shape(admin.email)).toEqual(await shape("nobody@alpha.test"));
  });

  it("are also limited per truncated IP address (20 per 10 minutes), a tightening", async () => {
    const client = world.anonymous();
    for (let i = 0; i < 20; i++) expect((await client.post("/api/auth/options", {})).status).toBe(200);
    expect((await client.post("/api/auth/options", {})).status).toBe(429);
    client.ip = "203.0.114.9";
    expect((await client.post("/api/auth/options", {})).status).toBe(200);
  });
});

describe("failed sign-ins", () => {
  it("add a growing delay for the address that failed: 1 s, 2 s, 4 s ... and never block anyone else", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    admin.client = world.anonymous();
    const bad = { badSignature: true } as const;
    const waits: number[] = [];
    for (let i = 0; i < 5; i++) {
      const failed = await admin.signIn(bad);
      expect(failed.status).toBe(401);
      const refused = await admin.client.post("/api/auth/options", {});
      expect(refused.status).toBe(429);
      waits.push(refused.json.retryAfter);
      world.advance(refused.json.retryAfter * 1000);
    }
    expect(waits).toEqual([1, 2, 4, 8, 16]);
    // Another address signs in at once, with the very account the first address failed against.
    const elsewhere = world.anonymous();
    elsewhere.ip = "198.51.77.7";
    admin.client = elsewhere;
    expect((await admin.signIn()).status).toBe(200);
  });

  it("never lock the account: after the wait, the right passkey signs in from the same address, and the delay is forgotten", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    admin.client = world.anonymous();
    for (let i = 0; i < 6; i++) {
      await admin.signIn({ badSignature: true }).catch(() => null);
      world.advance(61_000); // always waits long enough to get a fresh start
    }
    expect((await admin.signIn()).status).toBe(200);
    expect(await failures("fail:203.0.113.0")).toBe(0);
    // A delay is in force right after a failure, and the verify step honours it too, not only the start.
    admin.client = world.anonymous();
    expect((await admin.signIn({ badSignature: true })).status).toBe(401);
    const start = await world.anonymous().post("/api/auth/options", {});
    expect(start.status).toBe(429);
  });

  it("are forgotten after an hour without one, and the delay stops at 15 minutes", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    admin.client = world.anonymous();
    // Pretend 20 failures have come in.
    await world.env.DB.prepare("INSERT INTO failure_counters (key, failures, last_failure_at) VALUES ('fail:203.0.113.0', 20, ?1)")
      .bind(world.time)
      .run();
    const refused = await admin.client.post("/api/auth/options", {});
    expect(refused.json.retryAfter).toBe(900);
    world.advance(60 * MINUTE + 1);
    expect((await admin.signIn()).status).toBe(200);
  });

  it("slow down a person whose sign-in fails for any reason alike: no passkey, a replay, a wrong origin", async () => {
    await world.organization("Alpha", "admin@alpha.test");
    const stranger = world.person("x@x.test");
    const start = await stranger.client.post("/api/auth/options", {});
    await stranger.client.post("/api/auth/verify", { response: await stranger.auth.get(start.json.options) });
    expect(await failures("fail:203.0.113.0")).toBe(1);
    expect((await stranger.client.post("/api/auth/verify", {})).status).toBe(429);
  });
});
