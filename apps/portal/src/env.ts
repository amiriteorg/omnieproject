// What the Worker is given. The values come from wrangler.jsonc ("vars"), and the two token keys are secrets (W5), given at deploy
// through the secure prompt.
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** The portal's origin, exactly as the browser sends it in `Origin`: https://app.omnie.dk in production, https://localhost:8787 locally. */
  PORTAL_ORIGIN: string;
  /** The WebAuthn relying party ID: app.omnie.dk in production (so sibling hosts can't use these passkeys), localhost locally. */
  RP_ID: string;
  RP_NAME: string;
  /** Omnie Connect's origin (W5): https, a host and an optional port. Unset, the pass-through answers 502 and calls nothing. */
  CONNECT_ORIGIN?: string;
  /** The key that encrypts the organizations' Connect tokens, `<kid>:<32 bytes base64url>` (a secret). */
  CONNECT_TOKEN_KEY?: string;
  /** During a key rotation, the previous key, which only decrypts (a secret). */
  CONNECT_TOKEN_KEY_PREVIOUS?: string;
}

/** What a test replaces: the clock, and the fetch the pass-through calls Connect with (a fake Connect). The Worker itself passes
 * `Date.now` and leaves `fetch` out, so the runtime's own is used. */
export interface Deps {
  now: () => number;
  fetch?: typeof fetch;
  /** How long the pass-through waits for Connect (10 s unless a test sets it). */
  connectTimeoutMs?: number;
}
