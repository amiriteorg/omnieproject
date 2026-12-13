// A fake Microsoft (Entra ID) for the portal's tests (W4): an authorize step the test drives, a token endpoint that checks the client
// assertion and PKCE as Microsoft does, and per-tenant signing keys published at the keys endpoint. Invented tenants and people only.
// Nothing here reaches the network: the Worker is given `fetch` below as deps.msFetch.
import { fromBase64Url, randomToken, toBase64Url, utf8 } from "../src/util.ts";

export const CLIENT_ID = "0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b";
export const THUMBPRINT = toBase64Url(new Uint8Array(32).fill(7));
const LOGIN = "https://login.microsoftonline.com";
const ALG = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;

export interface Person {
  tid: string;
  oid: string;
}

/** Changes to the ID token Microsoft issues, and to how it is signed, for the negative tests. */
export interface Tamper {
  claims?: Record<string, unknown>;
  drop?: string[];
  header?: Record<string, unknown>;
  /** Sign with a key the tenant never published (under the published kid). */
  foreignKey?: boolean;
  /** No signature at all (`alg: none`). */
  unsigned?: boolean;
  /** HMAC-SHA256 with the tenant's public key as the secret: the old algorithm-confusion attack. */
  hmacWithPublicKey?: boolean;
}

interface Issued {
  person: Person;
  nonce: string;
  challenge: string;
  redirectUri: string;
  tenant: string;
  tamper: Tamper;
}

interface Call {
  url: string;
  method: string;
  form: URLSearchParams | null;
}

async function rsa(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ ...ALG, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, [
    "sign",
    "verify",
  ]) as Promise<CryptoKeyPair>;
}

const b64json = (value: unknown) => toBase64Url(utf8(JSON.stringify(value)));

export class FakeMicrosoft {
  calls: Call[] = [];
  /** Answers the token endpoint instead of the fake's own logic, where set (an outage, a refusal). */
  tokenAnswer: ((call: Call) => Response | Promise<Response>) | null = null;
  /** Answers the keys endpoint instead of the published keys, where set (an outage, garbage). */
  keysAnswer: (() => Response) | null = null;
  /** How long the keys endpoint takes to answer, so requests can overlap a fetch. */
  keysDelayMs = 0;
  private tenants = new Map<string, { kid: string; keys: CryptoKeyPair; jwk: JsonWebKey }>();
  private codes = new Map<string, Issued>();
  /** The refresh tokens it has issued and not rotated away, and whose they are. */
  refreshTokens = new Map<string, Person>();
  /** People whose refresh tokens Microsoft now refuses (disabled in Entra, sessions revoked), and how. */
  refused = new Map<string, "invalid_grant" | "interaction_required">();
  private foreign: CryptoKeyPair | null = null;
  private readonly client: CryptoKeyPair;
  readonly clientKeyPem: string;

  private constructor(client: CryptoKeyPair, pem: string) {
    this.client = client;
    this.clientKeyPem = pem;
  }

  static async create(): Promise<FakeMicrosoft> {
    const client = await rsa();
    const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", client.privateKey)) as ArrayBuffer);
    const body = btoa(String.fromCharCode(...der)).replace(/.{64}/g, "$&\n");
    return new FakeMicrosoft(client, `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`);
  }

  reset(): void {
    this.calls = [];
    this.tokenAnswer = null;
    this.keysAnswer = null;
    this.keysDelayMs = 0;
    this.codes.clear();
    this.refreshTokens.clear();
    this.refused.clear();
  }

  /** A refresh token issued to `person`. */
  private issueRefresh(person: Person): string {
    const token = `refresh-${randomToken(24)}`;
    this.refreshTokens.set(token, person);
    return token;
  }

  /** A tenant with its own published signing key. */
  async tenant(tid: string): Promise<void> {
    if (this.tenants.has(tid)) return;
    const keys = await rsa();
    const jwk = (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey;
    this.tenants.set(tid, { kid: `kid-${tid.slice(0, 8)}`, keys, jwk });
  }

  /** The person signs in at Microsoft's page for `authorizeUrl`; the code Microsoft sends back. Checks what the page was asked. */
  authorize(authorizeUrl: string, person: Person, tamper: Tamper = {}): string {
    const url = new URL(authorizeUrl);
    const q = url.searchParams;
    const tenant = url.pathname.split("/")[1] ?? "";
    if (url.origin !== LOGIN || url.pathname !== `/${tenant}/oauth2/v2.0/authorize`)
      throw new Error(`not an authorize URL: ${authorizeUrl}`);
    if (q.get("client_id") !== CLIENT_ID || q.get("response_type") !== "code" || q.get("response_mode") !== "query") {
      throw new Error("authorize asked wrongly");
    }
    if (q.get("code_challenge_method") !== "S256" || !q.get("code_challenge") || !q.get("nonce") || !q.get("state")) {
      throw new Error("authorize without PKCE, nonce or state");
    }
    const code = randomToken(32);
    this.codes.set(code, {
      person,
      nonce: q.get("nonce") ?? "",
      challenge: q.get("code_challenge") ?? "",
      redirectUri: q.get("redirect_uri") ?? "",
      tenant,
      tamper,
    });
    return code;
  }

  private async idToken(issued: Issued, now: number): Promise<string> {
    const { person, tamper } = issued;
    const tenant = this.tenants.get(person.tid);
    const seconds = Math.floor(now / 1000);
    const claims: Record<string, unknown> = {
      ver: "2.0",
      aud: CLIENT_ID,
      iss: `${LOGIN}/${person.tid}/v2.0`,
      tid: person.tid,
      oid: person.oid,
      nonce: issued.nonce,
      iat: seconds,
      nbf: seconds,
      exp: seconds + 3600,
      auth_time: seconds,
      acct: 0,
      ...tamper.claims,
    };
    for (const name of tamper.drop ?? []) delete claims[name];
    const header: Record<string, unknown> = { typ: "JWT", alg: "RS256", kid: tenant?.kid ?? "kid-none", ...tamper.header };
    if (tamper.unsigned) header.alg = "none";
    if (tamper.hmacWithPublicKey) header.alg = "HS256";
    const input = `${b64json(header)}.${b64json(claims)}`;
    if (tamper.unsigned) return `${input}.`;
    if (tamper.hmacWithPublicKey) {
      const secret = utf8(JSON.stringify(tenant?.jwk ?? {}));
      const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      return `${input}.${toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8(input))))}`;
    }
    this.foreign ??= await rsa();
    const signer = tamper.foreignKey || !tenant ? this.foreign.privateKey : tenant.keys.privateKey;
    return `${input}.${toBase64Url(new Uint8Array(await crypto.subtle.sign(ALG, signer, utf8(input))))}`;
  }

  /** Checks the client assertion as Microsoft does: signed by the registration's certificate, for this endpoint, from this client. */
  private async assertionOk(form: URLSearchParams, endpoint: string, now: number): Promise<boolean> {
    if (form.get("client_assertion_type") !== "urn:ietf:params:oauth:client-assertion-type:jwt-bearer") return false;
    const [h, p, s] = (form.get("client_assertion") ?? "").split(".");
    if (!h || !p || !s) return false;
    const header = JSON.parse(new TextDecoder().decode(fromBase64Url(h)));
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(p)));
    if (header.alg !== "RS256" || header["x5t#S256"] !== THUMBPRINT) return false;
    if (claims.aud !== endpoint || claims.iss !== CLIENT_ID || claims.sub !== CLIENT_ID || typeof claims.jti !== "string") return false;
    if (typeof claims.exp !== "number" || claims.exp * 1000 <= now) return false;
    return crypto.subtle.verify(ALG, this.client.publicKey, fromBase64Url(s), utf8(`${h}.${p}`));
  }

  /** The fetch the Worker calls Microsoft with. */
  fetch = (now: () => number) =>
    (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const form = request.method === "POST" ? new URLSearchParams(await request.text()) : null;
      const call: Call = { url: request.url, method: request.method, form };
      this.calls.push(call);
      if (init?.redirect !== "error") throw new Error("Microsoft must be called with redirect: error");
      const url = new URL(request.url);
      const keys = /^\/([^/]+)\/discovery\/v2\.0\/keys$/.exec(url.pathname);
      if (url.origin === LOGIN && keys && request.method === "GET") {
        if (this.keysDelayMs > 0) await new Promise((r) => setTimeout(r, this.keysDelayMs));
        if (this.keysAnswer) return this.keysAnswer();
        const tenant = this.tenants.get(keys[1] ?? "");
        const published = tenant ? [{ ...tenant.jwk, kid: tenant.kid, use: "sig", alg: "RS256" }] : [];
        return Response.json({ keys: published });
      }
      const token = /^\/([^/]+)\/oauth2\/v2\.0\/token$/.exec(url.pathname);
      if (url.origin !== LOGIN || !token || !form) return new Response("not found", { status: 404 });
      if (this.tokenAnswer) return this.tokenAnswer(call);
      const refuse = (error: string) =>
        Response.json({ error, error_description: "AADSTS: secret detail never to be shown" }, { status: 400 });
      if (form.get("client_id") !== CLIENT_ID || !(await this.assertionOk(form, request.url, now()))) return refuse("invalid_client");
      if (form.get("grant_type") === "refresh_token") {
        const owner = this.refreshTokens.get(form.get("refresh_token") ?? "");
        if (!owner || owner.tid !== token[1]) return refuse("invalid_grant");
        const refusal = this.refused.get(`${owner.tid}/${owner.oid}`);
        if (refusal) return refuse(refusal);
        // Microsoft rotates the refresh token; the old one is spent.
        this.refreshTokens.delete(form.get("refresh_token") ?? "");
        return Response.json({ token_type: "Bearer", access_token: "access-token-never-used", refresh_token: this.issueRefresh(owner) });
      }
      if (form.get("grant_type") !== "authorization_code") return refuse("unsupported_grant_type");
      const issued = this.codes.get(form.get("code") ?? "");
      this.codes.delete(form.get("code") ?? "");
      if (!issued || issued.tenant !== token[1] || form.get("redirect_uri") !== issued.redirectUri) return refuse("invalid_grant");
      const verifier = form.get("code_verifier") ?? "";
      const challenge = toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(verifier))));
      if (challenge !== issued.challenge) return refuse("invalid_grant");
      return Response.json({
        token_type: "Bearer",
        access_token: "access-token-never-used",
        id_token: await this.idToken(issued, now()),
        refresh_token: this.issueRefresh(issued.person),
      });
    }) as typeof fetch;
}
