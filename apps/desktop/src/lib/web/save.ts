// Saving an export in the web build (ADR-0009 W2d), as the desktop's `save_export` and `save_workbook` do
// (apps/desktop/src-tauri/src/export.rs): the same name rule, the same 16 MiB cap, the same byte-order mark before a CSV
// file's text, and the same codes. The workbook's bytes are the desktop's too: the worker writes them with the same Rust
// writer, built to WebAssembly (crates/omnie-wasm `write_workbook`). Where the person saves it is the browser's to ask:
// its save dialog where it has one (`showSaveFilePicker`), otherwise a download. The page gets the file's name back,
// never a path; nothing is kept and nothing is sent anywhere.

import type { DocumentType } from "@omnie/finance";
import { invisible } from "../export.ts";
import type { Saved } from "../ipc.ts";

export type SaveKind = "csv" | "xlsx" | "xlsm" | "pdf";

/** The most an export may hold, as the desktop allows. */
export const MAX_BYTES = 16 * 1024 * 1024;
const MAX_NAME_CHARS = 120;
/** Excel reads a CSV file as UTF-8, æ, ø and å included, only when it starts with this mark. */
const BYTE_ORDER_MARK = new Uint8Array([0xef, 0xbb, 0xbf]);

const TYPES: Record<SaveKind, { readonly description: string; readonly mime: string }> = {
  csv: { description: "CSV", mime: "text/csv" },
  xlsx: { description: "Excel", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  // A workbook with macros, saved as it came (Regneark): Excel refuses one that says it has none.
  xlsm: { description: "Excel", mime: "application/vnd.ms-excel.sheet.macroEnabled.12" },
  pdf: { description: "PDF", mime: "application/pdf" },
};
/** The files a project's documents may be, beside those (lib/documents.ts): saved as they came. */
const DOCUMENTS: Record<Exclude<DocumentType, SaveKind>, { readonly description: string; readonly mime: string }> = {
  png: { description: "PNG", mime: "image/png" },
  jpg: { description: "JPEG", mime: "image/jpeg" },
  webp: { description: "WebP", mime: "image/webp" },
  heic: { description: "HEIC", mime: "image/heic" },
  dwg: { description: "DWG", mime: "image/vnd.dwg" },
  docx: { description: "Word", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
};
const FILES = { ...TYPES, ...DOCUMENTS };
export const mimeOf = (kind: SaveKind | DocumentType): string => FILES[kind].mime;

/** Names Windows keeps for devices, whatever their extension: "CON.csv" is not a file there. */
function reservedOnWindows(name: string): boolean {
  // ASCII upper case only, as the desktop's to_ascii_uppercase: "conın$" (a dotless ı) is no device's name.
  const stem = (name.split(".")[0] ?? "").trimEnd().replace(/[a-z]+/g, (s) => s.toUpperCase());
  if (["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"].includes(stem)) return true;
  // COM and LPT with one digit, 0 to 9, or a superscript ¹, ² or ³.
  const port = stem.startsWith("COM") || stem.startsWith("LPT") ? [...stem.slice(3)] : null;
  return port !== null && port.length === 1 && /^[0-9¹²³]$/u.test(port[0] ?? "");
}

/** Whether a suggested name is a plain file name of the kind, by the desktop's rule (export.rs `valid_name`): no folder,
 * nothing a file system treats specially, no control or invisible characters, not hidden, not a device's name. One
 * character more is refused than there: U+034F, which export.ts counts as invisible and drops from the names it makes. */
export function validName(name: string, kind: SaveKind): boolean {
  const chars = [...name].length;
  const ending = `.${kind}`;
  return (
    chars >= ending.length + 1 &&
    chars <= MAX_NAME_CHARS &&
    name.toLowerCase().endsWith(ending) &&
    !name.startsWith(".") &&
    !reservedOnWindows(name) &&
    // \p{Cc} is Rust's char::is_control (the C0 and C1 controls); the line and paragraph separators are among the
    // desktop's invisible characters, and kept elsewhere here (export.ts CONTROL).
    ![...name].some((c) => /[\p{Cc}\u2028\u2029]/u.test(c) || invisible(c) || '/\\:*?"<>|'.includes(c))
  );
}

/** A CSV file's bytes: the mark, then the text as UTF-8. Refused, as the desktop refuses it, past the cap. */
export function csvBytes(content: string): Uint8Array {
  const text = new TextEncoder().encode(content);
  if (text.length > MAX_BYTES) throw "export-too-large";
  const bytes = new Uint8Array(BYTE_ORDER_MARK.length + text.length);
  bytes.set(BYTE_ORDER_MARK);
  bytes.set(text, BYTE_ORDER_MARK.length);
  return bytes;
}

interface SaveHandle {
  readonly name: string;
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }>;
}
interface SaveWindow {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
    excludeAcceptAllOption?: boolean;
  }) => Promise<SaveHandle>;
}

/** What the browser offers for saving: its save dialog, then a download. Swappable in the tests. */
export interface Saver {
  readonly picker: SaveWindow["showSaveFilePicker"] | undefined;
  download(blob: Blob, name: string): void;
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
  // The download has started from the URL by now; it is released after, never kept.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const browserSaver = (): Saver => ({ picker: (globalThis as SaveWindow).showSaveFilePicker, download });

/**
 * Saves `bytes` as `name`: the file's name as saved, or null where the person closed the dialog. The browser's dialog
 * where it has one; where it hasn't, or refuses it here (no recent click, a frame it isn't allowed in), a download,
 * answered as `downloaded`: the browser names and places it (it may number a name that is taken, or ask), so the page
 * never says it was saved under that name. A file that can't be written is `export-not-saved`.
 */
export async function saveBytes(
  name: string,
  kind: SaveKind | DocumentType,
  bytes: Uint8Array,
  saver: Saver = browserSaver(),
): Promise<Saved> {
  const type = FILES[kind];
  const blob = new Blob([bytes as BlobPart], { type: type.mime });
  if (typeof saver.picker === "function") {
    let handle: SaveHandle | null = null;
    try {
      handle = await saver.picker.call(globalThis, {
        suggestedName: name,
        types: [{ description: type.description, accept: { [type.mime]: [`.${kind}`] } }],
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return null;
      // Refused here (SecurityError, NotAllowedError) or not usable: the download below.
    }
    if (handle) {
      try {
        const writable = await handle.createWritable();
        try {
          await writable.write(blob);
          await writable.close();
        } catch (error) {
          await writable.abort?.().catch(() => {});
          throw error;
        }
      } catch {
        throw "export-not-saved";
      }
      return handle.name;
    }
  }
  try {
    saver.download(blob, name);
  } catch {
    throw "export-not-saved";
  }
  return { downloaded: name };
}
