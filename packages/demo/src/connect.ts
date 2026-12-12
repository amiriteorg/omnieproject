import { type BudgetarkProject, sumAmounts } from "@omnie/budgetark";
import type { contract, FetchLike, FetchResponse } from "@omnie/connect-client";
import { uncodedCostType } from "./cost-types.ts";
import type { LoadedProject } from "./source.ts";

// A stand-in for Omnie Connect in front of e-conomic, answering Connect API v1 (CONTRACT-002) from the
// Budgetark actuals. Project reaches it through the real ConnectClient, so the demo exercises the same
// path, checks and failure handling as production. It keeps Connect's rules: read-only, a retrieval time
// on every figure (reads are cached for 15 minutes, as Connect's cache refreshes them), errors instead of
// zeros, and 404 for an organization it doesn't serve.

declare const crypto: { subtle: { digest(algorithm: "SHA-256", data: Uint8Array): Promise<ArrayBuffer> } };
declare class TextEncoder {
  encode(s: string): Uint8Array;
}
declare class URL {
  constructor(url: string);
  readonly pathname: string;
  readonly searchParams: { get(name: string): string | null };
}
declare function structuredClone<T>(value: T): T;

type ProjectCostTotals = contract.ProjectCostTotals;
type ProjectInvoiced = contract.ProjectInvoiced;

export const DEMO_CONNECTION_ID = "c_demo";
const CACHE_MS = 15 * 60 * 1000;

interface Entry {
  readonly entryNumber: number;
  readonly date: string;
  readonly accountNumber: number;
  readonly costTypeNumber: string | null;
  readonly costTypeName: string | null;
  readonly text: string;
  readonly amount: string;
}

interface SourceProjectData {
  readonly project: BudgetarkProject;
  readonly costs: readonly Entry[];
  readonly invoices: readonly Entry[];
}

const lastDay = (ym: string) => {
  const [y = 0, m = 1] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const nextMonth = (ym: string) => {
  const [y = 0, m = 1] = ym.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};
export const previousMonth = (ym: string) => {
  const [y = 0, m = 1] = ym.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

// One entry per line and month: the sheets hold monthly totals, so that is the finest grain there is.
// Amounts before start are dated at the end of the month before the first month.
// A sheet with no months yet (a new case) has only "Før opstart" amounts: they happened by now, so they are
// dated in the month before the current one's end, the latest they can be.
function entriesOf(p: BudgetarkProject, next: () => number, currentMonth: string) {
  const first = p.months[0]?.month ?? nextMonth(currentMonth);
  const dated = p.months.every((m) => m.month !== null) && first;
  const costs: Entry[] = [];
  const invoices: Entry[] = [];
  const add = (
    into: Entry[],
    line: BudgetarkProject["contract"],
    kind: { account: number; number: string | null; name: string | null },
  ) => {
    if (!dated) return;
    const cells: [string, string | null][] = [
      [previousMonth(first), line.beforeStart],
      ...p.months.map((m, i): [string, string | null] => [m.month ?? "", line.months[i] ?? null]),
    ];
    for (const [ym, amount] of cells) {
      if (amount === null || amount === "0") continue;
      into.push({
        entryNumber: next(),
        date: lastDay(ym),
        accountNumber: kind.account,
        costTypeNumber: kind.number,
        costTypeName: kind.name,
        text: line.label,
        amount,
      });
    }
  };
  // Lines without a number (not in-house labour) get a cost type of their own, which the demo maps to them.
  p.categories.forEach((c, i) => {
    const number = c.number ?? (c.labour ? null : uncodedCostType(i));
    add(costs, c, { account: c.labour ? 2900 : c.number ? 2000 + Number(c.number) : 2990, number, name: c.labour ? null : c.name });
  });
  for (const r of [p.contract, ...p.changes]) add(invoices, r, { account: 1010, number: null, name: null });
  return { costs, invoices };
}

export interface DemoConnectOptions {
  readonly organizationId: string;
  readonly token: string;
  readonly displayName: string;
  readonly now: () => Date;
  readonly connectedAt: string;
}

export interface DemoConnect {
  readonly fetch: FetchLike;
  online: boolean;
  // When the stand-in last answered with figures; Connect reports it per connection.
  readonly lastSuccessfulReadAt: () => string | null;
  // The accounting side of an imported sheet: its actuals become the source project's entries, as if they
  // had been booked. Replaces what the source had for that project number.
  upsert(project: BudgetarkProject): void;
  // Back to the projects it started with.
  reset(): void;
}

function respond(status: number, body: unknown): FetchResponse {
  return { status, headers: { get: () => null }, json: async () => structuredClone(body) };
}

const error = (status: number, code: string, message: string, retryAfterSeconds?: number) =>
  respond(status, { error: { code, message, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) } });

async function fingerprint(entries: readonly Entry[]) {
  const canonical = entries.map((e) => `${e.entryNumber}|${e.date}|${e.costTypeNumber ?? ""}|${e.amount}`).join("\n");
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical)));
  return {
    entryCount: entries.length,
    highestEntryNumber: entries.length ? Math.max(...entries.map((e) => e.entryNumber)) : null,
    sha256: [...hash].map((b) => b.toString(16).padStart(2, "0")).join(""),
  };
}

export function createDemoConnect(projects: readonly LoadedProject[], options: DemoConnectOptions): DemoConnect {
  let seq = 0;
  const data = new Map<string, SourceProjectData>();
  const currentMonth = options.now().toISOString().slice(0, 7);
  const put = (project: BudgetarkProject) => data.set(project.number, { project, ...entriesOf(project, () => ++seq, currentMonth) });
  for (const { project } of projects) put(project);
  const cache = new Map<string, string>();
  let lastRead: string | null = null;

  const retrieved = (key: string) => {
    const now = options.now();
    const hit = cache.get(key);
    if (hit && now.getTime() - Date.parse(hit) < CACHE_MS) return hit;
    const at = now.toISOString();
    cache.set(key, at);
    return at;
  };

  const state: DemoConnect = {
    online: true,
    lastSuccessfulReadAt: () => lastRead,
    upsert: (project) => {
      put(project);
      // The new figures are read fresh, not from the cache.
      for (const key of [...cache.keys()]) if (key === "projects" || key.includes(`:${project.number}:`)) cache.delete(key);
    },
    reset: () => {
      data.clear();
      for (const { project } of projects) put(project);
      cache.clear();
    },
    fetch: async (url, init) => {
      const u = new URL(url);
      if (init.headers.Authorization !== `Bearer ${options.token}`) return error(401, "unauthorized", "Missing or wrong service token");
      if (init.headers["Omnie-Organization"] !== options.organizationId) return error(404, "not_found", "Not found");
      const path = u.pathname.replace(/^.*?\/v1\//, "");
      const parts = path.split("/");
      if (path === "connections") {
        const item: contract.Connection = {
          id: DEMO_CONNECTION_ID,
          provider: "e-conomic",
          displayName: options.displayName,
          status: "active",
          capabilities: ["projects", "project-cost-totals", "project-invoiced", "project-entries"],
          currency: "DKK",
          connectedAt: options.connectedAt,
          lastSuccessfulReadAt: lastRead,
        };
        return respond(200, { items: [item] });
      }
      if (parts[0] !== "connections" || parts[1] !== DEMO_CONNECTION_ID) return error(404, "not_found", "Not found");
      if (!state.online) return error(503, "source_unavailable", "e-conomic can't be reached", 30);

      if (parts.length === 3 && parts[2] === "projects") {
        lastRead = options.now().toISOString();
        const items = [...data.values()].map((d) => ({
          sourceProjectId: d.project.number,
          number: d.project.number,
          name: d.project.name,
          closed: false,
        }));
        return respond(200, { items, retrievedAt: retrieved("projects") });
      }
      const d = parts[2] === "projects" ? data.get(parts[3] ?? "") : undefined;
      if (!d || parts.length !== 5) return error(404, "not_found", "Not found");
      // A sheet whose months can't be dated can't answer for a period: an error, never zero figures.
      if (d.project.months.some((m) => m.month === null)) {
        return error(503, "source_unavailable", "The source project's months can't be dated");
      }
      const from = u.searchParams.get("from") ?? "";
      const to = u.searchParams.get("to") ?? "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return error(400, "bad_request", "Bad period");
      const within = (e: Entry) => e.date >= from && e.date <= to;
      const base = {
        connectionId: DEMO_CONNECTION_ID,
        sourceProjectId: d.project.number,
        period: { from, to },
        currency: "DKK" as const,
        vat: "excl" as const,
      };
      const key = `${parts[4]}:${d.project.number}:${from}:${to}`;
      lastRead = options.now().toISOString();

      if (parts[4] === "cost-totals") {
        const costs = d.costs.filter(within);
        const byType = new Map<string, { number: string | null; name: string | null; amounts: string[] }>();
        for (const e of costs) {
          const k = e.costTypeNumber ?? "";
          const line = byType.get(k) ?? { number: e.costTypeNumber, name: e.costTypeName, amounts: [] };
          line.amounts.push(e.amount);
          byType.set(k, line);
        }
        const body: ProjectCostTotals = {
          ...base,
          lines: [...byType.values()].map((l) => ({ costTypeNumber: l.number, costTypeName: l.name, amount: sumAmounts(l.amounts) })),
          total: sumAmounts(costs.map((e) => e.amount)),
          fingerprint: await fingerprint(costs),
          retrievedAt: retrieved(key),
        };
        return respond(200, body);
      }
      if (parts[4] === "invoiced") {
        const invoices = d.invoices.filter(within);
        const body: ProjectInvoiced = {
          ...base,
          netInvoiced: sumAmounts(invoices.map((e) => e.amount)),
          invoiceCount: invoices.length,
          retrievedAt: retrieved(key),
        };
        return respond(200, body);
      }
      if (parts[4] === "entries") {
        const cursor = Number(u.searchParams.get("cursor") ?? "0");
        const all = d.costs.filter(within);
        const page = all.slice(cursor, cursor + 1000);
        return respond(200, {
          ...base,
          items: page.map(({ costTypeName: _, ...e }) => e),
          nextCursor: cursor + 1000 < all.length ? String(cursor + 1000) : null,
          retrievedAt: retrieved(key),
        });
      }
      return error(404, "not_found", "Not found");
    },
  };
  return state;
}
