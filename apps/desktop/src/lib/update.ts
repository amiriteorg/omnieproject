// Updates (DESK-066): what the app knows about a newer version, as a state the views draw. The check and the download
// run in Rust (tauri-plugin-updater); this only follows them. Nothing installs without the person's click, and an
// automatic check, at most once a day, says nothing unless it finds a version.

/** A newer version, as the release feed announces it: its number, its release notes and when it was published. */
export interface Offer {
  readonly version: string;
  readonly notes: string;
  /** RFC 3339, or null where the feed gives none. */
  readonly date: string | null;
}

/** Why a check or an install didn't go through, as a code the views put in words. */
export type UpdateProblem = "offline" | "timeout" | "no-feed" | "unavailable" | "signature" | "no-platform" | "install" | "unknown";

const PROBLEMS: readonly UpdateProblem[] = [
  "offline",
  "timeout",
  "no-feed",
  "unavailable",
  "signature",
  "no-platform",
  "install",
  "unknown",
];

/** The Rust side's failure (update.rs): a code and the updater's message. */
function failure(error: unknown): { readonly problem: UpdateProblem | null; readonly detail: string } | null {
  if (typeof error !== "object" || error === null || !("detail" in error) || typeof error.detail !== "string") return null;
  const problem = "problem" in error ? PROBLEMS.find((p) => p === error.problem) : undefined;
  return { problem: problem ?? null, detail: error.detail };
}

export type UpdateState =
  /** Not checked in this session. */
  | { readonly kind: "idle" }
  | { readonly kind: "checking"; readonly manual: boolean }
  | { readonly kind: "current"; readonly manual: boolean }
  | { readonly kind: "available"; readonly offer: Offer }
  /** `total` is null until the download says its size, or if it never does. */
  | { readonly kind: "downloading"; readonly offer: Offer; readonly received: number; readonly total: number | null }
  | { readonly kind: "installing"; readonly offer: Offer }
  | { readonly kind: "restarting"; readonly offer: Offer }
  | {
      readonly kind: "failed";
      readonly during: "check" | "install";
      /** An automatic check's failure is kept for Om Omnie, never shown anywhere else. */
      readonly manual: boolean;
      readonly problem: UpdateProblem;
      /** The updater's own message, for a report. */
      readonly detail: string;
      /** The version that failed to install, so it can be tried again. */
      readonly offer: Offer | null;
    };

export type UpdateEvent =
  | { readonly type: "check"; readonly manual: boolean }
  | { readonly type: "none" }
  | { readonly type: "found"; readonly offer: Offer }
  | { readonly type: "install" }
  | { readonly type: "started"; readonly total: number | null }
  | { readonly type: "progress"; readonly chunk: number }
  | { readonly type: "downloaded" }
  | { readonly type: "installed" }
  | { readonly type: "failed"; readonly error: unknown };

/** The update's state after `event`. An event that doesn't fit the state (a late answer, a second click) leaves it. */
export function reduce(state: UpdateState, event: UpdateEvent): UpdateState {
  switch (event.type) {
    case "check":
      // Never in the middle of an install: the version being installed stays the one shown.
      return busy(state) ? state : { kind: "checking", manual: event.manual };
    case "none":
      return state.kind === "checking" ? { kind: "current", manual: state.manual } : state;
    case "found":
      return state.kind === "checking" ? { kind: "available", offer: event.offer } : state;
    case "install": {
      // The version on offer, or the one whose install failed, tried again.
      const offer = state.kind === "available" ? state.offer : state.kind === "failed" && state.during === "install" ? state.offer : null;
      return offer ? { kind: "downloading", offer, received: 0, total: null } : state;
    }
    case "started":
      return state.kind === "downloading" ? { ...state, total: size(event.total) } : state;
    case "progress":
      return state.kind === "downloading" && Number.isFinite(event.chunk) && event.chunk > 0
        ? { ...state, received: state.received + event.chunk }
        : state;
    case "downloaded":
      return state.kind === "downloading" ? { kind: "installing", offer: state.offer } : state;
    case "installed":
      return state.kind === "installing" ? { kind: "restarting", offer: state.offer } : state;
    case "failed":
      if (state.kind === "checking") {
        return {
          kind: "failed",
          during: "check",
          manual: state.manual,
          problem: classify(event.error),
          detail: detail(event.error),
          offer: null,
        };
      }
      if (state.kind === "downloading" || state.kind === "installing" || state.kind === "restarting") {
        const problem = classify(event.error);
        return {
          kind: "failed",
          during: "install",
          manual: true,
          // Past the download, a failure that isn't the signature is the install's.
          problem: state.kind !== "downloading" && problem !== "signature" ? "install" : problem,
          detail: detail(event.error),
          offer: state.offer,
        };
      }
      return state;
  }
}

/** Downloading, installing or restarting: no new check, and no second install. */
export function busy(state: UpdateState): boolean {
  return state.kind === "downloading" || state.kind === "installing" || state.kind === "restarting";
}

const size = (n: number | null) => (n !== null && Number.isFinite(n) && n > 0 ? n : null);

const message = (error: unknown) =>
  typeof error === "string" ? error : error instanceof Error ? error.message : (failure(error)?.detail ?? String(error));

/** The updater's message, cut to a length a person can read and copy into a report. */
export function detail(error: unknown): string {
  const text = message(error).replace(/\s+/g, " ").trim();
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}

/** What went wrong, from the message tauri-plugin-updater (and reqwest and minisign under it) gives. */
export function classify(error: unknown): UpdateProblem {
  const coded = failure(error)?.problem;
  if (coded) return coded;
  const text = message(error).toLowerCase();
  if (/signature|signed for version|different key than|minisign/.test(text)) return "signature";
  if (/platform .* was not found|none of the fallback platforms/.test(text)) return "no-platform";
  if (/could not fetch a valid release json|error decoding response body|missing field|invalid type|expected value/.test(text)) {
    return "no-feed";
  }
  if (/download request failed with status/.test(text)) return "unavailable";
  if (/timed out|timeout/.test(text)) return "timeout";
  if (/error sending request|dns|connection|network|offline|request or response body error/.test(text)) return "offline";
  if (/install|authentication failed|temp directory|previous app|permission denied|access is denied|archive|updater binary/.test(text)) {
    return "install";
  }
  return "unknown";
}

/** A day between automatic checks. */
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

/** Whether the automatic check is due: on, and never checked, or last checked a day or more ago. A time that can't be
 * read, or one in the future (a clock set back), counts as never. */
export function due(auto: boolean, lastChecked: string | null, now: Date): boolean {
  if (!auto) return false;
  const last = lastChecked === null ? Number.NaN : Date.parse(lastChecked);
  if (!Number.isFinite(last) || last > now.getTime()) return true;
  return now.getTime() - last >= CHECK_EVERY_MS;
}

/** How far the download is, from 0 to 1; null while its size isn't known. */
export function fraction(received: number, total: number | null): number | null {
  if (total === null || total <= 0) return null;
  return Math.min(1, Math.max(0, received / total));
}

/** Bytes as megabytes to one decimal, as a decimal string (for `formatAmount`). */
export function megabytes(bytes: number): string {
  return (Math.max(0, bytes) / 1_000_000).toFixed(1);
}

/** Release notes as plain text: the CHANGELOG's Markdown without its marks, a list item as a bullet. The notes come
 * from the feed, so every pattern here is linear in their length: a link's text and address are bounded and can't
 * hold a bracket or a parenthesis, so a run of "[" can't make the scan start over at each one (the review of #109). */
export function plainNotes(body: string | null | undefined): string {
  if (!body) return "";
  return body
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/^(\s*)[-*] /, "$1• ").replace(/^#{1,6}\s+/, ""))
    .join("\n")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\][\n]{1,200})\]\([^()\s]{0,500}\)/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
