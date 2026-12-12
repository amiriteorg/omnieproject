// e-conomic in the web build (ADR-0009 W5b, docs/plans/w5b-web-economic.md), in the worker: read through the portal's
// pass-through (`/connect/v1/…`, same origin, with the session's cookie), checked and turned into the list by the
// desktop's own code in the WebAssembly module (crates/omnie-wasm live.rs), and the pairings kept in OPFS. Nothing of
// e-conomic's is written anywhere: the figures live in what this answers, in the worker's and the page's memory. The
// pairings hold project numbers and Connect's IDs, never a figure.

import type { Plan } from "../ipc.ts";

/** The module's e-conomic calls (crates/omnie-wasm): each takes and answers JSON. */
export interface EconomicGlue {
  connections_to_read(answerJson: string): string;
  live(inputJson: string): string;
  apply_by_number(inputJson: string): string;
  pairings_change(inputJson: string): string;
}

/** The organization's pairings file, under its Web Lock: read, write whole, and tell the other tabs. */
export interface PairingsStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  /** Runs `work` holding the file's exclusive lock, in any tab. */
  locked<T>(work: () => Promise<T>): Promise<T>;
  changed(): void;
}

export interface EconomicDeps {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** Calls into the module, as the worker's reader does: a trap rejects with "unexpected" and drops the instance. */
  readonly call: (use: (glue: EconomicGlue) => string) => Promise<string>;
  readonly now: () => number;
}

/** What every request to the portal says: its own origin only, the session's cookie, nothing cached, no redirect. */
const REQUEST: RequestInit = { method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface PortalSession {
  readonly orgId: string;
  readonly orgName: string;
}

/** The portal's session, where the page is served by the portal and someone is signed in; null otherwise (the plain web
 * build, as `vite preview` serves it, or a session that has ended). Never the hostname, never the browser. */
export async function portalSession(deps: EconomicDeps): Promise<PortalSession | null> {
  try {
    const response = await deps.fetch("/api/session", REQUEST);
    if (response.status !== 200 || !(response.headers.get("content-type") ?? "").includes("application/json")) return null;
    const body = (await response.json()) as { organization?: { id?: unknown; name?: unknown } };
    const id = body.organization?.id;
    const name = body.organization?.name;
    return typeof id === "string" && UUID.test(id) && typeof name === "string" ? { orgId: id, orgName: name } : null;
  } catch {
    return null;
  }
}

/** The pairings file's name for an organization: its own, so a person in two organizations never mixes them. */
export function pairingsFile(orgId: string): string {
  if (!UUID.test(orgId)) throw "invalid-request";
  return `pairings.${orgId}.json`;
}

interface Answered {
  readonly status: number;
  readonly body: string;
}

/** A pass-through answer as the module takes it: the status and the body's text. A request that fails on the way is
 * answered as 502, which the module reads as e-conomic unavailable. */
async function answered(deps: EconomicDeps, path: string): Promise<Answered> {
  try {
    const response = await deps.fetch(`/connect/v1/${path}`, REQUEST);
    return { status: response.status, body: await response.text() };
  } catch {
    return { status: 502, body: "" };
  }
}

/** The fields of the page's `Portfolio` that e-conomic and the pairings decide, as the module answers them. */
export interface LiveFields {
  readonly liveProblem: "pairings-unreadable" | "not-connected" | "signed-out" | null;
  readonly readProblem: "unauthorized" | "unavailable" | "rate-limited" | null;
  readonly organizationName: string | null;
  readonly connections: readonly unknown[];
  readonly retrievedAt: string | null;
  readonly projects: readonly unknown[];
  readonly stale: readonly unknown[];
  readonly unpaired: readonly unknown[];
  readonly pairedByNumber: number;
  readonly totals: unknown;
}

const parse = (text: string): Record<string, unknown> => {
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw "unexpected";
  return value as Record<string, unknown>;
};

/**
 * Reads e-conomic for the list, as the desktop's `portfolio` command does when the list is opened (ADR-0002: when the
 * person does something, never on a timer). `null` where it couldn't be read at all and the page should show the
 * Budgetarks on their own, with the reason in `liveProblem`.
 */
export async function readLive(
  deps: EconomicDeps,
  store: PairingsStore,
  plans: readonly Plan[],
  loaded: readonly string[] | null,
): Promise<LiveFields | { readonly liveProblem: "not-connected" | "signed-out" }> {
  const connections = await answered(deps, "connections");
  // The worker's to say: the session has ended, or the organization has no token yet. Nothing else is read.
  if (connections.status === 401) return { liveProblem: "signed-out" };
  if (connections.status === 409) return { liveProblem: "not-connected" };
  const toRead = parse(await deps.call((g) => g.connections_to_read(JSON.stringify(connections))));
  const projects: Record<string, Answered> = {};
  if (Array.isArray(toRead.ok)) {
    for (const id of toRead.ok) {
      if (typeof id !== "string") continue;
      const answer = await answered(deps, `connections/${encodeURIComponent(id)}/projects`);
      // A session that ends half way through is the same as one that ended before.
      if (answer.status === 401) return { liveProblem: "signed-out" };
      projects[id] = answer;
    }
  }
  const pairings = await store.read();
  const input = { plans, loaded, connections, projects, pairings, nowMs: deps.now() };
  const live = parse(await deps.call((g) => g.live(JSON.stringify(input))));
  if ("error" in live) throw "unexpected";
  const made = Array.isArray(live.madeByNumber) ? live.madeByNumber : [];
  if (made.length > 0) {
    // Written on the file as it is now, each pairing checked again: one a person saved meanwhile wins. Pairing by number
    // never fails the list (as on the desktop): what isn't written is made again on the next read.
    await store
      .locked(async () => {
        const now = await store.read();
        const applied = parse(await deps.call((g) => g.apply_by_number(JSON.stringify({ pairings: now, made }))));
        const text = (applied.ok as { pairings?: unknown } | undefined)?.pairings;
        if (typeof text === "string") {
          await store.write(text);
          store.changed();
        }
      })
      .catch(() => undefined);
  }
  const { madeByNumber: _, ...fields } = live;
  return fields as unknown as LiveFields;
}

/** The desktop's `pair` answer. */
export type PairOutcome = { readonly outcome: "paired" } | { readonly outcome: "taken"; readonly holder: string | null };

/** Pairs, moves or unpairs a project by hand (the desktop's `pair` and `unpair`), on the pairings file as it is now, under
 * its lock. Rejects with the module's code (`invalid-request`, `pairings-unreadable`), or `pairings-not-saved` where the
 * file couldn't be written. */
export async function changePairing(
  deps: EconomicDeps,
  store: PairingsStore,
  change: {
    readonly number: string;
    readonly link: { readonly connectionId: string; readonly sourceProjectId: string } | null;
    readonly replaces: string | null;
    readonly forget: boolean;
  },
): Promise<PairOutcome | null> {
  return store.locked(async () => {
    const pairings = await store.read();
    const answer = parse(await deps.call((g) => g.pairings_change(JSON.stringify({ pairings, ...change }))));
    if (typeof answer.error === "string") throw answer.error;
    const ok = answer.ok as { outcome?: unknown; holder?: unknown; pairings?: unknown } | undefined;
    if (!ok) throw "unexpected";
    if (typeof ok.pairings === "string") {
      try {
        await store.write(ok.pairings);
      } catch {
        throw "pairings-not-saved";
      }
      store.changed();
    }
    if (ok.outcome === "taken") return { outcome: "taken", holder: typeof ok.holder === "string" ? ok.holder : null };
    return change.link ? { outcome: "paired" } : null;
  });
}
