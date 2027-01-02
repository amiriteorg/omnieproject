import { describe, expect, it } from "vitest";
import type { Plan } from "../ipc.ts";
import {
  changePairing,
  type EconomicDeps,
  type EconomicGlue,
  type PairingsStore,
  pairedRows,
  pairingChangeOf,
  pairingsFile,
  portalState,
  readLive,
  readProject,
  resetPairings,
} from "./economic.ts";

// The worker's e-conomic reads (W5b), with a fake portal, a fake module and a pairings file in memory. The module's own
// rules are tested in Rust (crates/omnie-wasm/tests/live.rs); this holds what the worker adds: what it asks for and how,
// whose answers it takes, what it does with 401, 409 and failures, and how it writes the pairings. Invented data only.

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const json = (body: unknown, status = 200, org: string | null = ORG) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...(org ? { "omnie-organization": org } : {}) },
  });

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
      economic_project: record("economic_project"),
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
const failing = async () => {
  throw new TypeError("offline");
};

describe("portalState", () => {
  const html =
    (status = 200) =>
    () =>
      new Response("<!doctype html>", { status, headers: { "content-type": "text/html" } });

  it("is the session's organization and person where the portal answers for a signed-in person", async () => {
    const p = portal({ "/api/session": () => json({ organization: { id: ORG, name: "Alfa" }, user: { id: "u" } }) });
    expect(await portalState(deps(p.fetch, glue({}).call))).toEqual({
      kind: "session",
      orgId: ORG,
      orgName: "Alfa",
      userId: "u",
      role: null,
    });
    expect(p.asked[0]?.init).toMatchObject({ credentials: "same-origin", cache: "no-store", redirect: "manual" });
    // With the person's role, where the portal says it (module 7: a fitter reaches no e-conomic).
    const q = portal({ "/api/session": () => json({ organization: { id: ORG, name: "Alfa" }, user: { id: "u" }, role: "fitter" }) });
    expect(await portalState(deps(q.fetch, glue({}).call))).toMatchObject({ kind: "session", role: "fitter" });
  });

  it("is signed-out where the portal answers 401", async () => {
    const p = portal({ "/api/session": () => json({ error: "unauthorized" }, 401, null) });
    expect(await portalState(deps(p.fetch, glue({}).call))).toEqual({ kind: "signed-out" });
  });

  it("is the plain web build only on positive evidence: an ordinary page, or a redirect", async () => {
    for (const answer of [html(200), html(404), () => new Response(null, { status: 302, headers: { location: "/" } })]) {
      expect(await portalState(deps(portal({ "/api/session": answer }).fetch, glue({}).call))).toEqual({ kind: "none" });
    }
  });

  it("can't tell, and is never the plain web build, from no answer, a 5xx or 429 of any kind, or JSON that isn't a session", async () => {
    for (const answer of [
      html(502),
      html(520),
      html(429),
      () => json({ error: "internal" }, 500, null),
      () => json({ error: "not_found" }, 404, null),
      () => json({ error: "forbidden" }, 403, null),
      () => json({ error: "too_many_attempts" }, 429, null),
      () => json({ organization: { id: ORG, name: "Alfa" } }),
      () => json({ organization: { id: "not-a-uuid", name: "Alfa" }, user: { id: "u" } }),
      () => new Response("{", { headers: { "content-type": "application/json" } }),
      () => new Response("x", { headers: { "content-type": "text/plain" } }),
    ]) {
      expect(await portalState(deps(portal({ "/api/session": answer }).fetch, glue({}).call))).toEqual({ kind: "unavailable" });
    }
    expect(await portalState(deps(failing, glue({}).call))).toEqual({ kind: "unavailable" });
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
    const answer = await readLive(deps(p.fetch, g.call), s, ORG, plans, ["001"]);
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

  it("never uses an answer for another organization, as after a switch in another tab, and writes nothing", async () => {
    for (const answers of [
      { "/connect/v1/connections": () => json({ items: [] }, 200, OTHER) },
      {
        "/connect/v1/connections": () => json({ items: [] }),
        "/connect/v1/connections/c/projects": () => json({ items: [] }, 200, OTHER),
      },
    ]) {
      const p = portal(answers);
      const g = glue({ connections_to_read: () => ({ ok: ["c"] }) });
      const { s, state } = store("OLD");
      expect(await readLive(deps(p.fetch, g.call), s, ORG, plans, null)).toEqual({ liveProblem: "organization-changed" });
      expect(g.given.live).toBeUndefined();
      expect(state.writes).toEqual([]);
    }
  });

  it("is made of what e-conomic last said while it is away, and says so; of none of it once it is refused, or signed out", async () => {
    let now: () => Response = () => json({ items: ["p1"] });
    let first: () => Response = () => json({ items: ["c"] });
    const p = portal({ "/connect/v1/connections": () => first(), "/connect/v1/connections/c/projects": () => now() });
    const g = glue({ connections_to_read: () => ({ ok: ["c"] }), live: () => liveAnswer });
    const d = deps(p.fetch, g.call);
    const { s } = store();
    const given = () => JSON.parse(g.given.live?.at(-1) ?? "{}").projects.c;
    expect(await readLive(d, s, ORG, plans, null)).not.toHaveProperty("held");
    for (const away of [
      () => json({ error: { code: "source_unavailable", message: "x" } }, 503),
      () => new Response(null, { status: 502 }),
      () => json({ error: "connect_timeout" }, 504),
      () => json({ error: "too_many_requests" }, 429),
    ]) {
      now = away;
      expect(await readLive(d, s, ORG, plans, null)).toMatchObject({ held: true });
      expect(given()).toEqual({ status: 200, body: '{"items":["p1"]}' });
    }
    // Connect itself away: the connections it last named are asked for, and answer or not for themselves.
    first = () => new Response(null, { status: 502 });
    expect(await readLive(d, s, ORG, plans, null)).toMatchObject({ held: true });
    now = () => json({ items: ["p2"] });
    expect(await readLive(d, s, ORG, plans, null)).not.toHaveProperty("held");
    expect(given()).toEqual({ status: 200, body: '{"items":["p2"]}' });
    // An agreement to approve again, or a token refused, is an answer: what was read before isn't theirs to see any more.
    for (const refused of [
      () => json({ error: { code: "needs_reconnect", message: "x" } }, 409),
      () => json({ error: "connect_unavailable" }, 502),
    ]) {
      now = () => json({ items: ["p2"] });
      await readLive(d, s, ORG, plans, null);
      now = refused;
      expect(await readLive(d, s, ORG, plans, null)).not.toHaveProperty("held");
      now = () => new Response(null, { status: 502 });
      expect(await readLive(d, s, ORG, plans, null)).not.toHaveProperty("held");
      expect(given().status).toBe(502);
    }
    // Signed out, and another organization: nothing of it is left.
    now = () => json({ items: ["p2"] });
    await readLive(d, s, ORG, plans, null);
    first = () => json({ error: "unauthorized" }, 401, null);
    expect(await readLive(d, s, ORG, plans, null)).toEqual({ liveProblem: "signed-out" });
    first = () => json({ items: ["c"] });
    now = () => new Response(null, { status: 502 });
    expect(await readLive(d, s, ORG, plans, null)).not.toHaveProperty("held");
  });

  it("stops at a 401 (the session has ended) or a 409 (not connected yet), and asks for nothing more", async () => {
    for (const [status, problem] of [
      [401, "signed-out"],
      [409, "not-connected"],
    ] as const) {
      const body = status === 401 ? { error: "unauthorized" } : { error: "not_connected" };
      const p = portal({ "/connect/v1/connections": () => json(body, status, status === 401 ? null : ORG) });
      const g = glue({});
      expect(await readLive(deps(p.fetch, g.call), store().s, ORG, plans, null)).toEqual({ liveProblem: problem });
      expect(p.asked).toHaveLength(1);
      expect(g.given).toEqual({});
    }
  });

  it("says not-connected only for the portal's own 409; Connect's needs_reconnect goes to the module", async () => {
    const p = portal({ "/connect/v1/connections": () => json({ error: { code: "needs_reconnect", message: "x" } }, 409) });
    const g = glue({
      connections_to_read: () => ({ readProblem: "unavailable" }),
      live: () => ({ ...liveAnswer, readProblem: "unavailable" }),
    });
    await readLive(deps(p.fetch, g.call), store().s, ORG, plans, null);
    expect(JSON.parse(g.given.connections_to_read?.[0] ?? "{}").status).toBe(409);
  });

  it("passes a failed request to the module as a 502, which it reads as e-conomic unavailable", async () => {
    const g = glue({
      connections_to_read: () => ({ readProblem: "unavailable" }),
      live: () => ({ ...liveAnswer, readProblem: "unavailable" }),
    });
    const answer = await readLive(deps(failing, g.call), store().s, ORG, plans, null);
    expect(JSON.parse(g.given.connections_to_read?.[0] ?? "{}")).toEqual({ status: 502, body: "" });
    expect(answer).toMatchObject({ readProblem: "unavailable" });
  });

  it("never rejects: a storage error, a pairings file that isn't one, and a module that fails each say why", async () => {
    const p = portal({ "/connect/v1/connections": () => json({ items: [] }) });
    const ok = { connections_to_read: () => ({ ok: [] }), live: () => liveAnswer };
    const broken = store();
    broken.s.read = async () => {
      throw new DOMException("gone", "NotReadableError");
    };
    expect(await readLive(deps(p.fetch, glue(ok).call), broken.s, ORG, plans, null)).toEqual({ liveProblem: "unreadable" });
    const notAFile = store();
    notAFile.s.read = async () => {
      throw "pairings-unreadable";
    };
    expect(await readLive(deps(p.fetch, glue(ok).call), notAFile.s, ORG, plans, null)).toEqual({ liveProblem: "pairings-unreadable" });
    const trap = async () => {
      throw "unexpected";
    };
    expect(await readLive(deps(p.fetch, trap), store().s, ORG, plans, null)).toEqual({ readProblem: "unavailable" });
    const refused = glue({ connections_to_read: () => ({ ok: [] }), live: () => ({ error: "invalid-request" }) });
    expect(await readLive(deps(p.fetch, refused.call), store().s, ORG, plans, null)).toEqual({ readProblem: "unavailable" });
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
    s.read = async () => {
      reads += 1;
      return reads === 1 ? read() : "CHANGED BY A PERSON";
    };
    await readLive(deps(p.fetch, g.call), s, ORG, plans, null);
    expect(JSON.parse(g.given.apply_by_number?.[0] ?? "{}")).toEqual({ pairings: "CHANGED BY A PERSON", made });
    expect(state).toMatchObject({ writes: ["NEW"], changed: 1, locked: 1 });
  });

  it("writes nothing where nothing was made, or the module says nothing changed; a failed write never fails the list", async () => {
    const p = portal({ "/connect/v1/connections": () => json({ items: [] }) });
    const none = store("OLD");
    await readLive(deps(p.fetch, glue({ connections_to_read: () => ({ ok: [] }), live: () => liveAnswer }).call), none.s, ORG, plans, null);
    expect(none.state).toMatchObject({ writes: [], changed: 0, locked: 0 });
    const made = [{ projectNumber: "001", connectionId: "c", sourceProjectId: "p1" }];
    const unchanged = store("OLD");
    const g = glue({
      connections_to_read: () => ({ ok: [] }),
      live: () => ({ ...liveAnswer, madeByNumber: made }),
      apply_by_number: () => ({ ok: { pairings: null, written: 0 } }),
    });
    await readLive(deps(p.fetch, g.call), unchanged.s, ORG, plans, null);
    expect(unchanged.state.writes).toEqual([]);
    const full = store("OLD", true);
    const g2 = glue({
      connections_to_read: () => ({ ok: [] }),
      live: () => ({ ...liveAnswer, madeByNumber: made }),
      apply_by_number: () => ({ ok: { pairings: "NEW", written: 1 } }),
    });
    await expect(readLive(deps(p.fetch, g2.call), full.s, ORG, plans, null)).resolves.toMatchObject({
      organizationName: "Eksempel Byg ApS",
    });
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

describe("pairingChangeOf", () => {
  it("takes the desktop's pair arguments: a link, and replaces for a move; forget never", () => {
    expect(pairingChangeOf({ number: "001", connectionId: "c", sourceProjectId: "p", replaces: "002", forget: true }, false)).toEqual({
      number: "001",
      link: { connectionId: "c", sourceProjectId: "p" },
      replaces: "002",
      forget: false,
    });
  });

  it("takes the desktop's unpair arguments: no link, no move, forget only when it is true", () => {
    expect(pairingChangeOf({ number: "001", connectionId: "c", sourceProjectId: "p", replaces: "002", forget: true }, true)).toEqual({
      number: "001",
      link: null,
      replaces: null,
      forget: true,
    });
    expect(pairingChangeOf({ number: "001", forget: "yes" }, true).forget).toBe(false);
  });

  it("refuses arguments that aren't there or aren't text", () => {
    for (const [args, remove] of [
      [{}, true],
      [{ number: 1 }, true],
      [{ number: "001" }, false],
      [{ number: "001", connectionId: "c" }, false],
    ] as const) {
      expect(() => pairingChangeOf(args, remove)).toThrow();
    }
  });
});

describe("pairingsFile", () => {
  it("is the organization's own file, and refuses anything but an organization's ID", () => {
    expect(pairingsFile(ORG)).toBe(`pairings.${ORG}.json`);
    expect(() => pairingsFile("../x")).toThrow();
  });
});

describe("readProject", () => {
  const paired = { connectionId: "c 1", sourceProjectId: "p/2" };
  const base = "/connect/v1/connections/c%201/projects/p%2F2";
  const query = "?from=2000-01-01&to=2026-12-12";

  it("asks for the project's cost totals and invoicing from the first day, and gives the module both answers", async () => {
    const p = portal({ [`${base}/cost-totals${query}`]: () => json({ c: 1 }), [`${base}/invoiced${query}`]: () => json({ i: 1 }) });
    const g = glue({ economic_project: () => ({ ok: { total: "1" } }) });
    expect(await readProject(deps(p.fetch, g.call), ORG, paired, "2026-12-12")).toEqual({ total: "1" });
    expect(p.asked.map((a) => a.url).sort()).toEqual([`${base}/cost-totals${query}`, `${base}/invoiced${query}`]);
    const input = JSON.parse(g.given.economic_project?.[0] ?? "{}");
    expect(input).toMatchObject({
      connectionId: "c 1",
      sourceProjectId: "p/2",
      to: "2026-12-12",
      costs: { status: 200 },
      invoiced: { status: 200 },
    });
  });

  it("asks for the invoices one by one only where told, and gives the module their answer too", async () => {
    const p = portal({
      [`${base}/cost-totals${query}`]: () => json({ c: 1 }),
      [`${base}/invoiced${query}`]: () => json({ i: 1 }),
      [`${base}/invoices${query}`]: () => json({ items: [] }),
    });
    const g = glue({ economic_project: () => ({ ok: { total: "1" } }) });
    await readProject(deps(p.fetch, g.call), ORG, paired, "2026-12-12", true);
    expect(p.asked.map((a) => a.url).sort()).toEqual([
      `${base}/cost-totals${query}`,
      `${base}/invoiced${query}`,
      `${base}/invoices${query}`,
    ]);
    expect(JSON.parse(g.given.economic_project?.[0] ?? "{}")).toMatchObject({ invoices: { status: 200 } });
    // Their own 401 is everyone's: signed out.
    const out = portal({
      [`${base}/cost-totals${query}`]: () => json({}),
      [`${base}/invoiced${query}`]: () => json({}),
      [`${base}/invoices${query}`]: () => json({ error: "unauthorized" }, 401, null),
    });
    await expect(readProject(deps(out.fetch, glue({}).call), ORG, paired, "2026-12-12", true)).rejects.toBe("signed-out");
    // Not told: not asked, and the module isn't given them.
    const q = portal({ [`${base}/cost-totals${query}`]: () => json({}), [`${base}/invoiced${query}`]: () => json({}) });
    const h = glue({ economic_project: () => ({ ok: {} }) });
    await readProject(deps(q.fetch, h.call), ORG, paired, "2026-12-12");
    expect(q.asked).toHaveLength(2);
    expect(JSON.parse(h.given.economic_project?.[0] ?? "{}")).not.toHaveProperty("invoices");
  });

  /** A clock that only waiting moves. */
  const clocked = (fetch: EconomicDeps["fetch"], call: EconomicDeps["call"]) => {
    const waits: number[] = [];
    let at = 1_797_069_600_000;
    return {
      waits,
      deps: {
        fetch,
        call,
        now: () => at,
        wait: async (ms: number) => {
          waits.push(ms);
          at += ms;
        },
      } satisfies EconomicDeps,
    };
  };
  const tooOften = (after: string | null) => {
    const refused = json({ error: "rate_limited" }, 429, null);
    if (after !== null) refused.headers.set("retry-after", after);
    return refused;
  };

  // A full case, 2027-01-02: four people opening Omnie in the same minute were refused 12 reads, and a close 132 of 192. Each was left out in silence:
  // two people saw different figures for one project, and the close was kept without 66 projects' fingerprints.
  it("waits for as long as it is told where it asked too often, and asks again", async () => {
    let refusals = 1;
    const p = portal({
      [`${base}/cost-totals${query}`]: () => (refusals-- > 0 ? tooOften("7") : json({ c: 1 })),
      [`${base}/invoiced${query}`]: () => json({ i: 1 }),
    });
    const c = clocked(p.fetch, glue({ economic_project: () => ({ ok: { total: "1" } }) }).call);
    expect(await readProject(c.deps, ORG, paired, "2026-12-12")).toEqual({ total: "1" });
    expect(p.asked).toHaveLength(3);
    expect(c.waits).toEqual([7000]);
  });

  it("holds every other read back with the one that was refused", async () => {
    const at: number[] = [];
    const p = portal({
      [`${base}/cost-totals${query}`]: () => {
        at.push(c.deps.now());
        return at.length === 1 ? tooOften("7") : json({});
      },
      [`${base}/invoiced${query}`]: () => json({}),
    });
    const c = clocked(p.fetch, glue({ economic_project: () => ({ ok: {} }) }).call);
    const start = c.deps.now();
    let opened = false;
    let second: Promise<unknown> | null = null;
    const held: EconomicDeps = {
      ...c.deps,
      wait: async (ms) => {
        // Another project is opened while the first one waits.
        if (!opened) {
          opened = true;
          second = readProject(held, ORG, paired, "2026-12-12");
        }
        await c.deps.wait(ms);
      },
    };
    await readProject(held, ORG, paired, "2026-12-12");
    await second;
    expect(at).toHaveLength(3);
    expect(at.slice(1).every((t) => t >= start + 7000)).toBe(true);
  });

  it("gives up after three times, or at once where it would have to wait more than a minute, and lets the module say so", async () => {
    for (const [after, asked, waits] of [
      ["2", 3, [2000, 2000]],
      [null, 3, [5000, 10_000]],
      ["soon", 3, [5000, 10_000]],
      ["3600", 1, []],
    ] as const) {
      const p = portal({ [`${base}/cost-totals${query}`]: () => tooOften(after), [`${base}/invoiced${query}`]: () => json({}) });
      const g = glue({ economic_project: () => ({ error: "economic-rate-limited" }) });
      const c = clocked(p.fetch, g.call);
      await expect(readProject(c.deps, ORG, paired, "2026-12-12")).rejects.toBe("economic-rate-limited");
      expect(p.asked.filter((a) => a.url.includes("cost-totals"))).toHaveLength(asked);
      expect(c.waits).toEqual(waits);
    }
  });

  it("rejects with the module's code, and says a 401, a 409 and another organization's answer itself", async () => {
    const refused = glue({ economic_project: () => ({ error: "economic-needs-reconnect" }) });
    const p = portal({ [`${base}/cost-totals${query}`]: () => json({}), [`${base}/invoiced${query}`]: () => json({}) });
    await expect(readProject(deps(p.fetch, refused.call), ORG, paired, "2026-12-12")).rejects.toBe("economic-needs-reconnect");
    for (const [answer, code] of [
      [() => json({ error: "unauthorized" }, 401, null), "signed-out"],
      [() => json({ error: "not_connected" }, 409), "economic-not-connected"],
      [() => json({}, 200, OTHER), "organization-changed"],
    ] as const) {
      const q = portal({ [`${base}/cost-totals${query}`]: answer, [`${base}/invoiced${query}`]: () => json({}) });
      const g = glue({});
      await expect(readProject(deps(q.fetch, g.call), ORG, paired, "2026-12-12")).rejects.toBe(code);
      expect(g.given.economic_project).toBeUndefined();
    }
  });
});

describe("pairedRows", () => {
  it("remembers each row's e-conomic project by its key, and only rows that have one", () => {
    const rows = pairedRows([
      { key: "plan:001", economic: { connectionId: "c", sourceProjectId: "p1" } },
      { key: "plan:002", economic: null },
      { key: "economic:c:p9", economic: { connectionId: "c", sourceProjectId: "p9" } },
      { economic: { connectionId: "c", sourceProjectId: "p3" } },
    ]);
    expect([...rows.entries()]).toEqual([
      ["plan:001", { connectionId: "c", sourceProjectId: "p1" }],
      ["economic:c:p9", { connectionId: "c", sourceProjectId: "p9" }],
    ]);
  });
});

describe("resetPairings", () => {
  const raw = new TextEncoder().encode("{ not json");
  function resettable(read: () => Promise<string | null>, fail = false) {
    const { s, state } = store();
    const aside: Uint8Array[] = [];
    s.read = read;
    s.readRaw = async () => raw;
    s.writeAside = async (bytes) => {
      aside.push(bytes);
    };
    if (fail) {
      s.write = async () => {
        throw new DOMException("full", "QuotaExceededError");
      };
    }
    return { s, state, aside };
  }

  it("keeps an unreadable file's bytes beside it, then starts it empty, under its lock, and tells the other tabs", async () => {
    const r = resettable(async () => {
      throw "pairings-unreadable";
    });
    await resetPairings(deps(portal({}).fetch, glue({}).call), r.s);
    expect(r.aside).toEqual([raw]);
    expect(r.state.writes).toEqual(['{\n  "version": 1,\n  "links": {}\n}\n']);
    expect(r.state).toMatchObject({ changed: 1, locked: 1 });
  });

  it("starts over a file the module can't read, though it is text", async () => {
    const r = resettable(async () => '{"version":2}');
    const g = glue({ apply_by_number: () => ({ error: "pairings-unreadable" }) });
    await resetPairings(deps(portal({}).fetch, g.call), r.s);
    expect(JSON.parse(g.given.apply_by_number?.[0] ?? "{}")).toEqual({ pairings: '{"version":2}', made: [] });
    expect(r.state.writes).toHaveLength(1);
  });

  it("keeps both what the file holds and an older generation's text the read fell back to, where they differ", async () => {
    const r = resettable(async () => '{"version":2}');
    const g = glue({ apply_by_number: () => ({ error: "pairings-unreadable" }) });
    await resetPairings(deps(portal({}).fetch, g.call), r.s);
    expect(r.aside.map((b) => new TextDecoder().decode(b))).toEqual(["{ not json", '{"version":2}']);
  });

  it("never clears pairings that can be read", async () => {
    const r = resettable(async () => '{"version":1,"links":{}}');
    const g = glue({ apply_by_number: () => ({ ok: { pairings: null, written: 0 } }) });
    await expect(resetPairings(deps(portal({}).fetch, g.call), r.s)).rejects.toBe("pairings-readable");
    expect(r.state.writes).toEqual([]);
    expect(r.aside).toEqual([]);
  });

  it("says a file it couldn't write as pairings-not-saved", async () => {
    const r = resettable(async () => {
      throw "pairings-unreadable";
    }, true);
    await expect(resetPairings(deps(portal({}).fetch, glue({}).call), r.s)).rejects.toBe("pairings-not-saved");
  });
});
