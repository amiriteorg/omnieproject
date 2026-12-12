// A software authenticator for the tests: an ES256 key made here, answering WebAuthn ceremonies the way a browser's would, so the
// Worker (and @simplewebauthn/server under it) verifies real signatures, origins and RP ID hashes. Nothing here is a real credential.
const enc = new TextEncoder();

const b64 = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const unb64 = (text: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const concat = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const sha256 = async (data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", data));

// The little CBOR the attestation needs: unsigned and small negative integers, byte strings, text strings, maps.
type Cbor = number | Uint8Array | string | Map<Cbor, Cbor>;
function cbor(value: Cbor): Uint8Array {
  const head = (major: number, n: number): Uint8Array => (n < 24 ? Uint8Array.of((major << 5) | n) : Uint8Array.of((major << 5) | 24, n));
  if (typeof value === "number") return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === "string") {
    const bytes = enc.encode(value);
    return concat(head(3, bytes.length), bytes);
  }
  if (value instanceof Uint8Array) return concat(head(2, value.length), value);
  return concat(head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)]));
}

function derSignature(raw: Uint8Array): Uint8Array {
  const int = (bytes: Uint8Array): Uint8Array => {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    const body = bytes.slice(i);
    const padded = (body[0] ?? 0) & 0x80 ? concat(Uint8Array.of(0), body) : body;
    return concat(Uint8Array.of(0x02, padded.length), padded);
  };
  const r = int(raw.slice(0, 32));
  const s = int(raw.slice(32));
  return concat(Uint8Array.of(0x30, r.length + s.length), r, s);
}

const FLAGS = { up: 0x01, uv: 0x04, be: 0x08, bs: 0x10, at: 0x40 };

export interface Behavior {
  /** The origin the "browser" reports in clientDataJSON (default: the authenticator's own). */
  origin?: string;
  /** The RP ID the authenticator hashes (default: the authenticator's own). */
  rpId?: string;
  /** Report user verification (default true). */
  uv?: boolean;
  /** Counter to report (default: the authenticator's own, one higher than last time; 0 for a synced passkey). */
  counter?: number;
  /** Sign something else, so the signature is wrong. */
  badSignature?: boolean;
  /** Answer a different challenge than the one asked. */
  challenge?: string;
}

interface CreationOptions {
  challenge: string;
  rp: { id?: string };
  user: { id: string };
}
interface RequestOptions {
  challenge: string;
  rpId?: string;
}

export class SoftwareAuthenticator {
  readonly credentialId = crypto.getRandomValues(new Uint8Array(32));
  private keys = crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;
  private userHandle = "";
  private readonly origin: string;
  private readonly rpId: string;
  private readonly counterMode: "increment" | "zero";
  counter = 0;
  /** Backup eligibility and state, as the authenticator data's BE and BS flags report them (a synced passkey: both true). */
  backup = { eligible: false, backedUp: false };

  /** `counterMode` "increment" gives a counter that goes up by one per use; "zero" is a synced passkey, which reports 0. */
  constructor(origin: string, rpId: string, counterMode: "increment" | "zero" = "increment") {
    this.origin = origin;
    this.rpId = rpId;
    this.counterMode = counterMode;
  }

  get id(): string {
    return b64(this.credentialId);
  }

  private clientData(type: string, challenge: string, origin: string): Uint8Array<ArrayBuffer> {
    return enc.encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  private flags(uv: boolean, attested: boolean): number {
    return (
      FLAGS.up |
      (uv ? FLAGS.uv : 0) |
      (this.backup.eligible ? FLAGS.be : 0) |
      (this.backup.backedUp ? FLAGS.bs : 0) |
      (attested ? FLAGS.at : 0)
    );
  }

  private nextCounter(behavior: Behavior): number {
    if (behavior.counter !== undefined) return behavior.counter;
    if (this.counterMode === "zero") return 0;
    this.counter += 1;
    return this.counter;
  }

  async create(options: CreationOptions, behavior: Behavior = {}) {
    this.userHandle = options.user.id;
    const keys = await this.keys;
    const jwk = (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey;
    const cose = cbor(
      new Map<Cbor, Cbor>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, unb64(jwk.x as string)],
        [-3, unb64(jwk.y as string)],
      ]),
    );
    const counter = this.nextCounter(behavior);
    const rpIdHash = await sha256(enc.encode(behavior.rpId ?? this.rpId));
    const authData = concat(
      rpIdHash,
      Uint8Array.of(this.flags(behavior.uv ?? true, true)),
      new Uint8Array(new Uint32Array([counter]).buffer).reverse(),
      new Uint8Array(16),
      Uint8Array.of(0, this.credentialId.length),
      this.credentialId,
      cose,
    );
    const attestationObject = cbor(
      new Map<Cbor, Cbor>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", authData],
      ]),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key" as const,
      response: {
        clientDataJSON: b64(this.clientData("webauthn.create", behavior.challenge ?? options.challenge, behavior.origin ?? this.origin)),
        attestationObject: b64(attestationObject),
        transports: ["internal" as const],
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform" as const,
    };
  }

  async get(options: RequestOptions, behavior: Behavior = {}) {
    const keys = await this.keys;
    const counter = this.nextCounter(behavior);
    const rpIdHash = await sha256(enc.encode(behavior.rpId ?? this.rpId));
    const authData = concat(
      rpIdHash,
      Uint8Array.of(this.flags(behavior.uv ?? true, false)),
      new Uint8Array(new Uint32Array([counter]).buffer).reverse(),
    );
    const clientDataJSON = this.clientData("webauthn.get", behavior.challenge ?? options.challenge, behavior.origin ?? this.origin);
    const signed = concat(authData, await sha256(clientDataJSON));
    const signature = new Uint8Array(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        keys.privateKey,
        behavior.badSignature ? concat(signed, Uint8Array.of(1)) : signed,
      ),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key" as const,
      response: {
        clientDataJSON: b64(clientDataJSON),
        authenticatorData: b64(authData),
        signature: b64(derSignature(signature)),
        userHandle: this.userHandle,
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform" as const,
    };
  }
}
