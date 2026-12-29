import { expect, it } from "vitest";
import { DEMO_PEOPLE } from "../../desktop/src/lib/demo-people.ts";
import { mayApprove, mayRead, mayWrite, RECORD_KINDS } from "../../desktop/src/lib/record-roles.ts";
import { ROLES } from "../src/constants.ts";
import { KINDS } from "../src/records.ts";

// What the page offers a role, and what the demo lets its people do, is what the portal lets that role do: the portal's own
// table (apps/portal/src/records.ts) beside the page's.

it("the page's kinds are the portal's", () => {
  expect([...RECORD_KINDS].sort()).toEqual(Object.keys(KINDS).sort());
});

it("each role may read, change and approve what the portal lets it", () => {
  for (const kind of RECORD_KINDS) {
    const portal = KINDS[kind];
    const of = (may: (role: string, k: typeof kind) => boolean) => ROLES.filter((r) => may(r, kind));
    const those = (roles: readonly string[] = []) => ROLES.filter((r) => roles.includes(r));
    expect([kind, of(mayRead)]).toEqual([kind, those(portal?.read)]);
    expect([kind, of(mayWrite)]).toEqual([kind, those(portal?.write)]);
    expect([kind, of(mayApprove)]).toEqual([kind, those(portal?.approve)]);
  }
});

it("the demo has one person for each role there is", () => {
  expect(DEMO_PEOPLE.map((p) => p.role as string).sort()).toEqual([...ROLES].sort());
});
