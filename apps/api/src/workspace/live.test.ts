import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConnectClient, type FetchLike } from "@omnie/connect-client";
import { LiveJson, LiveLinkResultJson, PortfolioJson, ProjectLiveJson, ProjectWorkspaceJson, WorkspaceInfoJson } from "@omnie/contracts";
import { syntheticDemo } from "@omnie/demo";
import { add, amountString, money } from "@omnie/finance";
import { afterAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import { createApp } from "../app.ts";
import { demoWorkspace } from "../demo.ts";
import { boundedJson, FileLinks, LiveConfigError, liveFromEnvironment } from "../live.ts";
import { InMemoryProjects } from "../repository.ts";

// Live e-conomic beside the workbooks (INT-002), on the synthetic demo with a stand-in for Omnie Connect
// that answers contract 1.2.0. Invented projects only. Pairings are kept by the real FileLinks in a
// temporary folder.

const ORG = "0f3c2a5e-8d4b-4c1a-9e7f-2b6d8a1c3e5f";
const CONNECTION = "e-conomic-4242";
const OTHER_CONNECTION = "e-conomic-5151";
const NOW = new Date("2026-11-26T10:00:00.000Z");
const TOKEN = "live-token-0123456789abcdef0123456789";

const folders: string[] = [];
async function tempFolder(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  folders.push(dir);
  return dir;
}
afterAll(async () => {
  await Promise.all(folders.map((d) => rm(d, { recursive: true, force: true })));
});

interface FakeConnect {
  online: boolean;
  currency: string;
  // A second connection, which needs reconnecting.
  second: boolean;
  calls: string[];
}

function fakeConnect(state: FakeConnect): FetchLike {
  const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, json: async () => body });
  const connection = (id: string, name: string) => ({
    id,
    provider: "e-conomic",
    displayName: name,
    status: "active",
    capabilities: ["projects", "project-to-date"],
    currency: "DKK",
    connectedAt: "2026-11-01T10:00:00.000Z",
    lastSuccessfulReadAt: "2026-11-26T09:59:00.000Z",
  });
  return async (url, init) => {
    state.calls.push(url);
    if (init.headers.Authorization !== `Bearer ${TOKEN}`) return reply(401, { error: { code: "unauthorized", message: "x" } });
    if (!state.online) return reply(503, { error: { code: "source_unavailable", message: "x", retryAfterSeconds: 30 } });
    const path = new URL(url).pathname;
    if (path === "/v1/connections") {
      return reply(200, {
        items: [connection(CONNECTION, "Altan ApS"), ...(state.second ? [connection(OTHER_CONNECTION, "Altan Syd ApS")] : [])],
      });
    }
    if (path === `/v1/connections/${OTHER_CONNECTION}/projects` && state.second) {
      return reply(409, { error: { code: "needs_reconnect", message: "x" } });
    }
    if (path === `/v1/connections/${CONNECTION}/projects`) {
      return reply(200, {
        items: [
          {
            sourceProjectId: "1",
            number: "1",
            name: "Altan 1",
            closed: false,
            toDate: { cost: "100000.25", invoiced: "150000", agreedPrice: "400000" },
          },
          {
            sourceProjectId: "2",
            number: "2",
            name: "Altan 2",
            closed: true,
            toDate: { cost: null, invoiced: null, agreedPrice: "250000" },
          },
        ],
        currency: state.currency,
        retrievedAt: "2026-11-26T09:59:30.000Z",
      });
    }
    return reply(404, { error: { code: "not_found", message: "x" } });
  };
}

async function setup(options: { live?: boolean } = {}) {
  const demo = syntheticDemo(() => NOW);
  const dir = await tempFolder("omnie-live-links-");
  const links = await FileLinks.open(join(dir, "live-links.json"));
  const state: FakeConnect = { online: true, currency: "DKK", second: false, calls: [] };
  const client = new ConnectClient({
    baseUrl: "https://connect.test.invalid",
    token: TOKEN,
    organizationId: ORG,
    fetch: fakeConnect(state),
    now: () => NOW,
  });
  const workspace = await demoWorkspace(demo, options.live === false ? undefined : { client, links });
  const app = createApp({ projects: new InMemoryProjects([]), workspace });
  const get = async <S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S>> => {
    const res = await app.request(path);
    expect(res.status, path).toBe(200);
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success) throw new Error(`${path}: ${JSON.stringify(parsed.error.issues.slice(0, 3))}`);
    return parsed.data;
  };
  const put = (path: string, body: unknown, type = "application/json") =>
    app.request(path, { method: "PUT", headers: { "Content-Type": type }, body: JSON.stringify(body) });
  const portfolio = await get("/v1/portfolio", PortfolioJson);
  const info = await get("/v1/workspace", WorkspaceInfoJson);
  const [first, second] = portfolio.projects;
  if (!first || !second) throw new Error("the synthetic demo has projects");
  return { app, get, put, links, state, first, second, info, dir };
}

const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;
const link1 = { connectionId: CONNECTION, sourceProjectId: "1" };
const known = <T>(f: { known: true; value: T } | { known: false }): T => {
  if (!f.known) throw new Error("expected a known figure");
  return f.value;
};

describe("live e-conomic", () => {
  it("is off without a configured connection, and says so without reading anything", async () => {
    const { get, put, first, links } = await setup({ live: false });
    const live = await get("/v1/live", LiveJson);
    expect(live.enabled).toBe(false);
    expect(live.projects).toEqual({ known: false, reason: "not-provided" });
    expect(live.candidates.length).toBeGreaterThan(0);
    const res = await put(`/v1/projects/${first.id}/live-link`, { link: link1 });
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe("liveNotEnabled");
    expect(await get(`/v1/projects/${first.id}/live`, ProjectLiveJson)).toEqual({
      enabled: false,
      link: null,
      pairedBy: null,
      problem: null,
      source: { known: false, reason: "not-provided" },
      sheet: null,
      difference: null,
    });
    expect(links.all().size).toBe(0);
  });

  it("lists the e-conomic projects with their figures to date, and none recorded as unknown", async () => {
    const { get } = await setup();
    const live = await get("/v1/live", LiveJson);
    expect(live.enabled).toBe(true);
    expect(known(live.connections).map((x) => [x.displayName, x.problem])).toEqual([["Altan ApS", null]]);
    expect(live.retrievedAt).toBe("2026-11-26T09:59:30.000Z");
    const [one, two] = known(live.projects);
    expect(one?.toDate?.cost).toEqual({ known: true, value: { amount: "100000.25", currency: "DKK", vat: "excl" } });
    expect(two?.closed).toBe(true);
    expect(two?.toDate?.cost).toEqual({ known: false, reason: "not-provided" });
    expect(two?.toDate?.agreedPrice).toEqual({ known: true, value: { amount: "250000", currency: "DKK", vat: "excl" } });
    expect(one?.linkedProject).toBeNull();
    expect(live.stale).toEqual([]);
  });

  it("pairs one to one, moves a pairing only from the project the page saw holding it, and unpairs", async () => {
    const { get, put, first, second, links } = await setup();
    const res = await put(`/v1/projects/${first.id}/live-link`, { link: link1 });
    expect(res.status).toBe(200);
    expect(LiveLinkResultJson.parse(await res.json())).toEqual({ projectNumber: first.number, link: link1 });
    expect(links.all().get(first.number)).toEqual(link1);

    const live = await get("/v1/live", LiveJson);
    expect(known(live.projects)[0]?.linkedProject).toEqual({ id: first.id, number: first.number, name: first.name });
    expect(live.candidates.find((c) => c.id === first.id)?.linkedTo).toEqual(link1);

    const taken = await put(`/v1/projects/${second.id}/live-link`, { link: link1 });
    expect(taken.status).toBe(409);
    expect(await errorCode(taken)).toBe("liveLinkTaken");
    expect((await put(`/v1/projects/${first.id}/live-link`, { link: link1 })).status).toBe(200);

    // A page that saw no holder doesn't take it from the first project.
    const outdated = await put(`/v1/projects/${second.id}/live-link`, { link: link1, replaces: null });
    expect(outdated.status).toBe(409);
    expect((await put(`/v1/projects/${second.id}/live-link`, { link: link1, replaces: "999" })).status).toBe(409);
    expect([...links.all()]).toEqual([[first.number, link1]]);
    // Naming the holder moves it in the same step.
    expect((await put(`/v1/projects/${second.id}/live-link`, { link: link1, replaces: first.number })).status).toBe(200);
    expect([...links.all()]).toEqual([[second.number, link1]]);

    expect((await put(`/v1/projects/${second.id}/live-link`, { link: null })).status).toBe(200);
    expect(links.all().size).toBe(0);
  });

  it("keeps a pairing when moving it fails", async () => {
    const { put, first, second, links, state } = await setup();
    await put(`/v1/projects/${first.id}/live-link`, { link: link1 });
    state.online = false;
    const failed = await put(`/v1/projects/${second.id}/live-link`, { link: link1, replaces: first.number });
    expect(failed.status).toBe(503);
    expect(await errorCode(failed)).toBe("liveUnavailable");
    expect([...links.all()]).toEqual([[first.number, link1]]);
  });

  it("refuses a pairing with an e-conomic project that isn't there, or a malformed one", async () => {
    const { put, first, links } = await setup();
    const unknownProject = await put(`/v1/projects/${first.id}/live-link`, { link: { connectionId: CONNECTION, sourceProjectId: "99" } });
    expect(unknownProject.status).toBe(422);
    expect(await errorCode(unknownProject)).toBe("liveSourceUnknown");
    expect((await put(`/v1/projects/${first.id}/live-link`, { link: { connectionId: "e-conomic-1", sourceProjectId: "1" } })).status).toBe(
      422,
    );
    for (const bad of [{}, { link: { connectionId: "../x", sourceProjectId: "1" } }, { link: "1" }, { link: null, replaces: "../x" }]) {
      expect((await put(`/v1/projects/${first.id}/live-link`, bad)).status).toBe(400);
    }
    expect((await put("/v1/projects/nope/live-link", { link: null })).status).toBe(404);
    // Writes are JSON only, like every other write.
    expect((await put(`/v1/projects/${first.id}/live-link`, { link: null }, "text/plain")).status).toBe(415);
    expect(links.all().size).toBe(0);
  });

  it("lists and pairs on a healthy connection while another needs reconnecting", async () => {
    const { get, put, first, state } = await setup();
    state.second = true;
    const live = await get("/v1/live", LiveJson);
    expect(known(live.connections).map((x) => [x.id, x.problem])).toEqual([
      [CONNECTION, null],
      [OTHER_CONNECTION, "needs-reconnect"],
    ]);
    expect(known(live.projects)).toHaveLength(2);
    expect((await put(`/v1/projects/${first.id}/live-link`, { link: link1 })).status).toBe(200);
    const blocked = await put(`/v1/projects/${first.id}/live-link`, { link: { connectionId: OTHER_CONNECTION, sourceProjectId: "1" } });
    expect(blocked.status).toBe(409);
    expect(await errorCode(blocked)).toBe("liveNeedsReconnect");
  });

  it("lists pairings that point at nothing shown, and removes them by project number", async () => {
    const { get, put, first, links } = await setup();
    await links.set("999", { connectionId: CONNECTION, sourceProjectId: "2" });
    await links.set(first.number, { connectionId: CONNECTION, sourceProjectId: "77" });
    const live = await get("/v1/live", LiveJson);
    expect(live.stale).toEqual([
      { projectNumber: first.number, connectionId: CONNECTION, sourceProjectId: "77", reason: "source-gone" },
      { projectNumber: "999", connectionId: CONNECTION, sourceProjectId: "2", reason: "project-not-loaded" },
    ]);
    const res = await put("/v1/live-links/999", { link: null });
    expect(res.status).toBe(200);
    expect(LiveLinkResultJson.parse(await res.json())).toEqual({ projectNumber: "999", link: null });
    expect((await put("/v1/live-links/999", { link: link1 })).status).toBe(400);
    expect((await put("/v1/live-links/..%2Fx", { link: null })).status).toBe(400);
    expect([...links.all().keys()]).toEqual([first.number]);
  });

  it("lists a pairing whose connection the organization no longer has, and says on the card what's wrong", async () => {
    const { get, first, second, links, state } = await setup();
    await links.set(first.number, { connectionId: "e-conomic-7777", sourceProjectId: "1" });
    expect((await get("/v1/live", LiveJson)).stale).toEqual([
      { projectNumber: first.number, connectionId: "e-conomic-7777", sourceProjectId: "1", reason: "connection-gone" },
    ]);
    const gone = await get(`/v1/projects/${first.id}/live`, ProjectLiveJson);
    expect(gone.source).toEqual({ known: false, reason: "not-provided" });
    expect(gone.problem).toBeNull();
    // A connection that needs reconnecting says so, rather than "try again".
    state.second = true;
    await links.set(second.number, { connectionId: OTHER_CONNECTION, sourceProjectId: "1" });
    const reconnect = await get(`/v1/projects/${second.id}/live`, ProjectLiveJson);
    expect(reconnect.source).toEqual({ known: false, reason: "source-unavailable" });
    expect(reconnect.problem).toBe("needs-reconnect");
  });

  it("puts a paired project's figures to date beside e-conomic's, with exact differences", async () => {
    const { get, put, first, info } = await setup();
    await put(`/v1/projects/${first.id}/live-link`, { link: link1 });
    const live = await get(`/v1/projects/${first.id}/live`, ProjectLiveJson);
    const through = info.periods.at(-1);
    // Whatever month the page shows, both sides are to date.
    const ws = await get(`/v1/projects/${first.id}/workspace?period=${through}`, ProjectWorkspaceJson);
    expect(known(live.source)).toMatchObject({ number: "1", name: "Altan 1", closed: false, retrievedAt: "2026-11-26T09:59:30.000Z" });
    const sheet = live.sheet;
    const diff = live.difference;
    if (!sheet || !diff) throw new Error("expected both sides");
    expect(sheet.through).toBe(through);
    expect(sheet.approvedRevenue).toEqual(ws.figures.approvedRevenue);
    expect(sheet.cost).toEqual(ws.figures.booked);
    // The workbook's figure plus the difference is e-conomic's, to the øre.
    const plus = (a: { amount: string }, b: { amount: string }) => amountString(add(money(a.amount), money(b.amount)));
    expect(plus(known(sheet.cost), known(diff.cost))).toBe("100000.25");
    expect(plus(known(sheet.invoiced), known(diff.invoiced))).toBe("150000");
    expect(plus(sheet.approvedRevenue, known(diff.agreedPrice))).toBe("400000");
  });

  it("never turns an unreadable source, a missing figure or another currency into a difference", async () => {
    const { get, put, first, second, state } = await setup();
    await put(`/v1/projects/${first.id}/live-link`, { link: link1 });
    await put(`/v1/projects/${second.id}/live-link`, { link: { connectionId: CONNECTION, sourceProjectId: "2" } });

    const none = await get(`/v1/projects/${second.id}/live`, ProjectLiveJson);
    expect(none.difference?.cost).toEqual({ known: false, reason: "not-provided" });
    expect(none.difference?.agreedPrice.known).toBe(true);

    state.currency = "EUR";
    const other = await get(`/v1/projects/${first.id}/live`, ProjectLiveJson);
    expect(other.difference?.cost).toEqual({ known: false, reason: "source-mismatch" });
    expect(known(other.source).toDate?.cost).toEqual({ known: false, reason: "source-mismatch" });
    const list = await get("/v1/live", LiveJson);
    expect(
      known(list.projects).every((p) => p.toDate?.agreedPrice.known === false && p.toDate.agreedPrice.reason === "source-mismatch"),
    ).toBe(true);

    state.online = false;
    const offline = await get(`/v1/projects/${first.id}/live`, ProjectLiveJson);
    expect(offline.source).toEqual({ known: false, reason: "source-unavailable" });
    expect(offline.difference?.invoiced).toEqual({ known: false, reason: "source-unavailable" });
    expect((await get("/v1/live", LiveJson)).projects).toEqual({ known: false, reason: "source-unavailable" });
  });

  it("says when a paired e-conomic project is gone", async () => {
    const { get, first, links } = await setup();
    await links.set(first.number, { connectionId: CONNECTION, sourceProjectId: "77" });
    const live = await get(`/v1/projects/${first.id}/live`, ProjectLiveJson);
    expect(live.link).toEqual({ connectionId: CONNECTION, sourceProjectId: "77" });
    expect(live.source).toEqual({ known: false, reason: "not-provided" });
  });
});

describe("live configuration on this machine", () => {
  async function folder(files: { config?: unknown; token?: string; tokenMode?: number } = {}) {
    const dir = await tempFolder("omnie-live-");
    if (files.config !== undefined) await writeFile(join(dir, "connect.json"), JSON.stringify(files.config));
    if (files.token !== undefined) {
      await writeFile(join(dir, "connect-token"), files.token);
      await chmod(join(dir, "connect-token"), files.tokenMode ?? 0o600);
    }
    return dir;
  }
  const token = "a".repeat(64);
  const config = { url: "https://e-conomic.omnie.dk", organizationId: ORG };

  it("is off unless asked for", async () => {
    expect(await liveFromEnvironment({}, "synthetic")).toBeNull();
    expect(
      await liveFromEnvironment({ OMNIE_CONNECT_LIVE: "0", OMNIE_CONNECT_DIR: await folder({ config, token }) }, "synthetic"),
    ).toBeNull();
  });

  it("reads the URL, organization and token, and the pairings for this organization and data set only", async () => {
    const dir = await folder({ config, token: `${token}\n` });
    const pair = { version: 1, links: { "726": { connectionId: CONNECTION, sourceProjectId: "3" } } };
    await writeFile(join(dir, `live-links.${ORG}.workbooks.json`), JSON.stringify(pair));
    const live = await liveFromEnvironment({ OMNIE_CONNECT_LIVE: "1", OMNIE_CONNECT_DIR: dir }, "workbooks");
    expect(live?.url).toBe(config.url);
    expect(live?.organizationId).toBe(ORG);
    expect(live?.source.links.all().get("726")).toEqual({ connectionId: CONNECTION, sourceProjectId: "3" });
    // The invented demo projects keep pairings of their own.
    const synthetic = await liveFromEnvironment({ OMNIE_CONNECT_LIVE: "1", OMNIE_CONNECT_DIR: dir }, "synthetic");
    expect(synthetic?.source.links.all().size).toBe(0);
  });

  it.each([
    ["a relative folder", { config, token }, "relative", /absolute path/],
    ["no config", {}, undefined, /No .*connect\.json/],
    ["a config with extra keys", { config: { ...config, token }, token }, undefined, /exactly "url" and "organizationId"/],
    ["an organization that isn't a UUID", { config: { ...config, organizationId: "org" }, token }, undefined, /organizationId/],
    ["plain http to another host", { config: { ...config, url: "http://example.com" }, token }, undefined, /https/],
    ["no token", { config }, undefined, /No .*connect-token/],
    ["a token others can read", { config, token, tokenMode: 0o644 }, undefined, /chmod 600/],
    ["an empty token", { config, token: "\n" }, undefined, /doesn't hold a token/],
  ])("refuses %s", async (_what, files, dirOverride, message) => {
    const dir = dirOverride === "relative" ? "omnie-config" : await folder(files);
    const run = liveFromEnvironment({ OMNIE_CONNECT_LIVE: "1", OMNIE_CONNECT_DIR: dir }, "synthetic");
    await expect(run).rejects.toBeInstanceOf(LiveConfigError);
    await expect(run).rejects.toThrow(message);
  });

  it("says plainly when a file can't be read, instead of crashing", async () => {
    // A folder where the file should be can't be read by anyone, root included (CI runs as root).
    const dir = await folder({ token });
    await mkdir(join(dir, "connect.json"));
    const run = liveFromEnvironment({ OMNIE_CONNECT_LIVE: "1", OMNIE_CONNECT_DIR: dir }, "synthetic");
    await expect(run).rejects.toBeInstanceOf(LiveConfigError);
    await expect(run).rejects.toThrow(/Can't read .*connect\.json/);
  });

  // The audit of #62: each file is opened once and read to a bound; what isn't a regular file is refused without waiting.
  it("refuses a file that isn't a regular file or is too large, without reading it whole or waiting on it", async () => {
    const refused = async (dir: string, message: RegExp) => {
      const run = liveFromEnvironment({ OMNIE_CONNECT_LIVE: "1", OMNIE_CONNECT_DIR: dir }, "synthetic");
      await expect(run).rejects.toBeInstanceOf(LiveConfigError);
      await expect(run).rejects.toThrow(message);
    };
    // A configuration with a megabyte of padding.
    const big = await folder({ token });
    await writeFile(join(big, "connect.json"), `${JSON.stringify(config)}${" ".repeat(1024 * 1024)}`);
    await refused(big, /Can't read .*connect\.json.*larger than/);
    // A link to a device that never ends.
    const device = await folder({ token });
    await symlink("/dev/zero", join(device, "connect.json"));
    await refused(device, /Can't read .*connect\.json.*not a regular file/);
    // A FIFO where the token should be: opening it would wait for a writer.
    const fifo = await folder({ config });
    execFileSync("mkfifo", ["-m", "600", join(fifo, "connect-token")]);
    await refused(fifo, /Can't read .*connect-token.*not a regular file/);
    // A token file of 5,000 bytes, its owner's only.
    const long = await folder({ config, token: "a".repeat(5000) });
    await refused(long, /Can't read .*connect-token.*larger than/);
    // Pairings past their bound.
    const links = await folder({ config, token });
    await writeFile(join(links, `live-links.${ORG}.synthetic.json`), " ".repeat(4 * 1024 * 1024 + 1));
    await refused(links, /Can't read .*live-links.*larger than/);
  });

  it("reads a Connect answer to a bound, and refuses one past it", async () => {
    expect(await boundedJson(new Response('{"a":1}'), 16)).toEqual({ a: 1 });
    await expect(boundedJson(new Response(`"${"x".repeat(32)}"`), 16)).rejects.toThrow(/too large/);
    // A Content-Length past the bound is refused before the body is read.
    const declared = new Response("{}", { headers: { "content-length": "1000000" } });
    await expect(boundedJson(declared, 16)).rejects.toThrow(/too large/);
    // A body that never ends is cut off at the bound.
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1024;
        controller.enqueue(new Uint8Array(1024).fill(32));
      },
    });
    await expect(boundedJson(new Response(endless), 64 * 1024)).rejects.toThrow(/too large/);
    expect(sent).toBeLessThan(1024 * 1024);
  });

  it("keeps pairings in a file only its owner can read, replaced whole, one to one", async () => {
    const dir = await tempFolder("omnie-links-");
    const path = join(dir, "sub", "live-links.json");
    const links = await FileLinks.open(path);
    expect(links.all().size).toBe(0);
    await Promise.all([
      links.set("726", { connectionId: CONNECTION, sourceProjectId: "3" }),
      links.set("801", { connectionId: CONNECTION, sourceProjectId: "4" }),
    ]);
    expect(((await stat(path)).mode & 0o777).toString(8)).toBe("600");
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
      version: 1,
      links: { "726": { connectionId: CONNECTION, sourceProjectId: "3" }, "801": { connectionId: CONNECTION, sourceProjectId: "4" } },
    });
    // Two pairings of the same e-conomic project at once: one wins, the other changes nothing.
    const both = await Promise.all([
      links.set("900", { connectionId: CONNECTION, sourceProjectId: "5" }),
      links.set("901", { connectionId: CONNECTION, sourceProjectId: "5" }),
    ]);
    expect(both).toEqual([true, false]);
    expect(await links.set("801", { connectionId: CONNECTION, sourceProjectId: "3" })).toBe(false);
    expect(await links.set("801", { connectionId: CONNECTION, sourceProjectId: "3" }, { replaces: "900" })).toBe(false);
    expect(await links.set("801", { connectionId: CONNECTION, sourceProjectId: "3" }, { replaces: "726" })).toBe(true);
    await expect(links.set("../x", null)).rejects.toThrow();
    await links.set("900", null);
    expect([...(await FileLinks.open(path)).all()]).toEqual([["801", { connectionId: CONNECTION, sourceProjectId: "3" }]]);
  });

  it("never writes through what an earlier run left at its temporary path", async () => {
    const dir = await tempFolder("omnie-links-left-");
    const path = join(dir, "live-links.json");
    const tmp = `${path}.${process.pid}.tmp`;
    // A file with looser permissions: the pairings are written to a new file, only its owner's.
    await writeFile(tmp, "old", { mode: 0o644 });
    await chmod(tmp, 0o644);
    const links = await FileLinks.open(path);
    await links.set("726", { connectionId: CONNECTION, sourceProjectId: "3" });
    expect(((await stat(path)).mode & 0o777).toString(8)).toBe("600");
    // A link to another file: replaced, never followed, so the file it points at is untouched.
    const elsewhere = join(dir, "elsewhere");
    await writeFile(elsewhere, "theirs");
    await symlink(elsewhere, tmp);
    await links.set("801", { connectionId: CONNECTION, sourceProjectId: "4" });
    expect(await readFile(elsewhere, "utf8")).toBe("theirs");
    expect(((await stat(path)).mode & 0o777).toString(8)).toBe("600");
    expect([...(await FileLinks.open(path)).all()].map(([n]) => n)).toEqual(["726", "801"]);
  });

  it("refuses a pairing file it can't read rather than starting over silently", async () => {
    const dir = await tempFolder("omnie-links-");
    const path = join(dir, "live-links.json");
    await writeFile(path, JSON.stringify({ version: 2, links: {} }));
    await expect(FileLinks.open(path)).rejects.toBeInstanceOf(LiveConfigError);
  });
});
