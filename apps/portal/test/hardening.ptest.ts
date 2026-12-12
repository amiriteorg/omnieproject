// The findings of the security review of W3: each test here failed against the code it was written for.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { truncateIp } from "../src/log.ts";
import { createWorld, tokenOf, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

const MINUTE = 60_000;

describe("truncated addresses", () => {
  it("parse IPv6 to eight groups before taking the /48, compressed forms included", () => {
    expect(truncateIp("2001:db8::5:1")).toBe("2001:db8:0::");
    expect(truncateIp("2001:db8:abcd::1")).toBe("2001:db8:abcd::");
    expect(truncateIp("2001:0db8:85a3:08d3:1319:8a2e:0370:7348")).toBe("2001:db8:85a3::");
    expect(truncateIp("2001:DB8:ABCD:1::")).toBe("2001:db8:abcd::");
    expect(truncateIp("::1")).toBe("0:0:0::");
    expect(truncateIp("::")).toBe("0:0:0::");
    expect(truncateIp("fe80::1%eth0")).toBe("fe80:0:0::");
  });

  it("map an IPv4-mapped IPv6 address to the IPv4 /24, never the full address", () => {
    expect(truncateIp("::ffff:203.0.113.77")).toBe("203.0.113.0");
    expect(truncateIp("::FFFF:203.0.113.77")).toBe("203.0.113.0");
    expect(truncateIp("::ffff:cb00:714d")).toBe("203.0.113.0");
    expect(truncateIp("0:0:0:0:0:ffff:203.0.113.77")).toBe("203.0.113.0");
  });

  it("answer 'unknown' for anything that isn't an address", () => {
    for (const bad of ["1:2:3:4:5:6:7:8:9", "1::2::3", "::ffff:999.1.1.1", "999.1.1.1", "1.2.3", "gggg::1", "", "x", "2001:db8:::1"]) {
      expect(truncateIp(bad), bad).toBe("unknown");
    }
    expect(truncateIp(null)).toBe("unknown");
  });
});

describe("failed sign-ins", () => {
  it("are counted only for a real ceremony: junk posted from an address doesn't delay a real sign-in from the same /24", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const neighbour = world.anonymous();
    neighbour.ip = "203.0.113.50";
    const junk = [
      {},
      { response: {} },
      { response: { id: "x" } },
      { response: { id: "x", response: { clientDataJSON: "e30" } } },
      { response: "nonsense" },
    ];
    for (let i = 0; i < 60; i++) {
      const r = await neighbour.post("/api/auth/verify", junk[i % junk.length]);
      expect(r.status).toBe(401);
    }
    // A challenge that was never issued doesn't count either, nor a replay.
    const bogus = world.person("x@x.test");
    bogus.client = neighbour;
    for (let i = 0; i < 12; i++) {
      const r = await bogus.client.post("/api/auth/verify", {
        response: await bogus.auth.get({ challenge: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }),
      });
      expect(r.status).toBe(401);
    }
    admin.client = world.anonymous();
    admin.client.ip = "203.0.113.60"; // the same /24
    expect((await admin.signIn()).status).toBe(200);
    expect((await world.env.DB.prepare("SELECT count(*) AS n FROM failure_counters").first<{ n: number }>())?.n).toBe(0);
  });

  it("delay the failing credential from that address, and no other credential and no other address", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const other = await world.join(admin, orgId, "o@alpha.test", "sales");
    admin.client = world.anonymous();
    other.client = world.anonymous();
    expect((await admin.signIn({ badSignature: true })).status).toBe(401);
    // The very same credential, from the same /24, has to wait; its start is not refused, its verification is.
    const start = await admin.client.post("/api/auth/options", {});
    expect(start.status).toBe(200);
    const again = await admin.client.post("/api/auth/verify", { response: await admin.auth.get(start.json.options) });
    expect(again).toMatchObject({ status: 429, json: { error: "too_many_attempts", retryAfter: 1 } });
    // Another credential on the same /24 is not held up.
    expect((await other.signIn()).status).toBe(200);
    // The same credential from another address is not either.
    admin.client.ip = "198.51.77.7";
    expect((await admin.signIn()).status).toBe(200);
    // And after the wait, from the first address.
    world.advance(1000);
    admin.client = world.anonymous();
    expect((await admin.signIn()).status).toBe(200);
  });

  it("have a looser hard cap per /24: ten failed ceremonies on real credentials in ten minutes refuse the next start, for that /24 only", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const members = [admin];
    for (let i = 0; i < 9; i++) members.push(await world.join(admin, orgId, `m${i}@alpha.test`, "sales"));
    const client = world.anonymous();
    for (const member of members) {
      member.client = client;
      expect((await member.signIn({ badSignature: true })).status).toBe(401);
    }
    const refused = await client.post("/api/auth/options", {});
    expect(refused.status).toBe(429);
    expect(refused.json.retryAfter).toBeGreaterThan(0);
    expect(refused.json.retryAfter).toBeLessThanOrEqual(600);
    const elsewhere = world.anonymous();
    elsewhere.ip = "198.51.88.8";
    expect((await elsewhere.post("/api/auth/options", {})).status).toBe(200);
    world.advance(10 * MINUTE);
    expect((await client.post("/api/auth/options", {})).status).toBe(200);
  });
});

describe("sign-in start", () => {
  it("takes no address: one in the body is ignored and no counter is kept for it", async () => {
    const client = world.anonymous();
    for (let i = 0; i < 8; i++) expect((await client.post("/api/auth/options", { email: "same@alpha.test" })).status).toBe(200);
    const keys = (await world.env.DB.prepare("SELECT key FROM rate_limits").all<{ key: string }>()).results.map((r) => r.key);
    expect(keys).toEqual(["signin-ip:203.0.113.0"]);
  });
});

describe("an invitation", () => {
  it("is claimed in the same transaction as what uses it: a failing insert leaves it usable", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const first = tokenOf(
      (await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "a@alpha.test", role: "sales" })).json.link,
    );
    const second = tokenOf(
      (await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "b@alpha.test", role: "sales" })).json.link,
    );
    const a = world.person("a@alpha.test");
    expect((await a.accept(first)).status).toBe(200);
    // The same passkey presented for the second invitation: its credential ID is already taken, so the insert fails.
    const b = world.person("b@alpha.test");
    b.auth = a.auth;
    const refused = await b.accept(second);
    expect(refused).toMatchObject({ status: 400, json: { error: "invitation_unavailable" } });
    expect(await world.env.DB.prepare("SELECT used_at FROM invitations WHERE email = 'b@alpha.test'").first()).toEqual({ used_at: null });
    expect((await world.env.DB.prepare("SELECT count(*) AS n FROM users WHERE email = 'b@alpha.test'").first<{ n: number }>())?.n).toBe(0);
    // With a passkey of their own the person gets in with the same link.
    const retry = world.person("b@alpha.test");
    expect((await retry.accept(second)).status).toBe(200);
  });

  it("a recovery whose batch fails keeps the person's sessions and passkeys, and the link", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const member = await world.join(admin, orgId, "m@alpha.test", "finance");
    const token = tokenOf((await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "m@alpha.test" })).json.link);
    const device = world.person("m@alpha.test");
    device.auth = admin.auth; // a credential ID that already exists for someone else
    expect((await device.accept(token)).status).toBe(400);
    expect(
      (await world.env.DB.prepare("SELECT count(*) AS n FROM sessions WHERE user_id = ?1").bind(member.userId).first<{ n: number }>())?.n,
    ).toBe(1);
    expect(
      (
        await world.env.DB.prepare("SELECT count(*) AS n FROM passkey_credentials WHERE user_id = ?1")
          .bind(member.userId)
          .first<{ n: number }>()
      )?.n,
    ).toBe(1);
    expect((await world.person("m@alpha.test").accept(token)).status).toBe(200);
  });
});

describe("caching", () => {
  it("never marks the sign-in page immutable: a navigation to /assets/x without a session gets no-store", async () => {
    const client = world.anonymous();
    for (const path of ["/assets/x", "/assets/index-abc12345.js", "/assets/omnie_wasm_bg-abc12345.wasm"]) {
      const page = await client.get(path, { accept: "text/html" });
      expect(page.status, path).toBe(200);
      expect(page.text, path).toContain("/_portal/signin.js");
      expect(page.headers.get("cache-control"), path).toBe("no-store");
      const refused = await client.get(path);
      expect(refused.status, path).toBe(401);
      expect(refused.headers.get("cache-control"), path).toBe("no-store");
    }
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    expect((await admin.client.get("/assets/index-abc12345.js")).headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect((await admin.client.get("/assets/missing.js")).headers.get("cache-control")).toBe("no-store");
    expect((await admin.client.get("/_portal/signin.js")).headers.get("cache-control")).toBe("no-store");
    expect([...(await client.get("/assets/x", { accept: "text/html" })).headers.keys()]).not.toContain("x-portal-immutable");
  });
});

describe("administrator actions", () => {
  it("need a sign-in in the last 5 minutes: invite, start a recovery, change a role", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const member = await world.join(admin, orgId, "m@alpha.test", "sales");
    const act = {
      invite: () => admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "n@alpha.test", role: "sales" }),
      recovery: () => admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "m@alpha.test" }),
      role: () => admin.client.patch(`/api/organizations/${orgId}/members/${member.userId}`, { role: "finance" }),
    };
    world.advance(5 * MINUTE + 1000);
    for (const [name, run] of Object.entries(act)) {
      expect(await run(), name).toMatchObject({ status: 403, json: { error: "reauthentication_required" } });
    }
    expect((await world.env.DB.prepare("SELECT count(*) AS n FROM invitations").first<{ n: number }>())?.n).toBe(2); // the two that made the administrator and the member
    expect(
      (await world.env.DB.prepare("SELECT role FROM memberships WHERE user_id = ?1").bind(member.userId).first<{ role: string }>())?.role,
    ).toBe("sales");
    // The refusals took nothing from the day's quota. A fresh sign-in lets them through.
    expect((await admin.signIn()).status).toBe(200);
    expect((await act.invite()).status).toBe(201);
    expect((await act.recovery()).status).toBe(201);
    expect((await act.role()).status).toBe(200);
    // Just inside the five minutes still works; reading the member list is not held to it.
    world.advance(4 * MINUTE + 59_000);
    expect((await act.invite()).status).toBe(201);
    world.advance(2000);
    expect((await admin.client.get(`/api/organizations/${orgId}/members`)).status).toBe(200);
  });

  it("tell a non-administrator they are forbidden, not that they should sign in again", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const member = await world.join(admin, orgId, "m@alpha.test", "sales");
    world.advance(10 * MINUTE);
    const r = await member.client.post(`/api/organizations/${orgId}/invitations`, { email: "n@alpha.test", role: "sales" });
    expect(r).toMatchObject({ status: 403, json: { error: "forbidden" } });
  });
});

describe("request bodies", () => {
  it("are read in bytes with a bound: too large by Content-Length or by length, multi-byte text included, is refused", async () => {
    const client = world.anonymous();
    const big = { pad: "x".repeat(20_000) };
    expect((await client.post("/api/auth/options", big)).status).toBe(400);
    // 9,000 two-byte characters are 9,000 characters but 18,000 bytes.
    expect((await client.post("/api/auth/options", { pad: "æ".repeat(9_000) })).status).toBe(400);
    const declared = await client.request("/api/auth/options", { json: {}, headers: { "content-length": "999999" } });
    expect(declared.status).toBe(400);
    expect((await client.post("/api/auth/options", { pad: "x".repeat(1_000) })).status).toBe(200);
  });
});

describe("a throw after a cookie was set", () => {
  it("still sends the cookie, so a rotation doesn't sign the person out", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const real = console.log;
    let armed = true;
    console.log = (...args: unknown[]) => {
      if (armed && String(args[0]).includes('"signout_everywhere"')) throw new Error("log sink down");
      real(...args);
    };
    try {
      const r = await admin.client.post("/api/session/signout-everywhere");
      armed = false;
      expect(r.status).toBe(500);
      expect(r.setCookies.join()).toMatch(/__Host-omnie_session=; .*Max-Age=0/);
    } finally {
      console.log = real;
    }
    expect((await admin.client.get("/api/session")).status).toBe(401);
  });
});

describe("the caps of failed ceremonies", () => {
  it("count only credentials that exist: ten unknown credential IDs don't block a real sign-in from the /24, ten bad signatures on real ones do", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const members = [admin];
    for (let i = 0; i < 9; i++) members.push(await world.join(admin, orgId, `m${i}@alpha.test`, "sales"));
    const client = world.anonymous();
    for (let i = 0; i < 10; i++) {
      const stranger = world.person(`s${i}@x.test`);
      stranger.client = client;
      expect((await stranger.signIn()).status).toBe(401);
    }
    // Ten failed ceremonies, none with a credential the portal knows: the /24 still signs in.
    const real = members[0];
    if (!real) throw new Error("no member");
    real.client = client;
    expect((await real.signIn()).status).toBe(200);
    world.advance(10 * MINUTE + 1000);
    // Ten bad signatures, each on a credential that exists: the next start from the /24 is refused.
    const second = world.anonymous();
    for (const member of members) {
      member.client = second;
      expect((await member.signIn({ badSignature: true })).status).toBe(401);
    }
    const refused = await second.post("/api/auth/options", {});
    expect(refused.status).toBe(429);
  });

  it("give unknown credentials a cap of their own, much higher: 100 per /24 per 10 minutes", async () => {
    const client = world.anonymous();
    await world.env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES ('fail-unknown-cap:203.0.113.0', ?1, 100)")
      .bind(world.time)
      .run();
    const refused = await client.post("/api/auth/options", {});
    expect(refused.status).toBe(429);
    expect(refused.json.retryAfter).toBeLessThanOrEqual(600);
    client.ip = "198.51.1.1";
    expect((await client.post("/api/auth/options", {})).status).toBe(200);
    world.advance(10 * MINUTE);
    client.ip = "203.0.113.9";
    expect((await client.post("/api/auth/options", {})).status).toBe(200);
  });
});

describe("junk posted to the verify route", () => {
  it("is throttled per /24 (300 per 10 minutes), without holding up a real sign-in", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const neighbour = world.anonymous();
    neighbour.ip = "203.0.113.50";
    for (let i = 0; i < 300; i++) expect((await neighbour.post("/api/auth/verify", {})).status, `junk ${i}`).toBe(401);
    const over = await neighbour.post("/api/auth/verify", {});
    expect(over.status).toBe(429);
    expect(over.json.retryAfter).toBeGreaterThan(0);
    expect(over.json.retryAfter).toBeLessThanOrEqual(600);
    // A challenge that was never issued is junk too, and is throttled alike.
    const bogus = world.person("x@x.test");
    bogus.client = neighbour;
    expect(
      (
        await neighbour.post("/api/auth/verify", {
          response: await bogus.auth.get({ challenge: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }),
        })
      ).status,
    ).toBe(429);
    // The real sign-in from the same /24 is not.
    admin.client = world.anonymous();
    admin.client.ip = "203.0.113.60";
    expect((await admin.signIn()).status).toBe(200);
    // Another /24 is not affected, and the window ends.
    const elsewhere = world.anonymous();
    elsewhere.ip = "198.51.2.2";
    expect((await elsewhere.post("/api/auth/verify", {})).status).toBe(401);
    world.advance(10 * MINUTE);
    expect((await neighbour.post("/api/auth/verify", {})).status).toBe(401);
  });
});

describe("a response from the assets service", () => {
  it("can't mark a public file as immutable, even if it carries the internal marker", async () => {
    const original = world.env.ASSETS;
    world.env.ASSETS = {
      async fetch(): Promise<Response> {
        return new Response("body{}", {
          headers: {
            "content-type": "text/css",
            "x-portal-immutable": "immutable",
            "cache-control": "public, max-age=31536000, immutable",
          },
        });
      },
    } as unknown as Fetcher;
    try {
      const client = world.anonymous();
      for (const path of ["/_portal/signin.css", "/invite"]) {
        const r = await client.get(path);
        expect(r.status, path).toBe(200);
        expect(r.headers.get("cache-control"), path).toBe("no-store");
        expect([...r.headers.keys()], path).not.toContain("x-portal-immutable");
      }
      const page = await client.get("/assets/x", { accept: "text/html" });
      expect(page.headers.get("cache-control")).toBe("no-store");
    } finally {
      world.env.ASSETS = original;
    }
  });
});
