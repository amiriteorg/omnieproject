import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXAMPLE_PROJECT, syntheticSheet, writeXlsx } from "@omnie/budgetark";
import { ConnectClient, type FetchLike } from "@omnie/connect-client";
import { ImportPreviewJson, LiveJson, PortfolioJson, ProjectLiveJson, WorkspaceInfoJson } from "@omnie/contracts";
import { syntheticDemo } from "@omnie/demo";
import { afterAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import { createApp } from "../app.ts";
import { copenhagenMonth, demoWorkspace, organizationFromEnvironment } from "../demo.ts";
import { FileLinks } from "../live.ts";
import { InMemoryProjects } from "../repository.ts";
import { type LiveLinks, pairByNumber } from "./live.ts";

// One real organization run on this machine (OMNIE_ORGANIZATION=1, `bun run live`): no demo controls, the
// months run to today, booked figures are labelled as the Budgetarks' own, and workbooks pair with the
// e-conomic project of the same number. On the synthetic sheets (projects 801–810) and a stand-in for Omnie
// Connect; invented data only.

const ORG = "0f3c2a5e-8d4b-4c1a-9e7f-2b6d8a1c3e5f";
const TOKEN = "live-token-0123456789abcdef0123456789";
const NOW = new Date("2026-12-04T10:00:00.000Z");
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const folders: string[] = [];
afterAll(async () => {
  await Promise.all(folders.map((d) => rm(d, { recursive: true, force: true })));
});

// e-conomic project numbers by connection; null: that connection's projects can't be read (503).
function fakeConnect(projects: Record<string, string[] | null>): FetchLike {
  const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, json: async () => body });
  return async (url) => {
    const path = new URL(url).pathname;
    if (path === "/v1/connections") {
      return reply(200, {
        items: Object.keys(projects).map((id) => ({
          id,
          provider: "e-conomic",
          displayName: "Altan ApS",
          status: "active",
          capabilities: ["projects", "project-to-date"],
          currency: "DKK",
          connectedAt: "2026-11-01T10:00:00.000Z",
          lastSuccessfulReadAt: null,
        })),
      });
    }
    const m = /^\/v1\/connections\/([^/]+)\/projects$/.exec(path);
    const numbers = m ? projects[m[1] ?? ""] : undefined;
    if (numbers === null) return reply(503, { error: { code: "source_unavailable", message: "x", retryAfterSeconds: 30 } });
    if (!numbers) return reply(404, { error: { code: "not_found", message: "x" } });
    return reply(200, {
      items: numbers.map((n) => ({
        sourceProjectId: n,
        number: n,
        name: `Altan ${n}`,
        closed: false,
        toDate: { cost: null, invoiced: null, agreedPrice: "100000" },
      })),
      currency: "DKK",
      retrievedAt: "2026-12-04T09:59:00.000Z",
    });
  };
}

async function setup(
  projects: Record<string, string[] | null>,
  options: {
    demo?: Awaited<ReturnType<typeof organizationFromEnvironment>>;
    wrap?: (l: LiveLinks) => LiveLinks;
    now?: Date;
    clock?: () => Date;
  } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), "omnie-org-"));
  folders.push(dir);
  const links = await FileLinks.open(join(dir, "live-links.json"));
  const client = new ConnectClient({
    baseUrl: "https://connect.test.invalid",
    token: TOKEN,
    organizationId: ORG,
    fetch: fakeConnect(projects),
    now: () => NOW,
  });
  const demo = options.demo ?? syntheticDemo(() => NOW);
  const now = options.now ?? NOW;
  const clock = options.clock ?? (() => now);
  const workspace = await demoWorkspace(
    demo,
    { client, links: options.wrap ? options.wrap(links) : links },
    { organization: { now: clock } },
  );
  const app = createApp({ projects: new InMemoryProjects([]), workspace });
  const get = async <S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S>> => {
    const res = await app.request(path);
    expect(res.status, path).toBe(200);
    return schema.parse(await res.json());
  };
  const put = (path: string, body: unknown) =>
    app.request(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const importExample = async () => {
    const upload = await app.request(`/v1/imports?name=${encodeURIComponent("811.xlsx")}`, {
      method: "POST",
      headers: { "Content-Type": XLSX },
      body: writeXlsx([syntheticSheet(EXAMPLE_PROJECT)]),
    });
    expect(upload.status).toBe(201);
    const preview = ImportPreviewJson.parse(await upload.json());
    return app.request(`/v1/imports/${preview.id}/commit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expected: "new" }),
    });
  };
  return { app, get, put, links, demo, client, dir, importExample };
}

// Pairing after an import runs once the import has answered.
// A fixed pause before a check that doesn't depend on background work having finished: that something did
// NOT happen, or what an answer already given says.
const settle = () => new Promise((r) => setTimeout(r, 50));

// Pairing by number runs in the background and writes a file, which on a busy machine takes longer than any
// fixed wait. Work that should happen is waited for until it has, for up to 3 s: less than the runners' 5 s
// test timeout, so a pairing that never comes fails with its assertion, not with a bare timeout.
async function eventually(check: () => void, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  for (;;) {
    try {
      check();
      return;
    } catch (err) {
      if (Date.now() > deadline) throw err;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("an organization run", () => {
  it("has no demo controls, takes uploads, says its booked figures are the Budgetarks', and runs to today", async () => {
    const { app, get } = await setup({ "e-conomic-1": [] });
    const info = await get("/v1/workspace", WorkspaceInfoJson);
    expect(info.demo.enabled).toBe(false);
    expect(info.imports).toBe(true);
    expect(info.actuals).toBe("workbooks");
    expect(info.user.id).toBe("user");
    expect(info.periods.at(-1)).toBe("2026-12");
    expect(info.defaultPeriod).toBe("2026-12");
    for (const path of ["/v1/demo/reset", "/v1/demo/source"]) {
      const res = await app.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"online":false}' });
      expect(res.status, path).toBe(404);
    }
  });

  it("pairs a workbook with the e-conomic project of the same number at start, 801 with 0801, and marks it", async () => {
    const { get, links } = await setup({ "e-conomic-1": ["0801", "1", "2"] });
    expect([...links.all()]).toEqual([["801", { connectionId: "e-conomic-1", sourceProjectId: "0801", by: "number" }]]);
    const live = await get("/v1/live", LiveJson);
    expect(live.projects.known && live.projects.value.find((p) => p.number === "0801")?.pairedBy).toBe("number");
    expect((await get("/v1/projects/p801/live", ProjectLiveJson)).pairedBy).toBe("number");
  });

  it("never pairs over a hand pairing, a taken e-conomic project, or an ambiguous number", async () => {
    const { links, demo, client } = await setup({ "e-conomic-1": ["802", "803"], "e-conomic-2": ["803"] });
    // 803 is in both connections: left to a person.
    expect(links.all().has("803")).toBe(false);
    expect(links.all().get("802")).toEqual({ connectionId: "e-conomic-1", sourceProjectId: "802", by: "number" });
    // A hand pairing of 804 with e-conomic 802 moves it away from 802, and pairing by number doesn't undo it.
    expect(await links.set("804", { connectionId: "e-conomic-1", sourceProjectId: "802" }, { replaces: "802" })).toBe(true);
    expect(await pairByNumber(demo.store, { client, links })).toBe(0);
    expect(links.all().has("802")).toBe(false);
    expect(links.all().get("804")).toEqual({ connectionId: "e-conomic-1", sourceProjectId: "802" });
    // Taking one of the two 803s by hand doesn't make the other one "the only" 803.
    expect(await links.set("805", { connectionId: "e-conomic-1", sourceProjectId: "803" })).toBe(true);
    expect(await pairByNumber(demo.store, { client, links })).toBe(0);
    expect(links.all().has("803")).toBe(false);
  });

  it("pairs nothing while a connection can't be read: it might hold the same number", async () => {
    const { links } = await setup({ "e-conomic-1": ["801"], "e-conomic-2": null });
    expect(links.all().size).toBe(0);
  });

  it("leaves a pairing a person removed removed, also after a restart, and lets it be paired by hand again", async () => {
    const { put, links, demo, client, dir } = await setup({ "e-conomic-1": ["801"] });
    expect(links.all().has("801")).toBe(true);
    expect((await put("/v1/projects/p801/live-link", { link: null })).status).toBe(200);
    expect(await pairByNumber(demo.store, { client, links })).toBe(0);
    expect(links.all().has("801")).toBe(false);
    const reopened = await FileLinks.open(join(dir, "live-links.json"));
    expect(await pairByNumber(demo.store, { client, links: reopened })).toBe(0);
    expect(reopened.all().has("801")).toBe(false);
    const again = await put("/v1/projects/p801/live-link", { link: { connectionId: "e-conomic-1", sourceProjectId: "801" } });
    expect(again.status).toBe(200);
    expect(links.all().get("801")).toEqual({ connectionId: "e-conomic-1", sourceProjectId: "801" });
  });

  it("leaves a project a person took the e-conomic project away from unpaired", async () => {
    const { links, demo, client } = await setup({ "e-conomic-1": ["801"] });
    expect(links.all().get("801")?.by).toBe("number");
    expect(await links.set("805", { connectionId: "e-conomic-1", sourceProjectId: "801" }, { replaces: "801" })).toBe(true);
    expect(await links.set("805", { connectionId: "e-conomic-1", sourceProjectId: "999" })).toBe(true);
    expect(await pairByNumber(demo.store, { client, links })).toBe(0);
    expect(links.all().has("801")).toBe(false);
    expect(links.declined().has("801")).toBe(true);
  });

  it("forgets a stale pairing without declining it, so a Budgetark imported again pairs again", async () => {
    const { put, links } = await setup({ "e-conomic-1": [] });
    await links.set("999", { connectionId: "e-conomic-1", sourceProjectId: "5" });
    expect((await put("/v1/live-links/999", { link: null })).status).toBe(200);
    expect(links.all().has("999")).toBe(false);
    expect(links.declined().has("999")).toBe(false);
    // A loaded project's stale pairing (its e-conomic project is gone) removed here stays removed.
    await links.set("801", { connectionId: "e-conomic-1", sourceProjectId: "555" });
    expect((await put("/v1/live-links/801", { link: null })).status).toBe(200);
    expect(links.declined().has("801")).toBe(true);
  });

  it("reads nothing from e-conomic when nothing is left to pair", async () => {
    const demo = await organizationFromEnvironment({}, "Altan ApS");
    const { links } = await setup({ "e-conomic-1": ["1"] }, { demo });
    let calls = 0;
    const counting = new ConnectClient({
      baseUrl: "https://connect.test.invalid",
      token: TOKEN,
      organizationId: ORG,
      fetch: (url, init) => {
        calls++;
        return fakeConnect({ "e-conomic-1": ["1"] })(url, init);
      },
      now: () => NOW,
    });
    expect(await pairByNumber(demo.store, { client: counting, links })).toBe(0);
    expect(calls).toBe(0);
  });

  it("tries pairing again when someone opens the live list, at most every five minutes", async () => {
    const numbers: string[] = [];
    let now = NOW;
    const { app, links } = await setup({ "e-conomic-1": numbers }, { clock: () => now });
    expect(links.all().size).toBe(0);
    numbers.push("801");
    now = new Date(NOW.getTime() + 60_000);
    await app.request("/v1/live");
    await settle();
    expect(links.all().has("801")).toBe(false);
    now = new Date(NOW.getTime() + 6 * 60_000);
    await app.request("/v1/live");
    await eventually(() => expect(links.all().get("801")).toEqual({ connectionId: "e-conomic-1", sourceProjectId: "801", by: "number" }));
  });

  it("never pairs by number in the demo, also with live e-conomic beside it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omnie-org-"));
    folders.push(dir);
    const links = await FileLinks.open(join(dir, "live-links.json"));
    const client = new ConnectClient({
      baseUrl: "https://connect.test.invalid",
      token: TOKEN,
      organizationId: ORG,
      fetch: fakeConnect({ "e-conomic-1": ["801"] }),
      now: () => NOW,
    });
    const workspace = await demoWorkspace(
      syntheticDemo(() => NOW),
      { client, links },
    );
    const app = createApp({ projects: new InMemoryProjects([]), workspace });
    await app.request("/v1/live");
    await settle();
    expect(links.all().size).toBe(0);
  });

  it("lets a hand pairing being saved win over pairing by number", async () => {
    const { links, demo } = await setup({ "e-conomic-1": [] });
    // 802 isn't in e-conomic yet when the run starts; by the time pairing by number runs, it is.
    const later = new ConnectClient({
      baseUrl: "https://connect.test.invalid",
      token: TOKEN,
      organizationId: ORG,
      fetch: fakeConnect({ "e-conomic-1": ["802"] }),
      now: () => NOW,
    });
    const hand = links.set("802", { connectionId: "e-conomic-1", sourceProjectId: "999" });
    const auto = pairByNumber(demo.store, { client: later, links });
    expect(await hand).toBe(true);
    expect(await auto).toBe(0);
    expect(links.all().get("802")).toEqual({ connectionId: "e-conomic-1", sourceProjectId: "999" });
  });

  it("pairs a Budgetark imported later by its number", async () => {
    const { links, importExample } = await setup({ "e-conomic-1": ["811"] });
    expect(links.all().has("811")).toBe(false);
    expect((await importExample()).status).toBe(200);
    await eventually(() => expect(links.all().get("811")).toEqual({ connectionId: "e-conomic-1", sourceProjectId: "811", by: "number" }));
  });

  it("answers an import that was saved, whatever pairing by number does afterwards", async () => {
    const failing = (l: LiveLinks): LiveLinks => ({
      all: () => l.all(),
      declined: () => l.declined(),
      set: (n, link, o) => {
        if (!o?.byNumber) return l.set(n, link, o);
        failed = true;
        return Promise.reject(new Error("disk full"));
      },
    });
    let failed = false;
    const { get, importExample } = await setup({ "e-conomic-1": ["811"] }, { wrap: failing });
    expect((await importExample()).status).toBe(200);
    await eventually(() => expect(failed).toBe(true));
    expect((await get("/v1/portfolio", PortfolioJson)).projects.map((p) => p.number)).toContain("811");
  });

  it("starts with no workbooks: its e-conomic projects are listed, none paired", async () => {
    const demo = await organizationFromEnvironment({}, "Altan ApS");
    const { get } = await setup({ "e-conomic-1": ["1", "2", "3"] }, { demo });
    const info = await get("/v1/workspace", WorkspaceInfoJson);
    expect(info.organization.name).toBe("Altan ApS");
    expect(info.source.projects).toBe(0);
    expect((await get("/v1/portfolio", PortfolioJson)).projects).toEqual([]);
    const live = await get("/v1/live", LiveJson);
    expect(live.projects.known && live.projects.value.map((p) => [p.number, p.linkedProject, p.pairedBy])).toEqual([
      ["1", null, null],
      ["2", null, null],
      ["3", null, null],
    ]);
  });

  it("takes today's month in Copenhagen, and keeps it among the months when every workbook starts later", async () => {
    expect(copenhagenMonth(new Date("2026-11-30T23:30:00.000Z"))).toBe("2026-12");
    expect(copenhagenMonth(new Date("2026-06-30T21:30:00.000Z"))).toBe("2026-06");
    expect(copenhagenMonth(new Date("2026-06-30T22:30:00.000Z"))).toBe("2026-07");
    const { get } = await setup({ "e-conomic-1": [] }, { now: new Date("2020-03-15T12:00:00.000Z") });
    const info = await get("/v1/workspace", WorkspaceInfoJson);
    expect(info.defaultPeriod).toBe("2020-03");
    expect(info.periods[0]).toBe("2020-03");
  });

  it("is still the demo without the organization option", async () => {
    const workspace = await demoWorkspace(syntheticDemo(() => NOW));
    const app = createApp({ projects: new InMemoryProjects([]), workspace });
    const info = WorkspaceInfoJson.parse(await (await app.request("/v1/workspace")).json());
    expect([info.demo.enabled, info.imports, info.actuals, info.user.id]).toEqual([true, true, "economic", "demo-user"]);
  });
});
