import { LIMITS } from "./constants.ts";
import { fromBase64Url, sha256Hex } from "./util.ts";

export type ChallengePurpose = "authenticate" | "accept" | "add-passkey";

export async function issueChallenge(
  db: D1Database,
  challenge: string,
  purpose: ChallengePurpose,
  binding: Record<string, string>,
  now: number,
): Promise<void> {
  await db
    .prepare("INSERT INTO challenges (hash, purpose, binding, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(await sha256Hex(challenge), purpose, JSON.stringify(binding), now, now + LIMITS.challengeMs)
    .run();
}

/** Single use, atomically: the row is deleted and returned in one statement, so two requests with the same challenge can't both
 * get it, and an expired or other-purpose challenge gets nothing. */
export async function consumeChallenge(
  db: D1Database,
  challenge: string,
  purpose: ChallengePurpose,
  now: number,
): Promise<Record<string, string> | null> {
  const row = await db
    .prepare("DELETE FROM challenges WHERE hash = ?1 AND purpose = ?2 AND expires_at > ?3 RETURNING binding")
    .bind(await sha256Hex(challenge), purpose, now)
    .first<{ binding: string }>();
  return row ? (JSON.parse(row.binding) as Record<string, string>) : null;
}

/** The challenge a WebAuthn response was made for, read from its clientDataJSON (the library then checks it equals what it is
 * given, together with the origin, the RP ID hash, the type and the signature). */
export function challengeOf(response: unknown): string | null {
  try {
    const data = (response as { response?: { clientDataJSON?: unknown } }).response?.clientDataJSON;
    if (typeof data !== "string") return null;
    const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(data))) as { challenge?: unknown };
    return typeof parsed.challenge === "string" ? parsed.challenge : null;
  } catch {
    return null;
  }
}
