import type { z } from "zod";
import {
  ConnectionList,
  EntriesQuery,
  ErrorBody,
  type ErrorCode,
  PeriodQuery,
  ProjectCostTotals,
  ProjectEntries,
  ProjectInvoiced,
  SourceProjectList,
} from "./contract.ts";

// A typed client for the Omnie Connect API (contract.ts, vendored from omnieconnect). Every response is
// checked against the contract, and a figure response against the request it answers, before Project
// uses it. Anything that doesn't fit is an error, never a guess. The client never throws for a failed
// call: it returns the error, so callers can't forget that a source can be unavailable (ADR-0002).

// Timers and AbortController exist on Bun, Node, Workers and browsers alike; declared here because the
// package compiles without runtime types (ADR-0004).
declare function setTimeout(callback: () => void, ms: number): unknown;
declare function clearTimeout(handle: unknown): void;
declare const AbortController: new () => { readonly signal: unknown; abort(): void };

// The slice of fetch the client uses. The runtime's fetch fits through a one-line adapter; tests pass a
// fake. Redirects are refused: Connect never redirects, and following one would send the organization
// header to another origin and accept its answer as Connect's.
export interface FetchResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}
export interface FetchInit {
  readonly method: "GET";
  readonly headers: Record<string, string>;
  readonly redirect: "error";
  readonly signal: unknown;
}
export type FetchLike = (url: string, init: FetchInit) => Promise<FetchResponse>;

export interface ConnectError {
  readonly code: z.infer<typeof ErrorCode> | "invalid_response" | "network" | "timeout" | "invalid_request";
  readonly status: number | null;
  readonly retryAfterSeconds?: number;
}

export type ConnectResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ConnectError };

export interface ConnectClientOptions {
  // https://…, or http://127.0.0.1 or http://localhost for local development and tests.
  readonly baseUrl: string;
  readonly token: string;
  readonly organizationId: string;
  readonly fetch: FetchLike;
  // How long a call may take, including reading the body. Default 10 s.
  readonly timeoutMs?: number;
  readonly now?: () => Date;
}

type Period = z.infer<typeof PeriodQuery>;

const BASE_URL = /^(https:\/\/[a-z0-9.-]+(:\d{1,5})?|http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?)(\/[A-Za-z0-9._~/-]*)?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;
// A retrieval time later than this ahead of the local clock would make old figures look fresh.
const CLOCK_SKEW_MS = 5 * 60 * 1000;

const failure = (code: ConnectError["code"], status: number | null, retryAfterSeconds?: number): { ok: false; error: ConnectError } => ({
  ok: false,
  error: retryAfterSeconds === undefined ? { code, status } : { code, status, retryAfterSeconds },
});

// A figure response must answer the question asked: same connection, project and period.
function answers(
  value: { connectionId: string; sourceProjectId: string; period: Period },
  connectionId: string,
  sourceProjectId: string,
  period: Period,
) {
  return (
    value.connectionId === connectionId &&
    value.sourceProjectId === sourceProjectId &&
    value.period.from === period.from &&
    value.period.to === period.to
  );
}

function validPeriod<Q extends Period>(schema: z.ZodType<Q>, query: Q): Q | null {
  const parsed = schema.safeParse(query);
  if (!parsed.success || parsed.data.from > parsed.data.to) return null;
  return parsed.data;
}

export class ConnectClient {
  readonly #base: string;
  readonly #headers: Record<string, string>;
  readonly #fetch: FetchLike;
  readonly #timeoutMs: number;
  readonly #now: () => Date;

  constructor(options: ConnectClientOptions) {
    const base = options.baseUrl.replace(/\/+$/, "");
    if (!BASE_URL.test(base)) throw new Error("Connect base URL must be https, or http on localhost");
    if (!UUID.test(options.organizationId)) throw new Error("organizationId must be a UUID");
    if (!options.token) throw new Error("a Connect service token is required");
    this.#base = base;
    this.#headers = { Authorization: `Bearer ${options.token}`, "Omnie-Organization": options.organizationId, Accept: "application/json" };
    this.#fetch = options.fetch;
    this.#timeoutMs = options.timeoutMs ?? 10_000;
    this.#now = options.now ?? (() => new Date());
  }

  listConnections() {
    return this.#get(["connections"], {}, ConnectionList);
  }

  listSourceProjects(connectionId: string) {
    return this.#get(["connections", connectionId, "projects"], {}, SourceProjectList);
  }

  async projectCostTotals(connectionId: string, sourceProjectId: string, period: Period) {
    const query = validPeriod(PeriodQuery, period);
    if (!query) return failure("invalid_request", null);
    const result = await this.#get(["connections", connectionId, "projects", sourceProjectId, "cost-totals"], query, ProjectCostTotals);
    return result.ok && !answers(result.value, connectionId, sourceProjectId, query) ? failure("invalid_response", 200) : result;
  }

  async projectInvoiced(connectionId: string, sourceProjectId: string, period: Period) {
    const query = validPeriod(PeriodQuery, period);
    if (!query) return failure("invalid_request", null);
    const result = await this.#get(["connections", connectionId, "projects", sourceProjectId, "invoiced"], query, ProjectInvoiced);
    return result.ok && !answers(result.value, connectionId, sourceProjectId, query) ? failure("invalid_response", 200) : result;
  }

  async projectEntries(connectionId: string, sourceProjectId: string, query: z.infer<typeof EntriesQuery>) {
    const valid = validPeriod(EntriesQuery, query);
    if (!valid) return failure("invalid_request", null);
    const result = await this.#get(["connections", connectionId, "projects", sourceProjectId, "entries"], valid, ProjectEntries);
    return result.ok && !answers(result.value, connectionId, sourceProjectId, valid) ? failure("invalid_response", 200) : result;
  }

  async #get<S extends z.ZodType>(
    segments: readonly string[],
    query: Record<string, string | undefined>,
    schema: S,
  ): Promise<ConnectResult<z.infer<S>>> {
    // Identifiers go into the path only if they match the contract's shape: nothing can add a segment.
    if (!segments.every((s) => SEGMENT.test(s))) return failure("invalid_request", null);
    const params = Object.entries(query)
      .filter((e): e is [string, string] => e[1] !== undefined)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join("&");
    const url = `${this.#base}/v1/${segments.join("/")}${params ? `?${params}` : ""}`;

    const controller = new AbortController();
    let timer: unknown;
    const timedOut = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve("timeout");
      }, this.#timeoutMs);
    });
    const call = (async (): Promise<{ status: number; body: unknown } | "network" | "unreadable"> => {
      let res: FetchResponse;
      try {
        res = await this.#fetch(url, { method: "GET", headers: this.#headers, redirect: "error", signal: controller.signal });
      } catch {
        return "network";
      }
      try {
        return { status: res.status, body: await res.json() };
      } catch {
        return res.status === 200 ? "unreadable" : { status: res.status, body: undefined };
      }
    })();
    const outcome = await Promise.race([call, timedOut]);
    clearTimeout(timer);

    if (outcome === "timeout") return failure("timeout", null);
    if (outcome === "network") return failure("network", null);
    if (outcome === "unreadable") return failure("invalid_response", 200);
    if (outcome.status === 200) {
      const parsed = schema.safeParse(outcome.body);
      if (!parsed.success) return failure("invalid_response", 200);
      const retrievedAt = (parsed.data as { retrievedAt?: string }).retrievedAt;
      if (retrievedAt !== undefined && Date.parse(retrievedAt) > this.#now().getTime() + CLOCK_SKEW_MS) {
        return failure("invalid_response", 200);
      }
      return { ok: true, value: parsed.data };
    }
    const error = ErrorBody.safeParse(outcome.body);
    if (!error.success) return failure("invalid_response", outcome.status);
    return failure(error.data.error.code, outcome.status, error.data.error.retryAfterSeconds);
  }
}
