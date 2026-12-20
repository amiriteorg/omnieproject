// What the Connect contract accepts, written by zod for the Rust types to replay (ADR-0008 decision 4).
//
//   bun scripts/contract-cases.ts           writes crates/omnie-core/tests/contract-cases.json
//   bun scripts/contract-cases.ts --check   fails if the file isn't what zod says today (CI runs this)
//
// Each case is a JSON value, the schema it's checked against, whether zod accepts it, and, for an accepted
// object, what zod makes of it (unknown fields dropped). crates/omnie-core/tests/contract_cases.rs replays
// every case and expects the same verdict and the same parsed value.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { z } from "zod";
import * as contract from "../packages/connect-client/src/contract.ts";

const OUT = "crates/omnie-core/tests/contract-cases.json";
const CONTRACT = "packages/connect-client/src/contract.ts";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
interface Case {
  schema: string;
  name: string;
  value: Json;
  // Long lists are written once: the one-item array at `path` stands for `count` copies of its item.
  repeat?: { path: (string | number)[]; count: number };
  valid: boolean;
  parsed?: Json;
}

const SCHEMAS = {
  AmountString: contract.AmountString,
  IsoDate: contract.IsoDate,
  IsoDateTime: contract.IsoDateTime,
  ConnectionList: contract.ConnectionList,
  SourceProjectList: contract.SourceProjectList,
  ProjectCostTotals: contract.ProjectCostTotals,
  ProjectInvoiced: contract.ProjectInvoiced,
  ProjectEntries: contract.ProjectEntries,
  ProjectInvoices: contract.ProjectInvoices,
  ErrorBody: contract.ErrorBody,
  ConnectSessionRequest: contract.ConnectSessionRequest,
  ConnectSession: contract.ConnectSession,
  ConnectSessionStatus: contract.ConnectSessionStatus,
} satisfies Record<string, z.ZodType>;
type SchemaName = keyof typeof SCHEMAS;

const cases: Case[] = [];
const add = (schema: SchemaName, name: string, value: Json, parsedToo = true) => {
  const result = SCHEMAS[schema].safeParse(value);
  const entry: Case = { schema, name, value, valid: result.success };
  if (result.success && parsedToo) entry.parsed = JSON.parse(JSON.stringify(result.data)) as Json;
  cases.push(entry);
};
const clone = <T extends Json>(value: T): T => structuredClone(value);
const repeated = (base: Json, path: (string | number)[], count: number): Json => {
  let node = base as Record<string | number, Json>;
  for (const key of path) node = node[key] as Record<string | number, Json>;
  const [item] = node as unknown as Json[];
  return variant(
    base,
    path,
    Array.from({ length: count }, () => clone(item as Json)),
  );
};
const addRepeated = (schema: SchemaName, name: string, value: Json, path: (string | number)[], count: number) => {
  const result = SCHEMAS[schema].safeParse(repeated(value, path, count));
  cases.push({ schema, name, value, repeat: { path, count }, valid: result.success });
};
// A copy of `base` with `path` set to `value`, or removed when `value` is undefined.
const variant = (base: Json, path: (string | number)[], value: Json | undefined): Json => {
  const copy = clone(base);
  let node = copy as Record<string | number, Json>;
  for (const key of path.slice(0, -1)) node = node[key] as Record<string | number, Json>;
  const last = path[path.length - 1] as string | number;
  if (value === undefined) delete node[last];
  else node[last] = value;
  return copy;
};

// Scalars. Their parsed value isn't compared: the Rust amount writes its canonical form.
for (const value of [
  "0",
  "-0",
  "12",
  "-50000.25",
  "1.50",
  "0.000000000001",
  "999999999999999999.999999999999",
  "-999999999999999999.999999999999",
  "1000000000000000000",
  "1.0000000000001",
  "",
  "-",
  ".5",
  "1.",
  "+1",
  " 1",
  "01",
  "1e3",
  "1,5",
  "١",
  12.5,
  null,
] as Json[]) {
  add("AmountString", JSON.stringify(value), value, false);
}
for (const value of [
  "2026-12-06",
  "2024-02-29",
  "2000-02-29",
  "0000-02-29",
  "2026-02-29",
  "1900-02-29",
  "2026-13-01",
  "2026-04-31",
  "2026-1-01",
  "20261206",
  20261206,
] as Json[]) {
  add("IsoDate", JSON.stringify(value), value, false);
}
for (const value of [
  "2026-12-06T10:00:00Z",
  "2026-12-06T10:00:00.123456789Z",
  "2024-02-29T23:59:59.999Z",
  "0000-01-01T00:00:00Z",
  "2026-12-06T10:00Z",
  "2026-12-06T10:00:00+01:00",
  "2026-12-06T24:00:00Z",
  "2026-12-06T10:00:60Z",
  "2026-02-29T10:00:00Z",
  "2026-12-06t10:00:00z",
  "2026-12-06T10:00:00.Z",
  "2026-12-06 10:00:00Z",
] as Json[]) {
  add("IsoDateTime", JSON.stringify(value), value, false);
}

// Connections.
const connection: Json = {
  id: "e-conomic-1234567",
  provider: "e-conomic",
  displayName: "Eksempel Byg ApS",
  status: "active",
  capabilities: ["projects", "project-to-date"],
  currency: "DKK",
  connectedAt: "2026-11-01T09:30:00.000Z",
  lastSuccessfulReadAt: null,
};
const connections = (item: Json): Json => ({ items: [item] });
add("ConnectionList", "a connection", connections(connection));
add("ConnectionList", "no connections", { items: [] });
add("ConnectionList", "a read time", connections(variant(connection, ["lastSuccessfulReadAt"], "2026-12-06T10:00:00Z")));
add("ConnectionList", "an unknown field is dropped", connections(variant(connection, ["region"], "eu")));
add("ConnectionList", "an unknown capability", connections(variant(connection, ["capabilities"], ["projects", "project-budget-2"])));
add("ConnectionList", "an unknown provider", connections(variant(connection, ["provider"], "dinero")));
add("ConnectionList", "needs reconnect", connections(variant(connection, ["status"], "needs_reconnect")));
add("ConnectionList", "a 200-character name", connections(variant(connection, ["displayName"], "x".repeat(200))));
add("ConnectionList", "a name of 200 code points in 400 UTF-16 units", connections(variant(connection, ["displayName"], "😀".repeat(200))));
for (const field of ["id", "provider", "displayName", "status", "capabilities", "currency", "connectedAt", "lastSuccessfulReadAt"]) {
  add("ConnectionList", `without ${field}`, connections(variant(connection, [field], undefined)));
}
for (const [field, value] of [
  ["id", ""],
  ["id", "a/b"],
  ["id", "x".repeat(65)],
  ["provider", "E-conomic"],
  ["provider", "-x"],
  ["displayName", ""],
  ["displayName", "x".repeat(201)],
  ["status", "paused"],
  ["capabilities", ["Projects"]],
  ["capabilities", "projects"],
  ["currency", "USD"],
  ["connectedAt", "2026-11-01"],
  ["connectedAt", null],
] as [string, Json][]) {
  add("ConnectionList", `${field} ${JSON.stringify(value).slice(0, 30)}`, connections(variant(connection, [field], value)));
}

// Source projects.
const project: Json = {
  sourceProjectId: "17",
  number: "17",
  name: "Altaner, Eksempelvej 4",
  closed: false,
  toDate: { cost: "125000.5", invoiced: "100000", agreedPrice: null },
};
const projects: Json = { items: [project], currency: "DKK", retrievedAt: "2026-12-06T10:00:00.000Z" };
add("SourceProjectList", "a project with figures to date", projects);
add("SourceProjectList", "a project without figures", {
  items: [variant(project, ["toDate"], undefined)],
  retrievedAt: "2026-12-06T10:00:00Z",
});
add("SourceProjectList", "no projects", { items: [], retrievedAt: "2026-12-06T10:00:00Z" });
add("SourceProjectList", "all figures null", variant(projects, ["items", 0, "toDate"], { cost: null, invoiced: null, agreedPrice: null }));
add("SourceProjectList", "toDate null", variant(projects, ["items", 0, "toDate"], null));
add("SourceProjectList", "currency null", variant(projects, ["currency"], null));
add("SourceProjectList", "without retrievedAt", variant(projects, ["retrievedAt"], undefined));
add("SourceProjectList", "a figure missing", variant(projects, ["items", 0, "toDate", "agreedPrice"], undefined));
add("SourceProjectList", "a figure as a number", variant(projects, ["items", 0, "toDate", "cost"], 125000.5));
add("SourceProjectList", "a figure with a comma", variant(projects, ["items", 0, "toDate", "cost"], "125000,5"));
add("SourceProjectList", "an empty number", variant(projects, ["items", 0, "number"], ""));
add("SourceProjectList", "a 64-character number", variant(projects, ["items", 0, "number"], "9".repeat(64)));
add("SourceProjectList", "a 65-character number", variant(projects, ["items", 0, "number"], "9".repeat(65)));
add("SourceProjectList", "an empty name", variant(projects, ["items", 0, "name"], ""));
add("SourceProjectList", "a 301-character name", variant(projects, ["items", 0, "name"], "x".repeat(301)));
add("SourceProjectList", "closed as a string", variant(projects, ["items", 0, "closed"], "false"));
add("SourceProjectList", "an unknown field in toDate is dropped", variant(projects, ["items", 0, "toDate", "budget"], "1"));

// Figures for a period.
const fingerprint: Json = { entryCount: 3, highestEntryNumber: 1042, sha256: "a".repeat(64) };
const costTotals: Json = {
  connectionId: "e-conomic-1234567",
  sourceProjectId: "17",
  period: { from: "2026-01-01", to: "2026-11-30" },
  currency: "DKK",
  vat: "excl",
  lines: [
    { costTypeNumber: "1", costTypeName: "Materialer", amount: "1000.25" },
    { costTypeNumber: null, costTypeName: null, amount: "-5" },
  ],
  total: "995.25",
  fingerprint,
  retrievedAt: "2026-12-06T10:00:00Z",
};
add("ProjectCostTotals", "cost totals", costTotals);
add(
  "ProjectCostTotals",
  "no entries",
  variant(variant(costTotals, ["lines"], []), ["fingerprint"], { entryCount: 0, highestEntryNumber: null, sha256: "0".repeat(64) }),
);
add("ProjectCostTotals", "vat incl", variant(costTotals, ["vat"], "incl"));
add("ProjectCostTotals", "an upper-case hash", variant(costTotals, ["fingerprint", "sha256"], "A".repeat(64)));
add("ProjectCostTotals", "a short hash", variant(costTotals, ["fingerprint", "sha256"], "a".repeat(63)));
add("ProjectCostTotals", "a negative count", variant(costTotals, ["fingerprint", "entryCount"], -1));
add("ProjectCostTotals", "a fractional count", variant(costTotals, ["fingerprint", "entryCount"], 1.5));
add("ProjectCostTotals", "the largest safe count", variant(costTotals, ["fingerprint", "entryCount"], 2 ** 53 - 1));
add("ProjectCostTotals", "a count past the safe range", variant(costTotals, ["fingerprint", "entryCount"], 2 ** 53));
add("ProjectCostTotals", "a 33-character cost type", variant(costTotals, ["lines", 0, "costTypeNumber"], "9".repeat(33)));
add("ProjectCostTotals", "a cost type name missing", variant(costTotals, ["lines", 0, "costTypeName"], undefined));
add("ProjectCostTotals", "an impossible period date", variant(costTotals, ["period", "to"], "2026-11-31"));

const invoiced: Json = {
  connectionId: "e-conomic-1234567",
  sourceProjectId: "17",
  period: { from: "2026-01-01", to: "2026-11-30" },
  currency: "EUR",
  vat: "excl",
  netInvoiced: "-1200",
  invoiceCount: 2,
  retrievedAt: "2026-12-06T10:00:00Z",
};
add("ProjectInvoiced", "net invoiced", invoiced);
add("ProjectInvoiced", "invoice count as a string", variant(invoiced, ["invoiceCount"], "2"));
add("ProjectInvoiced", "an unknown currency", variant(invoiced, ["currency"], "GBP"));

// A project's invoices one by one (1.4.0).
const invoice: Json = {
  number: "553",
  date: "2026-11-02",
  dueDate: "2026-11-10",
  netAmount: "4000",
  grossAmount: "5000",
  remainder: "1250.5",
};
const invoices: Json = {
  connectionId: "e-conomic-1234567",
  sourceProjectId: "17",
  period: { from: "2026-01-01", to: "2026-11-30" },
  currency: "DKK",
  items: [invoice],
  retrievedAt: "2026-12-06T10:00:00Z",
};
add("ProjectInvoices", "invoices", invoices);
add("ProjectInvoices", "none", variant(invoices, ["items"], []));
add("ProjectInvoices", "a due date of null", variant(invoices, ["items", 0, "dueDate"], null));
add("ProjectInvoices", "without dueDate", variant(invoices, ["items", 0, "dueDate"], undefined));
add(
  "ProjectInvoices",
  "a credit note",
  variant(variant(invoices, ["items", 0, "netAmount"], "-400.25"), ["items", 0, "grossAmount"], "-500.31"),
);
add("ProjectInvoices", "a remainder as a number", variant(invoices, ["items", 0, "remainder"], 1250.5));
add("ProjectInvoices", "without remainder", variant(invoices, ["items", 0, "remainder"], undefined));
add("ProjectInvoices", "a number with a space", variant(invoices, ["items", 0, "number"], "55 3"));
add("ProjectInvoices", "an empty number", variant(invoices, ["items", 0, "number"], ""));
add("ProjectInvoices", "a due date that isn't one", variant(invoices, ["items", 0, "dueDate"], "10.11.2026"));
add("ProjectInvoices", "an unknown currency", variant(invoices, ["currency"], "GBP"));
add("ProjectInvoices", "an unknown field", variant(invoices, ["items", 0, "customer"], "Kunde ApS"));
addRepeated("ProjectInvoices", "1,000 invoices", invoices, ["items"], 1000);
addRepeated("ProjectInvoices", "1,001 invoices", invoices, ["items"], 1001);

const entry: Json = {
  entryNumber: 1042,
  date: "2026-11-30",
  accountNumber: 2210,
  costTypeNumber: "1",
  text: "Faktura 553",
  amount: "1000.25",
};
const entries: Json = {
  connectionId: "e-conomic-1234567",
  sourceProjectId: "17",
  period: { from: "2026-01-01", to: "2026-11-30" },
  currency: "DKK",
  vat: "excl",
  items: [entry],
  nextCursor: null,
  retrievedAt: "2026-12-06T10:00:00Z",
};
add("ProjectEntries", "entries", entries);
add("ProjectEntries", "a next page", variant(entries, ["nextCursor"], "c".repeat(200)));
add("ProjectEntries", "a cursor too long", variant(entries, ["nextCursor"], "c".repeat(201)));
add("ProjectEntries", "without nextCursor", variant(entries, ["nextCursor"], undefined));
addRepeated("ProjectEntries", "1,000 entries", entries, ["items"], 1000);
addRepeated("ProjectEntries", "1,001 entries", entries, ["items"], 1001);
add("ProjectEntries", "a 500-character text", variant(entries, ["items", 0, "text"], "t".repeat(500)));
add("ProjectEntries", "a 501-character text", variant(entries, ["items", 0, "text"], "t".repeat(501)));

// Shapes serde would take and zod refuses: a struct as an array of its fields, an enum value as a map.
add("ConnectionList", "a connection as an array", { items: [Object.values(connection as Record<string, Json>)] });
add("ConnectionList", "status as a map", connections(variant(connection, ["status"], { active: null })));
add("ConnectionList", "currency as a map", connections(variant(connection, ["currency"], { DKK: null })));
add("SourceProjectList", "toDate as an array", variant(projects, ["items", 0, "toDate"], ["125000.5", "100000", null]));
add("SourceProjectList", "the list as an array", [[project], "DKK", "2026-12-06T10:00:00Z"]);
add("ProjectCostTotals", "period as an array", variant(costTotals, ["period"], ["2026-01-01", "2026-11-30"]));
add("ProjectCostTotals", "vat as a map", variant(costTotals, ["vat"], { excl: null }));
add("ProjectCostTotals", "fingerprint as an array", variant(costTotals, ["fingerprint"], [3, 1042, "a".repeat(64)]));
add("ProjectInvoiced", "the answer as an array", Object.values(invoiced as Record<string, Json>));

// Errors.
const error: Json = { error: { code: "rate_limited", message: "Try again shortly", retryAfterSeconds: 30 } };
add("ErrorBody", "rate limited", error);
add("ErrorBody", "without retryAfterSeconds", variant(error, ["error", "retryAfterSeconds"], undefined));
add("ErrorBody", "an empty message", variant(error, ["error", "message"], ""));
for (const code of [
  "unauthorized",
  "not_found",
  "bad_request",
  "capability_missing",
  "needs_reconnect",
  "source_unavailable",
  "internal",
  "teapot",
]) {
  add("ErrorBody", `code ${code}`, variant(error, ["error", "code"], code));
}
for (const retry of [0, -1, 1.5, null, "30"] as Json[]) {
  add("ErrorBody", `retryAfterSeconds ${JSON.stringify(retry)}`, variant(error, ["error", "retryAfterSeconds"], retry));
}
add("ErrorBody", "a 501-character message", variant(error, ["error", "message"], "m".repeat(501)));
add("ErrorBody", "the error as an array", { error: ["rate_limited", "m", 30] });
add("ErrorBody", "code as a map", variant(error, ["error", "code"], { rate_limited: null }));

// A case's name for a text: its first code points, those outside printable ASCII as U+XXXX, and its length.
const label = (text: string) => {
  const shown = [...text]
    .slice(0, 8)
    .map((c) => (/^[ -~]$/.test(c) ? c : `U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`))
    .join(" ");
  const length = [...text].length;
  return `"${shown}"${length > 8 ? ` (${length} code points)` : ""}`;
};

// Connect sessions (1.3.0). Project sends the request, so the organization name's rules must hold on both sides.
add("ConnectSessionRequest", "a name", { organizationName: "Altan & Co ApS" });
add("ConnectSessionRequest", "an unknown field is dropped", { organizationName: "Altan", locale: "da" });
add("ConnectSessionRequest", "no name", {});
for (const name of [7, null, ["Altan"]] as Json[])
  add("ConnectSessionRequest", `the name as ${JSON.stringify(name)}`, { organizationName: name });
for (const name of [
  ...["Ø", " a ", "a b", "😀", "x".repeat(200), "€".repeat(200), "😀".repeat(200), "a\u00A0b", "a\u2028b", "\u05D0\u05D1"],
  ...["", " ", "\t", "\u00A0", "\u1680", "\u3000", "\u2028", "\uFEFF", "a\uFEFFb", "a\nb", "a\u0000b", "a\u007F", "a\u0085", "a\u009F"],
  ...["x\u00ADy", "\u200B", "a\u200Bb", "a\u200Fb", "\u202Aa", "\u202Eabc", "a\u2060b", "a\u2064b", "a\u2066b", "a\u2069b"],
  ...["x".repeat(201), "😀".repeat(201), "a\u2065b", "a\u2070b", "a\u200Ab"],
]) {
  add("ConnectSessionRequest", `the name ${label(name)}`, { organizationName: name });
}
const session: Json = {
  id: "AbCdEfGhIjKlMnOpQrStUv",
  url: `https://e-conomic.omnie.dk/connect?link=${"a".repeat(43)}`,
  expiresAt: "2026-12-06T10:15:00.000Z",
};
add("ConnectSession", "a session", session);
add("ConnectSession", "an unknown field is dropped", variant(session, ["region"], "eu"));
add("ConnectSession", "an id with a slash", variant(session, ["id"], "a/b"));
add("ConnectSession", "a 65-character id", variant(session, ["id"], "a".repeat(65)));
add("ConnectSession", "no expiry", variant(session, ["expiresAt"], undefined));
for (const url of [
  "http://localhost:8787/connect?link=x",
  `https://${"a".repeat(500)}`,
  `https://${"a".repeat(501)}`,
  "https://",
  "javascript:alert(1)",
  "https://e-conomic.omnie.dk/a b",
  "https://e-conomic.omnie.dk/ø",
  "HTTPS://e-conomic.omnie.dk/",
  "ftp://e-conomic.omnie.dk/",
] as Json[]) {
  add("ConnectSession", `url ${label(String(url))}`, variant(session, ["url"], url));
}
const sessionStatus: Json = { status: "connected", connectionId: "e-conomic-777", expiresAt: "2026-12-06T10:15:00.000Z" };
for (const status of ["pending", "connected", "expired", "failed", "done", "Connected", ""] as Json[]) {
  add("ConnectSessionStatus", `status ${JSON.stringify(status)}`, variant(sessionStatus, ["status"], status));
}
add("ConnectSessionStatus", "no connection", variant(sessionStatus, ["connectionId"], null));
add("ConnectSessionStatus", "connectionId left out", variant(sessionStatus, ["connectionId"], undefined));
add("ConnectSessionStatus", "a connection id with a space", variant(sessionStatus, ["connectionId"], "a b"));
add("ConnectSessionStatus", "an unknown field is dropped", variant(sessionStatus, ["region"], "eu"));

// One case per line keeps the file small and its diffs readable.
const sha = createHash("sha256").update(readFileSync(CONTRACT)).digest("hex");
const output = `{"contractVersion":${JSON.stringify(contract.CONTRACT_VERSION)},"contractSha256":"${sha}","cases":[\n${cases
  .map((c) => JSON.stringify(c))
  .join(",\n")}\n]}\n`;

if (process.argv[2] === "--check") {
  let current = "";
  try {
    current = readFileSync(OUT, "utf8");
  } catch {}
  if (current !== output) {
    console.error(`${OUT} isn't what zod says about the contract today. Run: bun scripts/contract-cases.ts`);
    process.exit(1);
  }
  console.log(`${OUT}: ${cases.length} cases, current`);
} else {
  writeFileSync(OUT, output);
  console.log(`${OUT}: ${cases.length} cases written`);
}
