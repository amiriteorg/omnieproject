import { DEMO_PEOPLE } from "../demo-people.ts";
import { demoPerson } from "../records.ts";
import type { Fetch } from "../web/records.ts";
import { ORGANIZATION } from "./portfolio.ts";

// What the portal would answer the demo's administrator under Brugere: the demo's own people, invitations that are never
// mailed, and the portal's rules for them (two administrators at least, one open invitation for an address). Kept in the page's
// memory, so an invitation, a new role or a suspension is there until the demo is opened again. Nothing leaves the browser.

const ORG = { id: "00000000-0000-4000-8000-000000000001", name: ORGANIZATION } as const;
const HOURS = 3_600_000;

interface DemoMember {
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
  readonly role: string;
  readonly officeRole?: string | undefined;
  readonly suspended: boolean;
}
interface DemoInvitation {
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly invitedAt: string;
  readonly expiresAt: string;
}

const address = (name: string) =>
  `${name.toLowerCase().replaceAll("æ", "ae").replaceAll("ø", "oe").replaceAll("å", "aa").split(" ")[0]}@eksempel-altaner.example`;

/** The demo's portal, its people and its open invitations its own. */
export function demoPortal(
  now: () => number = Date.now,
  me: () => { readonly id: string; readonly name: string; readonly role: string } = demoPerson,
): Fetch {
  let people: DemoMember[] = [
    ...DEMO_PEOPLE.map((p) => ({ id: p.id, displayName: p.name, email: address(p.name), role: p.role, suspended: false })),
    {
      id: "demo-karen",
      displayName: "Karen Holm",
      email: address("Karen"),
      role: "organization-admin",
      officeRole: "finance",
      suspended: false,
    },
  ];
  let count = 0;
  const invited = (email: string, role: string, ago = 0): DemoInvitation => {
    const at = now() - ago;
    count += 1;
    return {
      id: `invitation-${count}`,
      email,
      role,
      invitedAt: new Date(at).toISOString(),
      expiresAt: new Date(at + 72 * HOURS).toISOString(),
    };
  };
  let open: DemoInvitation[] = [invited("emil@eksempel-altaner.example", "fitter", 5 * HOURS)];

  const answer = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const no = (status: number, error: string) => answer({ error }, status);
  /** Whether the organization keeps two active administrators where there are two, without this one. */
  const lastButOne = (id: string) => {
    const admins = people.filter((p) => p.role === "organization-admin" && !p.suspended);
    return admins.some((p) => p.id === id) && admins.length <= 2;
  };

  return async (path, init) => {
    const method = init.method ?? "GET";
    const body = (typeof init.body === "string" ? JSON.parse(init.body) : {}) as { email?: string; role?: string; officeRole?: string };
    const who = me();
    if (path === "/api/session") {
      return answer({ user: { id: who.id, displayName: who.name }, organization: ORG, role: who.role });
    }
    const [, area, id, then] = /^\/api\/organizations\/[0-9a-f-]+\/([a-z-]+)(?:\/([^/]+))?(?:\/([a-z]+))?$/.exec(path) ?? [];
    if (who.role !== "organization-admin") return no(403, "forbidden");
    if (area === "recovery-consents") return answer({ recoveries: [] });
    if (area === "recovery") return answer({ sent: true });
    if (area === "invitations") {
      if (!id && method === "GET") return answer({ invitations: open });
      if (!id) {
        const email = String(body.email).trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return no(400, "invalid_invitation");
        open = [...open.filter((i) => i.email !== email), invited(email, String(body.role))];
        return answer({ sent: true });
      }
      const found = open.find((i) => i.id === id);
      if (!found) return no(404, "not_found");
      open = open.filter((i) => i !== found);
      if (then === "resend") open = [...open, invited(found.email, found.role)];
      return answer({ sent: true });
    }
    if (area === "members") {
      if (!id) return answer({ members: people });
      const found = people.find((p) => p.id === id);
      if (!found) return no(404, "not_found");
      const put = (change: Partial<DemoMember>) => {
        people = people.map((p) => (p === found ? { ...p, ...change } : p));
        return answer({ ok: true });
      };
      if (then === "unsuspend") return put({ suspended: false });
      if ((method !== "PATCH" || body.role !== "organization-admin") && lastButOne(id)) return no(409, "last_administrator");
      if (then === "suspend") return put({ suspended: true });
      if (method === "PATCH") return put({ role: String(body.role), officeRole: body.officeRole });
      people = people.filter((p) => p !== found);
      return answer({ ok: true });
    }
    return no(404, "not_found");
  };
}

let kept: Fetch | null = null;
/** The demo has one, so what is done under Brugere is still there when the page is opened again. */
export const demoFetch: Fetch = (input, init) => {
  kept ??= demoPortal();
  return kept(input, init);
};
