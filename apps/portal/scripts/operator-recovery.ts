// `bun apps/portal/scripts/operator-recovery.ts --org <organization id> --email <member's address> --case <reference> [--origin ...] [--persist-to dir]`
//
// The platform operator's recovery (docs/operations/operator-recovery.md): a one-time recovery link for a member the portal itself
// sends to the operator (a person linked with Microsoft in several tenants, or one with an unlinked membership in an Entra-bound
// organization). Run only after checking who is asking, outside the portal, as the procedure says. It works on the LOCAL D1
// (wrangler's local mode); a remote D1 is W7's, with the owner's approval. The token is generated here, only its SHA-256 goes into
// the database, and the link is shown this once. Completing it revokes every session and passkey the person had, as any recovery
// does; their Microsoft links stay. `--case` is the operator's own reference for the record (never a name or an address).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    org: { type: "string" },
    email: { type: "string" },
    case: { type: "string" },
    origin: { type: "string", default: "https://localhost:8787" },
    "persist-to": { type: "string" },
    remote: { type: "boolean", default: false },
  },
});

if (values.remote) {
  console.error("operator-recovery works on the local database only. The remote one is W7's, with the owner's approval.");
  process.exit(2);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const orgId = values.org?.trim().toLowerCase();
const email = values.email?.trim().toLowerCase();
const reference = values.case?.trim();
if (!orgId || !UUID.test(orgId)) {
  console.error("--org must be the organization's ID (a lower-case UUID).");
  process.exit(2);
}
if (!email || !/^[^\s@'";]{1,64}@[^\s@'";]{1,255}\.[^\s@'";]{2,63}$/.test(email)) {
  console.error("--email must be the member's address in that organization.");
  process.exit(2);
}
if (!reference || !/^[A-Za-z0-9_.:-]{3,64}$/.test(reference)) {
  console.error("--case is the operator's reference for this recovery (3-64 letters, digits, _ . : -), never a name or an address.");
  process.exit(2);
}
const origin = new URL(values.origin ?? "https://localhost:8787").origin;
const sql = (text: string): string => `'${text.replaceAll("'", "''")}'`;

const portal = join(import.meta.dir, "..");
const persist = values["persist-to"] ? ["--persist-to", values["persist-to"]] : [];
const wrangler = (args: string[]): string => {
  const run = Bun.spawnSync(["bunx", "--no-install", "wrangler", ...args, "--local", ...persist], {
    cwd: portal,
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (run.exitCode !== 0) {
    console.error("wrangler failed");
    process.exit(1);
  }
  return run.stdout.toString();
};

const now = Date.now();
const token = randomBytes(32).toString("base64url");
const tokenHash = createHash("sha256").update(token).digest("hex");
const expiresAt = now + 72 * 60 * 60 * 1000;

wrangler(["d1", "migrations", "apply", "DB"]);
// One statement: the recovery is made only for a member of that organization with that address, and answers whether it was.
const answer = wrangler([
  "d1",
  "execute",
  "DB",
  "--json",
  "--command",
  `INSERT INTO invitations (id, token_hash, purpose, org_id, email, user_id, invited_by, by_operator, created_at, expires_at)
   SELECT ${sql(randomUUID())}, ${sql(tokenHash)}, 'recovery', m.org_id, u.email, u.id, 'operator', 1, ${now}, ${expiresAt}
     FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.org_id = ${sql(orgId)} AND u.email = ${sql(email)}
   RETURNING user_id`,
]);
let made: { user_id?: string }[] = [];
try {
  const parsed = JSON.parse(answer) as { results?: { user_id?: string }[] }[];
  made = parsed[0]?.results ?? [];
} catch {
  console.error("wrangler's answer couldn't be read; nothing is known to be made.");
  process.exit(1);
}
if (made.length !== 1 || !made[0]?.user_id) {
  console.error("No member of that organization has that address: nothing was made.");
  process.exit(1);
}
console.log(`operator recovery ${reference}: made for user ${made[0].user_id} in organization ${orgId}, valid 72 hours.`);
console.log("One-time recovery link, for the person only, shown only now:");
console.log(`${origin}/invite#${token}`);
