import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, relative, resolve, sep } from "node:path";
import { Hono } from "hono";

// Serves the built web app next to the API (plan §5.2: same origin, API under /api). Only files inside the
// folder are served; any other path gets the app's index.html, which routes in the browser.

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

// The app loads nothing from other origins. Inline styles are allowed for computed widths in tables.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");

export function withWeb(api: { fetch: (request: Request) => Response | Promise<Response> }, folder: string): Hono {
  const root = resolve(folder);
  const site = new Hono();
  site.mount("/api", (request) => api.fetch(request));
  site.get("*", async (c) => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(new URL(c.req.url).pathname);
    } catch {
      return c.text("Bad request", 400);
    }
    const path = normalize(decoded).replace(/^[/\\]+/, "");
    let file = resolve(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) return c.text("Not found", 404);
    const isFile = await stat(file).then(
      (s) => s.isFile(),
      () => false,
    );
    if (!isFile) {
      if (extname(path)) return c.text("Not found", 404);
      file = join(root, "index.html");
    }
    const body = await readFile(file);
    const type = TYPES[extname(file)] ?? "application/octet-stream";
    // Only the hashed files Vite writes under assets/ may be cached for good; judged inside the folder.
    const immutable = relative(root, file).split(sep)[0] === "assets";
    return c.body(body, 200, {
      "Content-Type": type,
      "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      "Content-Security-Policy": CSP,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
    });
  });
  return site;
}
