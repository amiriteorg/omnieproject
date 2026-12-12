import type { Deps } from "./env.ts";

/** What a log line may carry (ADR-0009 decision 4): IDs, the event, its result and the time, and the caller's address truncated. Nothing
 * else has a place in the type, so an email, a name, a token, a code or a challenge can't be logged by passing it in. */
export interface LogFields {
  user?: string | undefined;
  org?: string | undefined;
  result: "ok" | "refused" | "failed" | "limited" | "noop";
  ip?: string | undefined;
}

/** 203.0.113.77 becomes 203.0.113.0; an IPv6 address keeps its first 48 bits. */
export function truncateIp(ip: string | null): string {
  if (!ip) return "unknown";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return `${ip.split(".").slice(0, 3).join(".")}.0`;
  if (ip.includes(":")) {
    const groups = ip.split(":").filter((g) => g !== "");
    return `${groups.slice(0, 3).join(":")}::`;
  }
  return "unknown";
}

export function log(deps: Deps, event: string, fields: LogFields): void {
  console.log(JSON.stringify({ t: new Date(deps.now()).toISOString(), event, ...fields }));
}
