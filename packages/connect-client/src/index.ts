// Wiring: pass the runtime's fetch through a one-line adapter, e.g.
//   new ConnectClient({ ..., fetch: (url, init) => fetch(url, init as RequestInit) })
export type { SourceLink } from "@omnie/domain";
export { ALL_TIME_FROM, ConnectAccountingSource, type ConnectAccountingSourceOptions } from "./accounting-source.ts";
export {
  ConnectClient,
  type ConnectClientOptions,
  type ConnectError,
  type ConnectResult,
  type FetchLike,
  type FetchResponse,
} from "./client.ts";
// The vendored contract itself, for callers that need its types.
export * as contract from "./contract.ts";
