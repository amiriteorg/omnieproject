import { WEB_CSP } from "../../desktop/web-csp.ts";

/** ADR-0009 decision 7: these go on every response the Worker sends, the sign-in page, the assets, the worker script, the .wasm
 * file and every error included. A worker's script takes its CSP from its own response, not the page's. */
export function secure(response: Response, pathname: string): Response {
  const headers = new Headers(response.headers);
  headers.set("content-security-policy", WEB_CSP);
  headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  headers.set("referrer-policy", "no-referrer");
  headers.set("x-content-type-options", "nosniff");
  // Hashed build assets are immutable. Everything else (index.html, /api/*, the sign-in routes, errors) is never stored.
  headers.set(
    "cache-control",
    pathname.startsWith("/assets/") && response.status === 200 ? "public, max-age=31536000, immutable" : "no-store",
  );
  if (pathname.endsWith(".wasm") && response.status === 200) headers.set("content-type", "application/wasm");
  // There is no CORS: nothing the portal serves is meant to be read by another origin.
  for (const name of [...headers.keys()]) if (name.startsWith("access-control-")) headers.delete(name);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
