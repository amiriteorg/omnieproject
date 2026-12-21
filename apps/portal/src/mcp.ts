import { boundedText } from "./ctx.ts";
import type { Deps, Env } from "./env.ts";
import { hit } from "./limits.ts";
import { log } from "./log.ts";
import { type Agent, agentOf, resourceMetadataOf } from "./oauth.ts";
import { json } from "./util.ts";

// Module 10a (ADR-0011): MCP over Streamable HTTP at /mcp. Each POST carries one JSON-RPC message and gets one JSON answer: no
// event stream, no message from the server unasked, no session. Every call needs an access token (oauth.ts), read again each
// time, and the agent reads as its person, and less. Nothing here writes: the tools (module 10b) get a read-only view.

/** The protocol versions this server speaks, newest first. Its four methods are the same in each. Not 2025-03-26: a server of that
 * version must take JSON-RPC batches, which this one refuses, and its clients send no `resource` (RFC 8707), which authorization
 * needs; a client asking for it is offered the newest, and decides. */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18"] as const;

/** What a log line may name of a call: the method, or the tool, as a fixed word. */
export type McpLogged = "initialize" | "ping" | "tools/list" | "tools/call" | "notification" | "other";

/** A tool (module 10b): its definition as tools/list gives it, and its answer, which reads and never writes. */
export interface Tool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  call(agent: Agent, args: Record<string, unknown>, env: Env, deps: Deps): Promise<ToolResult>;
}
export interface ToolResult {
  readonly content: readonly { readonly type: "text"; readonly text: string }[];
  readonly structuredContent?: Record<string, unknown>;
  readonly isError?: boolean;
}

/** The tools offered. None until module 10b. */
export const TOOLS: readonly Tool[] = [];

const MCP = {
  bodyBytes: 64 * 1024,
  callsPerGrant: { limit: 120, windowMs: 60_000 },
} as const;

const rpcError = (id: unknown, code: number, message: string, status = 200): Response =>
  json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, status);
const rpcResult = (id: unknown, result: unknown): Response => json({ jsonrpc: "2.0", id, result });

/** 401, with where the agent finds how to get a token (RFC 9728 section 5.1). */
function unauthorizedHere(env: Env, presented: boolean): Response {
  const detail = presented ? `, error="invalid_token"` : "";
  return json({ error: "unauthorized" }, 401, {
    "www-authenticate": `Bearer resource_metadata="${resourceMetadataOf(env)}"${detail}`,
  });
}

const isId = (v: unknown): boolean => typeof v === "string" || (typeof v === "number" && Number.isInteger(v));

/** /mcp: any method; only POST carries a message. */
export async function mcp(request: Request, env: Env, deps: Deps, ip: string): Promise<Response> {
  // A browser's page from another origin is refused (DNS rebinding); agents send no Origin.
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== env.PORTAL_ORIGIN) return json({ error: "forbidden" }, 403);
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST" });

  const agent = await agentOf(request, env, deps);
  if (!agent) {
    log(deps, "mcp", { result: "refused", ip });
    return unauthorizedHere(env, request.headers.has("authorization"));
  }
  const fields = { user: agent.userId, org: agent.orgId, client: agent.clientId };
  const limited = await hit(env.DB, `mcp:${agent.grantId}`, MCP.callsPerGrant.limit, MCP.callsPerGrant.windowMs, deps.now());
  if (!limited.allowed) {
    log(deps, "mcp", { ...fields, result: "limited" });
    return json({ error: "too_many_attempts", retryAfter: limited.retryAfter }, 429, { "retry-after": String(limited.retryAfter) });
  }
  const version = request.headers.get("mcp-protocol-version");
  if (version !== null && !(PROTOCOL_VERSIONS as readonly string[]).includes(version)) {
    return rpcError(null, -32600, `Unsupported protocol version; this server speaks ${PROTOCOL_VERSIONS.join(", ")}.`, 400);
  }
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return rpcError(null, -32700, "The body must be JSON.", 415);
  }
  const text = await boundedText(request, MCP.bodyBytes);
  if (text === null) return rpcError(null, -32600, "The message is too large.", 413);
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return rpcError(null, -32700, "The body is not JSON.", 400);
  }
  if (message === null || typeof message !== "object" || Array.isArray(message)) {
    return rpcError(null, -32600, "One JSON-RPC message per request; batches aren't taken.", 400);
  }
  const m = message as Record<string, unknown>;
  if (m.jsonrpc !== "2.0") return rpcError(null, -32600, "Not a JSON-RPC 2.0 message.", 400);
  // A notification, or a response to something the server never asks: accepted, with nothing to answer.
  if (typeof m.method !== "string" || !("id" in m)) {
    log(deps, "mcp", { ...fields, tool: "notification", result: "ok" });
    return new Response(null, { status: 202 });
  }
  if (!isId(m.id)) return rpcError(null, -32600, "The id must be a string or an integer.", 400);
  const id = m.id;
  const params = m.params !== null && typeof m.params === "object" && !Array.isArray(m.params) ? (m.params as Record<string, unknown>) : {};

  switch (m.method) {
    case "initialize": {
      const asked = params.protocolVersion;
      const protocolVersion =
        typeof asked === "string" && (PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : PROTOCOL_VERSIONS[0];
      log(deps, "mcp", { ...fields, tool: "initialize", result: "ok" });
      return rpcResult(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "omnie-project", title: "Omnie Project", version: "10a" },
        instructions:
          "Read-only: an organization's projects and key figures in Omnie Project, as the signed-in person may read them. " +
          "People are not named; hours are totals per project and week. Nothing can be changed, approved or sent.",
      });
    }
    case "ping":
      log(deps, "mcp", { ...fields, tool: "ping", result: "ok" });
      return rpcResult(id, {});
    case "tools/list":
      log(deps, "mcp", { ...fields, tool: "tools/list", result: "ok" });
      return rpcResult(id, {
        tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema })),
      });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === params.name);
      if (!tool) {
        log(deps, "mcp", { ...fields, tool: "tools/call", result: "refused" });
        return rpcError(id, -32602, "Unknown tool.");
      }
      const args =
        params.arguments !== null && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      const result = await tool.call(agent, args, env, deps);
      log(deps, "mcp", { ...fields, tool: "tools/call", result: result.isError ? "refused" : "ok" });
      return rpcResult(id, result);
    }
    default:
      log(deps, "mcp", { ...fields, tool: "other", result: "refused" });
      return rpcError(id, -32601, "Method not found.");
  }
}
