// The test harness: the Worker called in-process on a real local D1 (wrangler's getPlatformProxy), a settable clock, a fake assets
// binding, a browser-like client with a cookie jar, and people with software authenticators. No network is used.
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inject } from "vitest";
import { getPlatformProxy } from "wrangler";
import { handle } from "../src/app.ts";
import type { Deps, Env } from "../src/env.ts";
import { randomToken, sha256Hex } from "../src/util.ts";
import { type Behavior, SoftwareAuthenticator } from "./authenticator.ts";
import { FakeNamespace } from "./store-sqlite.ts";

export const ORIGIN = "https://localhost:8787";
export const RP_ID = "localhost";

const FILES: Record<string, { type: string; body: string }> = {
  "/index.html": { type: "text/html", body: "<!doctype html><title>Omnie Project</title><div id=root></div>" },
  "/assets/index-abc12345.js": { type: "text/javascript", body: "export {}" },
  "/assets/omnie_wasm_bg-abc12345.wasm": { type: "application/octet-stream", body: "\0asm" },
  "/assets/omnie-worker-abc12345.js": { type: "text/javascript", body: "export {}" },
  "/theme.js": { type: "text/javascript", body: "" },
  "/_portal/signin.html": {
    type: "text/html",
    body: "<!doctype html><title>Log ind</title><script type=module src=/_portal/signin.js></script>",
  },
  "/_portal/invite.html": {
    type: "text/html",
    body: "<!doctype html><title>Invitation</title><script type=module src=/_portal/signin.js></script>",
  },
  "/_portal/authorize.html": {
    type: "text/html",
    body: "<!doctype html><title>Giv en agent adgang</title><script type=module src=/_portal/signin.js></script>",
  },
  "/_portal/signin.js": { type: "text/javascript", body: "export {}" },
  "/_portal/signin.css": { type: "text/css", body: "body{}" },
};

/** The assets binding of the tests: a few files, served the way the assets service serves them (no security headers of its own). */
const assets = {
  async fetch(input: Request | string | URL): Promise<Response> {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    const file = FILES[path];
    return file
      ? new Response(file.body, { headers: { "content-type": file.type, etag: '"x"' } })
      : new Response("not found", { status: 404 });
  },
} as unknown as Fetcher;

/** A parsed JSON answer, which the tests read freely: JSON.parse's own type, so there is no `any` written here. */
type Json = ReturnType<typeof JSON.parse>;

export interface Response2 {
  status: number;
  headers: Headers;
  text: string;
  bytes: Uint8Array;
  json: Record<string, Json>;
  setCookies: string[];
}

export class Client {
  jar = new Map<string, string>();
  ip = "203.0.113.10";
  private readonly world: World;
  constructor(world: World) {
    this.world = world;
  }

  get sessionCookie(): string | undefined {
    return this.jar.get("__Host-omnie_session");
  }

  /** What a browser's page of the portal sends: same-origin, with Origin on writes and the cookies it holds. */
  async request(
    path: string,
    init: { method?: string; json?: unknown; body?: Uint8Array<ArrayBuffer>; headers?: Record<string, string>; bare?: boolean } = {},
  ): Promise<Response2> {
    const method = init.method ?? (init.json !== undefined ? "POST" : "GET");
    const headers = new Headers(init.headers);
    if (!init.bare) {
      if (method !== "GET" && method !== "HEAD" && !headers.has("origin")) headers.set("origin", ORIGIN);
      if (!headers.has("sec-fetch-site")) headers.set("sec-fetch-site", "same-origin");
    }
    if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", this.ip);
    if (this.jar.size > 0) headers.set("cookie", [...this.jar].map(([k, v]) => `${k}=${v}`).join("; "));
    let body: string | Uint8Array<ArrayBuffer> | undefined = init.body;
    if (init.json !== undefined) {
      body = JSON.stringify(init.json);
      headers.set("content-type", "application/json");
    }
    const response = await handle(
      new Request(`${ORIGIN}${path}`, { method, headers, ...(body !== undefined ? { body } : {}) }),
      this.world.env,
      this.world.deps,
    );
    const setCookies = response.headers.getSetCookie();
    for (const line of setCookies) {
      const [pair = "", ...attrs] = line.split(";").map((p) => p.trim());
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      const value = pair.slice(at + 1);
      const maxAge = attrs.find((a) => a.toLowerCase().startsWith("max-age="));
      if (value === "" || maxAge === "Max-Age=0") this.jar.delete(name);
      else this.jar.set(name, value);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const text = new TextDecoder().decode(bytes);
    let parsed: Record<string, Json> = {};
    try {
      parsed = JSON.parse(text);
    } catch {}
    return { status: response.status, headers: response.headers, text, bytes, json: parsed, setCookies };
  }

  get(path: string, headers?: Record<string, string>) {
    return this.request(path, headers ? { headers } : {});
  }
  post(path: string, json: unknown = {}, headers?: Record<string, string>) {
    return this.request(path, { json, ...(headers ? { headers } : {}) });
  }
  patch(path: string, json: unknown) {
    return this.request(path, { method: "PATCH", json });
  }
  delete(path: string) {
    return this.request(path, { method: "DELETE" });
  }
}

/** A person at a browser: a cookie jar and a passkey. */
export class Person {
  client: Client;
  auth: SoftwareAuthenticator;
  userId = "";
  readonly world: World;
  readonly email: string;
  readonly name: string;
  constructor(world: World, email: string, name: string, counterMode: "increment" | "zero" = "increment") {
    this.world = world;
    this.email = email;
    this.name = name;
    this.client = new Client(world);
    this.auth = new SoftwareAuthenticator(ORIGIN, RP_ID, counterMode);
  }

  /** The whole sign-in ceremony. Returns the verify response. */
  async signIn(behavior: Behavior = {}) {
    const start = await this.client.post("/api/auth/options", {});
    if (start.status !== 200) return start;
    const response = await this.auth.get(start.json.options, behavior);
    return this.client.post("/api/auth/verify", { response });
  }

  /** Opens an invitation or recovery link's token and registers this person's passkey. Returns the verify response. */
  async accept(token: string, behavior: Behavior = {}) {
    const start = await this.client.post("/api/invitations/accept/options", { token, displayName: this.name });
    if (start.status !== 200) return start;
    const response = await this.auth.create(start.json.options, behavior);
    const done = await this.client.post("/api/invitations/accept/verify", { token, response });
    if (done.status === 200) this.userId = (await this.client.get("/api/session")).json.user.id;
    return done;
  }
}

/** What the fake Connect was sent: the URL, method, headers and body of each request. */
export interface ConnectCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

/** The fake Omnie Connect behind the pass-through (W5): a handler the test sets, and every request it was sent. */
export type ConnectHandler = (call: ConnectCall) => Response | Promise<Response>;

export const CONNECT_ORIGIN = "https://connect.test";
/** Invented keys for the tests, `<kid>:<32 bytes base64url>`. */
export const TOKEN_KEY = `k2:${"B".repeat(42)}A`;
export const TOKEN_KEY_PREVIOUS = `k1:${"C".repeat(42)}A`;

/** A mail the fake Cloudflare Email Sending was given. */
export interface SentMail {
  from: { name: string; email: string };
  to: string;
  subject: string;
  text: string;
}

export class World {
  time = Date.parse("2026-12-14T09:00:00Z");
  /** What the fake MAIL binding sent (after withMail()), and whether it refuses the next sends. */
  mail: SentMail[] = [];
  mailFails = false;
  connectCalls: ConnectCall[] = [];
  connect: ConnectHandler = () => new Response(JSON.stringify({ connections: [] }), { headers: { "content-type": "application/json" } });
  deps: Deps = {
    now: () => this.time,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const call: ConnectCall = {
        url: request.url,
        method: request.method,
        headers: Object.fromEntries(request.headers),
        body: request.body ? await request.text() : null,
      };
      this.connectCalls.push(call);
      // As the runtime would: a redirect is followed unless the Worker says otherwise, so the fake refuses to be asked any other way.
      if (init?.redirect !== "manual") throw new Error(`the pass-through must not follow redirects (redirect: ${String(init?.redirect)})`);
      const signal = init.signal;
      if (signal?.aborted) throw new DOMException("aborted", "AbortError");
      // The answer, unless the Worker's own timer aborts first.
      return await new Promise<Response>((resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
        Promise.resolve(this.connect(call)).then(resolve, reject);
      });
    }) as typeof fetch,
  };
  logs: string[] = [];
  /** The organizations' stores (ADR-0010), on Node's SQLite: one per organization the Worker asks for. */
  readonly stores = new FakeNamespace();
  private originalLog = console.log;
  readonly env: Env;
  private readonly dispose: () => Promise<void>;
  private readonly dir: string;
  constructor(env: Env, dispose: () => Promise<void>, dir: string) {
    this.env = env;
    this.env.ORG_STORE = this.stores as unknown as DurableObjectNamespace;
    this.dispose = dispose;
    this.dir = dir;
    console.log = (...args: unknown[]) => {
      this.logs.push(args.map(String).join(" "));
    };
  }

  advance(ms: number): void {
    this.time += ms;
  }

  person(email: string, name = "Test Person", counterMode: "increment" | "zero" = "increment"): Person {
    return new Person(this, email, name, counterMode);
  }

  anonymous(): Client {
    return new Client(this);
  }

  /** Binds MAIL and MAIL_FROM, as production does (src/mail.ts): links then go only by mail. The fake keeps what it is given, and when
   * mailFails is set it throws, with an error that carries the address, as a real refusal might. */
  withMail(): void {
    this.env.MAIL = {
      send: async (message: SentMail) => {
        if (this.mailFails) throw new Error(`refused: ${message.to}`);
        this.mail.push(message);
        return { messageId: `m${this.mail.length}` };
      },
    } as unknown as SendEmail;
    this.env.MAIL_FROM = "noreply@omnie.test";
  }

  /** Empties every table, as a fresh database. */
  async reset(): Promise<void> {
    this.time = Date.parse("2026-12-14T09:00:00Z");
    this.mail.length = 0;
    this.mailFails = false;
    delete this.env.MAIL;
    delete this.env.MAIL_FROM;
    this.env.RP_ID = RP_ID;
    this.env.AGENTS = "on";
    this.logs.length = 0;
    this.stores.reset();
    this.env.ORG_STORE = this.stores as unknown as DurableObjectNamespace;
    this.connectCalls.length = 0;
    delete this.deps.connectTimeoutMs;
    this.connect = () => new Response(JSON.stringify({ connections: [] }), { headers: { "content-type": "application/json" } });
    for (const table of [
      "oauth_tokens",
      "oauth_grants",
      "oauth_codes",
      "oauth_clients",
      "mcp_consents",
      "recovery_consents",
      "portal_flags",
      "microsoft_grants",
      "microsoft_identities",
      "oidc_logins",
      "connect_tokens",
      "sessions",
      "challenges",
      "invitations",
      "passkey_credentials",
      "memberships",
      "users",
      "organizations",
      "rate_limits",
      "failure_counters",
    ]) {
      await this.env.DB.prepare(`DELETE FROM ${table}`).run();
    }
  }

  /** What the bootstrap script does: an organization and a one-time invitation for its first administrator. Returns the token. */
  async newOrganization(name: string, adminEmail: string): Promise<{ orgId: string; token: string }> {
    const orgId = crypto.randomUUID();
    const token = randomToken(32);
    await this.env.DB.batch([
      this.env.DB.prepare("INSERT INTO organizations (id, name, created_at) VALUES (?1, ?2, ?3)").bind(orgId, name, this.time),
      this.env.DB.prepare(
        `INSERT INTO invitations (id, token_hash, purpose, org_id, email, role, created_at, expires_at)
         VALUES (?1, ?2, 'invite', ?3, ?4, 'organization-admin', ?5, ?6)`,
      ).bind(crypto.randomUUID(), await sha256Hex(token), orgId, adminEmail, this.time, this.time + 72 * 3600_000),
    ]);
    return { orgId, token };
  }

  /** An organization with its first administrator, signed in. */
  async organization(name: string, adminEmail: string): Promise<{ orgId: string; admin: Person }> {
    const { orgId, token } = await this.newOrganization(name, adminEmail);
    const admin = this.person(adminEmail, `${name} admin`);
    const done = await admin.accept(token);
    if (done.status !== 200) throw new Error(`bootstrap failed: ${done.text}`);
    return { orgId, admin };
  }

  /** An administrator invites an address into their organization; the invited person accepts. Returns them, signed in. */
  async join(admin: Person, orgId: string, email: string, role: string, name = email.split("@")[0] ?? "Member"): Promise<Person> {
    const invitation = await admin.client.post(`/api/organizations/${orgId}/invitations`, { email, role });
    if (invitation.status !== 201) throw new Error(`invite failed: ${invitation.text}`);
    const person = this.person(email, name);
    // With mail bound the link is only in the mail to the address; otherwise it is the answer.
    const link = invitation.json.sent
      ? (this.mail.findLast((m) => m.to === email)?.text.match(/https:\/\/\S+\/invite#\S+/)?.[0] ?? "")
      : invitation.json.link;
    const done = await person.accept(tokenOf(link));
    if (done.status !== 200) throw new Error(`accept failed: ${done.text}`);
    return person;
  }

  async close(): Promise<void> {
    console.log = this.originalLog;
    await this.dispose();
    rmSync(this.dir, { recursive: true, force: true });
  }
}

export const tokenOf = (link: string): string => decodeURIComponent(new URL(link).hash.slice(1));

/** The local D1, with every statement held until the world is gone. Miniflare frees a statement in workerd 100 ms after Node has
 * collected its stub, also with a request that names it still on its way: on a busy machine a test then failed, a different one each
 * time ("false == true", or a 500 and "invitation_unavailable" where the Worker caught it). The live D1 has no such stubs. */
function holding(db: D1Database): D1Database {
  const held: D1PreparedStatement[] = [];
  const own = new WeakMap<object, D1PreparedStatement>();
  const hold = (statement: D1PreparedStatement): D1PreparedStatement => {
    held.push(statement);
    const shown = new Proxy({} as D1PreparedStatement, {
      get: (_, name) =>
        name === "bind"
          ? (...values: unknown[]) => hold(statement.bind(...values))
          : typeof name === "string" && ["first", "run", "all", "raw"].includes(name)
            ? (...given: unknown[]) => (statement[name as "run"] as (...a: unknown[]) => unknown)(...given)
            : undefined,
    });
    own.set(shown, statement);
    return shown;
  };
  const shown: Pick<D1Database, "prepare" | "batch" | "exec"> = {
    prepare: (query) => hold(db.prepare(query)),
    batch: (statements) => db.batch(statements.map((s) => own.get(s) ?? s)),
    exec: (query) => db.exec(query),
  };
  return shown as D1Database;
}

export async function createWorld(): Promise<World> {
  const dir = mkdtempSync(join(tmpdir(), "omnie-portal-test-"));
  cpSync(inject("templateDir"), dir, { recursive: true });
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: join(import.meta.dirname, "..", "wrangler.jsonc"),
    persist: { path: join(dir, "v3") },
  });
  const env: Env = {
    DB: holding(proxy.env.DB),
    ASSETS: assets,
    PORTAL_ORIGIN: ORIGIN,
    RP_ID,
    RP_NAME: "Omnie Project",
    CONNECT_ORIGIN,
    CONNECT_TOKEN_KEY: TOKEN_KEY,
    CONNECT_TOKEN_KEY_PREVIOUS: TOKEN_KEY_PREVIOUS,
    AGENTS: "on",
  };
  return new World(env, () => proxy.dispose(), dir);
}
