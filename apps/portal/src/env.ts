// What the Worker is given. The values come from wrangler.jsonc ("vars"); nothing here is a secret.
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** The portal's origin, exactly as the browser sends it in `Origin`: https://app.omnie.dk in production, https://localhost:8787 locally. */
  PORTAL_ORIGIN: string;
  /** The WebAuthn relying party ID: app.omnie.dk in production (so sibling hosts can't use these passkeys), localhost locally. */
  RP_ID: string;
  RP_NAME: string;
}

/** What a test replaces: the clock. The Worker itself passes `Date.now`. */
export interface Deps {
  now: () => number;
}
