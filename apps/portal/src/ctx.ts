import { MAX_BODY_BYTES } from "./constants.ts";
import type { Deps, Env } from "./env.ts";
import type { LinkOnly, Session } from "./session.ts";
import { json } from "./util.ts";

export interface Ctx {
  request: Request;
  env: Env;
  deps: Deps;
  url: URL;
  /** The caller's address, truncated (a /24, or an IPv6 /48): the only form of it the Worker stores or logs. */
  ip: string;
  session: Session | null;
  /** A person who must link with Microsoft before any organization admits them (W4b); `session` is then null. */
  linkOnly: LinkOnly | null;
  /** Set-Cookie values to add to the response (a new session, a rotation, a cleared cookie). */
  cookies: string[];
}

/** The request's body, read with a bound: a declared Content-Length over the limit is refused without reading, and a body
 * without one (or lying) is cut off as soon as it passes the limit. null if it is too large. */
export async function boundedBytes(request: Request, limit: number): Promise<Uint8Array | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d{1,9}$/.test(declared) || Number(declared) > limit)) return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

/** The request's body as text, bounded in bytes (`limit`, MAX_BODY_BYTES unless a route allows more). null if it is too large. */
export async function boundedText(request: Request, limit = MAX_BODY_BYTES): Promise<string | null> {
  const bytes = await boundedBytes(request, limit);
  return bytes && new TextDecoder().decode(bytes);
}

/** The request's JSON body as an object, or null if it is missing, too large (in bytes), not JSON or not an object. */
export async function readJson(request: Request, limit = MAX_BODY_BYTES): Promise<Record<string, unknown> | null> {
  const text = await boundedText(request, limit);
  if (text === null) return null;
  try {
    const value: unknown = text === "" ? {} : JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const badRequest = (error = "bad_request"): Response => json({ error }, 400);
export const unauthorized = (): Response => json({ error: "unauthorized" }, 401);
export const forbidden = (): Response => json({ error: "forbidden" }, 403);
export const notFound = (): Response => json({ error: "not_found" }, 404);
export const tooMany = (retryAfter: number): Response =>
  json({ error: "too_many_attempts", retryAfter }, 429, { "retry-after": String(retryAfter) });
