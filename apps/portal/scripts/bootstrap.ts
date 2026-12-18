// `bun run portal:bootstrap -- --org "Name" --email admin@example.test [--origin https://localhost:8787] [--persist-to dir]`
// `bun run portal:bootstrap -- --env production --org "Name" --org-id <uuid> --email admin@example.test`
//
// Creates the first organization and a one-time invitation for its first administrator. There is no open sign-up: an organization
// starts here, and everyone else is invited by an administrator. The token is generated here, and only its SHA-256 goes into the
// database.
// - Locally (wrangler's local D1) the link is printed, to open on this machine.
// - With `--env production` (W7, with the owner's approval) the organization is written to the production D1, and the link is mailed
//   to the address through Cloudflare Email Sending (`wrangler email sending send`), never printed: as with every other invitation,
//   only the address's owner gets it. `--org-id` is the organization's ID in Connect (ADR-0009 decision 4: one ID, not a second
//   registry), and the production D1's migrations must have been applied first.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { invitationMail } from "../src/mail.ts";

const { values } = parseArgs({
  options: {
    org: { type: "string" },
    "org-id": { type: "string" },
    email: { type: "string" },
    origin: { type: "string", default: "https://localhost:8787" },
    "persist-to": { type: "string" },
    env: { type: "string" },
    remote: { type: "boolean", default: false },
  },
});

const production = values.env === "production";
if (values.env !== undefined && !production) {
  console.error("--env takes only production.");
  process.exit(2);
}
if (values.remote && !production) {
  console.error("A remote D1 is bootstrapped only with --env production (W7, with the owner's approval).");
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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
if (production && !UUID.test(values["org-id"] ?? "")) {
  console.error("--org-id must be the organization's ID in Connect (a lower-case UUID).");
  process.exit(2);
}
if (org === undefined || email === undefined) throw new Error("unreachable");
const origin = production ? "https://app.omnie.dk" : new URL(values.origin ?? "https://localhost:8787").origin;
const sql = (text: string): string => `'${text.replaceAll("'", "''")}'`;

const portal = join(import.meta.dir, "..");
const persist = values["persist-to"] ? ["--persist-to", values["persist-to"]] : [];
const where = production ? ["--remote", "--env", "production"] : ["--local", ...persist];
/** Runs wrangler with its output discarded; with `quiet`, its errors too (they could quote what was sent, the link included). */
const wrangler = (args: string[], extra: string[] = where, quiet = false): void => {
  const run = Bun.spawnSync(["bunx", "--no-install", "wrangler", ...args, ...extra], {
    cwd: portal,
    stdio: ["ignore", "ignore", quiet ? "ignore" : "inherit"],
  });
  if (run.exitCode !== 0) {
    console.error("wrangler failed");
    process.exit(1);
  }
};

const now = Date.now();
const orgId = production ? (values["org-id"] ?? "") : randomUUID().toLowerCase();
const token = randomBytes(32).toString("base64url");
const tokenHash = createHash("sha256").update(token).digest("hex");
const expiresAt = now + 72 * 60 * 60 * 1000;

// Locally the migrations are applied here; in production they are a deploy step of their own, already taken.
if (!production) wrangler(["d1", "migrations", "apply", "DB"]);
const dir = mkdtempSync(join(tmpdir(), "omnie-bootstrap-"));
const file = join(dir, "bootstrap.sql");
writeFileSync(
  file,
  [
    // OR IGNORE: a run whose mail failed can be run again, for a new invitation into the same organization.
    `INSERT OR IGNORE INTO organizations (id, name, created_at) VALUES (${sql(orgId)}, ${sql(org)}, ${now});`,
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
if (production) {
  const mail = invitationMail({ organization: org, inviter: null, role: "organization-admin", link: `${origin}/invite#${token}` });
  // The link rides only in the mail. wrangler's output is discarded, so it isn't echoed here either.
  wrangler(
    ["email", "sending", "send", "--from", "noreply@omnie.dk", "--from-name", "Omnie Project", "--to", email, "--subject", mail.subject],
    ["--text", mail.text],
    true,
  );
  console.log("The first administrator's invitation (valid 72 hours) was mailed to the address given.");
} else {
  console.log("One-time invitation for the first administrator (valid 72 hours, shown only now):");
  console.log(`${origin}/invite#${token}`);
}
