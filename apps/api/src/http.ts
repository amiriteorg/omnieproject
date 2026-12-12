import type { ApiErrorJson } from "@omnie/contracts";
import { type Catalogue, catalogue, type Lang } from "@omnie/localization";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export type Env = { Variables: { requestId: string; lang: Lang } };
export type ErrorCode = keyof Catalogue["errors"];

// Structured error: a stable code, a message in the request's language, and the request ID.
// Never internal details (plan §5.5).
export function problem(c: Context<Env>, status: ContentfulStatusCode, code: ErrorCode): Response {
  const lang = c.get("lang");
  const body: ApiErrorJson = { error: { code, message: catalogue(lang).errors[code], requestId: c.get("requestId") } };
  c.header("Content-Language", lang);
  return c.json(body, status);
}

// Query parameters are allowlisted per route (plan §5.5). An unknown or repeated one is refused rather
// than ignored, so a client never believes a filter was applied when it wasn't.
export function unexpectedQuery(c: Context<Env>, allowed: readonly string[]): boolean {
  const all = c.req.queries();
  return Object.entries(all).some(([key, values]) => !allowed.includes(key) || values.length > 1);
}
