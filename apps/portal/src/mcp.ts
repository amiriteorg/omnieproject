import { boundedText } from "./ctx.ts";
import type { Deps, Env } from "./env.ts";
import { hit } from "./limits.ts";
import { log } from "./log.ts";
import { getProject, hoursOf, INVOICES_LISTED, inAndOutOf, listProjects, PAGE, type ReadView, readView } from "./mcp-tools.ts";
import { type Agent, agentOf, resourceMetadataOf } from "./oauth.ts";
import { danishDate, storeOf } from "./records.ts";
import { json } from "./util.ts";

// Module 10a (ADR-0011): MCP over Streamable HTTP at /mcp. Each POST carries one JSON-RPC message and gets one JSON answer: no
// event stream, no message from the server unasked, no session. Every call needs an access token (oauth.ts), read again each
// time, and the agent reads as its person, and less. Nothing here writes: the tools (module 10b, mcp-tools.ts) get a read-only
// view of the store, and each answer is capped in size.

/** The protocol versions this server speaks, newest first. Its four methods are the same in each. Not 2025-03-26: a server of that
 * version must take JSON-RPC batches, which this one refuses, and its clients send no `resource` (RFC 8707), which authorization
 * needs; a client asking for it is offered the newest, and decides. */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18"] as const;

/** What a log line may name of a call: the method, or the tool, as a fixed word. */
export type McpLogged = "initialize" | "ping" | "tools/list" | "tools/call" | "notification" | "other" | ToolName;

export type ToolName = "list_projects" | "get_project" | "in_and_out" | "hours";

/** A tool (module 10b): its definition as tools/list gives it, and its answer, which reads and never writes: it is given
 * the store's read view, and the day it is in Denmark. */
export interface Tool {
  readonly name: ToolName;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  /** What to say where its answer is larger than may be sent. */
  readonly tooLarge: string;
  call(agent: Agent, args: Record<string, unknown>, read: ReadView, today: string): Promise<ToolResult>;
}
export interface ToolResult {
  readonly content: readonly { readonly type: "text"; readonly text: string }[];
  readonly structuredContent?: Record<string, unknown>;
  readonly isError?: boolean;
}

const answered = (structured: Record<string, unknown>): ToolResult => ({
  content: [{ type: "text", text: JSON.stringify(structured) }],
  structuredContent: structured,
});
const refused = (why: string): ToolResult => ({ content: [{ type: "text", text: why }], isError: true });

const FIGURES =
  'Each figure is {"state":"known","amount":"<exact decimal>","currency":"DKK","source":"<record kind>"}, ' +
  '{"state":"missing","reason":"..."} or {"state":"withheld","reason":"role"} (the person\'s role doesn\'t read that kind). ' +
  "Never treat a missing or withheld figure as zero. An amount is in its currency, which may differ between projects: " +
  'never add amounts in different currencies (where change orders are in more than one, the sum is "mixed-currencies" ' +
  "and byCurrency gives each). Amounts are excl. VAT, except a payment plan's vat and totalInclVat. dg, percent and " +
  'retentionPercent are percentages, with no currency. "too-many-records": there were more records than one read takes. ' +
  "The cost so far and what is invoiced in the books are only in the Budgetark and e-conomic, so they are missing " +
  '("not-in-records"). Projects are given by number only, instalments and subcontracts by their place (n), and a number ' +
  "that reads as words is left out (null): no names, addresses or other words typed in Omnie. Approvals by role, never by name.";
const PAGE_NOTE = `A page is at most ${PAGE} projects; where there are more, pass its \`next\` as \`cursor\` for the next.`;

/** The tools offered (module 10b). */
export const TOOLS: readonly Tool[] = [
  {
    name: "list_projects",
    title: "List projects",
    description:
      "Every project with a record the person may read, by number: what is sold (the newest approved budget's revenue, DB and " +
      "DG), signed and pending change orders, the payment plan's planned, invoiced and still to invoice, and the newest stade " +
      "month's earned value and completion. The budget's revenue already includes the change orders it has taken in " +
      "(changeOrdersTakenIn), while changeOrders counts every signed one: don't add the two. notShown counts projects whose " +
      `number reads as words. ${PAGE_NOTE} ${FIGURES}`,
    inputSchema: {
      type: "object",
      properties: { cursor: { type: "string", description: "The `next` of the previous page, to read the one after." } },
      additionalProperties: false,
    },
    async call(agent, args, read) {
      return answered(await listProjects(read, agent.role, args.cursor));
    },
    tooLarge: "This page is too large to send. Ask for its projects one at a time with get_project.",
  },
  {
    name: "get_project",
    title: "Get a project",
    description:
      "One project by its number: its calculations, budgets (original and revisions, which are approved), change orders and " +
      "their sums, the payment plan with each instalment's state, the stade by month, and the subcontracts with their " +
      `newest ${INVOICES_LISTED} invoices each and their state. ${FIGURES}`,
    inputSchema: {
      type: "object",
      properties: { number: { type: "string", description: 'The project\'s number, as list_projects gives it ("017").' } },
      required: ["number"],
      additionalProperties: false,
    },
    async call(agent, args, read, today) {
      const number = args.number;
      if (typeof number !== "string" || number.trim() === "" || number.length > 40) return refused("Give the project's number.");
      const project = await getProject(read, agent.role, number.trim(), today);
      return project ? answered(project) : refused(`No project ${number.trim()} the person may read.`);
    },
    tooLarge: "This project's records are too many to send at once. list_projects gives its sums.",
  },
  {
    name: "in_and_out",
    title: "Money in and out by month",
    description:
      "Every project together, each currency on its own (byCurrency), by month from 11 back to 12 ahead: what the payment " +
      "plans invoiced, still have to invoice, and have overdue to invoice (dated before today, no invoice), and what " +
      "subcontractors' invoices were approved and are waiting or held, by the invoice's date. Also what is to invoice in the " +
      "next 30 days and what is overdue, and the instalments with no date. withheld and tooManyRecords name the kinds not " +
      `in the figures. ${FIGURES}`,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async call(agent, _args, read, today) {
      return answered(await inAndOutOf(read, agent.role, today));
    },
    tooLarge: "The months are too many to send at once.",
  },
  {
    name: "hours",
    title: "Hours by project and week",
    description:
      "Hours registered, as totals per project and week (each week from its Monday), never by person. By default the 12 " +
      "weeks up to this one; at most two years at once. A fitter's agent gets the fitter's own hours. Hours are as kept, " +
      "approved or not. project is null for a project whose number reads as words. weeks is a missing figure where a " +
      'month has more timesheets than one read takes ("too-many-records").',
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: 'The first week, by any day in it ("2026-10-05").' },
        to: { type: "string", description: "The last week, by any day in it." },
        project: { type: "string", description: "One project's number, to read only its hours." },
      },
      additionalProperties: false,
    },
    async call(agent, args, read, today) {
      return answered(await hoursOf(read, agent, args, today));
    },
    tooLarge: "The weeks are too many to send at once. Ask for fewer, or for one project.",
  },
];

const MCP = {
  bodyBytes: 64 * 1024,
  /** The most an answer may be (ADR-0011 §5): a project with every record kept fits well inside; list_projects pages. */
  answerBytes: 256 * 1024,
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
        serverInfo: { name: "omnie-project", title: "Omnie Project", version: "10b" },
        instructions:
          "Read-only: an organization's projects in Omnie Project, as the signed-in person may read them, and less. " +
          "People are not named. A figure missing or withheld is never zero. Nothing can be changed, approved or sent.",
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
      const store = storeOf(env, agent.orgId);
      if (!store) {
        log(deps, "mcp", { ...fields, tool: tool.name, result: "failed" });
        return rpcResult(id, refused("The organization's records can't be reached just now. Try again shortly."));
      }
      let result: ToolResult;
      try {
        result = await tool.call(agent, args, readView(store), danishDate(deps.now()));
      } catch {
        // The store failed to answer: said to the agent as the tool's error, and logged with whose call it was (§5).
        log(deps, "mcp", { ...fields, tool: tool.name, result: "failed" });
        return rpcResult(id, refused("The organization's records can't be read just now. Try again shortly."));
      }
      if (new TextEncoder().encode(JSON.stringify(result)).length > MCP.answerBytes) result = refused(tool.tooLarge);
      log(deps, "mcp", { ...fields, tool: tool.name, result: result.isError ? "refused" : "ok" });
      return rpcResult(id, result);
    }
    default:
      log(deps, "mcp", { ...fields, tool: "other", result: "refused" });
      return rpcError(id, -32601, "Method not found.");
  }
}
