import { z } from "zod";

// Omnie Connect API, version 1: what Omnie Project may ask Omnie Connect for (CONTRACT-002; Omnie Project
// plan §4.3, ADR-0001, ADR-0002). This file is the contract's single source:
//   - contracts/openapi.v1.json is generated from it (`bun run contract`; CI checks it's current);
//   - Omnie Project vendors this exact file into packages/connect-client, pinned by SHA-256.
// It imports nothing but zod, so it compiles in both repositories.
//
// Rules of the contract:
//   - Read-only towards sources. Connect never writes to a source on Project's behalf. The one thing Project
//     can start is a connection for its own organization (connect sessions, 1.3.0), which writes nothing to
//     any source: the person connecting approves read access in the source themselves.
//   - Every response with source figures carries retrievedAt: when Connect read them from the source,
//     which may be up to 24 hours ago if they came from Connect's expiring cache (ADR-0002).
//   - Money is a decimal string (at most 18 integer and 12 fraction digits), never a JSON number.
//   - Source figures are never invented: an unreadable source is an error, never a zero.
//   - Within v1, changes are additive only: new endpoints, new optional fields, and new values only in
//     the enums marked "open". Anything else is v2.
//   - Authorization: `Authorization: Bearer <Omnie Project's service token>` and
//     `Omnie-Organization: <Project organization ID>`. Connect serves only connections bound to that
//     organization and answers 404 for any other, so nothing reveals that another tenant's data exists.

export const CONTRACT_VERSION = "1.4.0";

export const AmountString = z
  .string()
  .regex(/^-?(0|[1-9]\d{0,17})(\.\d{1,12})?$/)
  .describe("Decimal amount: at most 18 integer and 12 fraction digits");
export const IsoDate = z.iso.date().describe("Business date, YYYY-MM-DD");
export const IsoDateTime = z.iso.datetime().describe("UTC timestamp, ISO 8601");
export const CurrencyCode = z.enum(["DKK", "EUR", "SEK", "NOK"]);
const Id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

// An open value: the known ones are listed, and new ones may appear within v1. A client treats a value it
// doesn't know as unsupported, never as an invalid response.
const OpenValue = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/);

export const KNOWN_PROVIDERS = ["e-conomic"] as const;
export const Provider = z
  .union([z.enum(KNOWN_PROVIDERS), OpenValue])
  .describe("Open: e-conomic today; other values may appear within v1 and mean a provider this client doesn't know");

// What a connection can answer. Project shows what a source can't provide instead of a zero.
export const KNOWN_CAPABILITIES = ["projects", "project-to-date", "project-cost-totals", "project-invoiced", "project-entries", "project-invoices"] as const;
export const Capability = z
  .union([z.enum(KNOWN_CAPABILITIES), OpenValue])
  .describe("Open: other values may appear within v1 and mean a capability this client doesn't use");

export const ConnectionStatus = z.enum(["active", "needs_reconnect"]);

export const Connection = z.object({
  id: Id,
  provider: Provider,
  displayName: z.string().min(1).max(200).describe("The company's name in the source"),
  status: ConnectionStatus,
  capabilities: z.array(Capability),
  currency: CurrencyCode.describe("The source's base currency"),
  connectedAt: IsoDateTime,
  lastSuccessfulReadAt: IsoDateTime.nullable(),
});
export type Connection = z.infer<typeof Connection>;
export const ConnectionList = z.object({ items: z.array(Connection) });

// A project's figures from its start to now, as the source itself totals them (in e-conomic: the project
// card, from the project module's registrations). Excluding VAT, in the connection's currency. Only on
// connections with the "project-to-date" capability. A null figure means the source has none recorded for
// the project; Connect never turns it into a zero. Added in 1.2.0.
export const ProjectToDate = z.object({
  cost: AmountString.nullable().describe("Cost of everything registered on the project, at cost price"),
  invoiced: AmountString.nullable().describe("Invoiced for the project's registrations"),
  agreedPrice: AmountString.nullable().describe("A fixed price agreed with the customer, as the source records it"),
});
export type ProjectToDate = z.infer<typeof ProjectToDate>;

export const SourceProject = z.object({
  sourceProjectId: Id.describe("The source's own project identifier, e.g. the e-conomic project number"),
  number: z.string().min(1).max(64),
  name: z.string().max(300),
  closed: z.boolean(),
  toDate: ProjectToDate.optional().describe("Present with the project-to-date capability (1.2.0)"),
});
export const SourceProjectList = z.object({
  items: z.array(SourceProject),
  // The currency of every toDate figure; present whenever an item has toDate (1.2.0).
  currency: CurrencyCode.optional(),
  retrievedAt: IsoDateTime,
});

// Inclusive business dates.
export const Period = z.object({ from: IsoDate, to: IsoDate });

// Enough to notice later changes to a closed period, never the amounts (ADR-0002 decision 6).
export const Fingerprint = z.object({
  entryCount: z.number().int().nonnegative(),
  highestEntryNumber: z.number().int().nonnegative().nullable(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

// Entries without a cost type are a line of their own, never dropped (FIN-011).
export const CostTypeTotal = z.object({
  costTypeNumber: z.string().max(32).nullable(),
  costTypeName: z.string().max(200).nullable(),
  amount: AmountString,
});

// A project's booked cost for a period, by cost type. How a source computes it is the adapter's job and is
// verified against real data before it ships: in e-conomic, project-tagged ledger entries don't add up to
// the project card (Omnie Project docs/discovery/economic-project-data.md).
export const ProjectCostTotals = z.object({
  connectionId: Id,
  sourceProjectId: Id,
  period: Period,
  currency: CurrencyCode,
  vat: z.literal("excl"),
  lines: z.array(CostTypeTotal),
  total: AmountString,
  fingerprint: Fingerprint,
  retrievedAt: IsoDateTime,
});
export type ProjectCostTotals = z.infer<typeof ProjectCostTotals>;

// Net invoiced for a project and period: invoices minus credit notes.
export const ProjectInvoiced = z.object({
  connectionId: Id,
  sourceProjectId: Id,
  period: Period,
  currency: CurrencyCode,
  vat: z.literal("excl"),
  netInvoiced: AmountString,
  invoiceCount: z.number().int().nonnegative(),
  retrievedAt: IsoDateTime,
});
export type ProjectInvoiced = z.infer<typeof ProjectInvoiced>;

// A project's invoices and credit notes for a period, one by one (1.4.0): what a payment plan needs to tell an
// instalment that is paid from one that is open or overdue. Nothing about the customer. Every amount is in the
// connection's currency, converted as the source converted it; a credit note's are negative. Whether an invoice is
// paid, and whether it is late, is Project's to say from remainder and dueDate: Connect passes on what the source has.
export const SourceInvoice = z.object({
  number: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).describe("The invoice's number in the source, as printed on it"),
  date: IsoDate.describe("The invoice date"),
  dueDate: IsoDate.nullable().describe("When it falls due, as the source has it; null where the source has none"),
  netAmount: AmountString.describe("Excluding VAT"),
  grossAmount: AmountString.describe("Including VAT"),
  remainder: AmountString.describe("Still to be paid, including VAT, as the source has it: 0 once it is settled"),
});
export type SourceInvoice = z.infer<typeof SourceInvoice>;
export const ProjectInvoices = z.object({
  connectionId: Id,
  sourceProjectId: Id,
  period: Period,
  currency: CurrencyCode,
  items: z.array(SourceInvoice).max(1000).describe("By number, lowest first"),
  retrievedAt: IsoDateTime,
});
export type ProjectInvoices = z.infer<typeof ProjectInvoices>;

// Drill-down to the entries behind a total (FIN-012). Entry text can contain personal data; Project
// shows it and never stores it (ADR-0002).
export const SourceEntry = z.object({
  entryNumber: z.number().int().nonnegative(),
  date: IsoDate,
  accountNumber: z.number().int().nonnegative(),
  costTypeNumber: z.string().max(32).nullable(),
  text: z.string().max(500),
  amount: AmountString,
});
export const ProjectEntries = z.object({
  connectionId: Id,
  sourceProjectId: Id,
  period: Period,
  currency: CurrencyCode,
  vat: z.literal("excl"),
  items: z.array(SourceEntry).max(1000),
  nextCursor: z.string().max(200).nullable(),
  retrievedAt: IsoDateTime,
});

// source_unavailable and rate_limited are temporary: Project shows the figure as unavailable and may try
// again after retryAfterSeconds. needs_reconnect means an administrator must reconnect in Connect.
export const ErrorCode = z.enum([
  "unauthorized",
  "not_found",
  "bad_request",
  "capability_missing",
  "needs_reconnect",
  "source_unavailable",
  "rate_limited",
  "internal",
]);
export const ErrorBody = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string().max(500),
    retryAfterSeconds: z.number().int().positive().optional(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

// The period every figure endpoint takes. Any length: Connect pages through the source itself, so a
// project's figures from its start to date are one request.
export const PeriodQuery = z.object({ from: IsoDate, to: IsoDate });
export const EntriesQuery = PeriodQuery.extend({ cursor: z.string().max(200).optional() });

// A connection started from Omnie Project for its organization (1.3.0). The consent page names the organization: the
// name the operator set for it in Connect when there is one, else the name Project sends (1.3.1). Project opens `url`
// in the person's browser; they approve read access in the
// source there, and Connect binds the new connection to the organization that asked. The link is used once and
// expires at `expiresAt` (15 minutes).
// No control characters, and none of the invisible or direction-changing ones a name could hide behind (soft
// hyphen, zero-width characters, bidirectional marks, embeddings, overrides and isolates, word joiners, BOM), and
// something besides white space. Written out rather than as \p{Cc}, so the OpenAPI pattern means the same
// without Unicode mode.
const HIDDEN = "\\u0000-\\u001F\\u007F-\\u009F\\u00AD\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF";
export const ConnectSessionRequest = z.object({
  organizationName: z
    .string()
    .min(1)
    .max(200)
    .regex(new RegExp(`^[^${HIDDEN}]*[^${HIDDEN}\\s][^${HIDDEN}]*$`))
    .describe(
      "The organization's name in Omnie Project. The person who connects is shown the name the operator set for the organization in Connect when there is one, and this name only when there isn't",
    ),
});
export type ConnectSessionRequest = z.infer<typeof ConnectSessionRequest>;

export const ConnectSession = z.object({
  id: Id.describe("Not a secret: what Project asks for the session's status with"),
  url: z
    .string()
    .regex(/^https?:\/\/[!-~]{1,500}$/)
    .describe("Open this in the person's browser. It carries the link's secret: don't log or store it"),
  expiresAt: IsoDateTime,
});
export type ConnectSession = z.infer<typeof ConnectSession>;

// pending: not closed yet, and still open. connected: closed with a connection; connectionId is the connection it
// made (null if that connection has been removed since). expired: closed without a connection. failed: the
// person connected an agreement the organization can't use (its base currency isn't supported); Connect told
// them why, and connectionId is null.
export const ConnectSessionState = z.enum(["pending", "connected", "expired", "failed"]);
export const ConnectSessionStatus = z.object({
  status: ConnectSessionState,
  connectionId: Id.nullable(),
  expiresAt: IsoDateTime,
});
export type ConnectSessionStatus = z.infer<typeof ConnectSessionStatus>;

export const ENDPOINTS = {
  listConnections: {
    method: "GET",
    path: "/v1/connections",
    summary: "Connections bound to the organization",
    response: ConnectionList,
  },
  listSourceProjects: {
    method: "GET",
    path: "/v1/connections/{connectionId}/projects",
    summary: "The source's projects, with their figures to date where the connection has project-to-date",
    capability: "projects",
    response: SourceProjectList,
  },
  projectCostTotals: {
    method: "GET",
    path: "/v1/connections/{connectionId}/projects/{sourceProjectId}/cost-totals",
    summary: "Booked cost for a period, by cost type, with a close fingerprint",
    capability: "project-cost-totals",
    query: PeriodQuery,
    response: ProjectCostTotals,
  },
  projectInvoiced: {
    method: "GET",
    path: "/v1/connections/{connectionId}/projects/{sourceProjectId}/invoiced",
    summary: "Net invoiced for a period",
    capability: "project-invoiced",
    query: PeriodQuery,
    response: ProjectInvoiced,
  },
  projectInvoices: {
    method: "GET",
    path: "/v1/connections/{connectionId}/projects/{sourceProjectId}/invoices",
    summary: "The invoices and credit notes for a period, one by one, with what is still to be paid (1.4.0)",
    capability: "project-invoices",
    query: PeriodQuery,
    response: ProjectInvoices,
  },
  projectEntries: {
    method: "GET",
    path: "/v1/connections/{connectionId}/projects/{sourceProjectId}/entries",
    summary: "The booked entries behind the totals, 1,000 per page",
    capability: "project-entries",
    query: EntriesQuery,
    response: ProjectEntries,
  },
  createConnectSession: {
    method: "POST",
    path: "/v1/connect-sessions",
    summary: "Start a connection for the organization: a link to open in the person's browser (1.3.0)",
    request: ConnectSessionRequest,
    response: ConnectSession,
    errors: {
      "400": "bad_request: invalid body or organization",
      "401": "unauthorized: missing or invalid service token",
      "500": "internal",
      "503": "source_unavailable: connecting isn't open on this Connect, or not yet for this organization (an organization's own token starts connections once the operator has set its name)",
    },
  },
  connectSession: {
    method: "GET",
    path: "/v1/connect-sessions/{sessionId}",
    summary: "Whether a connection started from Omnie Project has been made (1.3.0)",
    response: ConnectSessionStatus,
    errors: {
      "400": "bad_request: invalid organization",
      "401": "unauthorized: missing or invalid service token",
      "404": "not_found: no such connect session for this organization",
      "500": "internal",
    },
  },
} as const;
