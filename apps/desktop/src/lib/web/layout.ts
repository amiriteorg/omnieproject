// What the web build keeps, and where (ADR-0009 decision 3). Everything is under `/<organization id>/<user id>/` in the
// origin's private file system (OPFS), and the folder handle is in IndexedDB under the same key, so another person on
// the same browser never sees it. Pure: no browser API, so Vitest can test it.

import { TEMP_SUFFIX_BYTES } from "./atomic.ts";

/** The person's place in the origin's storage: `[organization id, user id]`. */
export type Scope = readonly [organization: string, user: string];

/** The plain web build's one person (no portal, no sign-in): its files have always been here. */
export const LOCAL_SCOPE: Scope = ["local", "local"];

const ORGANIZATION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const USER = /^[A-Za-z0-9_-]{1,64}$/;

/** A signed-in person's scope from the portal's session (W3b): the organization's lower-case UUID and the person's ID, or
 * null where either isn't one, never used as a path then. */
export function personScope(organization: string, user: string): Scope | null {
  return ORGANIZATION.test(organization) && USER.test(user) && user !== "local" ? [organization, user] : null;
}

/** The scope as a key, `<organization>/<user>`: IndexedDB entries and lock and channel names are made from it. */
export const keyOf = (scope: Scope): string => scope.join("/");

/** The OPFS layout under the scope's directory. */
export const SETTINGS_FILE = "settings.json";
/** The person's own records, under the same names the desktop keeps them in beside its settings (crates/omnie-local's FILE). */
export const EDITS_FILE = "budget-edits.json";
export const PHASES_FILE = "phases.json";
export const CREW_FILE = "crew.json";
export const COMMITMENTS_FILE = "commitments.json";
/** The monthly closes, one file per month closed (closes.rs FILE_PREFIX): `closes-2026-11.json`. */
export const CLOSES_FILE_PREFIX = "closes-";
/** A month's closes' file, for a month written YYYY-MM from 2000 to 2100; null for anything else. */
export const closesFile = (period: unknown): string | null =>
  typeof period === "string" && /^(20\d\d|2100)-(0[1-9]|1[0-2])$/.test(period) ? `${CLOSES_FILE_PREFIX}${period}.json` : null;
/** Whether a file is a month's closes. */
export const isClosesFile = (file: string): boolean => /^closes-\d{4}-\d{2}\.json$/.test(file);
/** The closes' fingerprint key, in its own file (closes.rs KEY_FILE). */
export const CLOSES_KEY_FILE = "closes.key";
/** The directory a person's added Budgetark files are copied into. */
export const BUDGETARK_DIR = "budgetark";
/** The IndexedDB key of the chosen folder's handle, under the scope. */
export const folderHandleKey = (scope: Scope): string => `${keyOf(scope)}/budget-folder`;

/** The Web Lock that keeps one tab's start-up (its probe and its clearing of orphans) from another's. */
export const startupLock = (scope: Scope): string => `omnie:${keyOf(scope)}:startup`;

/** The Web Lock that holds a read-modify-write of one file: named after the scope and the file. */
export function lockName(scope: Scope, file: string): string {
  return `omnie:${keyOf(scope)}:${file}`;
}

/** The BroadcastChannel the tabs of one person tell each other what changed on. */
export const channelName = (scope: Scope): string => `omnie:${keyOf(scope)}`;

/** The spreadsheet formats a Budgetark can be kept in (the desktop's EXTENSIONS, plans.rs). */
export const EXTENSIONS = ["xlsx", "xlsm", "xlsb", "xls", "ods"] as const;
/** More files than this is a folder chosen by mistake, not a set of Budgetarks (the desktop's MAX_FILES, plans.rs). */
export const MAX_FILES = 500;
/** The largest file read (omnie_files::limits::FILE_BYTES, 20 MiB): checked against `File.size` before any byte is read. */
export const FILE_BYTES = 20 * 1024 * 1024;

/** Whether a name is a Budgetark by its name alone, as the desktop decides it: not hidden, not the lock file Excel or
 * LibreOffice leave next to an open workbook, and one of the formats. Other files cost nothing. */
export function isBudgetFile(name: string): boolean {
  if (name.startsWith(".") || name.startsWith("~$")) return false;
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  const extension = name.slice(dot + 1).toLowerCase();
  return (EXTENSIONS as readonly string[]).includes(extension);
}

/** What a file the person adds is called in OPFS, or null where it can't be kept: a name with a path in it, one no
 * file system takes, or one that is no Budgetark by its name. Only the final segment of a name is used. */
export function copiedName(raw: string): string | null {
  const name = raw.slice(Math.max(raw.lastIndexOf("/"), raw.lastIndexOf("\\")) + 1).normalize("NFC");
  // Control characters and the names `.` and `..` are no file's; 255 bytes is the longest a name may be.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  if (name === "" || name === "." || name === ".." || /[\u0000-\u001f\u007f]/.test(name)) return null;
  // The longest a name may be is 255 bytes, less what a temporary file adds to it while it is written.
  if (new TextEncoder().encode(name).length > 255 - TEMP_SUFFIX_BYTES) return null;
  return isBudgetFile(name) ? name : null;
}
