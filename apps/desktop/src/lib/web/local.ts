// The person's own records in the web build (ADR-0009 W2b): budget edits, phases, the crew plan, the commitments and the monthly
// closes. The rules are the
// desktop's (crates/omnie-local, through the WebAssembly core); this keeps the files: the same JSON file names, under the
// person's directory in OPFS, written whole or not at all (atomic.ts), with a Web Lock for each file (exclusive for a
// change, shared for a read), a file that can't be read reported and never written over, a full quota answered as
// `storage-full`, and a notice to the other tabs. Nothing here touches the network: the answers are made in the module
// and kept in OPFS, and that is all.

import type { AtomicFiles } from "./atomic.ts";
import { CLOSES_FILE_PREFIX, CLOSES_KEY_FILE, COMMITMENTS_FILE, CREW_FILE, closesFile, EDITS_FILE, PHASES_FILE } from "./layout.ts";
import type { RecordsAnswer, RecordsGlue } from "./reader.ts";

type Use = (glue: RecordsGlue) => string;

interface Kind {
  readonly file: string;
  /** What the desktop says of a file that can't be read, and of one that couldn't be written. */
  readonly unreadable: string;
  readonly notSaved: string;
  /** The most the file may hold, as the desktop's `MAX_BYTES` says (a test holds the two the same): a file past it is not
   * read, as the desktop doesn't read one. */
  readonly maxBytes: number;
}

const MIB = 1024 * 1024;
export const EDITS: Kind = {
  file: EDITS_FILE,
  unreadable: "budget-edits-unreadable",
  notSaved: "budget-edits-not-saved",
  maxBytes: 4 * MIB,
};
export const PHASES: Kind = { file: PHASES_FILE, unreadable: "phases-unreadable", notSaved: "phases-not-saved", maxBytes: 2 * MIB };
export const CREW: Kind = { file: CREW_FILE, unreadable: "crew-unreadable", notSaved: "crew-not-saved", maxBytes: 8 * MIB };
export const COMMITMENTS: Kind = {
  file: COMMITMENTS_FILE,
  unreadable: "commitments-unreadable",
  notSaved: "commitments-not-saved",
  maxBytes: 4 * MIB,
};
/** A year's closes: the file is named by the call (`fileOf`), `closes-2026.json`; this one is never read or written. */
export const CLOSES: Kind = {
  file: `${CLOSES_FILE_PREFIX}year.json`,
  unreadable: "closes-unreadable",
  notSaved: "closes-not-saved",
  maxBytes: 16 * MIB,
};
/** The year of a month written YYYY-MM, or null. */
const yearOf = (period: unknown): number | null =>
  typeof period === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(period) ? Number(period.slice(0, 4)) : null;
/** The file a call names, or `invalid-request`. */
const named = (file: string | null): string => {
  if (file === null) throw "invalid-request";
  return file;
};
/** The closes' fingerprint key (closes.rs `FingerprintKey`): its own file beside the closes' files, never in them, as on a desktop with no
 * keychain. */
export const CLOSES_KEY: Kind = {
  file: CLOSES_KEY_FILE,
  unreadable: "closes-key-unreadable",
  notSaved: "closes-not-saved",
  maxBytes: 1024,
};

/** The commands, as `api` in ipc.ts calls them (the desktop's names, arguments and answers). A read has no change. */
const COMMANDS: Readonly<
  Record<
    string,
    {
      readonly kind: Kind;
      /** The file the call names, where it isn't the kind's one (a year's closes). */
      readonly fileOf?: (args: Args) => string;
      readonly run: (file: string | undefined, args: Args, now: bigint) => Use;
    }
  >
> = {
  budget_edits: { kind: EDITS, run: (file) => (g) => g.budget_edits(file) },
  budget_edit_set: {
    kind: EDITS,
    run: (file, args, now) => {
      // As Tauri takes the arguments by name: what isn't one of them is not passed on.
      const { who, line, amount, note, sheet, at } = args;
      const change = JSON.stringify({ who, line, amount, note, sheet, at });
      return (g) => g.budget_edit_set(file, change, now);
    },
  },
  budget_edit_remove: {
    kind: EDITS,
    run: (file, args) => {
      const change = JSON.stringify({ project: args.project, line: args.line });
      return (g) => g.budget_edit_remove(file, change);
    },
  },
  phases: { kind: PHASES, run: (file) => (g) => g.phases(file) },
  phase_set: {
    kind: PHASES,
    run: (file, args, now) => {
      const change = JSON.stringify({ project: args.project, projectName: args.projectName, phase: args.phase, from: args.from });
      return (g) => g.phase_set(file, change, now);
    },
  },
  phase_remove: {
    kind: PHASES,
    run: (file, args) => {
      const change = JSON.stringify({ project: args.project, id: args.id });
      return (g) => g.phase_remove(file, change);
    },
  },
  crew: { kind: CREW, run: (file) => (g) => g.crew(file) },
  crew_save: {
    kind: CREW,
    run: (file, args) => {
      // The revision is the page's note of which file it read, not part of the plan.
      const given = typeof args.plan === "object" && args.plan !== null ? (args.plan as Args) : {};
      const { revision: _revision, ...rest } = given;
      const plan = JSON.stringify(rest);
      return (g) => g.crew_save(file, plan);
    },
  },
  commitments: { kind: COMMITMENTS, run: (file) => (g) => g.commitments(file) },
  commitments_save: {
    kind: COMMITMENTS,
    run: (file, args) => {
      // The revision the page read is part of the request: the rules refuse a save made from an older one
      // (`commitments-changed`), under this file's lock.
      const save = JSON.stringify({ project: args.project, commitments: args.commitments, base: args.base });
      return (g) => g.commitments_save(file, save);
    },
  },
  closes: { kind: CLOSES, fileOf: (args) => named(closesFile(args.year)), run: (file) => (g) => g.closes(file) },
  closes_key: { kind: CLOSES_KEY, run: (file) => (g) => g.closes_key(file) },
  closes_key_create: {
    kind: CLOSES_KEY,
    run: (file, args) => {
      // The key the page made from its own random bytes: kept only where none is kept yet.
      const offered = JSON.stringify(args.offered);
      return (g) => g.closes_key_create(file, offered);
    },
  },
  closes_save: {
    kind: CLOSES,
    // The year's file the close's month belongs in.
    fileOf: (args) => named(closesFile(yearOf((args.close as { period?: unknown } | null)?.period))),
    run: (file, args, now) => {
      // The revision the page read is part of the request: the rules refuse a save made from an older one (`closes-changed`),
      // and any that would change or drop a close kept (`closes-immutable`), under this file's lock. Stamped `now`.
      const save = JSON.stringify({ close: args.close, base: args.base });
      return (g) => g.closes_save(file, save, now);
    },
  },
};

type Args = Record<string, unknown>;

/** The commands that change a file: they take the file's lock for as long as the read, the change and the write take. */
const CHANGES = new Set([
  "budget_edit_set",
  "budget_edit_remove",
  "phase_set",
  "phase_remove",
  "crew_save",
  "commitments_save",
  "closes_save",
  "closes_key_create",
]);
/** The changes that may answer with nothing to write: a key offered where one is kept already, which stays and is the answer. */
const KEEPS = new Set(["closes_key_create"]);

/** What the records need of the worker: the person's files, the module, the Web Locks, the other tabs and the clock. */
export interface RecordsPorts {
  readonly files: AtomicFiles;
  /** Calls the module (WasmReader.records). */
  call(use: Use): Promise<RecordsAnswer>;
  locked<T>(file: string, work: () => Promise<T>, mode: LockMode): Promise<T>;
  /** Tells the other tabs which file changed. */
  changed(file: string): void;
  /** Milliseconds since 1970: the page's clock, `Date.now()`. It is passed to the rules, which read none of their own. */
  now(): number;
}

/** Whether the browser said it has no room left. */
function isQuota(error: unknown): boolean {
  return error instanceof DOMException && error.name === "QuotaExceededError";
}

export const isJson = (bytes: Uint8Array): boolean => {
  try {
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return true;
  } catch {
    return false;
  }
};

/** Which version of a file a plan was read from: a hash of its text (none: the empty text). */
export async function revisionOf(text: string | undefined): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text ?? ""));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Whether a command is one of the records'. */
export function isRecordsCommand(command: string): boolean {
  return Object.hasOwn(COMMANDS, command);
}

export class LocalRecords {
  readonly #ports: RecordsPorts;

  constructor(ports: RecordsPorts) {
    this.#ports = ports;
  }

  /** The file's text, `undefined` where there is no file yet. A file that can't be read, past the limit or not UTF-8, is
   * rejected with the desktop's code and left as it is. (A file that is text but not what the module accepts is the module's
   * to say.) */
  async #text(kind: Kind, name: string): Promise<string | undefined> {
    // The size is the directory's to say, before a byte is read: a file past the desktop's limit is never read.
    if (await this.#ports.files.exceeds(name, kind.maxBytes)) throw kind.unreadable;
    const bytes = await this.#ports.files.read(name, isJson);
    if (bytes === null) return undefined;
    if (bytes.length > kind.maxBytes) throw kind.unreadable;
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw kind.unreadable;
    }
  }

  /** The answer to `command`, as the desktop's command answers, or a rejection with the code the page says in words. */
  async run(command: string, args: Args): Promise<unknown> {
    const entry = COMMANDS[command];
    if (!entry || !Object.hasOwn(COMMANDS, command)) throw "not-in-web";
    const { kind } = entry;
    const name = entry.fileOf ? entry.fileOf(args) : kind.file;
    const changes = CHANGES.has(command);
    let wrote = false;
    const answered = await this.#ports.locked(
      name,
      async () => {
        // Taken once the lock is held: a change that waited for another tab's is stamped when it runs, not when it was asked.
        const now = BigInt(Math.floor(this.#ports.now() / 1000));
        const text = await this.#text(kind, name);
        const answer = await this.#ports.call(entry.run(text, args, now));
        if ("error" in answer) throw answer.error;
        const { file, answer: value } = answer.ok;
        // The crew plan is saved whole, so a save from a plan read before another window's save would take that save away: the
        // page says which version of the file it read, and a save over another is refused, in words, for the page to read again.
        // The web page always sends the revision it read; a save without one is refused, as the worker trusts no caller.
        if (command === "crew_save") {
          if (typeof args.base !== "string") throw "invalid-request";
          if (args.base !== (await revisionOf(text))) throw "crew-changed";
        }
        // A read has no file to write; a change does, and nothing is kept for one that didn't answer.
        if (changes && !(KEEPS.has(command) && file === undefined)) {
          if (typeof file !== "string") throw "unexpected";
          try {
            await this.#ports.files.write(name, new TextEncoder().encode(file));
          } catch (error) {
            throw isQuota(error) ? "storage-full" : kind.notSaved;
          }
          wrote = true;
        }
        if (kind !== CREW) return value;
        // The crew plan carries the revision of the file it is (the page sends it back with a save).
        return { ...(value as object), revision: await revisionOf(command === "crew_save" ? file : text) };
      },
      changes ? "exclusive" : "shared",
    );
    if (wrote) this.#ports.changed(name);
    return answered;
  }
}
