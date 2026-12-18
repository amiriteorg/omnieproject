// Links by email (ADR-0009 W7 blockers 1 to 3, src/mail.ts): with MAIL bound, an invitation or recovery link goes only to its address and
// never in the answer; a completed recovery is told to the person's address; the administrators of a person's other organizations are
// told that a recovery waits for them; and a deployed portal without mail makes no link at all. Invented organizations, people and
// addresses only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { consentMail, invitationMail } from "../src/mail.ts";
import { sha256Hex } from "../src/util.ts";
import { createWorld, ORIGIN, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

/** The token of the one link in a mail's text. */
function tokenIn(text: string): string {
  const links = [...text.matchAll(/https:\/\/localhost:8787\/invite#([A-Za-z0-9_-]+)/g)];
  expect(new Set(links.map((m) => m[1])).size).toBe(1);
  return links[0]?.[1] ?? "";
}

describe("an invitation, with mail", () => {
  it("is mailed to the address alone: the answer has no link, and the mailed link makes the account", async () => {
    world.withMail();
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const r = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: " Pia@Alpha.Test ", role: "finance" });
    expect(r.status).toBe(201);
    expect(r.json).toEqual({ sent: true, email: "pia@alpha.test", role: "finance", expiresAt: world.time + 72 * 3600_000 });
    expect(r.text).not.toContain("invite#");
    expect(world.mail).toHaveLength(1);
    const mail = world.mail[0];
    expect(mail?.to).toBe("pia@alpha.test");
    expect(mail?.from).toEqual({ name: "Omnie Project", email: "noreply@omnie.test" });
    expect(mail?.subject).toBe("Invitation til Alpha i Omnie Project");
    expect(mail?.text).toContain("Alpha admin har inviteret dig til Alpha i Omnie Project, som økonomi.");
    expect(mail?.text).toContain("Alpha admin has invited you to Alpha in Omnie Project, as finance.");
    const token = tokenIn(mail?.text ?? "");
    const row = await world.env.DB.prepare("SELECT token_hash FROM invitations WHERE email = 'pia@alpha.test'").first<{
      token_hash: string;
    }>();
    expect(row?.token_hash).toBe(await sha256Hex(token));
    const pia = world.person("pia@alpha.test", "Pia Test");
    expect((await pia.accept(token)).status).toBe(200);
    expect((await pia.client.get("/api/session")).json).toMatchObject({ organization: { id: orgId }, role: "finance" });
    // The log has neither the address nor the token.
    expect(world.logs.join("\n")).not.toContain("pia@alpha.test");
    expect(world.logs.join("\n")).not.toContain(token);
  });

  it("that can't be mailed is not made: 502, no invitation left, and the error's address not logged", async () => {
    world.withMail();
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    world.mailFails = true;
    const r = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "pia@alpha.test", role: "finance" });
    expect(r.status).toBe(502);
    expect(r.json).toEqual({ error: "email_failed" });
    const left = await world.env.DB.prepare("SELECT count(*) AS n FROM invitations WHERE email = 'pia@alpha.test'").first<{ n: number }>();
    expect(left?.n).toBe(0);
    expect(world.logs.join("\n")).not.toContain("pia@alpha.test");
  });

  it("answers the same for an address that already has an account and for one that doesn't", async () => {
    world.withMail();
    const { orgId: alpha, admin } = await world.organization("Alpha", "admin@alpha.test");
    await world.organization("Beta", "bo@beta.test");
    const known = await admin.client.post(`/api/organizations/${alpha}/invitations`, { email: "bo@beta.test", role: "sales" });
    const unknown = await admin.client.post(`/api/organizations/${alpha}/invitations`, { email: "new@beta.test", role: "sales" });
    expect(known.status).toBe(unknown.status);
    expect(Object.keys(known.json).sort()).toEqual(Object.keys(unknown.json).sort());
  });
});

describe("a deployed portal without mail", () => {
  it("makes no invitation and no recovery: 503 email_unavailable, nothing stored, no quota used", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    await world.join(admin, orgId, "pia@alpha.test", "finance", "Pia");
    // Not a local portal any more (the relying party isn't localhost), and no MAIL bound.
    world.env.RP_ID = "app.omnie.test";
    const before = await world.env.DB.prepare("SELECT count(*) AS n FROM invitations").first<{ n: number }>();
    for (let i = 0; i < 25; i++) {
      const r = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: `p${i}@alpha.test`, role: "finance" });
      expect(r.status).toBe(503);
      expect(r.json).toEqual({ error: "email_unavailable" });
    }
    const rec = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "pia@alpha.test" });
    expect(rec.status).toBe(503);
    expect(rec.text).not.toContain("invite#");
    const after = await world.env.DB.prepare("SELECT count(*) AS n FROM invitations").first<{ n: number }>();
    expect(after?.n).toBe(before?.n);
    // With mail bound, the organization's daily quota is untouched by the refusals.
    world.withMail();
    const ok = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "late@alpha.test", role: "finance" });
    expect(ok.status).toBe(201);
  });

  it("is told apart from a local one by the relying party and the origin together", async () => {
    world.env.RP_ID = "localhost";
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const local = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "a@alpha.test", role: "finance" });
    expect(local.json.link).toMatch(/^https:\/\/localhost:8787\/invite#/);
    world.env.RP_ID = "app.omnie.test";
    const deployed = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "b@alpha.test", role: "finance" });
    expect(deployed.status).toBe(503);
  });
});

describe("a recovery, with mail", () => {
  it("mails the link to the member; a non-member gets nothing and the same answer; completing it tells the person's address", async () => {
    world.withMail();
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    const pia = await world.join(admin, orgId, "pia@alpha.test", "finance", "Pia");
    world.mail.length = 0;
    const member = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "pia@alpha.test" });
    const stranger = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "nobody@alpha.test" });
    expect(member.status).toBe(201);
    expect(stranger.status).toBe(201);
    expect(Object.keys(member.json).sort()).toEqual(["email", "expiresAt", "sent"]);
    expect(Object.keys(stranger.json).sort()).toEqual(["email", "expiresAt", "sent"]);
    expect(member.text).not.toContain("invite#");
    expect(world.mail.map((m) => m.to)).toEqual(["pia@alpha.test"]);
    expect(world.mail[0]?.subject).toBe("Ny adgangsnøgle til Omnie Project (Alpha)");
    const token = tokenIn(world.mail[0]?.text ?? "");
    world.mail.length = 0;
    const again = world.person("pia@alpha.test", "Pia");
    expect((await again.accept(token)).status).toBe(200);
    expect((await pia.client.get("/api/session")).status).toBe(401);
    expect(world.mail.map((m) => m.to)).toEqual(["pia@alpha.test"]);
    expect(world.mail[0]?.subject).toBe("Din adgang til Omnie Project er gendannet");
    expect(world.mail[0]?.text).not.toContain("invite#");
  });

  it("that can't be mailed is not made, and a new one can be started at once", async () => {
    world.withMail();
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    await world.join(admin, orgId, "pia@alpha.test", "finance", "Pia");
    world.mailFails = true;
    const failed = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "pia@alpha.test" });
    expect(failed.status).toBe(502);
    world.mailFails = false;
    const retried = await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "pia@alpha.test" });
    expect(retried.status).toBe(201);
  });

  it("tells the administrators of the person's other organizations, without naming the one that started it", async () => {
    world.withMail();
    const { orgId: alpha, admin: alphaAdmin } = await world.organization("Alpha", "admin@alpha.test");
    const { orgId: beta } = await world.organization("Beta", "admin@beta.test");
    const pia = await world.join(alphaAdmin, alpha, "pia@alpha.test", "finance", "Pia Invented");
    const piaId = (await pia.client.get("/api/session")).json.user.id as string;
    await world.env.DB.prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'finance', ?3)")
      .bind(piaId, beta, world.time)
      .run();
    world.mail.length = 0;
    expect((await alphaAdmin.client.post(`/api/organizations/${alpha}/recovery`, { email: "pia@alpha.test" })).status).toBe(201);
    expect(world.mail.map((m) => m.to).sort()).toEqual(["admin@beta.test", "pia@alpha.test"]);
    const told = world.mail.find((m) => m.to === "admin@beta.test");
    expect(told?.text).toContain("Pia Invented, der er med i Beta");
    expect(told?.text).toContain(ORIGIN);
    expect(`${told?.subject}\n${told?.text}`).not.toContain("Alpha");
    expect(told?.text).not.toContain("invite#");
  });
});

describe("the mails' text", () => {
  it("keeps names and organization names to one line, so nothing a person writes can add a header", () => {
    const mail = invitationMail({
      organization: "Alpha\r\nBcc: x@evil.test",
      inviter: "Eve\nSubject: hi",
      role: "sales",
      link: "https://localhost:8787/invite#t",
    });
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.subject).toBe("Invitation til Alpha Bcc: x@evil.test i Omnie Project");
    expect(mail.text).toContain("Eve Subject: hi har inviteret dig");
    expect(consentMail({ organization: "B\u0000eta", person: "P\tia", origin: ORIGIN }).subject).toBe(
      "En gendannelse venter på jeres svar (B eta)",
    );
  });
});
