// `bun apps/portal/scripts/check-status.ts [--clear-pause --case <reference> [--confirm]] [--persist-to=dir]`
//
// The 24-hour check's state, for the platform operator (W4c, docs/operations/check-status.md): whether suspensions are paused, and
// how many Microsoft grants are checked, failing, due, past 48 hours (their people have no access now: it comes back when a later
// check succeeds, or when they sign in with Microsoft again) or suspended, in all and per tenant. Counts and tenant IDs only: never a
// person.
//
// It exits 0 when nothing needs looking at, and 3 when something does (the pause is set, or any grant is failing or past 48 hours),
// so it can be run on a schedule that tells someone.
//
// With --clear-pause it ends the pause the check sets when one run, having suspended 10, meets an 11th refusal
// (`ms_suspensions_paused`, migration 0005). Without --confirm it only says what it would do. Clear it only after finding out why so many were refused at
// once, as the procedure says: the next run suspends again anyone Microsoft refuses, ten of them, and pauses again at an eleventh.
// `--case` is the operator's own reference (never a name or an address), printed with the result for the operator's record.
//
// It works on the LOCAL D1 (wrangler's local mode); a remote D1 is W7's, with the owner's approval
// (docs/plans/w7-logs-and-alerts.md).
import { join } from "node:path";
import { parseArgs } from "node:util";

const fail = (message: string, code = 2): never => {
  console.error(message);
  process.exit(code);
};
// An unknown option, a value missing or a stray argument: used wrongly, as the other refusals below.
const { values } = (() => {
  try {
    return parseArgs({
      options: {
        "clear-pause": { type: "boolean", default: false },
        case: { type: "string" },
        confirm: { type: "boolean", default: false },
        "persist-to": { type: "string" },
        remote: { type: "boolean", default: false },
      },
    });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "The options couldn't be read.");
  }
})();
if (values.remote) fail("check-status works on the local database only. The remote one is W7's, with the owner's approval.");
const reference = values.case?.trim() ?? "";
if (values["clear-pause"] && !/^[A-Za-z0-9_.:-]{3,64}$/.test(reference)) {
  fail("--clear-pause needs --case, the operator's reference (3-64 letters, digits, _ . : -), never a name or an address.");
}
if (!values["clear-pause"] && (values.confirm || values.case !== undefined)) fail("--case and --confirm go only with --clear-pause.");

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

const HOUR = 60 * 60 * 1000;
const now = Date.now();
// The same thresholds as the check (src/refresh-check.ts, DUE_AFTER_MS) and admission (src/admission.ts, 48 hours).
const due = now - 23 * HOUR;
const lapsed = now - 48 * HOUR;

interface Counts {
  tid: string;
  active: number;
  failing: number;
  due: number;
  lapsed: number;
  suspended: number;
  oldest_ok: number | null;
}
const columns = `count(*) FILTER (WHERE suspended_at IS NULL) AS active,
   count(*) FILTER (WHERE suspended_at IS NULL AND failing_since IS NOT NULL) AS failing,
   count(*) FILTER (WHERE suspended_at IS NULL AND ok_at <= ${due}) AS due,
   count(*) FILTER (WHERE suspended_at IS NULL AND ok_at <= ${lapsed}) AS lapsed,
   count(*) FILTER (WHERE suspended_at IS NOT NULL) AS suspended,
   min(ok_at) FILTER (WHERE suspended_at IS NULL) AS oldest_ok`;
const total =
  query<Omit<Counts, "tid">>(`SELECT ${columns} FROM microsoft_grants`)[0] ?? fail("The grants couldn't be counted; nothing is known.", 1);
const tenants = query<Counts>(`SELECT tid, ${columns} FROM microsoft_grants GROUP BY tid ORDER BY tid`);
const flag = query<{ set_at: number }>("SELECT set_at FROM portal_flags WHERE name = 'ms_suspensions_paused'")[0];

const age = (at: number): string => {
  const hours = Math.floor((now - at) / HOUR);
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} days`;
};
const line = (c: Omit<Counts, "tid">): string =>
  `${c.active} checked by the hour, ${c.failing} failing, ${c.due} due, ${c.lapsed} past 48 hours, ${c.suspended} suspended` +
  (c.oldest_ok === null ? "" : `; oldest good check ${age(c.oldest_ok)} ago`);

console.log(
  flag
    ? `Suspensions PAUSED since ${new Date(flag.set_at).toISOString()} (${age(flag.set_at)} ago): no one is suspended until it is cleared.`
    : "Suspensions are not paused.",
);
console.log(`Microsoft grants: ${line(total)}.`);
// Per tenant only where something is wrong: many failing or lapsed in one tenant points at the tenant (consent withdrawn, the
// registration changed there), not at the people.
for (const t of tenants) {
  if (t.failing > 0 || t.lapsed > 0 || t.suspended > 0) console.log(`  tenant ${t.tid}: ${line(t)}.`);
}
const attention = flag !== undefined || total.failing > 0 || total.lapsed > 0;

if (values["clear-pause"]) {
  const paused = flag ?? fail("Suspensions aren't paused: nothing to clear.", 1);
  if (!values.confirm) {
    console.log("Nothing cleared. Run again with --confirm once you know why so many were refused at once.");
    process.exit(3);
  }
  const cleared = query<{ set_at: number }>("DELETE FROM portal_flags WHERE name = 'ms_suspensions_paused' RETURNING set_at");
  if (cleared.length !== 1) fail("The pause wasn't cleared.", 1);
  console.log(`case ${reference}: the pause set at ${new Date(paused.set_at).toISOString()} was cleared at ${new Date().toISOString()}.`);
  console.log(
    "The next run suspends again anyone Microsoft refuses, ten of them, and pauses again at an eleventh. Keep this line with your record.",
  );
  process.exit(total.failing > 0 || total.lapsed > 0 ? 3 : 0);
}
process.exit(attention ? 3 : 0);
