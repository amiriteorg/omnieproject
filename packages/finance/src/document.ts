import { type CalculationProblem, isObject, Reader } from "./calculation.ts";

// A project's documents (ADR-0013), as the page and the portal both read and write them: what is said of one, and which files
// are taken. A document is a file kept as it came, or a link to where it already is, never both.
//
// What a file is, is read from its first bytes, never from its name or from what the browser says of it. The list is closed:
// what a browser could run (a page, a drawing with a script in it) isn't on it.

export const DOCUMENT_LIMITS = {
  /** The most a file may weigh. */
  file: 20 * 1024 * 1024,
  name: 200,
  project: 40,
  link: 2000,
  note: 500,
} as const;

export const DOCUMENT_KINDS = ["contract", "drawing", "photo", "other"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/** What is said of a document. */
export interface DocumentAbout {
  readonly name: string;
  readonly project: string;
  readonly kind: DocumentKind;
  /** Shown to the fitters on the project too. Never so unless someone says it. */
  readonly crew: boolean;
  /** Where it is, where it isn't kept in Omnie. */
  readonly link: string | null;
}
export type ReadDocumentAbout =
  | { readonly ok: true; readonly about: DocumentAbout }
  | { readonly ok: false; readonly problems: readonly CalculationProblem[] };

/** A link that is taken: https, to a named host, with no name or password in it. */
export function isDocumentLink(link: string): boolean {
  // Read by its shape, as this package has no URL of its own: scheme, host with a dot, an optional port, then no space or control.
  return (
    link.length <= DOCUMENT_LIMITS.link &&
    /^https:\/\/(?:[a-z0-9æøå](?:[a-z0-9æøå-]{0,61}[a-z0-9æøå])?\.)+[a-z]{2,63}(?::\d{1,5})?(?:[/?#][^\s\\\p{Cc}\p{Cf}]*)?$/iu.test(link)
  );
}

export function readDocumentAbout(body: unknown): ReadDocumentAbout {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["name", "project", "kind", "crew", "link"], "");
  const name = r.text(body, "name", "", DOCUMENT_LIMITS.name);
  const project = r.text(body, "project", "", DOCUMENT_LIMITS.project);
  if (r.problems.length === 0 && name === "") r.fail("name", "missing");
  if (r.problems.length === 0 && project === "") r.fail("project", "missing");
  const { kind, crew, link } = body;
  if (!DOCUMENT_KINDS.includes(kind as DocumentKind)) r.fail("kind", "unknown");
  if (typeof crew !== "boolean") r.fail("crew", "unknown");
  if (link !== null && (typeof link !== "string" || !isDocumentLink(link))) r.fail("link", "not-text");
  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  return { ok: true, about: { name, project, kind: kind as DocumentKind, crew: crew as boolean, link: link as string | null } };
}

export const DOCUMENT_TYPES = ["pdf", "png", "jpg", "webp", "heic", "dwg", "docx", "xlsx"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

const ascii = (file: Uint8Array, from: number, to: number) => String.fromCharCode(...file.subarray(from, to));
/** Whether `text` stands in the file. The names in a zip are never compressed. */
function holds(file: Uint8Array, text: string): boolean {
  const first = text.charCodeAt(0);
  for (let at = file.indexOf(first); at !== -1; at = file.indexOf(first, at + 1))
    if (ascii(file, at, at + text.length) === text) return true;
  return false;
}

/** What a file is, by what is in it; null where it is none of what is taken. An Office file with macros isn't. */
export function documentType(file: Uint8Array): DocumentType | null {
  if (ascii(file, 0, 5) === "%PDF-") return "pdf";
  if (file[0] === 0x89 && ascii(file, 1, 8) === "PNG\r\n\u001a\n") return "png";
  if (file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff) return "jpg";
  if (ascii(file, 0, 4) === "RIFF" && ascii(file, 8, 12) === "WEBP") return "webp";
  if (ascii(file, 4, 8) === "ftyp" && ["heic", "heix", "mif1", "msf1"].includes(ascii(file, 8, 12))) return "heic";
  if (/^AC10[0-9]{2}$/.test(ascii(file, 0, 6))) return "dwg";
  if (ascii(file, 0, 4) === "PK\u0003\u0004") {
    if (holds(file, "vbaProject.bin")) return null;
    if (holds(file, "word/document.xml")) return "docx";
    if (holds(file, "xl/workbook.xml")) return "xlsx";
  }
  return null;
}
