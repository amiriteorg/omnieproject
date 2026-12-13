import { COOKIE_NAME, LIMITS, type Role } from "./constants.ts";
import type { Deps, Env } from "./env.ts";
import { parseCookies, randomToken, sha256Hex } from "./util.ts";

/** The signed-in person as the rest of the Worker sees them. The session ID itself is never part of it. */
export interface Session {
  idHash: string;
  userId: string;
  displayName: string;
  orgId: string;
  orgName: string;
  role: Role;
  signedInAt: number;
  organizations: { id: string; name: string; role: Role }[];
}

/** `__Host-` needs Secure, Path=/ and no Domain; HttpOnly keeps the page's script away from it; Lax is what lets the OIDC return (W4)
 * arrive with the pre-login cookie. Max-Age ends with the absolute expiry. */
export function sessionCookie(value: string, maxAgeSeconds: number): string {
  return `${COOKIE_NAME}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`;
}

export function clearedCookie(): string {
  return sessionCookie("", 0);
}

interface Row {
  id_hash: string;
  user_id: string;
  active_org_id: string | null;
  last_seen_at: number;
  expires_at: number;
  signed_in_at: number;
  rotate: number;
  display_name: string;
}

/** A new session row's statement (so it can ride in the same batch as what created it) and the cookie that carries its ID. `msTid`
 * marks a session signed in with Microsoft in that tenant (W4); without it, a passkey one. */
export async function newSessionStatement(
  db: D1Database,
  deps: Deps,
  userId: string,
  orgId: string | null,
  msTid: string | null = null,
): Promise<{ statement: D1PreparedStatement; cookie: string }> {
  const now = deps.now();
  const id = randomToken(32);
  const statement = db
    .prepare(
      `INSERT INTO sessions (id_hash, user_id, active_org_id, created_at, last_seen_at, expires_at, signed_in_at, method, ms_tid)
       VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?4, ?6, ?7)`,
    )
    .bind(await sha256Hex(id), userId, orgId, now, now + LIMITS.sessionAbsoluteMs, msTid ? "microsoft" : "passkey", msTid);
  return { statement, cookie: sessionCookie(id, LIMITS.sessionAbsoluteMs / 1000) };
}

export function presentedSessionId(request: Request): string | null {
  const value = parseCookies(request.headers.get("cookie")).get(COOKIE_NAME);
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

export interface Read {
  session: Session | null;
  /** A cookie to send back (a rotation), if the request caused one. */
  setCookie: string | null;
}

/** Looks the session up by the SHA-256 of the cookie. Past 12 hours idle or 7 days in all, the row is deleted. The active
 * organization must still be one the person belongs to (and isn't suspended in); if it isn't, another one of theirs is used, and if there is
 * none the session ends. */
export async function readSession(request: Request, env: Env, deps: Deps): Promise<Read> {
  const id = presentedSessionId(request);
  if (!id) return { session: null, setCookie: null };
  const now = deps.now();
  const idHash = await sha256Hex(id);
  const row = await env.DB.prepare(
    `SELECT s.id_hash, s.user_id, s.active_org_id, s.last_seen_at, s.expires_at, s.signed_in_at, s.rotate, u.display_name
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?1`,
  )
    .bind(idHash)
    .first<Row>();
  if (!row) return { session: null, setCookie: null };
  if (now >= row.expires_at || now - row.last_seen_at >= LIMITS.sessionIdleMs) {
    await env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?1").bind(idHash).run();
    return { session: null, setCookie: null };
  }
  const { results } = await env.DB.prepare(
    `SELECT m.org_id AS id, o.name, m.role FROM memberships m JOIN organizations o ON o.id = m.org_id
      WHERE m.user_id = ?1 AND m.suspended_at IS NULL ORDER BY m.created_at, m.org_id`,
  )
    .bind(row.user_id)
    .all<{ id: string; name: string; role: Role }>();
  const active = results.find((o) => o.id === row.active_org_id) ?? results[0];
  if (!active) {
    await env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?1").bind(idHash).run();
    return { session: null, setCookie: null };
  }
  let currentHash = idHash;
  let setCookie: string | null = null;
  if (row.rotate === 1) {
    const rotated = await rotate(env.DB, deps, idHash, row.expires_at, { orgId: active.id });
    currentHash = rotated.idHash;
    setCookie = rotated.cookie;
  } else if (now - row.last_seen_at >= LIMITS.touchMs || active.id !== row.active_org_id) {
    await env.DB.prepare("UPDATE sessions SET last_seen_at = ?2, active_org_id = ?3 WHERE id_hash = ?1").bind(idHash, now, active.id).run();
  }
  return {
    session: {
      idHash: currentHash,
      userId: row.user_id,
      displayName: row.display_name,
      orgId: active.id,
      orgName: active.name,
      role: active.role,
      signedInAt: row.signed_in_at,
      organizations: results,
    },
    setCookie,
  };
}

/** A new ID for the same session row (new cookie, same user, same absolute expiry, same sign-in time): at an organization switch, when
 * credentials change, and when the person's role has. The old ID stops working in the same statement. */
export async function rotate(
  db: D1Database,
  deps: Deps,
  oldHash: string,
  expiresAt: number,
  change: { orgId?: string },
): Promise<{ idHash: string; cookie: string }> {
  const now = deps.now();
  const id = randomToken(32);
  const idHash = await sha256Hex(id);
  const result = await db
    .prepare(
      `UPDATE sessions SET id_hash = ?2, last_seen_at = ?3, rotate = 0, active_org_id = COALESCE(?4, active_org_id)
        WHERE id_hash = ?1`,
    )
    .bind(oldHash, idHash, now, change.orgId ?? null)
    .run();
  if (result.meta.changes !== 1) throw new Error("session vanished while rotating");
  return { idHash, cookie: sessionCookie(id, (expiresAt - now) / 1000) };
}
