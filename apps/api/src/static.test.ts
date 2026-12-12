import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withWeb } from "./static.ts";

describe("web app next to the API", () => {
  let dir = "";
  let site: Hono;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "omnie-web-"));
    await mkdir(join(dir, "assets"));
    await writeFile(join(dir, "index.html"), "<!doctype html><title>app</title>");
    await writeFile(join(dir, "assets", "app.js"), "console.log(1)");
    await writeFile(join(dir, "..", `${dir.split("/").at(-1)}-secret.txt`), "secret");
    const api = new Hono();
    api.get("/v1/ping", (c) => c.json({ ok: true }));
    site = withWeb(api, dir);
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(`${dir}-secret.txt`, { force: true });
  });

  it("serves the API under /api, files with a strict policy, and the app for any other page", async () => {
    expect(await (await site.request("/api/v1/ping")).json()).toEqual({ ok: true });
    const js = await site.request("/assets/app.js");
    expect(js.headers.get("Content-Type")).toContain("text/javascript");
    expect(js.headers.get("Cache-Control")).toContain("immutable");
    const page = await site.request("/projects/p801/economy");
    expect(await page.text()).toContain("<title>app</title>");
    expect(page.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
  });

  it("never serves a file outside the folder", async () => {
    for (const path of [`/../${dir.split("/").at(-1)}-secret.txt`, "/%2e%2e/etc/passwd", "/..%2f..%2fetc/passwd", "/missing.js"]) {
      const res = await site.request(path);
      const text = await res.text();
      expect(text, path).not.toContain("secret");
      // Either refused, or the app's own page (which then shows "not found" itself).
      if (res.status !== 404) expect(text, path).toContain("<title>app</title>");
    }
  });
});
