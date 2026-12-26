import { currentMonth } from "./finances.ts";
import { forecast } from "./forecast.ts";
import type { Close, ClosedFigure, ClosedProject, Closes, Commitment, CommitmentsUnknown, FingerprintKey, ProjectRow } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Månedsafslutning (closes.rs; docs/plans/monthly-close.md), what the first screen needs of it: the closes kept, the last one, the
// key its fingerprints are made under, and whether a project is worse off than at that close. What a close keeps and how it is made
// and compared is lib/close-make.ts, which only the dialog and a project's page load: Rollup puts a module whole in the first
// chunk that needs any of it, so the two are apart.

/** The version of the calculation a close was made with: Hvor ender vi?'s rule (lib/forecast.ts), the figures kept and the
 * fingerprint's serialization. A change to any of them is a new version, so an old close is never read by a new rule unawares. */
export const CALCULATION = 1;

/** "2026-11" and how many months later: "2027-01" for 2. */
export function addMonths(period: string, months: number): string {
  const [y, m] = period.split("-").map(Number);
  const index = (y ?? 0) * 12 + (m ?? 1) - 1 + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** How many months' files the app reads, this one included. */
export const MONTHS_READ = 24;

/** The months whose files the app reads: this one (in Copenhagen) and the 23 before it. A close is made of last month or this one,
 * and the last close is the newest of them; earlier months' files stay kept, unread until a view of the history needs them. */
export const monthsRead = (now: Date): readonly string[] => Array.from({ length: MONTHS_READ }, (_, i) => addMonths(currentMonth(now), -i));

/** The months' files as read, one result each: the closes of every month that could be read, earlier months first, each file's
 * revision, and the name of each that couldn't (closes.rs `closes-2026-11.json`). One that can't be read hides no other (the
 * third review of #50). */
export function readMonths(
  months: readonly string[],
  got: readonly PromiseSettledResult<Partial<Closes> | null | undefined>[],
): { readonly closes: readonly Close[]; readonly revisions: ReadonlyMap<string, number>; readonly unreadable: readonly string[] } {
  const closes: Close[] = [];
  const revisions = new Map<string, number>();
  const unreadable: string[] = [];
  months.forEach((month, i) => {
    const result = got[i];
    if (result?.status !== "fulfilled") {
      unreadable.push(`closes-${month}.json`);
      return;
    }
    revisions.set(month, typeof result.value?.revision === "number" ? result.value.revision : 0);
    if (Array.isArray(result.value?.closes)) closes.push(...result.value.closes);
  });
  closes.sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0));
  return { closes, revisions, unreadable };
}

/** The newest month whose file can't be read (`unreadable`, by name) and is later than the close compared against: that month's
 * close may be the real last one, so what is compared against isn't (the fourth review of #50). Null where none is later. */
export function laterUnreadable(close: Close | null, unreadable: readonly string[]): string | null {
  if (close === null) return null;
  const later = unreadable
    .map((file) => /^closes-(\d{4}-\d{2})\.json$/.exec(file)?.[1])
    .filter((month): month is string => month !== undefined && month > close.period)
    .sort();
  return later.at(-1) ?? null;
}

/** The month's newest close (the end of its chain of restatements), which a later look compares against; null for none. */
export function newestOf(closes: readonly Close[], period: string): Close | null {
  return closes.findLast((c) => c.period === period) ?? null;
}

/** The last close: the newest one of the latest month closed. Null where no month is. */
export function lastClose(closes: readonly Close[]): Close | null {
  const latest = closes.reduce<string | null>((at, c) => (at === null || c.period > at ? c.period : at), null);
  return latest === null ? null : newestOf(closes, latest);
}

export const units = (f: ClosedFigure): bigint | null => ("known" in f ? scaled(f.known) : null);
/** A project's open commitments as its row carries them: none for a row without any recorded. */
export const commitmentsOf = (row: ProjectRow): readonly Commitment[] | CommitmentsUnknown => row.commitments ?? [];

/** The text hashed: the calculation's version, the month, the currency and the values, as JSON. A close is rechecked by its own
 * version (`Close.calculation`), so a later one never makes an earlier close look changed. */
export const fingerprintText = (period: string, currency: string, values: readonly string[], version = CALCULATION): string =>
  JSON.stringify([`omnie-close-fingerprint/${version}`, period, currency, ...values]);

const hex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (text: string): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(text.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(text.slice(i * 2, i * 2 + 2), 16);
  return bytes;
};

/** A new key for this installation, from this browser's random bytes: 32 for the key and 8 for its id, which names it in each
 * fingerprint (never derived from the key). Offered to the store, which keeps it only where none is kept yet. */
export function newFingerprintKey(): FingerprintKey {
  const take = (n: number) => crypto.getRandomValues(new Uint8Array(n));
  return { id: hex(take(8)), key: hex(take(32)) };
}

/** HMAC-SHA256 of a text under a key, as 64 lowercase hex characters; null where this browser has no Web Crypto. */
export async function hmacSha256(key: FingerprintKey, text: string): Promise<string | null> {
  const subtle = typeof crypto !== "undefined" ? crypto.subtle : undefined;
  if (!subtle) return null;
  const k = await subtle.importKey("raw", fromHex(key.key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(new Uint8Array(await subtle.sign("HMAC", k, new TextEncoder().encode(text))));
}

/** What makes the fingerprints' MACs under this installation's key: its id, and a MAC of a month's values under it. On the desktop
 * the key stays in Rust, which makes the MAC (`closes_fingerprint`); in the web build it is the key itself, through Web Crypto
 * (`webSigner`). Both over the same text, so a close compares wherever it was made. */
export interface FingerprintSigner {
  readonly id: string;
  readonly mac: (period: string, currency: string, values: readonly string[], version: number) => Promise<string | null>;
}

/** The web build's signer: the key read from its storage, and Web Crypto. */
export const webSigner = (key: FingerprintKey): FingerprintSigner => ({
  id: key.id,
  mac: (period, currency, values, version) => hmacSha256(key, fingerprintText(period, currency, values, version)),
});

/** Whether a close can be made now: once what it reads besides the list is read, or known not to be readable (then those figures
 * are kept as missing, with why): the budget edits, and the commitments (their `unknown`). Never while one is still being read,
 * which a close would otherwise keep as nothing (the review of #50). */
export const canClose = (edits: { readonly ready: boolean; readonly problem: string | null }, commitments: string | null): boolean =>
  (edits.ready || edits.problem !== null) && commitments !== "commitments-not-read";

/** Half an øre in 10⁻¹² units: a change under it reads 0,00. */
const HALF_ORE = 5_000_000_000n;

/** How much worse the expected result is than at the close, as a positive amount, where it is worse by an øre or more; null
 * where it isn't, or either isn't known. The list's marker. */
export function worsened(closed: ClosedProject, row: ProjectRow): string | null {
  if (!row.plan) return null;
  const then = units(closed.expectedResult);
  const result = forecast(row.plan, row.costToDate, commitmentsOf(row)).result;
  const now = result.state === "known" ? scaled(result.amount) : null;
  if (then === null || now === null || then - now < HALF_ORE) return null;
  return decimal(then - now);
}

/** Each project of the last close by its key. */
export function closedByKey(close: Close | null): ReadonlyMap<string, ClosedProject> {
  return new Map((close?.projects ?? []).map((p) => [p.key, p]));
}
