import { LIMITS } from "./constants.ts";

export interface Hit {
  allowed: boolean;
  /** Seconds until the window ends, when refused. */
  retryAfter: number;
}

/** A fixed-window counter in D1, incremented atomically. The attempt that makes the count pass `limit` is refused, and so is every
 * later one in the window; nothing is ever blocked beyond the window's end. `key` is a hash or a truncated address, never an email. */
export async function hit(db: D1Database, key: string, limit: number, windowMs: number, now: number): Promise<Hit> {
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN window_start + ?3 <= ?2 THEN 1 ELSE count + 1 END,
         window_start = CASE WHEN window_start + ?3 <= ?2 THEN ?2 ELSE window_start END
       RETURNING count, window_start`,
    )
    .bind(key, now, windowMs)
    .first<{ count: number; window_start: number }>();
  if (!row) throw new Error("rate limit counter not written");
  if (row.count <= limit) return { allowed: true, retryAfter: 0 };
  return { allowed: false, retryAfter: Math.max(1, Math.ceil((row.window_start + windowMs - now) / 1000)) };
}

/** Whether a counter has already reached `limit` in its window, without counting anything (seconds to wait, 0 if not). */
export async function peekLimit(db: D1Database, key: string, limit: number, windowMs: number, now: number): Promise<number> {
  const row = await db
    .prepare("SELECT count, window_start FROM rate_limits WHERE key = ?1")
    .bind(key)
    .first<{ count: number; window_start: number }>();
  if (!row || row.window_start + windowMs <= now || row.count < limit) return 0;
  return Math.max(1, Math.ceil((row.window_start + windowMs - now) / 1000));
}

function delayFor(failures: number): number {
  return Math.min(LIMITS.failureBaseMs * 2 ** Math.max(0, failures - 1), LIMITS.failureMaxMs);
}

/** Seconds the address must still wait after its failed sign-ins (0 if none). Only that address waits. */
export async function failureWait(db: D1Database, key: string, now: number): Promise<number> {
  const row = await db
    .prepare("SELECT failures, last_failure_at FROM failure_counters WHERE key = ?1")
    .bind(key)
    .first<{ failures: number; last_failure_at: number }>();
  if (!row || now - row.last_failure_at > LIMITS.failureForgetMs) return 0;
  const remaining = row.last_failure_at + delayFor(row.failures) - now;
  return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
}

export async function recordFailure(db: D1Database, key: string, now: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO failure_counters (key, failures, last_failure_at) VALUES (?1, 1, ?2)
       ON CONFLICT (key) DO UPDATE SET
         failures = CASE WHEN ?2 - last_failure_at > ?3 THEN 1 ELSE failures + 1 END,
         last_failure_at = ?2`,
    )
    .bind(key, now, LIMITS.failureForgetMs)
    .run();
}

export async function clearFailures(db: D1Database, key: string): Promise<void> {
  await db.prepare("DELETE FROM failure_counters WHERE key = ?1").bind(key).run();
}

/** Old counters and challenges are removed as a side effect of a request; there is no cron in this step. */
export async function sweep(db: D1Database, now: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM challenges WHERE expires_at <= ?1").bind(now),
    db.prepare("DELETE FROM oidc_logins WHERE expires_at <= ?1").bind(now),
    db.prepare("DELETE FROM rate_limits WHERE window_start < ?1").bind(now - 2 * 24 * 60 * 60 * 1000),
    db.prepare("DELETE FROM failure_counters WHERE last_failure_at < ?1").bind(now - LIMITS.failureForgetMs),
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?1 OR last_seen_at <= ?2").bind(now, now - LIMITS.sessionIdleMs),
  ]);
}
