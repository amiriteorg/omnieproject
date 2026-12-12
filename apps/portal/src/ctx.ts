import { MAX_BODY_BYTES } from "./constants.ts";
import type { Deps, Env } from "./env.ts";
import type { Session } from "./session.ts";
import { json } from "./util.ts";

export interface Ctx {
  request: Request;
  env: Env;
  deps: Deps;
  url: URL;
  /** The caller's address, truncated (a /24, or an IPv6 /48): the only form of it the Worker stores or logs. */
  ip: string;
  session: Session | null;
  /** Set-Cookie values to add to the response (a new session, a rotation, a cleared cookie). */
  cookies: string[];
}

/** The request's JSON body as an object, or null if it is missing, too large, not JSON or not an object. */
export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return null;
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
