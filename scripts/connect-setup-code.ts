// Makes an Omnie Connect setup code, which a person pastes in the desktop app's Kilder instead of placing
// connect.json and connect-token by hand (apps/desktop/src-tauri/src/setup.rs reads it).
//
//   bun scripts/connect-setup-code.ts --url https://e-conomic.omnie.dk --organization <uuid> \
//     --token-file <path> [--name "Firma ApS"] [--any-organization]
//
// The token is read from a file (never an argument, which would land in the shell's history and the process list)
// and goes only into the code, which is printed. The code holds that key: hand it over as you would the key itself,
// and only to someone who may read through it.
//
// Use the organization's own token (Connect's `omnie-pt-…`, issued per organization: Omnie Connect's README), which
// reads, and starts connections for, that organization alone. Omnie Project's service token reads any organization
// whose ID it is given, so the script refuses it unless told `--any-organization`: a code with it is for your own
// machines only.
//
// Every value is checked as the app checks it (setup.rs, omnie-connect's client.rs), so a code made here is one the
// app takes.
import { readFileSync } from "node:fs";

const PREFIX = "omnie-connect-1.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN = /^[A-Za-z0-9._~+/=-]{32,512}$/;
// As client.rs's valid_base_url: a lowercase host, an optional port, no user or path.
const URL_FORM = /^https:\/\/[a-z0-9.-]+(:[0-9]{1,5})?\/?$/;
// As OrganizationName in omnie-core: 1 to 200 characters, not only white space, none that are hidden or control.
const HIDDEN = /[\p{Cc}\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/u;

export interface CodeInput {
  url: string;
  organizationId: string;
  /** As read from the token file; surrounding white space is trimmed. */
  token: string;
  organizationName?: string;
  /** Allow a token that isn't an organization's own (the service token, which reads any organization). */
  anyOrganization?: boolean;
}

/** The setup code for these settings, or why there is none: every value checked as the app checks it. */
export function makeCode(input: CodeInput): { ok: true; code: string } | { ok: false; message: string } {
  const fail = (message: string) => ({ ok: false as const, message });
  const { url, organizationId, organizationName } = input;
  const port = Number(/:([0-9]+)\/?$/.exec(url)?.[1] ?? 443);
  if (!URL_FORM.test(url) || port < 1 || port > 65535) return fail("--url must be https:// and Connect's address alone, in lowercase");
  if (!UUID.test(organizationId)) return fail("--organization must be a lowercase UUID");
  if (
    organizationName !== undefined &&
    ([...organizationName].length > 200 || organizationName.trim() === "" || HIDDEN.test(organizationName))
  ) {
    return fail("--name must be the organization's name: 1 to 200 characters, none hidden");
  }
  const token = input.token.trim();
  if (!TOKEN.test(token)) return fail("the token file doesn't hold a token");
  if (!token.startsWith("omnie-pt-") && !input.anyOrganization) {
    return fail(
      "that isn't an organization's own token (omnie-pt-…): it would read every organization. Issue one for this organization in Omnie Connect, or pass --any-organization for a code for your own machines only",
    );
  }
  const body = JSON.stringify({ url: url.replace(/\/$/, ""), organizationId, token, ...(organizationName ? { organizationName } : {}) });
  return { ok: true, code: PREFIX + Buffer.from(body, "utf8").toString("base64url") };
}

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

function arg(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const value = argv[i + 1];
  // A missing value would otherwise take the next option's name.
  if (value === undefined || value.startsWith("--")) fail(`--${name} needs a value`);
  return value;
}

// Run as a script (bun scripts/connect-setup-code.ts …), not when a test imports it.
if (import.meta.main) {
  const argv = process.argv;
  const url = arg(argv, "url") ?? fail("--url is needed: Omnie Connect's address, https://…");
  const organizationId = arg(argv, "organization") ?? fail("--organization is needed: the organization's ID (a UUID)");
  const tokenFile = arg(argv, "token-file") ?? fail("--token-file is needed: a file holding the organization's token");
  // A file that can't be read holds no token: said as such, after the other values (makeCode checks them first).
  let token = "";
  try {
    token = readFileSync(tokenFile, "utf8");
  } catch {
    token = "";
  }
  const made = makeCode({
    url,
    organizationId,
    token,
    organizationName: arg(argv, "name"),
    anyOrganization: argv.includes("--any-organization"),
  });
  if (!made.ok) fail(made.message);
  console.log(made.code);
}
