// `bun run portal:bootstrap -- --org "Name" --email admin@example.test [--origin https://localhost:8787] [--persist-to dir]`
//
// Creates the first organization and a one-time invitation for its first administrator in the LOCAL D1 (wrangler's local mode,
// never remote), and prints the link to open. There is no open sign-up: an organization starts here, and everyone else is invited
// by an administrator. The token is generated here, only its SHA-256 goes into the database, and the link is shown this once.
// An email provider comes later (COMP-001); until then the link is passed on by hand.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    org: { type: "string" },
    email: { type: "string" },
    origin: { type: "string", default: "https://localhost:8787" },
    "persist-to": { type: "string" },
    remote: { type: "boolean", default: false },
  },
});

if (values.remote) {
  console.error("bootstrap works on the local database only. A remote D1 is created and bootstrapped by W7, with the owner's approval.");
  process.exit(2);
}
const org = values.org?.trim();
const email = values.email?.trim().toLowerCase();
if (!org || org.length > 100 || [...org].some((c) => c.charCodeAt(0) < 32)) {
  console.error('--org "Organization name" is required (up to 100 characters).');
  process.exit(2);
}
if (!email || !/^[^\s@'";]{1,64}@[^\s@'";]{1,255}\.[^\s@'";]{2,63}$/.test(email)) {
  console.error("--email must be the administrator's address.");
  process.exit(2);
}
if (org === undefined || email === undefined) throw new Error("unreachable");
const origin = new URL(values.origin ?? "https://localhost:8787").origin;
const sql = (text: string): string => `'${text.replaceAll("'", "''")}'`;

const portal = join(import.meta.dir, "..");
const persist = values["persist-to"] ? ["--persist-to", values["persist-to"]] : [];
const wrangler = (args: string[]): void => {
  const run = Bun.spawnSync(["bunx", "--no-install", "wrangler", ...args, "--local", ...persist], {
    cwd: portal,
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (run.exitCode !== 0) {
    console.error("wrangler failed");
    process.exit(1);
  }
};

const now = Date.now();
const orgId = randomUUID().toLowerCase();
const token = randomBytes(32).toString("base64url");
const tokenHash = createHash("sha256").update(token).digest("hex");
const expiresAt = now + 72 * 60 * 60 * 1000;

wrangler(["d1", "migrations", "apply", "DB"]);
const dir = mkdtempSync(join(tmpdir(), "omnie-bootstrap-"));
const file = join(dir, "bootstrap.sql");
writeFileSync(
  file,
  [
    `INSERT INTO organizations (id, name, created_at) VALUES (${sql(orgId)}, ${sql(org)}, ${now});`,
    `INSERT INTO invitations (id, token_hash, purpose, org_id, email, role, invited_by, created_at, expires_at)
     VALUES (${sql(randomUUID())}, ${sql(tokenHash)}, 'invite', ${sql(orgId)}, ${sql(email)}, 'organization-admin', NULL, ${now}, ${expiresAt});`,
  ].join("\n"),
);
try {
  wrangler(["d1", "execute", "DB", "--file", file]);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`organization ${orgId} created: ${org}`);
console.log("One-time invitation for the first administrator (valid 72 hours, shown only now):");
console.log(`${origin}/invite#${token}`);
