// Open invitations (W7): an organization's administrators see the invitations nobody has used yet, can withdraw one, and can send one
// again with a new link. Invented organizations, people and addresses only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createWorld, tokenOf, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

const HOUR = 3600_000;
const MINUTE = 60_000;

async function alpha() {
  const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
  const invite = (email: string, role = "finance") => admin.client.post(`/api/organizations/${orgId}/invitations`, { email, role });
  const list = async () =>
    (await admin.client.get(`/api/organizations/${orgId}/invitations`)).json.invitations as {
      id: string;
      email: string;
      role: string;
      invitedAt: string;
      expiresAt: string;
    }[];
  return { orgId, admin, invite, list };
}

describe("the open invitations", () => {
  it("are listed newest first, with address, role and dates, and never a link or a token", async () => {
    const { invite, list, admin, orgId } = await alpha();
    const first = await invite("pia@alpha.test", "finance");
    world.advance(MINUTE);
    await invite("bo@alpha.test", "project-manager");
    const r = await admin.client.get(`/api/organizations/${orgId}/invitations`);
    expect(r.status).toBe(200);
    expect(await list()).toEqual([
      {
        id: expect.any(String),
        email: "bo@alpha.test",
        role: "project-manager",
        invitedAt: new Date(world.time).toISOString(),
        expiresAt: new Date(world.time + 72 * HOUR).toISOString(),
      },
      {
        id: expect.any(String),
        email: "pia@alpha.test",
        role: "finance",
        invitedAt: new Date(world.time - MINUTE).toISOString(),
        expiresAt: new Date(world.time - MINUTE + 72 * HOUR).toISOString(),
      },
    ]);
    expect(r.text).not.toContain(tokenOf(first.json.link));
    expect(r.text).not.toContain("invite#");
  });

  it("leave out what was used, withdrawn or expired, and recoveries", async () => {
    const { invite, list, admin, orgId } = await alpha();
    await world.join(admin, orgId, "used@alpha.test", "finance");
    await invite("late@alpha.test");
    await admin.client.post(`/api/organizations/${orgId}/recovery`, { email: "used@alpha.test" });
    expect((await list()).map((i) => i.email)).toEqual(["late@alpha.test"]);
    world.advance(72 * HOUR + 1);
    // The session has ended by then: the administrator signs in again.
    expect((await admin.signIn()).status).toBe(200);
    expect(await list()).toEqual([]);
  });

  it("are for the organization's administrators only, and only their own organization's", async () => {
    const { orgId, admin } = await alpha();
    const { orgId: beta, admin: betaAdmin } = await world.organization("Beta", "admin@beta.test");
    await admin.client.post(`/api/organizations/${orgId}/invitations`, { email: "pia@alpha.test", role: "finance" });
    const finance = await world.join(admin, orgId, "fin@alpha.test", "finance");
    expect((await finance.client.get(`/api/organizations/${orgId}/invitations`)).status).toBe(403);
    expect((await betaAdmin.client.get(`/api/organizations/${orgId}/invitations`)).status).toBe(403);
    expect((await world.anonymous().get(`/api/organizations/${orgId}/invitations`)).status).toBe(401);
    expect((await betaAdmin.client.get(`/api/organizations/${beta}/invitations`)).json.invitations).toEqual([]);
  });
});

describe("withdrawing an invitation", () => {
  it("stops its link at once and takes it off the list", async () => {
    const { invite, list, admin, orgId } = await alpha();
    const made = await invite("pia@alpha.test");
    const [open] = await list();
    const r = await admin.client.delete(`/api/organizations/${orgId}/invitations/${open?.id}`);
    expect(r.status).toBe(200);
    expect(await list()).toEqual([]);
    const pia = world.person("pia@alpha.test", "Pia");
    expect((await pia.accept(tokenOf(made.json.link))).status).toBe(400);
    expect((await admin.client.delete(`/api/organizations/${orgId}/invitations/${open?.id}`)).status).toBe(404);
  });

  it("is refused, the same 404, for another organization's invitation, and changes nothing there", async () => {
    const { invite, list } = await alpha();
    await invite("pia@alpha.test");
    const [open] = await list();
    const { orgId: beta, admin: betaAdmin } = await world.organization("Beta", "admin@beta.test");
    expect((await betaAdmin.client.delete(`/api/organizations/${beta}/invitations/${open?.id}`)).status).toBe(404);
    expect((await list()).length).toBe(1);
  });
});

describe("sending an invitation again", () => {
  it("mails a new link that works, and the old one stops", async () => {
    world.withMail();
    const { invite, list, admin, orgId } = await alpha();
    await invite("pia@alpha.test");
    const oldLink = world.mail.at(-1)?.text.match(/https:\/\/\S+\/invite#\S+/)?.[0] ?? "";
    const [open] = await list();
    world.advance(MINUTE);
    const r = await admin.client.post(`/api/organizations/${orgId}/invitations/${open?.id}/resend`, {});
    expect(r.status).toBe(201);
    expect(r.json).toEqual({ sent: true, email: "pia@alpha.test", role: "finance", expiresAt: world.time + 72 * HOUR });
    expect(world.mail.map((m) => m.to)).toEqual(["pia@alpha.test", "pia@alpha.test"]);
    const newLink = world.mail.at(-1)?.text.match(/https:\/\/\S+\/invite#\S+/)?.[0] ?? "";
    expect(newLink).not.toBe(oldLink);
    expect((await list()).map((i) => i.expiresAt)).toEqual([new Date(world.time + 72 * HOUR).toISOString()]);
    expect((await world.person("pia@alpha.test", "Pia").accept(tokenOf(oldLink))).status).toBe(400);
    expect((await world.person("pia@alpha.test", "Pia").accept(tokenOf(newLink))).status).toBe(200);
  });

  it("needs a recent sign-in, as inviting does", async () => {
    const { invite, list, admin, orgId } = await alpha();
    await invite("pia@alpha.test");
    const [open] = await list();
    world.advance(10 * 60_000);
    const r = await admin.client.post(`/api/organizations/${orgId}/invitations/${open?.id}/resend`, {});
    expect(r.status).toBe(403);
    expect(r.json.error).toBe("reauthentication_required");
  });

  it("refuses a withdrawn invitation", async () => {
    const { invite, list, admin, orgId } = await alpha();
    await invite("pia@alpha.test");
    const [open] = await list();
    await admin.client.delete(`/api/organizations/${orgId}/invitations/${open?.id}`);
    expect((await admin.client.post(`/api/organizations/${orgId}/invitations/${open?.id}/resend`, {})).status).toBe(404);
  });
});
