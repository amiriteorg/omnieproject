import type { ProjectRef } from "@omnie/domain";
import { amountString } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import { ConnectAccountingSource } from "./accounting-source.ts";
import { ConnectClient, type FetchLike, type FetchResponse } from "./client.ts";

const ORG = "11111111-2222-4333-8444-555555555555";
const RETRIEVED = "2026-11-26T09:00:00.000Z";
const PERIOD = { from: "2026-01-01", to: "2026-11-26" };
const base = { connectionId: "c_1", sourceProjectId: "1001", period: PERIOD, currency: "DKK", vat: "excl", retrievedAt: RETRIEVED };
const COST_TOTALS = {
  ...base,
  lines: [{ costTypeNumber: "1", costTypeName: "Beton", amount: "2100000" }],
  total: "2100000",
  fingerprint: { entryCount: 3, highestEntryNumber: 42, sha256: "b".repeat(64) },
};
const INVOICED = { ...base, netInvoiced: "2000000", invoiceCount: 2, retrievedAt: "2026-11-26T08:59:00.000Z" };

interface Call {
  url: string;
  headers: Record<string, string>;
  redirect: string;
}

function fakeFetch(respond: (url: string) => { status: number; body: unknown; headers?: Record<string, string> } | Error) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers, redirect: init.redirect });
    const r = respond(url);
    if (r instanceof Error) throw r;
    const response: FetchResponse = {
      status: r.status,
      headers: { get: (name) => r.headers?.[name.toLowerCase()] ?? null },
      json: async () => (typeof r.body === "string" && r.body === "<html>" ? JSON.parse(r.body) : r.body),
    };
    return response;
  };
  return { fetch, calls };
}

const NOW = new Date("2026-11-26T10:00:00.000Z");
const client = (fetch: FetchLike, timeoutMs = 2000) =>
  new ConnectClient({
    baseUrl: "https://connect.example.test/",
    token: "svc-token",
    organizationId: ORG,
    fetch,
    timeoutMs,
    now: () => NOW,
  });

describe("ConnectClient", () => {
  it("sends the service token and organization, and builds the path from the contract", async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: COST_TOTALS }));
    const result = await client(fetch).projectCostTotals("c_1", "1001", PERIOD);
    expect(result.ok).toBe(true);
    expect(calls[0]?.url).toBe("https://connect.example.test/v1/connections/c_1/projects/1001/cost-totals?from=2026-01-01&to=2026-11-26");
    expect(calls[0]?.headers).toEqual({ Authorization: "Bearer svc-token", "Omnie-Organization": ORG, Accept: "application/json" });
    expect(calls[0]?.redirect).toBe("error");
  });

  it("refuses an answer to another question: other connection, project or period", async () => {
    for (const other of [{ connectionId: "c_9" }, { sourceProjectId: "9999" }, { period: { from: "2020-01-01", to: "2020-01-31" } }]) {
      const { fetch } = fakeFetch(() => ({ status: 200, body: { ...COST_TOTALS, ...other } }));
      expect(await client(fetch).projectCostTotals("c_1", "1001", PERIOD), JSON.stringify(other)).toEqual({
        ok: false,
        error: { code: "invalid_response", status: 200 },
      });
    }
  });

  it("gives up after the timeout, whether the call or its body hangs", async () => {
    const hanging: FetchLike = () => new Promise(() => {});
    expect(await client(hanging, 50).listConnections()).toEqual({ ok: false, error: { code: "timeout", status: null } });
    const slowBody: FetchLike = async () => ({ status: 200, headers: { get: () => null }, json: () => new Promise(() => {}) });
    expect(await client(slowBody, 50).listConnections()).toEqual({ ok: false, error: { code: "timeout", status: null } });
  });

  it("refuses figures retrieved in the future, which would look fresher than they are", async () => {
    const { fetch } = fakeFetch(() => ({ status: 200, body: { ...COST_TOTALS, retrievedAt: "2099-01-01T00:00:00.000Z" } }));
    expect((await client(fetch).projectCostTotals("c_1", "1001", PERIOD)).ok).toBe(false);
  });

  it("sends only the validated query, and refuses a period that ends before it starts", async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: COST_TOTALS }));
    const c = client(fetch);
    await c.projectCostTotals("c_1", "1001", { ...PERIOD, extra: "1" } as typeof PERIOD);
    expect(calls[0]?.url).not.toContain("extra");
    expect(await c.projectCostTotals("c_1", "1001", { from: "2026-12-01", to: "2026-01-01" })).toEqual({
      ok: false,
      error: { code: "invalid_request", status: null },
    });
  });

  it("accepts providers and capabilities it doesn't know yet (the contract's open values)", async () => {
    const connection = {
      id: "c_2",
      provider: "dinero",
      displayName: "Other ApS",
      status: "active",
      capabilities: ["project-budget"],
      currency: "DKK",
      connectedAt: RETRIEVED,
      lastSuccessfulReadAt: null,
    };
    const { fetch } = fakeFetch(() => ({ status: 200, body: { items: [connection] } }));
    expect((await client(fetch).listConnections()).ok).toBe(true);
  });

  it("never sends identifiers that could change the path, or an invalid period", async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: COST_TOTALS }));
    const c = client(fetch);
    for (const bad of ["../admin", "a/b", "x?y=1", "", "a".repeat(65)]) {
      expect(await c.projectCostTotals(bad, "1001", PERIOD)).toEqual({ ok: false, error: { code: "invalid_request", status: null } });
    }
    expect((await c.projectCostTotals("c_1", "1001", { from: "2026-13-01", to: "x" })).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("refuses responses that don't match the contract, such as money sent as a number", async () => {
    const { fetch } = fakeFetch(() => ({ status: 200, body: { ...COST_TOTALS, total: 2100000 } }));
    expect(await client(fetch).projectCostTotals("c_1", "1001", PERIOD)).toEqual({
      ok: false,
      error: { code: "invalid_response", status: 200 },
    });
  });

  it("passes on Connect's error code and retry time", async () => {
    const { fetch } = fakeFetch(() => ({
      status: 429,
      body: { error: { code: "rate_limited", message: "slow down", retryAfterSeconds: 30 } },
    }));
    expect(await client(fetch).listConnections()).toEqual({
      ok: false,
      error: { code: "rate_limited", status: 429, retryAfterSeconds: 30 },
    });
  });

  it("reports network failures and unreadable bodies instead of throwing", async () => {
    expect(await client(fakeFetch(() => new Error("ECONNREFUSED")).fetch).listConnections()).toEqual({
      ok: false,
      error: { code: "network", status: null },
    });
    expect(await client(fakeFetch(() => ({ status: 502, body: "<html>" })).fetch).listConnections()).toEqual({
      ok: false,
      error: { code: "invalid_response", status: 502 },
    });
  });

  it("refuses a plain-http base URL except on localhost, and a non-UUID organization", () => {
    const { fetch } = fakeFetch(() => ({ status: 200, body: {} }));
    expect(() => new ConnectClient({ baseUrl: "http://connect.example.test", token: "t", organizationId: ORG, fetch })).toThrow();
    expect(() => new ConnectClient({ baseUrl: "http://127.0.0.1:8787", token: "t", organizationId: ORG, fetch })).not.toThrow();
    expect(() => new ConnectClient({ baseUrl: "https://c.example.test", token: "t", organizationId: "org-1", fetch })).toThrow();
  });
});

describe("ConnectAccountingSource", () => {
  const project: ProjectRef = { id: "p1", number: "1001", name: "Altaner", currency: "DKK" };
  const source = (fetch: FetchLike, linked = true) =>
    new ConnectAccountingSource({
      client: client(fetch),
      link: async () => (linked ? { connectionId: "c_1", sourceProjectId: "1001" } : null),
      period: () => PERIOD,
    });

  it("turns cost totals and invoicing into source figures with the older retrieval time", async () => {
    const { fetch } = fakeFetch((url) => ({ status: 200, body: url.includes("cost-totals") ? COST_TOTALS : INVOICED }));
    const figures = await source(fetch).forProject(project);
    expect(figures.booked.known && amountString(figures.booked.value)).toBe("2100000");
    expect(figures.netInvoiced.known && amountString(figures.netInvoiced.value)).toBe("2000000");
    expect(figures.retrievedAt).toBe("2026-11-26T08:59:00.000Z");
  });

  it("marks only the figure Connect couldn't deliver as unavailable", async () => {
    const { fetch } = fakeFetch((url) =>
      url.includes("cost-totals")
        ? { status: 200, body: COST_TOTALS }
        : { status: 503, body: { error: { code: "source_unavailable", message: "down" } } },
    );
    const figures = await source(fetch).forProject(project);
    expect(figures.booked.known).toBe(true);
    expect(figures.netInvoiced).toEqual({ known: false, reason: "source-unavailable" });
    expect(figures.retrievedAt).toBe(RETRIEVED);
  });

  it("marks figures in another currency than the project's as a source mismatch", async () => {
    const { fetch } = fakeFetch((url) => ({
      status: 200,
      body: { ...(url.includes("cost-totals") ? COST_TOTALS : INVOICED), currency: "EUR" },
    }));
    const figures = await source(fetch).forProject(project);
    expect(figures.booked).toEqual({ known: false, reason: "source-mismatch" });
    expect(figures.netInvoiced).toEqual({ known: false, reason: "source-mismatch" });
    expect(figures.retrievedAt).toBeNull();
  });

  it("compares retrieval times as times, not as text", async () => {
    const { fetch } = fakeFetch((url) =>
      url.includes("cost-totals")
        ? { status: 200, body: { ...COST_TOTALS, retrievedAt: "2026-11-26T09:00:00Z" } }
        : { status: 200, body: { ...INVOICED, retrievedAt: "2026-11-26T09:00:00.900Z" } },
    );
    expect((await source(fetch).forProject(project)).retrievedAt).toBe("2026-11-26T09:00:00Z");
  });

  it("says 'not entered yet' for a project not linked to a source project, without calling Connect", async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: COST_TOTALS }));
    expect(await source(fetch, false).forProject(project)).toEqual({
      booked: { known: false, reason: "not-provided" },
      netInvoiced: { known: false, reason: "not-provided" },
      retrievedAt: null,
    });
    expect(calls).toHaveLength(0);
  });
});
