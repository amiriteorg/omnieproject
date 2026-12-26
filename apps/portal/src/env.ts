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
  /** Omnie Connect's onboarding key, `omnie-ok-…` (a secret): names a new organization in Connect and issues its first token, for the
   * operator's Kunder page (src/operator.ts). Unset, onboarding answers 503. */
  CONNECT_ONBOARDING_KEY?: string;
  /** The platform operators' user IDs, comma separated (a var): who sees the Kunder page. Unset, nobody does. */
  OPERATORS?: string;
  /** Microsoft sign-in (W4): the app registration's client ID (a var). Unset, Microsoft sign-in is off. */
  MS_CLIENT_ID?: string;
  /** The registration certificate's private key, PKCS#8 as PEM or base64url DER (a secret). */
  MS_CLIENT_KEY?: string;
  /** That certificate's SHA-256 thumbprint, base64url (the client assertion's `x5t#S256`). */
  MS_CLIENT_CERT_SHA256?: string;
  /** The key that seals the people's Microsoft refresh tokens, `<kid>:<32 bytes base64url>` (a secret), and during a rotation the
   * previous one, which only decrypts. */
  MS_TOKEN_KEY?: string;
  MS_TOKEN_KEY_PREVIOUS?: string;
  /** Cloudflare Email Sending (W7, src/mail.ts): the `send_email` binding and the address the mails come from. Bound in production only;
   * unbound, a local portal hands links to the administrator and any other refuses to make them. */
  MAIL?: SendEmail;
  MAIL_FROM?: string;
  /** Each organization's own store of what its people make in Omnie (ADR-0010, store/object.ts): one SQLite Durable Object per
   * organization, in the EU jurisdiction. Unbound, the records routes answer 503. */
  ORG_STORE?: DurableObjectNamespace;
  /** "on" lets AI agents in (module 10a, ADR-0011): /mcp, its OAuth endpoints and Indstillinger › Agenter. Unset, none of it is
   * there and its tables (migration 0009) are never touched, so the portal runs on a database without them. Set only after 0009 is
   * applied, and then left on: with it off, a suspension or a recovery ends no grant. An organization shuts its own agents out by
   * withdrawing its consent. */
  AGENTS?: string;
  /** "on" lets a project's documents be kept (ADR-0013): /api/documents and the page's part for them. Unset, neither is there and
   * nothing is kept. Production leaves it out until the rest of ADR-0013's list is done (the owner said yes on 2026-12-26). */
  DOCUMENTS?: string;
}

export const agentsOn = (env: Env): boolean => env.AGENTS === "on";
export const documentsOn = (env: Env): boolean => env.DOCUMENTS === "on";

/** What a test replaces: the clock, and the fetch the pass-through calls Connect with (a fake Connect). The Worker itself passes
 * `Date.now` and leaves `fetch` out, so the runtime's own is used. */
export interface Deps {
  now: () => number;
  fetch?: typeof fetch;
  /** How long the pass-through waits for Connect (10 s unless a test sets it). */
  connectTimeoutMs?: number;
  /** The fetch Microsoft is called with (a fake Microsoft in tests), and how long it is waited for (10 s unless a test sets it). */
  msFetch?: typeof fetch;
  msTimeoutMs?: number;
}
