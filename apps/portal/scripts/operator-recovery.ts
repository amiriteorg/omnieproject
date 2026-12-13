// `bun apps/portal/scripts/operator-recovery.ts --org <organization id> --email <member's address> --case <reference> [--confirm]
//    [--origin https://...] [--persist-to=dir]`
//
// The platform operator's recovery (docs/operations/operator-recovery.md): a one-time recovery link for a member the portal itself
// sends to the operator (a person linked with Microsoft in several tenants, or one with an unlinked membership in an Entra-bound
// organization other than this one). Without --confirm it only shows who that is (their name, organizations, links and why the
// portal sends them to the operator) and makes nothing; with it, it makes the link, for that case only. Run only after checking who
// is asking, outside the portal, as the procedure says. It works on the LOCAL D1 (wrangler's local mode); a remote D1 is W7's, with
// the owner's approval. The token is generated here, only its SHA-256 goes into the database, and the link is shown this once and
// lives 24 hours. Completing it revokes every session and passkey the person had, as any recovery does; their Microsoft links stay.
// `--case` is the operator's own reference (never a name or an address); it is kept with the row (`invited_by`).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    org: { type: "string" },
    email: { type: "string" },
    case: { type: "string" },
    confirm: { type: "boolean", default: false },
    origin: { type: "string", default: "https://localhost:8787" },
    "persist-to": { type: "string" },
    remote: { type: "boolean", default: false },
  },
});

const fail = (message: string, code = 2): never => {
  console.error(message);
  process.exit(code);
};
if (values.remote) fail("operator-recovery works on the local database only. The remote one is W7's, with the owner's approval.");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const orgId = values.org?.trim().toLowerCase() ?? "";
const email = values.email?.trim().toLowerCase() ?? "";
const reference = values.case?.trim() ?? "";
if (!UUID.test(orgId)) fail("--org must be the organization's ID (a lower-case UUID).");
if (!/^[^\s@'";]{1,64}@[^\s@'";]{1,255}\.[^\s@'";]{2,63}$/.test(email)) fail("--email must be the member's address in that organization.");
if (!/^[A-Za-z0-9_.:-]{3,64}$/.test(reference)) {
  fail("--case is the operator's reference for this recovery (3-64 letters, digits, _ . : -), never a name or an address.");
}
let origin = "";
try {
  const url = new URL(values.origin ?? "");
  // The portal's own origin only: production's, or localhost for local use. A link on any other host would hand the token over.
  const known = url.origin === "https://app.omnie.dk" || url.hostname === "localhost";
  if (url.protocol !== "https:" || url.username || url.password || !known) throw new Error();
  origin = url.origin;
} catch {
  fail("--origin must be the portal's own https origin: https://app.omnie.dk, or https://localhost:<port> locally.");
}
const sql = (text: string): string => `'${text.replaceAll("'", "''")}'`;

const portal = join(import.meta.dir, "..");
const persist = values["persist-to"] ? [`--persist-to=${values["persist-to"]}`] : [];
const wrangler = (args: string[]): string => {
  const run = Bun.spawnSync(["bunx", "--no-install", "wrangler", ...args, "--local", ...persist], {
    cwd: portal,
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (run.exitCode !== 0) fail(`wrangler failed: ${run.stdout.toString().slice(0, 500)}`, 1);
  return run.stdout.toString();
};
/** The rows a statement answers, through wrangler's --json. */
const query = <T>(statement: string): T[] => {
  try {
    const parsed = JSON.parse(wrangler(["d1", "execute", "DB", "--json", "--command", statement])) as { results?: T[] }[];
    return parsed[0]?.results ?? [];
  } catch {
    return fail("wrangler's answer couldn't be read; nothing is known.", 1);
  }
};

wrangler(["d1", "migrations", "apply", "DB"]);

// Who that is: a member of this organization with this address, not suspended there. Exactly one, or nothing is made.
const people = query<{ id: string; display_name: string; role: string }>(
  `SELECT u.id, u.display_name, m.role FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.org_id = ${sql(orgId)} AND u.email = ${sql(email)} AND m.suspended_at IS NULL`,
);
if (people.length !== 1) {
  fail(
    people.length === 0
      ? "No member of that organization (not suspended there) has that address: nothing was made."
      : "More than one member of that organization has that address: nothing was made. Resolve that first.",
    1,
  );
}
const person = people[0] as { id: string; display_name: string; role: string };
const memberships = query<{ name: string; role: string; entra_tid: string | null; suspended: number; linked: number }>(
  `SELECT o.name, m.role, o.entra_tid, m.suspended_at IS NOT NULL AS suspended,
          EXISTS (SELECT 1 FROM microsoft_identities i WHERE i.user_id = m.user_id AND i.tid = o.entra_tid) AS linked
     FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = ${sql(person.id)} ORDER BY o.name`,
);
// Why the portal sends this person to the operator: the same two cases as microsoftRequirement (src/admission.ts).
const counts = query<{ links: number; unlinked: number }>(
  `SELECT
     (SELECT count(*) FROM microsoft_identities i
       WHERE i.user_id = ${sql(person.id)} AND EXISTS (SELECT 1 FROM organizations o WHERE o.entra_tid = i.tid)) AS links,
     (SELECT count(*) FROM memberships m JOIN organizations o ON o.id = m.org_id
       WHERE m.user_id = ${sql(person.id)} AND m.suspended_at IS NULL AND o.entra_tid IS NOT NULL AND m.org_id <> ${sql(orgId)}
         AND NOT EXISTS (SELECT 1 FROM microsoft_identities i WHERE i.user_id = m.user_id AND i.tid = o.entra_tid)) AS unlinked`,
)[0] ?? { links: 0, unlinked: 0 };
const operatorCase = counts.links > 1 || counts.unlinked > 0;

console.log(`case ${reference}: ${person.display_name} (user ${person.id}), ${person.role} in organization ${orgId}`);
for (const m of memberships) {
  const binding = m.entra_tid ? `bound to a tenant, ${m.linked ? "linked" : "NOT linked"}` : "no tenant";
  console.log(`  - ${m.name}: ${m.role}${m.suspended ? ", suspended" : ""}; ${binding}`);
}
console.log(`  Microsoft links in bound tenants: ${counts.links}; unlinked memberships in other bound organizations: ${counts.unlinked}`);
if (!operatorCase) {
  fail(
    counts.links === 1
      ? "This person can recover with Microsoft: an administrator's recovery, completed with their Microsoft sign-in. Nothing was made."
      : "This isn't an operator's case: an administrator of the organization can recover this person with a passkey. Nothing was made.",
    1,
  );
}
// One live operator recovery per person at a time: an earlier one still usable is used, or left to expire, first.
const live =
  query<{ n: number }>(
    `SELECT count(*) AS n FROM invitations
    WHERE purpose = 'recovery' AND by_operator = 1 AND user_id = ${sql(person.id)} AND used_at IS NULL AND voided_at IS NULL
      AND expires_at > ${Date.now()}`,
  )[0]?.n ?? 0;
if (live > 0) fail("An operator recovery for this person is still usable: nothing was made. Let it expire (24 hours) first.", 1);
// A refusal recorded in the portal stands for the operator too (W3c): none for this person in the last 72 hours.
const refused =
  query<{ n: number }>(
    `SELECT count(*) AS n FROM recovery_consents c JOIN invitations i ON i.id = c.invitation_id
    WHERE i.user_id = ${sql(person.id)} AND c.decision = 'refuse' AND c.decided_at > ${Date.now() - 72 * 60 * 60 * 1000}`,
  )[0]?.n ?? 0;
if (refused > 0) fail("An organization refused a recovery of this person in the last 72 hours: nothing was made.", 1);
if (!values.confirm) {
  console.log("Nothing made. Run again with --confirm once every check of the procedure is done.");
  process.exit(0);
}

const now = Date.now();
const token = randomBytes(32).toString("base64url");
const tokenHash = createHash("sha256").update(token).digest("hex");
const invitationId = randomUUID();
const made = query<{ id: string }>(
  `INSERT INTO invitations (id, token_hash, purpose, org_id, email, user_id, invited_by, by_operator, created_at, expires_at)
   VALUES (${sql(invitationId)}, ${sql(tokenHash)}, 'recovery', ${sql(orgId)}, ${sql(email)}, ${sql(person.id)},
           ${sql(`operator:${reference}`)}, 1, ${now}, ${now + 24 * 60 * 60 * 1000})
   RETURNING id`,
);
if (made.length !== 1) fail("The recovery wasn't made.", 1);
console.log(`operator recovery ${reference}: invitation ${invitationId} made for user ${person.id}, valid 24 hours.`);
console.log("One-time recovery link, for the person only, on the channel confirmed in the procedure, shown only now:");
console.log(`${origin}/invite#${token}`);
