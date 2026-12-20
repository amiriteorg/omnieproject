import { describe, expect, it } from "vitest";
import type { PortalState } from "./economic.ts";
import { LOCAL_SCOPE } from "./layout.ts";
import { Binder, scopeOf } from "./scope.ts";

// Whose files the web worker keeps (W3b, ADR-0009 §3): the scope a portal state is for, and a worker held to the first one.
// Invented IDs only.

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const session = (orgId: string, userId: string): PortalState => ({ kind: "session", orgId, orgName: "Alfa", userId, role: "finance" });
const refusal = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error;
  }
  return null;
};

describe("scopeOf", () => {
  it("is the signed-in person's own place, or the plain web build's local/local", () => {
    expect(scopeOf(session(ORG, "u1"))).toEqual([ORG, "u1"]);
    expect(scopeOf({ kind: "none" })).toEqual(LOCAL_SCOPE);
  });

  it("opens nothing for a session that has ended, a portal that can't tell, or IDs that aren't the portal's", () => {
    expect(refusal(() => scopeOf({ kind: "signed-out" }))).toBe("signed-out");
    expect(refusal(() => scopeOf({ kind: "unavailable" }))).toBe("network");
    expect(refusal(() => scopeOf(session(ORG, "../x")))).toBe("unexpected");
    expect(refusal(() => scopeOf(session("local", "u1")))).toBe("unexpected");
  });
});

describe("Binder", () => {
  it("binds to the first person and keeps to them", () => {
    const b = new Binder();
    expect(b.bind(session(ORG, "u1"))).toEqual({ scope: [ORG, "u1"], first: true });
    expect(b.bind(session(ORG, "u1"))).toEqual({ scope: [ORG, "u1"], first: false });
  });

  it("refuses anyone else after that: another person, another organization, or the plain build's local/local", () => {
    for (const later of [session(ORG, "u2"), session(OTHER, "u1"), { kind: "none" } as PortalState]) {
      const b = new Binder();
      b.bind(session(ORG, "u1"));
      expect(refusal(() => b.bind(later))).toBe("organization-changed");
      expect(b.bound).toEqual([ORG, "u1"]);
    }
  });

  it("never binds at all while the portal can't tell or the session has ended, so local/local is never opened for it", () => {
    const b = new Binder();
    expect(refusal(() => b.bind({ kind: "unavailable" }))).toBe("network");
    expect(refusal(() => b.bind({ kind: "signed-out" }))).toBe("signed-out");
    expect(b.bound).toBeNull();
    expect(b.bind(session(ORG, "u1")).first).toBe(true);
  });

  it("a bound person's session ending stops everything after it", () => {
    const b = new Binder();
    b.bind(session(ORG, "u1"));
    expect(refusal(() => b.bind({ kind: "signed-out" }))).toBe("signed-out");
  });
});
