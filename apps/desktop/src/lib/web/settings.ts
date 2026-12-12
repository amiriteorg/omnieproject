// The web build's settings.json, kept like the desktop's (src-tauri/src/settings.rs): small, with fields it knows and
// nothing else, and a file that can't be used is reported, never replaced by an empty one.

/** Where the Budgetarks come from: a folder the browser may read (File System Access), or files copied into OPFS. */
export type Source = "folder" | "files";

export interface WebSettings {
  readonly version: 1;
  /** The organization's name, as the person typed it when they connected e-conomic (the web version can't yet). */
  readonly organizationName: string | null;
  readonly source: Source | null;
}

/** The largest settings file read: it holds a few fields, so one past this is not ours. */
export const MAX_SETTINGS_BYTES = 64 * 1024;
const MAX_NAME = 200;

export const DEFAULT_SETTINGS: WebSettings = { version: 1, organizationName: null, source: null };

export type Loaded = { readonly state: "ok"; readonly settings: WebSettings } | { readonly state: "corrupt" };

/** The settings in a file's bytes (null: no file, so the defaults), or `corrupt` where they can't be used. */
export function parseSettings(bytes: Uint8Array | null): Loaded {
  if (bytes === null) return { state: "ok", settings: DEFAULT_SETTINGS };
  if (bytes.length > MAX_SETTINGS_BYTES) return { state: "corrupt" };
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { state: "corrupt" };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { state: "corrupt" };
  const record = value as Record<string, unknown>;
  // Like the desktop's deny_unknown_fields: a field this version doesn't know is a file it can't vouch for.
  if (Object.keys(record).some((key) => !["version", "organizationName", "source"].includes(key))) return { state: "corrupt" };
  const { version, organizationName = null, source = null } = record;
  if (version !== 1) return { state: "corrupt" };
  if (organizationName !== null && (typeof organizationName !== "string" || organizationName.length > MAX_NAME))
    return { state: "corrupt" };
  if (source !== null && source !== "folder" && source !== "files") return { state: "corrupt" };
  return { state: "ok", settings: { version: 1, organizationName, source } };
}

export function serializeSettings(settings: WebSettings): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(settings, null, 2));
}

/** Whether bytes are a whole settings file: what a generation must be to be used. */
export function isWholeSettings(bytes: Uint8Array): boolean {
  return parseSettings(bytes).state === "ok";
}
