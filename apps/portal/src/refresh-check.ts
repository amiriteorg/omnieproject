import { openText, parseKey, sealText, type TokenKey } from "./connect-token.ts";
import type { Deps, Env } from "./env.ts";
import { log } from "./log.ts";
import { refreshContext } from "./microsoft.ts";
import { microsoftConfig, redeemRefresh } from "./oidc.ts";

// The 24-hour check (W4c, docs/plans/w4-microsoft-signin.md, "The 24-hour check"; ADR-0009 §4 "Checking with Microsoft"). Run by
// the Worker's Cron Trigger every hour: each grant whose last successful redemption is over 23 hours old has its refresh token
// redeemed at its own tenant.
// - Redeemed: the rotated refresh token is stored, `ok_at` moves, `failing_since` is cleared.
// - `invalid_grant` or `interaction_required` (the person disabled or removed in Entra, or their sign-in revoked): the grant is
//   suspended and every session of the person ends, in one transaction.
// - Microsoft out of reach, a 5xx, a timeout, or any other refusal (one about the registration itself, `invalid_client` say, is no
//   verdict on the person): `failing_since` is set and the next run tries again. Admission ends at 48 hours from `ok_at` without
//   any run having to notice (admission.ts), so a check that falls behind, or a Cron Trigger that never runs, fails closed.
// Every write is conditioned on the grant's `generation` being the one read: a sign-in that stored a newer refresh token meanwhile
// bumped it, and the run drops its result. A grant is leased for 2 minutes before Microsoft is called, so two runs never redeem
// the same one.

const HOUR = 60 * 60 * 1000;
/** Due once its last successful redemption is this old: a little under 24 hours, so hourly runs keep every grant inside 24. */
export const DUE_AFTER_MS = 23 * HOUR;
const LEASE_MS = 2 * 60 * 1000;
/** A grant that failed is left alone this long (it is tried again by a later run, never again by the same one). */
const RETRY_AFTER_MS = 30 * 60 * 1000;
/** How long one run keeps going (whatever is left goes first in the next run), and an upper bound on grants per run. */
const BUDGET_MS = 20_000;
const MAX_PER_RUN = 500;
/** Microsoft's answers that say the person no longer has access (ADR-0009 §4). */
const ENDS_ACCESS: ReadonlySet<string> = new Set(["invalid_grant", "interaction_required"]);

interface Leased {
  tid: string;
  oid: string;
  kid: string;
  nonce: ArrayBuffer;
  ct: ArrayBuffer;
  generation: number;
}

export interface CheckResult {
  readonly checked: number;
  readonly ok: number;
  readonly suspended: number;
  readonly failing: number;
  /** Results dropped because a sign-in renewed the grant meanwhile. */
  readonly superseded: number;
  /** Grants still due when the run stopped. */
  readonly left: number;
}

/** Leases the oldest due grant, or null if none is due (or every due one is leased by another run). */
async function leaseNext(db: D1Database, now: number): Promise<Leased | null> {
  return db
    .prepare(
      `UPDATE microsoft_grants SET leased_until = ?2
        WHERE rowid = (SELECT rowid FROM microsoft_grants
                        WHERE ok_at <= ?1 AND suspended_at IS NULL AND (leased_until IS NULL OR leased_until <= ?3)
                        ORDER BY ok_at LIMIT 1)
          AND suspended_at IS NULL AND (leased_until IS NULL OR leased_until <= ?3)
        RETURNING tid, oid, kid, nonce, ct, generation`,
    )
    .bind(now - DUE_AFTER_MS, now + LEASE_MS, now)
    .first<Leased>();
}

const guard = (db: D1Database, why: string) => db.prepare(`SELECT json(CASE WHEN changes() = 0 THEN '${why}' ELSE '{}' END)`);

export async function checkGrants(env: Env, deps: Deps, budgetMs = BUDGET_MS): Promise<CheckResult> {
  const db = env.DB;
  const started = deps.now();
  const result = { checked: 0, ok: 0, suspended: 0, failing: 0, superseded: 0, left: 0 };
  const config = await microsoftConfig(env);
  // The current key seals what is stored; during a rotation the previous one still opens older rows.
  const current = await parseKey(env.MS_TOKEN_KEY);
  const keys = [current, await parseKey(env.MS_TOKEN_KEY_PREVIOUS)].filter((k): k is TokenKey => k !== null);
  if (!config || !current) {
    // Nothing can be checked: admission ends each grant's access at 48 hours, as it would for a check that never ran.
    log(deps, "ms_check", { result: "noop" });
    return result;
  }
  while (result.checked < MAX_PER_RUN && deps.now() - started < budgetMs) {
    const now = deps.now();
    const grant = await leaseNext(db, now);
    if (!grant) break;
    result.checked += 1;
    const where = "tid = ?1 AND oid = ?2 AND generation = ?3";
    const refresh = await openText(keys, refreshContext(grant.tid, grant.oid), {
      kid: grant.kid,
      nonce: new Uint8Array(grant.nonce),
      ct: new Uint8Array(grant.ct),
    });
    const answer = refresh === null ? ({ kind: "unavailable" } as const) : await redeemRefresh(config, deps, grant.tid, refresh);
    const at = deps.now();
    try {
      if (answer.kind === "ok") {
        const sealed = await sealText(current, refreshContext(grant.tid, grant.oid), answer.refreshToken);
        await db.batch([
          db
            .prepare(
              `UPDATE microsoft_grants SET kid = ?4, nonce = ?5, ct = ?6, ok_at = ?7, failing_since = NULL, leased_until = NULL
                WHERE ${where}`,
            )
            .bind(grant.tid, grant.oid, grant.generation, sealed.kid, sealed.nonce, sealed.ct, at),
          guard(db, "superseded"),
        ]);
        result.ok += 1;
      } else if (answer.kind === "refused" && ENDS_ACCESS.has(answer.error)) {
        await db.batch([
          db
            .prepare(`UPDATE microsoft_grants SET suspended_at = ?4, leased_until = NULL WHERE ${where}`)
            .bind(grant.tid, grant.oid, grant.generation, at),
          guard(db, "superseded"),
          db
            .prepare("DELETE FROM sessions WHERE user_id = (SELECT user_id FROM microsoft_identities WHERE tid = ?1 AND oid = ?2)")
            .bind(grant.tid, grant.oid),
        ]);
        result.suspended += 1;
      } else {
        await db.batch([
          db
            .prepare(`UPDATE microsoft_grants SET failing_since = COALESCE(failing_since, ?4), leased_until = ?5 WHERE ${where}`)
            .bind(grant.tid, grant.oid, grant.generation, at, at + RETRY_AFTER_MS),
          guard(db, "superseded"),
        ]);
        result.failing += 1;
      }
    } catch {
      // The guard: a sign-in renewed this grant while it was being checked. Its newer token stands; nothing was written.
      result.superseded += 1;
    }
  }
  const left = await db
    .prepare("SELECT count(*) AS n FROM microsoft_grants WHERE ok_at <= ?1 AND suspended_at IS NULL")
    .bind(deps.now() - DUE_AFTER_MS)
    .first<{ n: number }>();
  result.left = left?.n ?? 0;
  // Counts only, never an identity: how many were checked, and how many are still due (so a check falling behind is seen before
  // anyone reaches 48 hours).
  log(deps, "ms_check", { result: "ok", count: result.checked });
  log(deps, "ms_check_left", { result: result.left === 0 ? "ok" : "failed", count: result.left });
  return result;
}
