import { DOCUMENT_LIMITS, type DocumentAbout, type DocumentKind, type DocumentType } from "@omnie/finance";
import { holds } from "./held.ts";
import { capabilities } from "./ipc.ts";

// A project's documents (ADR-0013), as the page reads and keeps them: on the portal the organization's store's
// (web/documents.ts), where the portal has them switched on; in the demo the page's memory (demo/documents.ts); the desktop
// app has none. A document is a file as it came, or a link to where one is.

export interface ProjectDocument extends DocumentAbout {
  readonly id: string;
  /** What the file is, and its weight; null of a link. */
  readonly type: DocumentType | null;
  readonly size: number | null;
  readonly createdAt: string;
  /** Empty for a fitter, who isn't told. */
  readonly createdByName: string;
  /** Whether the signed-in person put it there, and so may erase it. */
  readonly mine: boolean;
}
/** What stays of an erased one, told to an administrator and an auditor. */
export interface ErasedDocument {
  readonly id: string;
  readonly project: string;
  readonly at: string;
  readonly byName: string;
  readonly note: string;
}

export type DocumentFailure =
  | "signed-out"
  | "organization-changed"
  | "forbidden"
  | "gone"
  | "too-large"
  | "type"
  | "too-many"
  | "full"
  | "network"
  | "unavailable"
  | "unexpected";
export type DocumentResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly why: DocumentFailure };

export interface Documents {
  /** The newest first; `project` for one project's alone. */
  list(
    project?: string,
  ): Promise<DocumentResult<{ readonly documents: readonly ProjectDocument[]; readonly erased: readonly ErasedDocument[] }>>;
  file(id: string): Promise<DocumentResult<Uint8Array>>;
  /** A file with what is said of it; or a link, with no file. */
  add(about: DocumentAbout, file: Uint8Array | null): Promise<DocumentResult<ProjectDocument>>;
  /** Whether the project's fitters see it. */
  share(id: string, crew: boolean): Promise<DocumentResult<ProjectDocument>>;
  /** Whole, for everyone and for good. */
  erase(id: string, why: string): Promise<DocumentResult<null>>;
}

/** Who may do what, as the portal has it (apps/portal/src/documents.ts). The page offers by these; the portal decides. */
export const DOCUMENT_ROLES = {
  write: ["management", "finance", "project-manager", "sales"],
  read: ["management", "finance", "project-manager", "sales", "auditor"],
  erase: ["organization-admin"],
} as const;
export const mayDocuments = (role: string | null, what: keyof typeof DOCUMENT_ROLES): boolean => holds(role, DOCUMENT_ROLES[what]);

let demo: Promise<Documents> | null = null;
/** The documents this build has for this person, or none: asked once who is signed in is known. */
export async function documentsHere(orgId: string | null): Promise<Documents | null> {
  if (capabilities.demo) {
    demo ??= import("./demo/documents.ts").then((m) => m.demoDocuments(() => new Date()));
    return demo;
  }
  if (!capabilities.browserStorage || orgId === null) return null;
  // Not asked for where the portal hasn't them switched on.
  const { documentsOn } = await import("./web/portal.ts");
  return documentsOn() ? (await import("./web/documents.ts")).webDocuments(orgId) : null;
}

// ── What a file is likely to be, and what it is called ──────────────────────────────────────────────────────────────

const WORDS: readonly (readonly [DocumentKind, RegExp])[] = [
  ["contract", /kontrakt|contract|entreprise|ordrebekr|aftale|agreement/i],
  ["drawing", /tegning|drawing|plan\b|snit|facade|opstalt|detalje|\.dwg$/i],
  ["photo", /\.(?:jpe?g|png|webp|heic)$/i],
];
/** What a file is likely to be, by its name: a guess the person sees and can change before it is kept. */
export const kindOf = (name: string): DocumentKind => WORDS.find(([, words]) => words.test(name))?.[0] ?? "other";

/** What a file may be named in the list: its own name, without what can't be seen, no longer than is kept. */
export const nameOf = (name: string): string =>
  name
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .trim()
    .slice(0, DOCUMENT_LIMITS.name)
    .trim();

/** What a link is called where nothing else is said: the last word of its address, else its host. */
export function linkName(link: string): string {
  const [, host = link, path = ""] = /^https:\/\/([^/?#]+)([^?#]*)/i.exec(link) ?? [];
  const last = path.split("/").filter(Boolean).at(-1) ?? "";
  try {
    return nameOf(decodeURIComponent(last)) || host;
  } catch {
    return nameOf(last) || host;
  }
}

/** The name a document is saved under: a plain file name with the ending its bytes ask for, whatever it was called. */
export function fileNameOf(name: string, type: DocumentType): string {
  const plain = name
    .replace(/[\p{Cc}\p{Cf}/\\:*?"<>|]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+/, "")
    .trim();
  const has = type === "jpg" ? /\.jpe?g$/i.test(plain) : plain.toLowerCase().endsWith(`.${type}`);
  const stem = has ? plain.replace(/\.[^.]*$/, "") : plain;
  const ending = has ? plain.slice(stem.length) : `.${type}`;
  const cut = [...stem]
    .slice(0, 100)
    .join("")
    .replace(/[. ]+$/, "");
  // A name Windows keeps for a device is one there whatever comes after its first full stop.
  const safe = cut.replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\s*(?:\.|$))/i, "$1_");
  return `${safe || "dokument"}${ending}`;
}

/** The pictures a page can show itself; any other file is saved. */
export const SHOWN: ReadonlySet<DocumentType | null> = new Set<DocumentType | null>(["png", "jpg", "webp"]);

/** "2,4 MB", "310 kB": a file's weight, in the reader's own numbers. */
export function weightText(locale: string, size: number): string {
  const [value, unit, digits] = size >= 1_000_000 ? [size / 1_000_000, "MB", 1] : [Math.max(1, size / 1000), "kB", 0];
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${unit}`;
}
