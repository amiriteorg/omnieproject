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
  economic_project(inputJson: string): string;
}

/** The organization's pairings file, under its Web Lock: read, write whole, and tell the other tabs. */
export interface PairingsStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  /** The file's bytes as they are, unchecked (to keep a copy of one that can't be read); null where there is none. */
  readRaw?(): Promise<Uint8Array | null>;
  /** Keeps those bytes beside the file, as `pairings.<org>.unreadable-<time>.json`, a name of its own each time. */
  writeAside?(bytes: Uint8Array): Promise<void>;
  /** Runs `work` holding the file's exclusive lock, in any tab. */
  locked<T>(work: () => Promise<T>): Promise<T>;
  changed(): void;
}

export interface EconomicDeps {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** Calls into the module, as the worker's reader does: a trap rejects with "unexpected" and drops the instance. */
  readonly call: (use: (glue: EconomicGlue) => string) => Promise<string>;
  readonly now: () => number;
  /** Waits, in milliseconds: setTimeout where it isn't given. */
  readonly wait?: (ms: number) => Promise<void>;
}

/** What every request to the portal says: its own origin only, the session's cookie, nothing cached, no redirect. */
const REQUEST: RequestInit = { method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface PortalSession {
  readonly orgId: string;
  readonly orgName: string;
  /** The signed-in person's ID: with the organization, where the person's files are kept (W3b). */
  readonly userId: string;
  /** Their role in the organization, as the portal says it; null where it says none. A fitter reaches no e-conomic. */
  readonly role: string | null;
}

/** Whether the portal serves the page, and for whom (W3b): a signed-in person's organization; `signed-out` (the portal
 * answered 401: the session has ended); `none`, the plain web build, and only on positive evidence: an ordinary page (HTML,
 * below 500, not 429, or a redirect) where the portal would have answered its API in JSON, as `vite preview` answers with
 * the app's page; `unavailable` for anything else, which can't tell: no answer, any 5xx or 429 (a Cloudflare error page
 * included), a JSON answer that isn't a session. A signed-in person's files are never opened in the plain build's place
 * because the portal didn't answer once. Never the hostname, never the browser. */
export type PortalState =
  | ({ readonly kind: "session" } & PortalSession)
  | { readonly kind: "signed-out" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "none" };

/** How /api/session is asked: as every request, but a redirect is seen rather than refused (a static host may send one). */
const ASK_SESSION: RequestInit = { ...REQUEST, redirect: "manual" };

export async function portalState(deps: EconomicDeps): Promise<PortalState> {
  let response: Response;
  try {
    response = await deps.fetch("/api/session", ASK_SESSION);
  } catch {
    return { kind: "unavailable" };
  }
  // A redirect: the portal never sends one for its API; a static host may.
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) return { kind: "none" };
  const json = (response.headers.get("content-type") ?? "").includes("application/json");
  if (!json) {
    const busy = response.status >= 500 || response.status === 429;
    const page = (response.headers.get("content-type") ?? "").includes("text/html");
    return !busy && page ? { kind: "none" } : { kind: "unavailable" };
  }
  if (response.status === 401) return { kind: "signed-out" };
  if (response.status !== 200) return { kind: "unavailable" };
  try {
    const body = (await response.json()) as {
      organization?: { id?: unknown; name?: unknown };
      user?: { id?: unknown };
      role?: unknown;
    };
    const id = body.organization?.id;
    const name = body.organization?.name;
    const user = body.user?.id;
    return typeof id === "string" && UUID.test(id) && typeof name === "string" && typeof user === "string"
      ? { kind: "session", orgId: id, orgName: name, userId: user, role: typeof body.role === "string" ? body.role : null }
      : { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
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

/** A pass-through answer as the module takes it, the status and the body's text, and the organization the portal says it
 * answered for (its Omnie-Organization header; null where there was no answer). A request that fails on the way is 502,
 * which the module reads as e-conomic unavailable. */
async function answered(deps: EconomicDeps, path: string): Promise<Got> {
  try {
    const response = await deps.fetch(`/connect/v1/${path}`, REQUEST);
    return {
      answer: { status: response.status, body: await response.text() },
      org: response.headers.get("omnie-organization"),
      after: response.status === 429 ? Number(response.headers.get("retry-after") ?? Number.NaN) : null,
    };
  } catch {
    return { answer: { status: 502, body: "" }, org: null, after: null };
  }
}

interface Got {
  readonly answer: Answered;
  readonly org: string | null;
  /** In how many seconds it may be asked for again, where it was refused for being asked too often. */
  readonly after: number | null;
}

/** Asked too often, it is asked for again when it may be, this many times; told to wait longer than this, in seconds, it is given up. */
const TRIES = 3;
const LONGEST_WAIT = 65;
/** Until when nothing more is asked for: one read told to wait holds the others back with it, so they don't use up what is let through. */
const held = new WeakMap<EconomicDeps, number>();

/** As `answered`, but one refused for being asked too often (the portal's limit, or e-conomic's own) waits for as long as it is told, and is
 * asked for again. A figure left out because several opened Omnie at once would be the Budgetark's own in its place, and another than a
 * colleague sees; in a monthly close it would be missing for good. */
async function answeredInTime(deps: EconomicDeps, path: string): Promise<Got> {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  for (let tried = 1; ; tried++) {
    for (let left = (held.get(deps) ?? 0) - deps.now(); left > 0; left = (held.get(deps) ?? 0) - deps.now()) await wait(left);
    const got = await answered(deps, path);
    if (got.answer.status !== 429 || tried === TRIES) return got;
    const seconds = got.after !== null && got.after > 0 ? got.after : 5 * tried;
    if (seconds > LONGEST_WAIT) return got;
    held.set(deps, Math.max(held.get(deps) ?? 0, deps.now() + seconds * 1000));
  }
}

/** The fields of the page's `Portfolio` that e-conomic and the pairings decide, as the module answers them. */
export interface LiveFields {
  readonly liveProblem: "pairings-unreadable" | null;
  readonly readProblem: "unauthorized" | "unavailable" | "rate-limited" | null;
  readonly organizationName: string | null;
  readonly connections: readonly unknown[];
  readonly retrievedAt: string | null;
  readonly projects: readonly unknown[];
  readonly stale: readonly unknown[];
  readonly unpaired: readonly unknown[];
  readonly pairedByNumber: number;
  readonly totals: unknown;
  /** e-conomic didn't answer, and these are the figures it gave at `retrievedAt`. */
  readonly held?: true;
}

/** The portal's own 409, `{"error": "not_connected"}`: the organization has no Connect token. Connect's own 409 (its
 * `needs_reconnect`) is an error body the module reads, never this. */
function notConnected(answer: Answered): boolean {
  if (answer.status !== 409) return false;
  try {
    return (JSON.parse(answer.body) as { error?: unknown }).error === "not_connected";
  } catch {
    return false;
  }
}

const parse = (text: string): Record<string, unknown> => {
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw "unexpected";
  return value as Record<string, unknown>;
};

/** Why e-conomic isn't in the list, where the Budgetarks are shown on their own: the session ended; the organization has no
 * token yet; the person switched organization while it was being read (the page reads again); the pairings file couldn't
 * be read from the browser's storage. Or e-conomic couldn't be read (`readProblem`), as when the module failed. */
export type LiveMissing =
  | {
      readonly liveProblem: "signed-out" | "not-connected" | "organization-changed" | "unreadable" | "pairings-unreadable";
      readonly readProblem?: undefined;
    }
  | { readonly liveProblem?: undefined; readonly readProblem: "unavailable" };

/**
 * Reads e-conomic for the list of `orgId`, the session's organization, as the desktop's `portfolio` command does when the
 * list is opened (ADR-0002: when the person does something, never on a timer). Every answer must be for `orgId`, as the
 * portal says it answered (Omnie-Organization): one for another organization, as when the person switches organization
 * in another tab meanwhile, is never used. Where e-conomic is away for a while the list is made of what it last said, and `held` says so:
 * without it every project only in e-conomic was gone and the rest fell back on their Budgetarks, unsaid (a full case,
 * 2027-01-02). Never rejects: what can't be read is said in `LiveMissing`, and the page shows the Budgetarks on their own, as
 * the desktop does.
 */
export async function readLive(
  deps: EconomicDeps,
  store: PairingsStore,
  orgId: string,
  plans: readonly Plan[],
  loaded: readonly string[] | null,
): Promise<LiveFields | LiveMissing> {
  const was = last.get(deps);
  const known = was?.org === orgId ? was.answers : new Map<string, Answered>();
  last.set(deps, { org: orgId, answers: known });
  let stands = false;
  const read = async (path: string) => {
    const got = await answered(deps, path);
    // A 401 or a network failure has no organization to compare; everything else must be for this one.
    if (got.org !== null && got.org !== orgId) throw ORGANIZATION_CHANGED;
    // The session has ended, or the organization has no token any more: nothing is kept for whoever comes next.
    if (got.answer.status === 401 || notConnected(got.answer)) known.clear();
    if (got.answer.status === 200) known.set(path, got.answer);
    else if (!awayForNow(got.answer)) known.delete(path);
    const before = known.get(path);
    if (got.answer.status === 200 || !before) return got.answer;
    if (path !== "connections") stands = true;
    return before;
  };
  try {
    const connections = await read("connections");
    // The worker's to say: the session has ended, or the organization has no token yet. Nothing else is read.
    if (connections.status === 401) return { liveProblem: "signed-out" };
    if (notConnected(connections)) return { liveProblem: "not-connected" };
    const toRead = parse(await deps.call((g) => g.connections_to_read(JSON.stringify(connections))));
    const projects: Record<string, Answered> = {};
    if (Array.isArray(toRead.ok)) {
      for (const id of toRead.ok) {
        if (typeof id !== "string") continue;
        const answer = await read(`connections/${encodeURIComponent(id)}/projects`);
        // A session that ends half way through is the same as one that ended before.
        if (answer.status === 401) return { liveProblem: "signed-out" };
        projects[id] = answer;
      }
    }
    let pairings: string | null;
    try {
      pairings = await store.read();
    } catch (error) {
      // Not a pairing file (too large, not UTF-8, not JSON): the desktop's pairings-unreadable, every Budgetark on its own
      // and the file left as it is. A file the browser's storage can't give at all: unreadable.
      return { liveProblem: typeof error === "string" ? "pairings-unreadable" : "unreadable" };
    }
    const input = { plans, loaded, connections, projects, pairings, nowMs: deps.now() };
    const live = parse(await deps.call((g) => g.live(JSON.stringify(input))));
    if ("error" in live) return { readProblem: "unavailable" };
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
    return { ...fields, ...(stands ? { held: true } : {}) } as unknown as LiveFields;
  } catch (error) {
    if (error === ORGANIZATION_CHANGED) return { liveProblem: "organization-changed" };
    // The module failed (a trap answers "unexpected"), or answered what isn't JSON: e-conomic can't be shown this time.
    return { readProblem: "unavailable" };
  }
}

const ORGANIZATION_CHANGED = Symbol("organization-changed");

/** What the list was last made of, by what was asked, for one organization: in memory only, as every figure of e-conomic's (ADR-0009 §3). */
const last = new WeakMap<EconomicDeps, { readonly org: string; readonly answers: Map<string, Answered> }>();

/** Whether an answer is e-conomic, Connect or the connection being away for now: nothing it said before is wrong for that. A refused token
 * (the portal's 502 `connect_unavailable`), an agreement to approve again, or one that is gone, is no such thing. */
function awayForNow(answer: Answered): boolean {
  if (answer.status === 429) return true;
  if (answer.status < 500) return false;
  try {
    return (JSON.parse(answer.body) as { error?: unknown }).error !== "connect_unavailable";
  } catch {
    return true;
  }
}

/** The arguments of the desktop's `pair` (or, with `remove`, `unpair`) as `changePairing` takes them; `invalid-request`
 * where one isn't there. Moving (`replaces`) belongs to pairing, forgetting (`forget`) to unpairing. */
export function pairingChangeOf(
  args: Readonly<Record<string, unknown>>,
  remove: boolean,
): {
  readonly number: string;
  readonly link: { readonly connectionId: string; readonly sourceProjectId: string } | null;
  readonly replaces: string | null;
  readonly forget: boolean;
} {
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  const number = text(args.number);
  if (number === null) throw "invalid-request";
  if (remove) return { number, link: null, replaces: null, forget: args.forget === true };
  const connectionId = text(args.connectionId);
  const sourceProjectId = text(args.sourceProjectId);
  if (connectionId === null || sourceProjectId === null) throw "invalid-request";
  return { number, link: { connectionId, sourceProjectId }, replaces: text(args.replaces), forget: false };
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

/** A row of the list with its e-conomic project, as the worker remembers the last list (the desktop's `last_rows`). */
export interface Paired {
  readonly connectionId: string;
  readonly sourceProjectId: string;
}

/** The paired e-conomic project of each row of a list, by the row's key: what `economic_project` may read. */
export function pairedRows(projects: readonly unknown[]): Map<string, Paired> {
  const rows = new Map<string, Paired>();
  for (const row of projects) {
    const r = row as { key?: unknown; economic?: { connectionId?: unknown; sourceProjectId?: unknown } | null };
    const c = r.economic?.connectionId;
    const p = r.economic?.sourceProjectId;
    if (typeof r.key === "string" && typeof c === "string" && typeof p === "string")
      rows.set(r.key, { connectionId: c, sourceProjectId: p });
  }
  return rows;
}

/** The first day asked about, as the desktop asks (omnie_core::project_figures::FROM). */
const FROM = "2000-01-01";

/**
 * A paired project's own figures (the desktop's `economic_project`): its costs by cost type and its net invoicing, from
 * the first day to `to`, and with `invoices` its invoices one by one, read now through the portal, for `orgId` only, and
 * built by the module as the desktop builds them.
 * Rejects with the desktop's codes, or "signed-out", "economic-not-connected" (the organization has no token in the
 * portal) and "organization-changed".
 */
export async function readProject(deps: EconomicDeps, orgId: string, paired: Paired, to: string, invoices = false): Promise<unknown> {
  const base = `connections/${encodeURIComponent(paired.connectionId)}/projects/${encodeURIComponent(paired.sourceProjectId)}`;
  const query = `?from=${FROM}&to=${encodeURIComponent(to)}`;
  const [costs, invoiced, each] = await Promise.all([
    answeredInTime(deps, `${base}/cost-totals${query}`),
    answeredInTime(deps, `${base}/invoiced${query}`),
    invoices ? answeredInTime(deps, `${base}/invoices${query}`) : null,
  ]);
  for (const got of each ? [costs, invoiced, each] : [costs, invoiced]) {
    if (got.org !== null && got.org !== orgId) throw "organization-changed";
    if (got.answer.status === 401) throw "signed-out";
    if (notConnected(got.answer)) throw "economic-not-connected";
  }
  const input = {
    ...paired,
    to,
    costs: costs.answer,
    invoiced: invoiced.answer,
    ...(each ? { invoices: each.answer } : {}),
    nowMs: deps.now(),
  };
  const answer = parse(await deps.call((g) => g.economic_project(JSON.stringify(input))));
  if (typeof answer.error === "string") throw answer.error;
  if (!("ok" in answer)) throw "unexpected";
  return answer.ok;
}

/** A pairings file with no pairing, as `bun run live` and the desktop write it (omnie_core::pairing Pairings::to_text). */
const EMPTY_PAIRINGS = '{\n  "version": 1,\n  "links": {}\n}\n';

/**
 * Starts the organization's pairings over where the file can't be read (the web build's way to the desktop's "move it
 * aside"): the file's bytes are kept beside it as they are, then it is written empty, under its lock, and the other tabs
 * are told. Refused with "pairings-readable" where the module can read the file: pairings that work are never cleared.
 */
export async function resetPairings(deps: EconomicDeps, store: PairingsStore): Promise<void> {
  if (!store.readRaw || !store.writeAside) throw "unexpected";
  const { readRaw, writeAside } = store;
  await store.locked(async () => {
    let text: string | null = null;
    let unreadable = false;
    try {
      text = await store.read();
    } catch (error) {
      if (error !== "pairings-unreadable") throw error;
      unreadable = true;
    }
    if (!unreadable) {
      // The module's own reading decides: apply nothing, and see whether it can read the file at all.
      const check = parse(await deps.call((g) => g.apply_by_number(JSON.stringify({ pairings: text, made: [] }))));
      if (check.error !== "pairings-unreadable") throw "pairings-readable";
    }
    // Kept beside it, as they are: the file's bytes, and where the browser keeps generations and the read fell back to an
    // older one, that one's text too, which is what was judged.
    const bytes = await readRaw();
    const kept: Uint8Array[] = bytes === null ? [] : [bytes];
    if (text !== null && (bytes === null || new TextDecoder().decode(bytes) !== text)) kept.push(new TextEncoder().encode(text));
    try {
      for (const copy of kept) await writeAside(copy);
      await store.write(EMPTY_PAIRINGS);
    } catch {
      throw "pairings-not-saved";
    }
    store.changed();
  });
}
