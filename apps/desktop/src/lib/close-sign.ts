import { CALCULATION, type FingerprintSigner } from "./closes.ts";
import type { FingerprintKey } from "./ipc.ts";

// The web build's fingerprints of a close (lib/closes.ts), read first when one is made or compared: the text hashed, the key and
// its MAC through Web Crypto.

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

/** The web build's signer: the key read from its storage, and Web Crypto. */
export const webSigner = (key: FingerprintKey): FingerprintSigner => ({
  id: key.id,
  mac: (period, currency, values, version) => hmacSha256(key, fingerprintText(period, currency, values, version)),
});
