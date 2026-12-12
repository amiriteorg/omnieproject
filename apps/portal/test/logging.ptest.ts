import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { truncateIp } from "../src/log.ts";
import { createWorld, tokenOf, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

describe("the log", () => {
  it("carries IDs, the event, its result and the time, and no email, name, token, code, state, challenge or cookie", async () => {
    const secretName = "Hemmelig Navnesen";
    const { orgId, admin } = await world.organization("Alpha Secret Org", "boss.secret@alpha.test");
    const invitation = await admin.client.post(`/api/organizations/${orgId}/invitations`, {
      email: "invitee.secret@alpha.test",
      role: "finance",
    });
    const token = tokenOf(invitation.json.link);
    const invitee = world.person("invitee.secret@alpha.test", secretName);
    const start = await invitee.client.post("/api/invitations/accept/options", { token, displayName: secretName });
    const challenge = start.json.options.challenge as string;
    await invitee.client.post("/api/invitations/accept/verify", { token, response: await invitee.auth.create(start.json.options) });
    invitee.userId = (await invitee.client.get("/api/session")).json.user.id;
    const cookie = invitee.client.sessionCookie ?? "?";
    // Failures, refusals, limits, recovery, removal: the events with the most to leak.
    await world.anonymous().post("/api/invitations/accept/options", { token: "wrong-token-value-secret", displayName: secretName });
    await world.anonymous().post("/api/auth/options", { email: "probe.secret@alpha.test" });
    const outsider = world.person("probe.secret@alpha.test");
    outsider.client.ip = "192.0.2.77";
    await outsider.signIn();
    await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "invitee.secret@alpha.test" });
    await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "unknown.secret@alpha.test" });
    await admin.client.post("/api/session/organization", { organizationId: crypto.randomUUID() });
    await invitee.client.request("/api/session/signout", { method: "POST", headers: { origin: "https://evil.example" }, bare: true });
    await admin.client.delete(`/api/organizations/${orgId}/members/${invitee.userId}`);
    await admin.client.post("/api/session/signout-everywhere");

    const lines = world.logs;
    expect(lines.length).toBeGreaterThan(10);
    const text = lines.join("\n").toLowerCase();
    for (const secret of [
      "secret",
      "@",
      secretName.toLowerCase(),
      "hemmelig",
      token.toLowerCase(),
      challenge.toLowerCase(),
      cookie.toLowerCase(),
      "alpha",
      "code",
      "state",
      "nonce",
      "password",
    ]) {
      expect(text, secret).not.toContain(secret);
    }
    for (const line of lines) {
      const entry = JSON.parse(line) as Record<string, unknown>;
      expect(
        Object.keys(entry).every((k) => ["t", "event", "user", "org", "result", "ip"].includes(k)),
        line,
      ).toBe(true);
      expect(typeof entry.event).toBe("string");
      expect(["ok", "refused", "failed", "limited", "noop"]).toContain(entry.result);
      expect(new Date(entry.t as string).toISOString()).toBe(entry.t);
      if (entry.ip !== undefined) expect(entry.ip).toMatch(/^(\d+\.\d+\.\d+\.0|unknown|[0-9a-f:]*::)$/);
      for (const id of [entry.user, entry.org]) if (id !== undefined) expect(id).toMatch(/^[0-9a-f-]{36}$/);
    }
    const events = new Set(lines.map((l) => (JSON.parse(l) as { event: string }).event));
    for (const event of [
      "invitation_create",
      "invitation_accept",
      "signin",
      "signin_start",
      "recovery_start",
      "csrf_refused",
      "member_remove",
      "signout_everywhere",
      "org_switch",
    ]) {
      expect(events.has(event), event).toBe(true);
    }
  });

  it("truncates addresses: an IPv4 to its /24, an IPv6 to its first 48 bits", () => {
    expect(truncateIp("203.0.113.77")).toBe("203.0.113.0");
    expect(truncateIp("2001:db8:85a3:8d3:1319:8a2e:370:7348")).toBe("2001:db8:85a3::");
    expect(truncateIp("::1")).toBe("1::");
    expect(truncateIp(null)).toBe("unknown");
    expect(truncateIp("not an address")).toBe("unknown");
  });

  it("never stores a full address or an email in the counters either", async () => {
    await world.anonymous().post("/api/auth/options", { email: "counter.secret@alpha.test" });
    const stranger = world.person("x@x.test");
    stranger.client.ip = "198.51.100.200";
    await stranger.signIn();
    const rows = JSON.stringify([
      ...(await world.env.DB.prepare("SELECT key FROM rate_limits").all()).results,
      ...(await world.env.DB.prepare("SELECT key FROM failure_counters").all()).results,
    ]);
    expect(rows).not.toContain("secret");
    expect(rows).not.toContain("@");
    expect(rows).not.toContain("198.51.100.200");
    expect(rows).toContain("198.51.100.0");
  });
});
