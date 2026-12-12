import { WEB_CSP } from "../../desktop/web-csp.ts";

/** Set by asset() on a real file of the app served to a signed-in session ("immutable" for a hashed build file, "file" for any other),
 * and taken off again here. Nothing else is cacheable, and nothing else is given the .wasm content type. */
export const IMMUTABLE_MARK = "x-portal-immutable";

/** ADR-0009 decision 7: these go on every response the Worker sends, the sign-in page, the assets, the worker script, the .wasm
 * file and every error included. A worker's script takes its CSP from its own response, not the page's. */
export function secure(response: Response, pathname: string): Response {
  const headers = new Headers(response.headers);
  headers.set("content-security-policy", WEB_CSP);
  headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  headers.set("referrer-policy", "no-referrer");
  headers.set("x-content-type-options", "nosniff");
  // Nothing is cacheable unless asset() says so: only a real hashed file under /assets/, served to a signed-in session, carries the marker.
  // A page that merely sits at an /assets/ address (the sign-in page, an error) is no-store like everything else.
  const mark = headers.get(IMMUTABLE_MARK);
  headers.delete(IMMUTABLE_MARK);
  const served = response.status === 200 && mark !== null; // a real file of the app, sent to a signed-in session
  headers.set("cache-control", served && mark === "immutable" ? "public, max-age=31536000, immutable" : "no-store");
  if (served && pathname.endsWith(".wasm")) headers.set("content-type", "application/wasm");
  // There is no CORS: nothing the portal serves is meant to be read by another origin.
  for (const name of [...headers.keys()]) if (name.startsWith("access-control-")) headers.delete(name);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
