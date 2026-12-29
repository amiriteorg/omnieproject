import { describe, expect, it } from "vitest";
import { DEMO_PEOPLE } from "../demo-people.ts";
import {
  changeRole,
  invite,
  members,
  pendingInvitations,
  portalSession,
  removeMember,
  resendInvitation,
  suspendMember,
  withdrawInvitation,
} from "../web/portal.ts";
import { demoPortal } from "./portal.ts";

// The demo answers as the portal would, read by the page's own client (lib/web/portal.ts).

const admin = { id: "demo-anna", name: "Anna Vestergaard", role: "organization-admin" };
const opened = async (who = admin) => {
  const portal = demoPortal(
    () => Date.parse("2026-06-15T09:00:00Z"),
    () => who,
  );
  const session = await portalSession(portal);
  if (!session) throw new Error("no session");
  return { portal, org: session.orgId, session };
};

describe("the demo's Brugere", () => {
  it("is signed in as the person the demo is seen as, among the demo's people", async () => {
    const { portal, org, session } = await opened();
    expect(session).toMatchObject({ userId: "demo-anna", userName: "Anna Vestergaard", role: "organization-admin" });
    const people = await members(org, portal);
    for (const p of DEMO_PEOPLE) expect(people).toContainEqual(expect.objectContaining({ id: p.id, name: p.name, role: p.role }));
  });

  it("invites, sends again and withdraws, and mails nothing", async () => {
    const { portal, org } = await opened();
    expect(await invite(org, "Ny@Nordhavn.Example", "sales", portal)).toEqual({ mailed: true });
    const open = await pendingInvitations(org, portal);
    const made = open.find((i) => i.email === "ny@nordhavn.example");
    expect(made).toMatchObject({ role: "sales", invitedAt: "2026-06-15T09:00:00.000Z", expiresAt: "2026-06-18T09:00:00.000Z" });
    await resendInvitation(org, made?.id ?? "", portal);
    const again = (await pendingInvitations(org, portal)).find((i) => i.email === "ny@nordhavn.example");
    expect(again?.id).not.toBe(made?.id);
    await withdrawInvitation(org, again?.id ?? "", portal);
    expect(await pendingInvitations(org, portal)).toHaveLength(open.length - 1);
    await expect(withdrawInvitation(org, again?.id ?? "", portal)).rejects.toBe("invitation-gone");
    await expect(invite(org, "not an address", "sales", portal)).rejects.toBe("invalid-email");
  });

  it("changes a role, suspends and lifts it, and keeps two administrators", async () => {
    const { portal, org } = await opened();
    const ole = async () => (await members(org, portal)).find((m) => m.id === "demo-ole");
    await changeRole(org, "demo-ole", "organization-admin+finance", portal);
    expect(await ole()).toMatchObject({ role: "organization-admin", officeRole: "finance" });
    await changeRole(org, "demo-ole", "finance", portal);
    expect(await ole()).toEqual(expect.not.objectContaining({ officeRole: expect.anything() }));
    await suspendMember(org, "demo-ole", true, portal);
    expect(await ole()).toMatchObject({ suspended: true });
    await suspendMember(org, "demo-ole", false, portal);
    expect(await ole()).toMatchObject({ suspended: false });
    await expect(changeRole(org, "demo-karen", "sales", portal)).rejects.toBe("last-administrator");
    await expect(removeMember(org, "demo-karen", portal)).rejects.toBe("last-administrator");
    await removeMember(org, "demo-ole", portal);
    expect(await ole()).toBeUndefined();
  });

  it("refuses anyone who isn't an administrator", async () => {
    const { portal, org } = await opened({ id: "demo-mette", name: "Mette Krogh", role: "sales" });
    await expect(members(org, portal)).rejects.toBe("forbidden");
    await expect(invite(org, "ny@nordhavn.example", "sales", portal)).rejects.toBe("forbidden");
  });
});
