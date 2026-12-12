import { describe, expect, it } from "vitest";
import type { Plan } from "../ipc.ts";
import {
  changePairing,
  type EconomicDeps,
  type EconomicGlue,
  type PairingsStore,
  pairingsFile,
  portalSession,
  readLive,
} from "./economic.ts";

// The worker's e-conomic reads (W5b), with a fake portal, a fake module and a pairings file in memory. The module's own
// rules are tested in Rust (crates/omnie-wasm/tests/live.rs); this holds what the worker adds: what it asks for and how,
// what it does with 401 and 409, and how it writes the pairings. Invented data only.

const ORG = "11111111-1111-4111-8111-111111111111";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });

function portal(answers: Record<string, () => Response>) {
  const asked: { url: string; init: RequestInit }[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    asked.push({ url, init });
    const answer = answers[url];
    if (!answer) return json({ error: "not_found" }, 404);
    return answer();
  };
  return { asked, fetch };
}

/** A module that answers as told, and records what it was given. */
function glue(answers: Partial<Record<keyof EconomicGlue, (input: string) => unknown>>) {
  const given: Partial<Record<keyof EconomicGlue, string[]>> = {};
  const call = async (use: (g: EconomicGlue) => string) => {
    const record = (name: keyof EconomicGlue) => (input: string) => {
      const list = given[name] ?? [];
      list.push(input);
      given[name] = list;
      const answer = answers[name];
      if (!answer) throw new Error(`${name} wasn't expected`);
      return JSON.stringify(answer(input));
    };
    return use({
      connections_to_read: record("connections_to_read"),
      live: record("live"),
      apply_by_number: record("apply_by_number"),
      pairings_change: record("pairings_change"),
    });
  };
  return { given, call };
}

function store(initial: string | null = null, fail = false) {
  const state = { text: initial, writes: [] as string[], changed: 0, locked: 0 };
  const s: PairingsStore = {
    read: async () => state.text,
    write: async (text) => {
      if (fail) throw new DOMException("full", "QuotaExceededError");
      state.text = text;
      state.writes.push(text);
    },
    locked: async (work) => {
      state.locked += 1;
      return work();
    },
    changed: () => {
      state.changed += 1;
    },
  };
  return { state, s };
}

const deps = (fetch: EconomicDeps["fetch"], call: EconomicDeps["call"]): EconomicDeps => ({ fetch, call, now: () => 1_797_069_600_000 });
const plans = [{ number: "001" }] as unknown as Plan[];
const liveAnswer = {
  liveProblem: null,
  readProblem: null,
  organizationName: "Eksempel Byg ApS",
  connections: [],
  retrievedAt: null,
  projects: [],
  stale: [],
  unpaired: [],
  pairedByNumber: 0,
  totals: {},
  madeByNumber: [],
};

describe("portalSession", () => {
  it("is the session's organization where the portal answers for a signed-in person", async () => {
    const p = portal({ "/api/session": () => json({ organization: { id: ORG, name: "Alfa" }, user: { id: "u" } }) });
    expect(await portalSession(deps(p.fetch, glue({}).call))).toEqual({ orgId: ORG, orgName: "Alfa" });
    expect(p.asked[0]?.init).toMatchObject({ credentials: "same-origin", cache: "no-store", redirect: "error" });
  });

  it("is null for the plain web build, a session that has ended, or an answer that isn't one", async () => {
    for (const answer of [
      () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } }),
      () => json({ error: "unauthorized" }, 401),
      () => json({ organization: { id: "not-a-uuid", name: "Alfa" } }),
      () => json({}),
    ]) {
      expect(await portalSession(deps(portal({ "/api/session": answer }).fetch, glue({}).call))).toBeNull();
    }
    const failing = async () => {
      throw new TypeError("offline");
    };
    expect(await portalSession(deps(failing, glue({}).call))).toBeNull();
  });
});

describe("readLive", () => {
  it("asks the portal for the connections, then each one the module names, and gives the module what came back", async () => {
    const p = portal({
      "/connect/v1/connections": () => json({ items: [] }),
      "/connect/v1/connections/conn%20a/projects": () => json({ items: [] }),
    });
    const g = glue({ connections_to_read: () => ({ ok: ["conn a"] }), live: () => liveAnswer });
    const { s } = store('{"version":1,"links":{}}');
    const answer = await readLive(deps(p.fetch, g.call), s, plans, ["001"]);
    expect(p.asked.map((a) => a.url)).toEqual(["/connect/v1/connections", "/connect/v1/connections/conn%20a/projects"]);
    // Same origin only: every request is a path of the page's own origin, with the cookie and nothing cached.
    for (const a of p.asked) {
      expect(a.url.startsWith("/")).toBe(true);
      expect(a.init).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error" });
    }
    const input = JSON.parse(g.given.live?.[0] ?? "{}");
    expect(input.projects["conn a"]).toEqual({ status: 200, body: '{"items":[]}' });
    expect(input.pairings).toBe('{"version":1,"links":{}}');
    expect(input.loaded).toEqual(["001"]);
    expect(answer).toMatchObject({ organizationName: "Eksempel Byg ApS" });
    expect(answer).not.toHaveProperty("madeByNumber");
  });

  it("stops at a 401 (the session has ended) or a 409 (not connected yet), and asks for nothing more", async () => {
    for (const [status, problem] of [
      [401, "signed-out"],
      [409, "not-connected"],
    ] as const) {
      const p = portal({ "/connect/v1/connections": () => json({ error: "x" }, status) });
      const g = glue({});
      expect(await readLive(deps(p.fetch, g.call), store().s, plans, null)).toEqual({ liveProblem: problem });
      expect(p.asked).toHaveLength(1);
      expect(g.given).toEqual({});
    }
  });

  it("passes a failed request to the module as a 502, which it reads as e-conomic unavailable", async () => {
    const failing = async () => {
      throw new TypeError("offline");
    };
    const g = glue({
      connections_to_read: () => ({ readProblem: "unavailable" }),
      live: () => ({ ...liveAnswer, readProblem: "unavailable" }),
    });
    const answer = await readLive(deps(failing, g.call), store().s, plans, null);
    expect(JSON.parse(g.given.connections_to_read?.[0] ?? "{}")).toEqual({ status: 502, body: "" });
    expect(answer).toMatchObject({ readProblem: "unavailable" });
  });

  it("writes the pairings made by number on the file as it is when it writes, under its lock, and tells the other tabs", async () => {
    const made = [{ projectNumber: "001", connectionId: "c", sourceProjectId: "p1" }];
    const p = portal({ "/connect/v1/connections": () => json({ items: [] }) });
    const g = glue({
      connections_to_read: () => ({ ok: [] }),
      live: () => ({ ...liveAnswer, madeByNumber: made, pairedByNumber: 1 }),
      apply_by_number: () => ({ ok: { pairings: "NEW", written: 1 } }),
    });
    const { s, state } = store("OLD");
    // A person's pairing lands between the read and the write: the write starts from what is in the file then.
    const read = s.read;
    let reads = 0;
    s.read = async () => (++reads === 1 ? read() : "CHANGED BY A PERSON");
    await readLive(deps(p.fetch, g.call), s, plans, null);
    expect(JSON.parse(g.given.apply_by_number?.[0] ?? "{}")).toEqual({ pairings: "CHANGED BY A PERSON", made });
    expect(state).toMatchObject({ writes: ["NEW"], changed: 1, locked: 1 });
  });

  it("writes nothing where nothing was made, or the module says nothing changed; a failed write never fails the list", async () => {
    const p = portal({ "/connect/v1/connections": () => json({ items: [] }) });
    const none = store("OLD");
    await readLive(deps(p.fetch, glue({ connections_to_read: () => ({ ok: [] }), live: () => liveAnswer }).call), none.s, plans, null);
    expect(none.state).toMatchObject({ writes: [], changed: 0, locked: 0 });
    const made = [{ projectNumber: "001", connectionId: "c", sourceProjectId: "p1" }];
    const unchanged = store("OLD");
    const g = glue({
      connections_to_read: () => ({ ok: [] }),
      live: () => ({ ...liveAnswer, madeByNumber: made }),
      apply_by_number: () => ({ ok: { pairings: null, written: 0 } }),
    });
    await readLive(deps(p.fetch, g.call), unchanged.s, plans, null);
    expect(unchanged.state.writes).toEqual([]);
    const full = store("OLD", true);
    const g2 = glue({
      connections_to_read: () => ({ ok: [] }),
      live: () => ({ ...liveAnswer, madeByNumber: made }),
      apply_by_number: () => ({ ok: { pairings: "NEW", written: 1 } }),
    });
    await expect(readLive(deps(p.fetch, g2.call), full.s, plans, null)).resolves.toMatchObject({ organizationName: "Eksempel Byg ApS" });
  });
});

describe("changePairing", () => {
  const link = { connectionId: "c", sourceProjectId: "p2" };

  it("writes the module's new file under the lock, tells the other tabs, and answers as the desktop's pair does", async () => {
    const g = glue({ pairings_change: () => ({ ok: { outcome: "paired", holder: null, pairings: "NEW" } }) });
    const { s, state } = store("OLD");
    expect(await changePairing(deps(portal({}).fetch, g.call), s, { number: "001", link, replaces: null, forget: false })).toEqual({
      outcome: "paired",
    });
    expect(state).toMatchObject({ writes: ["NEW"], changed: 1, locked: 1 });
    expect(JSON.parse(g.given.pairings_change?.[0] ?? "{}")).toEqual({
      pairings: "OLD",
      number: "001",
      link,
      replaces: null,
      forget: false,
    });
  });

  it("says who holds a taken project, and writes nothing", async () => {
    const g = glue({ pairings_change: () => ({ ok: { outcome: "taken", holder: "002", pairings: null } }) });
    const { s, state } = store("OLD");
    expect(await changePairing(deps(portal({}).fetch, g.call), s, { number: "001", link, replaces: null, forget: false })).toEqual({
      outcome: "taken",
      holder: "002",
    });
    expect(state.writes).toEqual([]);
  });

  it("answers an unpairing with null, as the desktop's unpair does", async () => {
    const g = glue({ pairings_change: () => ({ ok: { outcome: "unpaired", holder: null, pairings: "NEW" } }) });
    expect(
      await changePairing(deps(portal({}).fetch, g.call), store("OLD").s, { number: "001", link: null, replaces: null, forget: false }),
    ).toBeNull();
  });

  it("rejects with the module's code, and with pairings-not-saved where the file couldn't be written", async () => {
    const refused = glue({ pairings_change: () => ({ error: "pairings-unreadable" }) });
    await expect(
      changePairing(deps(portal({}).fetch, refused.call), store("{").s, { number: "001", link, replaces: null, forget: false }),
    ).rejects.toBe("pairings-unreadable");
    const full = glue({ pairings_change: () => ({ ok: { outcome: "paired", holder: null, pairings: "NEW" } }) });
    await expect(
      changePairing(deps(portal({}).fetch, full.call), store("OLD", true).s, { number: "001", link, replaces: null, forget: false }),
    ).rejects.toBe("pairings-not-saved");
  });
});

describe("pairingsFile", () => {
  it("is the organization's own file, and refuses anything but an organization's ID", () => {
    expect(pairingsFile(ORG)).toBe(`pairings.${ORG}.json`);
    expect(() => pairingsFile("../x")).toThrow();
  });
});
