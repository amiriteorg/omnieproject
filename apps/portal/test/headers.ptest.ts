import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WEB_CSP } from "../../desktop/web-csp.ts";
import { createWorld, ORIGIN, type Response2, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

/** ADR-0009 decision 7, on one response. */
function expectSecurityHeaders(r: Response2, label: string): void {
  expect(r.headers.get("content-security-policy"), label).toBe(WEB_CSP);
  expect(r.headers.get("strict-transport-security"), label).toBe("max-age=31536000; includeSubDomains");
  expect(r.headers.get("referrer-policy"), label).toBe("no-referrer");
  expect(r.headers.get("x-content-type-options"), label).toBe("nosniff");
  expect(
    [...r.headers.keys()].filter((h) => h.startsWith("access-control-")),
    label,
  ).toEqual([]);
}

describe("the CSP", () => {
  it("is ADR-0009 decision 7's, to the word", () => {
    expect(WEB_CSP).toBe(
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; upgrade-insecure-requests",
    );
    expect(WEB_CSP).not.toMatch(/(^|\s)'unsafe-eval'/);
    expect(WEB_CSP).not.toMatch(/'unsafe-inline'/);
  });
});

describe("every response carries the security headers", () => {
  const PATHS = [
    "/",
    "/index.html",
    "/theme.js",
    "/assets/index-abc12345.js",
    "/assets/omnie-worker-abc12345.js",
    "/assets/omnie_wasm_bg-abc12345.wasm",
    "/assets/missing.js",
    "/missing",
    "/_portal/signin.html",
    "/_portal/signin.js",
    "/_portal/signin.css",
    "/_portal/missing.js",
    "/invite",
    "/api/session",
    "/api/missing",
    "/%2e%2e/etc",
    "/_portal/%2e%2e/index.html",
  ];

  it("signed out: assets, the sign-in page, the invitation page, the API and the errors", async () => {
    const client = world.anonymous();
    for (const path of PATHS) expectSecurityHeaders(await client.get(path), `signed out ${path}`);
    for (const path of ["/api/auth/options", "/api/auth/verify", "/api/session/signout", "/index.html"]) {
      expectSecurityHeaders(await client.request(path, { method: "POST", json: {}, bare: true }), `refused POST ${path}`);
      expectSecurityHeaders(await client.request(path, { method: "POST", json: {} }), `POST ${path}`);
    }
    expectSecurityHeaders(await client.request("/", { method: "OPTIONS", bare: true }), "OPTIONS");
    expectSecurityHeaders(await client.request("/", { method: "HEAD" }), "HEAD");
  });

  it("signed in: the app, its assets and the API", async () => {
    const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
    for (const path of [...PATHS, `/api/organizations/${orgId}/members`, `/api/organizations/${crypto.randomUUID()}/members`]) {
      expectSecurityHeaders(await admin.client.get(path), `signed in ${path}`);
    }
    for (const path of ["/api/session/signout-everywhere", "/api/session/organization", "/api/passkeys/options"]) {
      expectSecurityHeaders(await admin.client.post(path, {}), `POST ${path}`);
    }
  });
});

describe("caching and content types", () => {
  it("hashed assets under /assets/ are immutable for a year; everything else is no-store", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const cache = async (path: string) => (await admin.client.get(path)).headers.get("cache-control");
    for (const path of ["/assets/index-abc12345.js", "/assets/omnie-worker-abc12345.js", "/assets/omnie_wasm_bg-abc12345.wasm"]) {
      expect(await cache(path), path).toBe("public, max-age=31536000, immutable");
    }
    for (const path of [
      "/",
      "/index.html",
      "/theme.js",
      "/api/session",
      "/api/nothing",
      "/_portal/signin.html",
      "/_portal/signin.js",
      "/invite",
      "/missing",
      "/assets/missing.js",
    ]) {
      expect(await cache(path), path).toBe("no-store");
    }
    // Immutable only for a file that was really served; a refusal is never cached.
    const anonymous = world.anonymous();
    for (const path of ["/", "/api/session", "/assets/index-abc12345.js", "/_portal/signin.js"]) {
      expect((await anonymous.get(path)).headers.get("cache-control"), path).toBe("no-store");
    }
    expect(
      (
        await admin.client.request("/api/session/signout", { method: "POST", headers: { origin: "https://evil.example" }, bare: true })
      ).headers.get("cache-control"),
    ).toBe("no-store");
  });

  it("serves .wasm as application/wasm, whatever the assets service guessed", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const r = await admin.client.get("/assets/omnie_wasm_bg-abc12345.wasm");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/wasm");
  });
});

describe("the app is served only to a signed-in session", () => {
  it("gives the sign-in page to a person with no session, for the app's address and for a navigation", async () => {
    const client = world.anonymous();
    for (const [path, headers] of [
      ["/", undefined],
      ["/index.html", undefined],
      ["/some/route", { accept: "text/html,application/xhtml+xml" }],
    ] as const) {
      const r = await client.get(path, headers ? { ...headers } : undefined);
      expect(r.status, path).toBe(200);
      expect(r.headers.get("content-type"), path).toContain("text/html");
      expect(r.text, path).toContain("/_portal/signin.js");
      expect(r.text, path).not.toContain("<div id=root>");
    }
  });

  it("refuses everything else of the app's to a person with no session", async () => {
    const client = world.anonymous();
    for (const path of [
      "/assets/index-abc12345.js",
      "/assets/omnie_wasm_bg-abc12345.wasm",
      "/assets/omnie-worker-abc12345.js",
      "/theme.js",
      "/api/session",
      "/api/organizations/x/members",
      "/missing",
    ]) {
      const r = await client.get(path);
      expect(r.status, path).toBe(401);
      expect(r.text, path).not.toContain("export");
    }
    // A cookie that isn't a session is no session.
    client.jar.set("__Host-omnie_session", "A".repeat(43));
    expect((await client.get("/assets/index-abc12345.js")).status).toBe(401);
    expect((await client.get("/")).text).toContain("/_portal/signin.js");
  });

  it("gives the signed-in person the app itself", async () => {
    const { admin } = await world.organization("Alpha", "admin@alpha.test");
    const r = await admin.client.get("/");
    expect(r.status).toBe(200);
    expect(r.text).toContain("<div id=root>");
    expect((await admin.client.get("/assets/index-abc12345.js")).status).toBe(200);
    expect((await admin.client.get("/missing")).status).toBe(404);
    expect((await admin.client.request("/", { method: "HEAD" })).status).toBe(200);
  });

  it("serves the invitation page and the sign-in files to anyone, and nothing outside /_portal/ that way", async () => {
    const client = world.anonymous();
    expect((await client.get("/invite")).text).toContain("Invitation");
    expect((await client.get("/_portal/signin.css")).status).toBe(200);
    expect((await client.get("/_portal/..%2findex.html")).status).toBe(404);
    // The URL parser resolves %2e%2e to the app's own path, which a person with no session gets the sign-in page for, never the app.
    const dotted = await client.get("/_portal/%2e%2e/index.html");
    expect(dotted.text).toContain("/_portal/signin.js");
    expect(dotted.text).not.toContain("<div id=root>");
    expect((await client.get("/_portal/a%5c..%5cindex.html")).status).toBe(404);
  });

  it("answers an unsigned-in POST to an app route with a refusal and the same headers", async () => {
    const r = await world.anonymous().post("/index.html", {});
    expect(r.status).toBe(401);
  });
});

describe("the sign-in, invitation and consent pages (web/)", () => {
  const read = (file: string) => readFileSync(join(import.meta.dirname, "..", "web", file), "utf8");

  it("have no inline script, no inline style, no event-handler attribute and no third party", () => {
    for (const file of ["signin.html", "invite.html", "authorize.html"]) {
      const html = read(file);
      const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
      expect(scripts.length, file).toBe(1);
      expect(scripts[0]?.[1], file).toMatch(/\bsrc="\/_portal\/signin\.js"/);
      expect(scripts[0]?.[2]?.trim(), file).toBe("");
      expect(html, file).not.toMatch(/\son[a-z]+\s*=/i);
      expect(html, file).not.toMatch(/\sstyle\s*=/i);
      expect(html, file).not.toMatch(/<style\b/i);
      expect(html, file).not.toMatch(/javascript:/i);
      expect(
        [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !u?.startsWith("/_portal/")),
        file,
      ).toEqual([]);
    }
    expect(read("signin.css")).not.toMatch(/url\(|@import/);
  });

  it("belong to the origin the CSP allows", () => {
    expect(ORIGIN).toBe("https://localhost:8787");
    expect(WEB_CSP).toContain("script-src 'self'");
  });
});
