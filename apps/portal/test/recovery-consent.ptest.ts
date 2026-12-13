// A recovery needs every organization's consent (W3c, docs/plans/w3c-recovery-consent.md). Most tests are negatives. Invented
// organizations, people and addresses only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONSENTED } from "../src/admission.ts";
import { randomToken, sha256Hex } from "../src/util.ts";
import { createWorld, type Person, tokenOf, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

const db = () => world.env.DB;

/** Pia, a member of Alpha (finance) and of Beta (finance, added directly), with Alpha's and Beta's administrators signed in. */
async function setup() {
  const { orgId: alpha, admin: alphaAdmin } = await world.organization("Alpha", "admin@alpha.test");
  const { orgId: beta, admin: betaAdmin } = await world.organization("Beta", "admin@beta.test");
  const pia = await world.join(alphaAdmin, alpha, "pia@alpha.test", "finance", "Pia");
  const piaId = (await pia.client.get("/api/session")).json.user.id as string;
  await db()
    .prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'finance', ?3)")
    .bind(piaId, beta, world.time)
    .run();
  return { alpha, beta, alphaAdmin, betaAdmin, pia, piaId };
}

async function recover(admin: Person, orgId: string, email: string) {
  const made = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email });
  return { made, token: made.status === 201 ? tokenOf(made.json.link) : "" };
}

const waitingFor = async (admin: Person, orgId: string) =>
  (await admin.client.get(`/api/organizations/${orgId}/recovery-consents`)).json.recoveries as { id: string; person: { id: string } }[];
const decide = (admin: Person, orgId: string, id: string, decision: string) =>
  admin.client.post(`/api/organizations/${orgId}/recovery-consents/${id}`, { decision });

describe("a recovery of a person in several organizations", () => {
  it("waits for the other organization's consent, then completes; nothing is revoked before", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin, pia, piaId } = await setup();
    const { token } = await recover(alphaAdmin, alpha, "pia@alpha.test");
    const blocked = await world.anonymous().post("/api/invitations/accept/options", { token });
    expect(blocked.status).toBe(409);
    expect(blocked.json.error).toBe("consent_pending");
    expect((await pia.client.get("/api/session")).status).toBe(200);
    const list = await waitingFor(betaAdmin, beta);
    expect(list.map((r) => r.person.id)).toEqual([piaId]);
    expect(JSON.stringify(list)).not.toContain("Alpha");
    expect((await decide(betaAdmin, beta, list[0]?.id ?? "", "consent")).status).toBe(200);
    expect(await waitingFor(betaAdmin, beta)).toEqual([]);
    const again = world.person("pia@alpha.test", "Pia");
    expect((await again.accept(token)).status).toBe(200);
    expect((await pia.client.get("/api/session")).status).toBe(401);
  });

  it("a refusal voids it: the link never completes, and no completion is logged", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin, pia } = await setup();
    const { token } = await recover(alphaAdmin, alpha, "pia@alpha.test");
    const id = (await waitingFor(betaAdmin, beta))[0]?.id ?? "";
    expect((await decide(betaAdmin, beta, id, "refuse")).status).toBe(200);
    const attempt = await world.anonymous().post("/api/invitations/accept/options", { token });
    expect(attempt.json.error).toBe("invitation_unavailable");
    expect((await pia.client.get("/api/session")).status).toBe(200);
    expect(
      await db().prepare("SELECT used_at, voided_at IS NOT NULL AS voided FROM invitations WHERE purpose = 'recovery'").first(),
    ).toEqual({
      used_at: null,
      voided: 1,
    });
    expect(world.logs.join("\n")).not.toContain('"event":"recovery_complete"');
    // Decided already: the same answer as anything else that may not be decided.
    expect((await decide(betaAdmin, beta, id, "consent")).status).toBe(404);
  });

  it("a suspended membership counts: its organization consents too", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin, piaId } = await setup();
    await db().prepare("UPDATE memberships SET suspended_at = ?3 WHERE user_id = ?1 AND org_id = ?2").bind(piaId, beta, world.time).run();
    const { token } = await recover(alphaAdmin, alpha, "pia@alpha.test");
    expect((await world.anonymous().post("/api/invitations/accept/options", { token })).json.error).toBe("consent_pending");
    expect((await waitingFor(betaAdmin, beta)).length).toBe(1);
  });

  it("follows the memberships as they are: one joined during the wait waits, one removed doesn't, one re-added waits again", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin, piaId } = await setup();
    const { token } = await recover(alphaAdmin, alpha, "pia@alpha.test");
    const id = (await waitingFor(betaAdmin, beta))[0]?.id ?? "";
    await decide(betaAdmin, beta, id, "consent");
    // Pia joins Gamma during the wait: Gamma must consent too.
    const { orgId: gamma, admin: gammaAdmin } = await world.organization("Gamma", "admin@gamma.test");
    await db()
      .prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'sales', ?3)")
      .bind(piaId, gamma, world.time)
      .run();
    expect((await world.anonymous().post("/api/invitations/accept/options", { token })).json.error).toBe("consent_pending");
    // Removed from Gamma: no longer needed.
    await db().prepare("DELETE FROM memberships WHERE user_id = ?1 AND org_id = ?2").bind(piaId, gamma).run();
    expect((await world.anonymous().post("/api/invitations/accept/options", { token })).status).toBe(200);
    // Beta removes and adds Pia again: Beta's earlier consent was for the old membership.
    world.advance(1000);
    await db().batch([
      db().prepare("DELETE FROM memberships WHERE user_id = ?1 AND org_id = ?2").bind(piaId, beta),
      db()
        .prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'finance', ?3)")
        .bind(piaId, beta, world.time),
    ]);
    expect((await world.anonymous().post("/api/invitations/accept/options", { token })).json.error).toBe("consent_pending");
    expect(gammaAdmin).toBeDefined();
  });

  it("checks consent again at verify, after the options were given", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin, piaId } = await setup();
    const { token } = await recover(alphaAdmin, alpha, "pia@alpha.test");
    await decide(betaAdmin, beta, (await waitingFor(betaAdmin, beta))[0]?.id ?? "", "consent");
    const pia = world.person("pia@alpha.test", "Pia");
    const start = await pia.client.post("/api/invitations/accept/options", { token });
    expect(start.status).toBe(200);
    const response = await pia.auth.create(start.json.options);
    const { orgId: gamma } = await world.organization("Gamma", "admin@gamma.test");
    await db()
      .prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'sales', ?3)")
      .bind(piaId, gamma, world.time)
      .run();
    const done = await pia.client.post("/api/invitations/accept/verify", { token, response });
    expect(done.status).toBe(409);
    expect(done.json.error).toBe("consent_pending");
    expect(await db().prepare("SELECT used_at FROM invitations WHERE purpose = 'recovery'").first()).toEqual({ used_at: null });
  });
});

describe("who may decide", () => {
  it("never the person themselves, even as the other organization's administrator; never a non-administrator", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin, pia, piaId } = await setup();
    await db().prepare("UPDATE memberships SET role = 'organization-admin' WHERE user_id = ?1 AND org_id = ?2").bind(piaId, beta).run();
    const member = await world.join(betaAdmin, beta, "ole@beta.test", "finance", "Ole");
    const { token } = await recover(alphaAdmin, alpha, "pia@alpha.test");
    const id = (await waitingFor(betaAdmin, beta))[0]?.id ?? "";
    // Pia, signed in to Beta as its administrator: the recovery about her isn't listed, and can't be decided.
    await pia.client.post("/api/session/organization", { organizationId: beta });
    expect(await waitingFor(pia, beta)).toEqual([]);
    expect((await decide(pia, beta, id, "consent")).status).toBe(404);
    world.advance(6 * 60_000);
    expect((await decide(pia, beta, id, "consent")).status).toBe(404);
    expect((await decide(member, beta, id, "consent")).status).toBe(404);
    expect((await world.anonymous().post("/api/invitations/accept/options", { token })).json.error).toBe("consent_pending");
  });

  it("the starting organization can't consent for itself, and every refusal of eligibility is the same 404", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin } = await setup();
    await recover(alphaAdmin, alpha, "pia@alpha.test");
    const id = (await waitingFor(betaAdmin, beta))[0]?.id ?? "";
    expect(await waitingFor(alphaAdmin, alpha)).toEqual([]);
    const answers = [
      await decide(alphaAdmin, alpha, id, "consent"),
      await decide(betaAdmin, beta, crypto.randomUUID(), "consent"),
      await decide(betaAdmin, beta, "not-an-id", "consent"),
      await decide(alphaAdmin, beta, id, "consent"),
    ];
    for (const a of answers) {
      expect(a.status).toBe(404);
      expect(a.json).toEqual({ error: "not_found" });
    }
  });

  it("an eligible administrator with a stale sign-in is asked to sign in again", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin } = await setup();
    await recover(alphaAdmin, alpha, "pia@alpha.test");
    const id = (await waitingFor(betaAdmin, beta))[0]?.id ?? "";
    world.advance(6 * 60_000);
    const stale = await decide(betaAdmin, beta, id, "consent");
    expect(stale.status).toBe(403);
    expect(stale.json.error).toBe("reauthentication_required");
  });

  it("an organization's decisions are limited to 100 a day", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin } = await setup();
    await recover(alphaAdmin, alpha, "pia@alpha.test");
    const id = (await waitingFor(betaAdmin, beta))[0]?.id ?? "";
    await db()
      .prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 100)")
      .bind(`consents:${beta}`, world.time)
      .run();
    expect((await decide(betaAdmin, beta, id, "consent")).status).toBe(429);
  });
});

describe("starting, expiry and the operator", () => {
  it("one open recovery per person per starting organization; another organization may start its own", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin } = await setup();
    expect((await recover(alphaAdmin, alpha, "pia@alpha.test")).made.status).toBe(201);
    const second = await recover(alphaAdmin, alpha, "pia@alpha.test");
    expect(second.made.status).toBe(409);
    expect(second.made.json.error).toBe("recovery_open");
    expect((await recover(betaAdmin, beta, "pia@alpha.test")).made.status).toBe(201);
  });

  it("an expired recovery isn't listed and can't be decided", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin } = await setup();
    await recover(alphaAdmin, alpha, "pia@alpha.test");
    const id = (await waitingFor(betaAdmin, beta))[0]?.id ?? "";
    world.advance(72 * 3600_000 + 1);
    await betaAdmin.signIn();
    expect(await waitingFor(betaAdmin, beta)).toEqual([]);
    expect((await decide(betaAdmin, beta, id, "consent")).status).toBe(404);
  });

  it("the operator's recovery isn't held: its consent was collected outside the portal", async () => {
    const { alpha, piaId } = await setup();
    const token = randomToken(32);
    await db()
      .prepare(
        `INSERT INTO invitations (id, token_hash, purpose, org_id, email, user_id, invited_by, by_operator, created_at, expires_at)
         VALUES (?1, ?2, 'recovery', ?3, 'pia@alpha.test', ?4, 'operator:OR-T', 1, ?5, ?6)`,
      )
      .bind(crypto.randomUUID(), await sha256Hex(token), alpha, piaId, world.time, world.time + 24 * 3600_000)
      .run();
    expect((await world.person("pia@alpha.test", "Pia").accept(token)).status).toBe(200);
  });

  it("deleting an organization deletes its decisions; nothing logged names an address", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin } = await setup();
    await recover(alphaAdmin, alpha, "pia@alpha.test");
    await decide(betaAdmin, beta, (await waitingFor(betaAdmin, beta))[0]?.id ?? "", "consent");
    await db().prepare("DELETE FROM organizations WHERE id = ?1").bind(beta).run();
    expect(await db().prepare("SELECT count(*) AS n FROM recovery_consents").first()).toEqual({ n: 0 });
    expect(world.logs.join("\n")).not.toContain("pia@alpha.test");
  });
});

describe("the claim's own consent rule", () => {
  // The checks before a ceremony stop the same cases first, so this is the rule the claims (auth.ts, microsoft.ts) carry, run on its
  // own: it is what holds if a refusal or a new membership lands between those checks and the claim.
  it("refuses to claim a recovery that still waits, and claims one that doesn't", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin } = await setup();
    await recover(alphaAdmin, alpha, "pia@alpha.test");
    const claim = (now: number) =>
      db().prepare(`UPDATE invitations SET used_at = ?1 WHERE purpose = 'recovery' AND used_at IS NULL AND ${CONSENTED}`).bind(now).run();
    expect((await claim(world.time)).meta.changes).toBe(0);
    await decide(betaAdmin, beta, (await waitingFor(betaAdmin, beta))[0]?.id ?? "", "consent");
    expect((await claim(world.time)).meta.changes).toBe(1);
  });
});

describe("after the security review", () => {
  it("a refusal and a consent at once: the recovery ends voided, and the refusal is kept", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin } = await setup();
    // A second administrator of Beta.
    const second = await world.join(betaAdmin, beta, "bo@beta.test", "organization-admin", "Bo");
    await recover(alphaAdmin, alpha, "pia@alpha.test");
    const id = (await waitingFor(betaAdmin, beta))[0]?.id ?? "";
    await Promise.all([decide(betaAdmin, beta, id, "refuse"), decide(second, beta, id, "consent")]);
    const after = await db()
      .prepare(
        "SELECT i.voided_at IS NOT NULL AS voided, c.decision FROM invitations i JOIN recovery_consents c ON c.invitation_id = i.id WHERE i.id = ?1",
      )
      .bind(id)
      .first();
    expect(after).toEqual({ voided: 1, decision: "refuse" });
  });

  it("a consent sent after a refusal doesn't replace it", async () => {
    const { alpha, beta, alphaAdmin, betaAdmin } = await setup();
    const second = await world.join(betaAdmin, beta, "bo@beta.test", "organization-admin", "Bo");
    await recover(alphaAdmin, alpha, "pia@alpha.test");
    const id = (await waitingFor(betaAdmin, beta))[0]?.id ?? "";
    expect((await decide(betaAdmin, beta, id, "refuse")).status).toBe(200);
    expect((await decide(second, beta, id, "consent")).status).toBe(404);
    expect(await db().prepare("SELECT decision FROM recovery_consents WHERE invitation_id = ?1").bind(id).first()).toEqual({
      decision: "refuse",
    });
  });

  it("a bad decision from someone who may not decide is the same 404, not a 400", async () => {
    const { alpha, beta, alphaAdmin } = await setup();
    await recover(alphaAdmin, alpha, "pia@alpha.test");
    const id = (await db().prepare("SELECT id FROM invitations WHERE purpose = 'recovery'").first<{ id: string }>())?.id ?? "";
    expect((await decide(alphaAdmin, beta, id, "maybe")).status).toBe(404);
  });
});
