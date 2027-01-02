import { describe, expect, it } from "vitest";
import { economicAway } from "./economic-away.ts";
import type { ConnectionProblem } from "./ipc.ts";

const list = (problems: readonly (ConnectionProblem | null)[], held?: boolean) => ({
  ...(held ? { held } : {}),
  connections: problems.map((problem, n) => ({
    id: `c${n}`,
    name: "Eksempel Byg ApS",
    needsReconnect: problem === "needs-reconnect",
    problem,
    canReadCosts: true,
    canReadInvoiced: true,
    canReadInvoices: true,
  })),
});

describe("economicAway", () => {
  it("says e-conomic is away, or to be approved again, where its projects are missing from the list", () => {
    expect(economicAway(list(["unavailable"]))).toBe("away");
    expect(economicAway(list(["needs-reconnect"]))).toBe("reconnect");
    expect(economicAway(list([null, "needs-reconnect", "unavailable"]))).toBe("away");
  });

  it("says the figures are the last it gave, where they are", () => {
    expect(economicAway(list([null], true))).toBe("held");
  });

  it("says nothing where it was read, where there is none, or for a right the agreement was never given", () => {
    expect(economicAway(null)).toBeNull();
    expect(economicAway(list([]))).toBeNull();
    expect(economicAway(list([null]))).toBeNull();
    expect(economicAway(list(["capability-missing"]))).toBeNull();
  });
});
