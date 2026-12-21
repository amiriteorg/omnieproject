import type { ConnectRoute } from "./connect.ts";
import type { Deps } from "./env.ts";
import type { McpLogged } from "./mcp.ts";

/** What a log line may carry (ADR-0009 decision 4): IDs, the event, its result and the time, and the caller's address truncated. Nothing
 * else has a place in the type, so an email, a name, a token, a code or a challenge can't be logged by passing it in. */
export interface LogFields {
  user?: string | undefined;
  org?: string | undefined;
  /** The Connect route's name (W5), a fixed word, never the IDs in its path. */
  route?: ConnectRoute | undefined;
  /** Connect's status, or the one answered for it. */
  status?: number | undefined;
  result: "ok" | "refused" | "failed" | "limited" | "noop";
  /** A count (the 24-hour check's grants checked and left due, W4c): never an ID. */
  count?: number | undefined;
  /** An agent's registered client ID (module 10a, ADR-0011): a random ID the portal gave it, never its name. */
  client?: string | undefined;
  /** The MCP method or tool called (modules 10a and 10b), a fixed word: never its arguments or its answer. */
  tool?: McpLogged | undefined;
  ip?: string | undefined;
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function ipv4Octets(text: string): number[] | null {
  const m = IPV4.exec(text);
  if (!m) return null;
  const octets = m.slice(1).map(Number);
  return octets.every((o) => o <= 255) ? octets : null;
}

/** An IPv6 address as its eight 16-bit groups, `::` filled with zeros and a trailing dotted IPv4 turned into two groups; null if it is not one. */
function ipv6Groups(text: string): number[] | null {
  const bare = text.split("%")[0] ?? "";
  if (!/^[0-9a-fA-F:.]+$/.test(bare) || bare.split("::").length > 2) return null;
  const halves = bare.split("::");
  const part = (side: string): number[] | null => {
    if (side === "") return [];
    const out: number[] = [];
    const pieces = side.split(":");
    for (const [i, piece] of pieces.entries()) {
      if (piece.includes(".")) {
        const v4 = i === pieces.length - 1 ? ipv4Octets(piece) : null;
        if (!v4) return null;
        out.push(((v4[0] ?? 0) << 8) | (v4[1] ?? 0), ((v4[2] ?? 0) << 8) | (v4[3] ?? 0));
      } else if (/^[0-9a-fA-F]{1,4}$/.test(piece)) out.push(Number.parseInt(piece, 16));
      else return null;
    }
    return out;
  };
  const head = part(halves[0] ?? "");
  const tail = halves.length === 2 ? part(halves[1] ?? "") : [];
  if (!head || !tail) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - tail.length;
  return fill >= 1 ? [...head, ...new Array<number>(fill).fill(0), ...tail] : null;
}

/** 203.0.113.77 becomes 203.0.113.0. An IPv6 address is parsed to its eight groups and keeps its first 48 bits (2001:db8::5:1 becomes
 * 2001:db8:0::); an IPv4-mapped one (::ffff:203.0.113.77) is the IPv4 address's /24. Anything else is "unknown". */
export function truncateIp(ip: string | null): string {
  if (!ip) return "unknown";
  const v4 = ipv4Octets(ip);
  if (v4) return `${v4[0]}.${v4[1]}.${v4[2]}.0`;
  const groups = ipv6Groups(ip);
  if (!groups) return "unknown";
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return `${(groups[6] ?? 0) >> 8}.${(groups[6] ?? 0) & 255}.${(groups[7] ?? 0) >> 8}.0`;
  }
  return `${groups
    .slice(0, 3)
    .map((g) => g.toString(16))
    .join(":")}::`;
}

export function log(deps: Deps, event: string, fields: LogFields): void {
  console.log(JSON.stringify({ t: new Date(deps.now()).toISOString(), event, ...fields }));
}
