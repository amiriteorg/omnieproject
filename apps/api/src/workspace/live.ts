import type { ConnectClient, ConnectError, contract } from "@omnie/connect-client";
import {
  type LiveJson,
  LiveLinkRequest,
  type LiveLinkResultJson as LiveLinkResult,
  type LiveProblemJson,
  LiveUnlinkRequest,
  type ProjectLiveJson,
} from "@omnie/contracts";
import type { WorkspaceProject, WorkspaceStore } from "@omnie/domain";
import { type Figure, flatMapFigure, known, type Money, mapFigure, money, subtract, type Unit, unknown } from "@omnie/finance";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import { type Env, problem, unexpectedQuery } from "../http.ts";
import { evaluate, fm, mj, readActuals } from "./compute.ts";

// Live e-conomic through Omnie Connect (INT-002), beside the workbook figures. The workbooks stay the
// source of the demo's figures; this reads the organization's e-conomic projects when a page asks and
// shows them next to the workbook projects they're paired with. Nothing read is stored: only the pairings,
// which are project numbers (LiveLinks).

export interface LiveLink {
  readonly connectionId: string;
  readonly sourceProjectId: string;
  // "number": paired automatically because the numbers match (001 is 1); absent: paired by a person.
  readonly by?: "number";
}

export const PROJECT_NUMBER = /^[A-Za-z0-9._-]{1,64}$/;

// Pairings of workbook projects (by project number) with e-conomic projects, one to one.
export interface LiveLinks {
  all(): ReadonlyMap<string, LiveLink>;
  // Projects whose pairing a person removed, or whose e-conomic project a person moved elsewhere.
  declined(): ReadonlySet<string>;
  // Pairs (or with null unpairs) a project. If another project holds that e-conomic project, it moves only
  // when `replaces` names that project, in the same step; otherwise nothing changes and the answer is false.
  // `byNumber`: an automatic pairing, made only if, when it's written, the project isn't paired, a person
  // hasn't removed a pairing of it, and no project holds that e-conomic project. Removing a pairing by hand
  // is remembered, so pairing by number never puts it back; `decline: false` forgets a pairing without that,
  // for one whose workbook project simply isn't loaded.
  set(
    projectNumber: string,
    link: LiveLink | null,
    options?: { readonly replaces?: string | null; readonly byNumber?: boolean; readonly decline?: boolean },
  ): Promise<boolean>;
}

export const sameLink = (a: LiveLink, b: LiveLink) => a.connectionId === b.connectionId && a.sourceProjectId === b.sourceProjectId;

export interface LiveSource {
  readonly client: ConnectClient;
  readonly links: LiveLinks;
}

type SourceProject = z.infer<typeof contract.SourceProject>;
type Connection = z.infer<typeof contract.Connection>;
type Problem = z.infer<typeof LiveProblemJson>;

// The workbook side of the comparison: booked cost and invoiced through a month, and approved revenue.
export interface SheetFigures {
  readonly cost: Figure<Money>;
  readonly invoiced: Figure<Money>;
  readonly approvedRevenue: Money;
}

export interface LiveRoutesOptions {
  readonly store: WorkspaceStore;
  readonly live: LiveSource | undefined;
  // Called when someone opens the live list: user activity, on which pairing by number may try again.
  readonly onRead?: () => void;
  // The latest month with workbook figures: e-conomic's figures are to date, so the workbook's are too.
  readonly latest: () => string;
  readonly sheet: (p: WorkspaceProject, at: string) => Promise<SheetFigures>;
}

const problemOf = (e: ConnectError): Problem =>
  e.code === "needs_reconnect"
    ? "needs-reconnect"
    : e.code === "capability_missing" || e.code === "not_found"
      ? "capability-missing"
      : "unavailable";

// A source project's figures to date. Null from Connect means e-conomic has none recorded for the project;
// figures in another currency than `currency` aren't shown as if they were in it.
function toDateOf(p: SourceProject, listCurrency: string | undefined, currency: Unit["currency"]) {
  if (!p.toDate) return null;
  const unit: Unit = { currency, vat: "excl" };
  const one = (amount: string | null): Figure<Money> =>
    listCurrency !== currency ? unknown("source-mismatch") : amount === null ? unknown("not-provided") : known(money(amount, unit));
  return { cost: one(p.toDate.cost), invoiced: one(p.toDate.invoiced), agreedPrice: one(p.toDate.agreedPrice) };
}

const toDateJson = (t: ReturnType<typeof toDateOf>) =>
  t ? { cost: fm(t.cost), invoiced: fm(t.invoiced), agreedPrice: fm(t.agreedPrice) } : null;

interface SourceRow {
  readonly connection: Connection;
  readonly project: SourceProject;
  // The currency of the project's figures to date, as its list says.
  readonly currency: string | undefined;
}

// The organization's e-conomic projects, connection by connection: one that can't be read is reported with
// its problem, and the others are listed all the same.
async function readSources(client: ConnectClient): Promise<
  | {
      readonly ok: true;
      readonly connections: readonly { readonly connection: Connection; readonly problem: Problem | null }[];
      readonly projects: readonly SourceRow[];
      readonly retrievedAt: string | null;
    }
  | { readonly ok: false }
> {
  const connections = await client.listConnections();
  if (!connections.ok) return { ok: false };
  const rows: { connection: Connection; problem: Problem | null }[] = [];
  const projects: SourceRow[] = [];
  let retrievedAt: string | null = null;
  for (const connection of connections.value.items) {
    if (!connection.capabilities.includes("projects")) {
      rows.push({ connection, problem: "capability-missing" });
      continue;
    }
    const list = await client.listSourceProjects(connection.id);
    if (!list.ok) {
      rows.push({ connection, problem: problemOf(list.error) });
      continue;
    }
    rows.push({ connection, problem: null });
    for (const project of list.value.items) projects.push({ connection, project, currency: list.value.currency });
    if (retrievedAt === null || Date.parse(list.value.retrievedAt) < Date.parse(retrievedAt)) retrievedAt = list.value.retrievedAt;
  }
  return { ok: true, connections: rows, projects, retrievedAt };
}

async function body<S extends z.ZodType>(c: Context<Env>, schema: S): Promise<z.infer<S> | null> {
  try {
    const parsed = schema.safeParse(await c.req.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function liveRoutes({ store, live, latest, sheet: sheetSide, onRead }: LiveRoutesOptions): Hono<Env> {
  const app = new Hono<Env>();

  app.get("/live", async (c) => {
    if (unexpectedQuery(c, ["lang"])) return problem(c, 400, "unsupportedParameter");
    const { currency } = await store.organization();
    const projects = await store.list();
    const links = live?.links.all() ?? new Map<string, LiveLink>();
    const candidates = projects
      .map((p) => {
        const l = links.get(p.ref.number);
        return {
          id: p.ref.id,
          number: p.ref.number,
          name: p.ref.name,
          linkedTo: l ? { connectionId: l.connectionId, sourceProjectId: l.sourceProjectId } : null,
        };
      })
      .sort((a, b) => a.number.localeCompare(b.number, "da", { numeric: true }));
    if (!live) {
      const off: LiveJson = {
        enabled: false,
        connections: { known: false, reason: "not-provided" },
        projects: { known: false, reason: "not-provided" },
        retrievedAt: null,
        candidates,
        stale: [],
      };
      return c.json(off);
    }
    onRead?.();
    const read = await readSources(live.client);
    const loaded = new Map(projects.map((p) => [p.ref.number, p] as const));
    const byLink = new Map<string, { id: string; number: string; name: string }>();
    const pairedBy = new Map<string, "hand" | "number">();
    for (const [number, l] of links) {
      const p = loaded.get(number);
      if (!p) continue;
      byLink.set(`${l.connectionId}/${l.sourceProjectId}`, { id: p.ref.id, number, name: p.ref.name });
      pairedBy.set(`${l.connectionId}/${l.sourceProjectId}`, l.by === "number" ? "number" : "hand");
    }
    // A pairing shows nowhere if its workbook project isn't loaded, its connection was read and no longer
    // lists its e-conomic project, or the organization no longer has its connection. Those are listed so they
    // can be removed.
    const readable = new Set(read.ok ? read.connections.filter((x) => x.problem === null).map((x) => x.connection.id) : []);
    const present = new Set(read.ok ? read.connections.map((x) => x.connection.id) : []);
    const listed = new Set(read.ok ? read.projects.map((r) => `${r.connection.id}/${r.project.sourceProjectId}`) : []);
    const stale: LiveJson["stale"] = [];
    for (const [projectNumber, l] of [...links].sort(([a], [b]) => a.localeCompare(b, "da", { numeric: true }))) {
      const ref = { connectionId: l.connectionId, sourceProjectId: l.sourceProjectId };
      if (!loaded.has(projectNumber)) stale.push({ projectNumber, ...ref, reason: "project-not-loaded" });
      else if (read.ok && !present.has(l.connectionId)) stale.push({ projectNumber, ...ref, reason: "connection-gone" });
      else if (readable.has(l.connectionId) && !listed.has(`${l.connectionId}/${l.sourceProjectId}`)) {
        stale.push({ projectNumber, ...ref, reason: "source-gone" });
      }
    }
    const result: LiveJson = read.ok
      ? {
          enabled: true,
          connections: {
            known: true,
            value: read.connections.map(({ connection: x, problem: p }) => ({
              id: x.id,
              displayName: x.displayName,
              status: x.status,
              lastSuccessfulReadAt: x.lastSuccessfulReadAt,
              problem: p,
            })),
          },
          projects: {
            known: true,
            value: read.projects.map(({ connection, project, currency: cur }) => ({
              connectionId: connection.id,
              sourceProjectId: project.sourceProjectId,
              number: project.number,
              name: project.name,
              closed: project.closed,
              toDate: toDateJson(toDateOf(project, cur, currency)),
              linkedProject: byLink.get(`${connection.id}/${project.sourceProjectId}`) ?? null,
              pairedBy: pairedBy.get(`${connection.id}/${project.sourceProjectId}`) ?? null,
            })),
          },
          retrievedAt: read.retrievedAt,
          candidates,
          stale,
        }
      : {
          enabled: true,
          connections: { known: false, reason: "source-unavailable" },
          projects: { known: false, reason: "source-unavailable" },
          retrievedAt: null,
          candidates,
          stale,
        };
    return c.json(result);
  });

  app.put("/projects/:id/live-link", async (c) => {
    if (unexpectedQuery(c, ["lang"])) return problem(c, 400, "unsupportedParameter");
    if (!live) return problem(c, 404, "liveNotEnabled");
    const req = await body(c, LiveLinkRequest);
    if (!req) return problem(c, 400, "badRequest");
    const p = await store.get(c.req.param("id"));
    if (!p) return problem(c, 404, "projectNotFound");
    const link = req.link;
    if (link) {
      // The e-conomic project must be in its connection's list now. Only that connection is read: another one
      // that can't be read doesn't stop this pairing.
      const list = await live.client.listSourceProjects(link.connectionId);
      if (!list.ok) {
        const why = problemOf(list.error);
        if (why === "needs-reconnect") return problem(c, 409, "liveNeedsReconnect");
        if (why === "capability-missing") return problem(c, 422, "liveSourceUnknown");
        return problem(c, 503, "liveUnavailable");
      }
      if (!list.value.items.some((x) => x.sourceProjectId === link.sourceProjectId)) return problem(c, 422, "liveSourceUnknown");
    }
    const options = req.replaces === undefined ? {} : { replaces: req.replaces };
    if (!(await live.links.set(p.ref.number, link, options))) return problem(c, 409, "liveLinkTaken");
    const result: z.infer<typeof LiveLinkResult> = { projectNumber: p.ref.number, link };
    return c.json(result);
  });

  // Removes a pairing by project number: also one whose workbook project isn't loaded.
  app.put("/live-links/:number", async (c) => {
    if (unexpectedQuery(c, ["lang"])) return problem(c, 400, "unsupportedParameter");
    if (!live) return problem(c, 404, "liveNotEnabled");
    const number = c.req.param("number");
    if (!PROJECT_NUMBER.test(number) || !(await body(c, LiveUnlinkRequest))) return problem(c, 400, "badRequest");
    // A project that isn't loaded is forgotten, not declined: its Budgetark imported again may pair by number
    // again. A loaded project's pairing removed here stays removed, like any removal by hand.
    const loaded = (await store.list()).some((p) => p.ref.number === number);
    await live.links.set(number, null, loaded ? {} : { decline: false });
    const result: z.infer<typeof LiveLinkResult> = { projectNumber: number, link: null };
    return c.json(result);
  });

  app.get("/projects/:id/live", async (c) => {
    if (unexpectedQuery(c, ["lang"])) return problem(c, 400, "unsupportedParameter");
    const p = await store.get(c.req.param("id"));
    if (!p) return problem(c, 404, "projectNotFound");
    const stored = live?.links.all().get(p.ref.number) ?? null;
    const link = stored ? { connectionId: stored.connectionId, sourceProjectId: stored.sourceProjectId } : null;
    const pairedBy = stored ? (stored.by === "number" ? ("number" as const) : ("hand" as const)) : null;
    if (!live || !link) {
      const off: ProjectLiveJson = {
        enabled: Boolean(live),
        link,
        pairedBy,
        problem: null,
        source: { known: false, reason: "not-provided" },
        sheet: null,
        difference: null,
      };
      return c.json(off);
    }
    // e-conomic's figures are to date, so the workbook's are taken through its latest month too, whatever
    // month the page is showing.
    const through = latest();
    const [sheet, list] = await Promise.all([sheetSide(p, through), live.client.listSourceProjects(link.connectionId)]);
    const found = list.ok ? list.value.items.find((x) => x.sourceProjectId === link.sourceProjectId) : undefined;
    const toDate = list.ok && found ? toDateOf(found, list.value.currency, p.ref.currency) : null;
    // A connection the organization no longer has (Connect's 404) is gone, not briefly unavailable.
    const gone = !list.ok && list.error.code === "not_found";
    const why = list.ok || gone ? null : problemOf(list.error);
    const source: ProjectLiveJson["source"] = !list.ok
      ? { known: false, reason: gone ? "not-provided" : "source-unavailable" }
      : !found
        ? { known: false, reason: "not-provided" }
        : {
            known: true,
            value: {
              number: found.number,
              name: found.name,
              closed: found.closed,
              toDate: toDateJson(toDate),
              retrievedAt: list.value.retrievedAt,
            },
          };
    const fig = (pick: (t: NonNullable<typeof toDate>) => Figure<Money>): Figure<Money> =>
      !list.ok ? unknown("source-unavailable") : toDate ? pick(toDate) : unknown("not-provided");
    const minus = (a: Figure<Money>, b: Figure<Money>) => fm(flatMapFigure(a, (x) => mapFigure(b, (y) => subtract(x, y))));
    const result: ProjectLiveJson = {
      enabled: true,
      link,
      pairedBy,
      problem: why,
      source,
      sheet: { through, cost: fm(sheet.cost), invoiced: fm(sheet.invoiced), approvedRevenue: mj(sheet.approvedRevenue) },
      difference: {
        cost: minus(
          fig((t) => t.cost),
          sheet.cost,
        ),
        invoiced: minus(
          fig((t) => t.invoiced),
          sheet.invoiced,
        ),
        agreedPrice: minus(
          fig((t) => t.agreedPrice),
          known(sheet.approvedRevenue),
        ),
      },
    };
    return c.json(result);
  });

  return app;
}

// Pairs workbook projects with the e-conomic project of the same number (001 is 1): the organization's own
// Budgetarks are numbered like its e-conomic projects (decided 2026-12-04; docs/discovery/economic-project-data.md).
// Only on a complete read of every connection, and only where exactly one workbook project and exactly one
// e-conomic project have that number. The pairing is marked as made by number, and it's written only if, at
// that moment, neither side is paired and a person hasn't removed a pairing of that project (LiveLinks.set).
// Returns how many pairings it made.
export async function pairByNumber(store: WorkspaceStore, live: LiveSource): Promise<number> {
  // Nothing left to pair: e-conomic isn't read at all.
  const waiting = (await store.list()).some(
    (p) => /^\d{1,12}$/.test(p.ref.number) && !live.links.all().has(p.ref.number) && !live.links.declined().has(p.ref.number),
  );
  if (!waiting) return 0;
  const read = await readSources(live.client);
  // A connection that couldn't be read might hold the same number.
  if (!read.ok || read.connections.some((x) => x.problem !== null)) return 0;
  const digits = /^\d{1,12}$/;
  const workbooks = new Map<number, string[]>();
  for (const p of await store.list()) {
    if (!digits.test(p.ref.number)) continue;
    const value = Number(p.ref.number);
    workbooks.set(value, [...(workbooks.get(value) ?? []), p.ref.number]);
  }
  let made = 0;
  for (const [value, numbers] of workbooks) {
    const [number] = numbers;
    if (numbers.length !== 1 || !number) continue;
    // Counted before anything is taken: a number in two places is for a person to decide.
    const matches = read.projects.filter((r) => digits.test(r.project.number) && Number(r.project.number) === value);
    const [only] = matches;
    if (matches.length !== 1 || !only) continue;
    const link = { connectionId: only.connection.id, sourceProjectId: only.project.sourceProjectId };
    if (await live.links.set(number, link, { byNumber: true })) made++;
  }
  return made;
}

// The workbook figures the live view compares against, read like every other page's: through the
// workspace's own Connect client.
export function sheetReader(client: ConnectClient) {
  return async (p: WorkspaceProject, at: string): Promise<SheetFigures> => {
    const actuals = await readActuals(client, p, at);
    const e = evaluate(p, actuals, at);
    return {
      cost: mapFigure(actuals.costs, (x) => x.total),
      invoiced: actuals.invoiced,
      approvedRevenue: e.summary.approved.revenue,
    };
  };
}
