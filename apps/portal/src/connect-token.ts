import { fromBase64Url, utf8 } from "./util.ts";

// The organizations' Connect tokens at rest (W5 plan, "The tokens"). AES-256-GCM, a 96-bit nonce random per encryption, and the
// additional data `omnie-connect-token|v1|<lower-case organization UUID>|<kid>`. The keys are Worker secrets: CONNECT_TOKEN_KEY
// (the current one, which encrypts) and CONNECT_TOKEN_KEY_PREVIOUS (during a rotation, which only decrypts), each written
// `<kid>:<32 bytes in base64url>`. A token is decrypted for one request and never logged or answered.

/** Connect's per-organization token: `omnie-pt-` and 32 random bytes in base64url (apps/desktop/src-tauri/src/setup.rs). */
export const TOKEN = /^omnie-pt-[A-Za-z0-9_-]{43}$/;
const KID = /^[A-Za-z0-9_-]{1,32}$/;

export interface TokenKey {
  readonly kid: string;
  readonly key: CryptoKey;
}

export interface Sealed {
  readonly kid: string;
  readonly nonce: Uint8Array<ArrayBuffer>;
  readonly ct: Uint8Array<ArrayBuffer>;
}

/** A key from its secret's text, or null if the text isn't `<kid>:<32 bytes base64url>`. */
export async function parseKey(text: string | undefined): Promise<TokenKey | null> {
  if (!text) return null;
  const at = text.indexOf(":");
  const kid = text.slice(0, at);
  const encoded = text.slice(at + 1);
  if (at < 1 || !KID.test(kid) || !/^[A-Za-z0-9_-]{43}$/.test(encoded)) return null;
  let raw: Uint8Array<ArrayBuffer>;
  try {
    raw = fromBase64Url(encoded);
  } catch {
    return null;
  }
  if (raw.length !== 32) return null;
  const key = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  return { kid, key };
}

const aad = (orgId: string, kid: string) => utf8(`omnie-connect-token|v1|${orgId.toLowerCase()}|${kid}`);

export async function seal(key: TokenKey, orgId: string, token: string): Promise<Sealed> {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: aad(orgId, key.kid) }, key.key, utf8(token)),
  );
  return { kid: key.kid, nonce, ct };
}

/** The token, or null where the row's kid names no key held, or it doesn't decrypt for this organization and kid, or what
 * decrypts isn't a token. */
export async function open(keys: readonly TokenKey[], orgId: string, row: Sealed): Promise<string | null> {
  const key = keys.find((k) => k.kid === row.kid);
  if (!key || row.nonce.length !== 12) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: row.nonce, additionalData: aad(orgId, row.kid) }, key.key, row.ct);
    const token = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(plain);
    return TOKEN.test(token) ? token : null;
  } catch {
    return null;
  }
}
