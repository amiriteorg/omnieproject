// Written whole or not at all (ADR-0009 decision 3). A write goes to a temporary file, is flushed and closed, then is
// moved over the old one, so a failed write (a full quota included) leaves the old file. Where a browser can't replace
// a file by moving one over it, the file is kept as numbered generations and a pointer instead: a new generation is
// written whole, then the pointer says it is the current one, then the older generations go.
//
// This is the logic alone, over the few operations of a directory it needs (`Dir`), so Vitest can run it with a
// directory in memory that fails the way a browser does. opfs.ts gives it a real OPFS directory.

/** What a directory must do. `replace` renames a file within the directory, over any file of the new name, or throws. */
export interface Dir {
  read(name: string): Promise<Uint8Array | null>;
  /** Creates or overwrites a file with the bytes, flushed and closed before it returns. Not atomic by itself. */
  write(name: string, bytes: Uint8Array): Promise<void>;
  /** Moves `from` over `to` (replacing it if there is one); throws where the browser can't. */
  replace(from: string, to: string): Promise<void>;
  /** Removes a file; nothing if there is none. */
  remove(name: string): Promise<void>;
  list(): Promise<string[]>;
  /** A file's size and modification time without reading it; null where there is none. */
  stat(name: string): Promise<{ readonly size: number; readonly lastModified: number } | null>;
}

/** How a file is replaced: by moving a temporary file over it, or as numbered generations and a pointer. */
export type Mode = "move" | "generations";

// A temporary file's name ends `.tmp-<time in base 36>-<unique>`: the time says when its write began.
const TEMP = /\.tmp-([a-z0-9]+)-[a-z0-9]+$/;
const GENERATION = /\.g(\d+)$/;

let counter = 0;
/** A name for a temporary file that no other write of this worker, nor a worker of another tab, uses at once. */
function tempName(name: string): string {
  counter += 1;
  return `${name}.tmp-${Date.now().toString(36)}-${counter.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

const pointerName = (name: string) => `${name}.ptr`;
const generationName = (name: string, n: number) => `${name}.g${n}`;

/** The longest a temporary file's suffix is: a name that will be copied must leave this much of the 255 bytes a file name may be. */
export const TEMP_SUFFIX_BYTES = 40;

/** How old a temporary file must be before it is taken for an orphan: a write in another tab takes seconds, not minutes. */
export const ORPHAN_AGE_MS = 5 * 60 * 1000;

/** Whether a name is a temporary file of a write (or of the probe) that never finished. */
export function isTemp(name: string): boolean {
  return TEMP.test(name);
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const bytesOf = (value: string) => new TextEncoder().encode(value);

export class AtomicFiles {
  readonly #dir: Dir;
  #mode: Mode | null;

  /** `mode` is given only where it is known (a test); otherwise the first write probes. */
  constructor(dir: Dir, mode: Mode | null = null) {
    this.#dir = dir;
    this.#mode = mode;
  }

  /** The mode in use, once probed. */
  get mode(): Mode | null {
    return this.#mode;
  }

  /**
   * Finds out whether this browser replaces a file by moving one over it: writes two temporary files and moves one over
   * the other. Run once at start-up; the result is kept. The probe's files are removed whatever happens.
   */
  async probe(): Promise<Mode> {
    const from = tempName("probe-from");
    const to = tempName("probe-to");
    let mode: Mode = "generations";
    try {
      await this.#dir.write(from, bytesOf("new"));
      await this.#dir.write(to, bytesOf("old"));
      await this.#dir.replace(from, to);
      const now = await this.#dir.read(to);
      const gone = (await this.#dir.read(from)) === null;
      if (now !== null && text(now) === "new" && gone) mode = "move";
    } catch {
      mode = "generations";
    } finally {
      await this.#dir.remove(from).catch(() => undefined);
      await this.#dir.remove(to).catch(() => undefined);
    }
    this.#mode = mode;
    return mode;
  }

  /**
   * Removes the temporary files an earlier run left behind (a write that never finished); answers their names. Only those
   * old enough: another tab's write in flight, or its probe, has a young temporary file, which is never touched.
   */
  async removeOrphans(now: number = Date.now(), olderThanMs: number = ORPHAN_AGE_MS): Promise<string[]> {
    const orphans = (await this.#dir.list()).filter((name) => {
      const started = TEMP.exec(name)?.[1];
      // A name whose time can't be read is no write of ours in flight: it goes.
      return started !== undefined && (Number.isNaN(Number.parseInt(started, 36)) || now - Number.parseInt(started, 36) >= olderThanMs);
    });
    for (const name of orphans) await this.#dir.remove(name).catch(() => undefined);
    return orphans;
  }

  /**
   * The file as last written whole, or null where there is none. `valid` says whether a generation's bytes are whole
   * (a parse, for JSON): a generation that isn't is passed over for the one before it.
   *
   * The rules, in order: a pointer to a generation that is there and valid; else the plain file if it is valid; else the
   * newest valid generation (so a plain file left torn after a change of mode doesn't hide a whole generation); else the
   * plain file as it is. A pointer is only ever there in generations mode, or left from it.
   */
  async read(name: string, valid: (bytes: Uint8Array) => boolean = () => true): Promise<Uint8Array | null> {
    const pointer = await this.#dir.read(pointerName(name));
    // What the pointer names, if it is there but torn: a generation the pointer chose is the file, whole or not.
    let pointed: Uint8Array | null = null;
    if (pointer !== null) {
      const n = Number.parseInt(text(pointer), 10);
      if (Number.isSafeInteger(n) && n >= 0) {
        const bytes = await this.#dir.read(generationName(name, n));
        if (bytes !== null && valid(bytes)) return bytes;
        pointed = bytes;
      }
    }
    const plain = await this.#dir.read(name);
    if (plain !== null && valid(plain)) return plain;
    const generations = (await this.#generations(name)).sort((a, b) => b - a);
    for (const n of generations) {
      const bytes = await this.#dir.read(generationName(name, n));
      if (bytes !== null && valid(bytes)) return bytes;
    }
    // Nothing whole: what the pointer chose, or the plain file, as it is, for the caller to say it can't be read: a file
    // that was there is never taken for none, which would start again from the defaults. A generation no pointer names is a
    // first write that never finished: there was no file before it, and there is none now.
    return pointed ?? plain;
  }

  /**
   * Whether the file, or any generation of it, is larger than `limit` bytes: known from the directory's own listing, before a
   * byte is read (the desktop's bounded read).
   */
  async exceeds(name: string, limit: number): Promise<boolean> {
    const names = [name, ...(await this.#generations(name)).map((n) => generationName(name, n))];
    for (const candidate of names) {
      const stat = await this.#dir.stat(candidate);
      if (stat !== null && stat.size > limit) return true;
    }
    return false;
  }

  /** Writes the file whole or not at all: after it returns it is the new bytes, and if it throws it is what it was. */
  async write(name: string, bytes: Uint8Array): Promise<void> {
    const mode = this.#mode ?? (await this.probe());
    if (mode === "move") await this.#writeByMove(name, bytes);
    else await this.#writeGeneration(name, bytes);
  }

  /**
   * Writes a file that can be made again from the person's own (a copy of a Budgetark): the same as `write` where files
   * are moved over, and where they can't be, the old file is removed and the new one moved into its place (and where
   * a file can't be moved at all, written in place). A crash in between loses the copy, which the person adds again.
   */
  async writeCopy(name: string, bytes: Uint8Array): Promise<void> {
    const mode = this.#mode ?? (await this.probe());
    if (mode === "move") return this.#writeByMove(name, bytes);
    const temp = tempName(name);
    try {
      await this.#dir.write(temp, bytes);
      await this.#dir.remove(name);
      try {
        await this.#dir.replace(temp, name);
      } catch {
        // No move at all: the copy is written in place. A crash in the write leaves a copy that reads as damaged, which the
        // person's own file replaces by adding it again.
        await this.#dir.write(name, bytes);
      }
    } finally {
      await this.#dir.remove(temp).catch(() => undefined);
    }
  }

  /**
   * Removes a copy the person asked to take out: the file, and a pointer or generations of it left from generations mode,
   * so nothing of it reads back. Other files are never touched. Answers whether there was anything of it.
   */
  async removeCopy(name: string): Promise<boolean> {
    const parts = [name, pointerName(name), ...(await this.#generations(name)).map((n) => generationName(name, n))];
    const there = new Set(await this.#dir.list());
    const found = parts.filter((part) => there.has(part));
    // The file itself last: until it goes, a failure leaves the copy readable as it was, not half removed.
    for (const part of found.filter((p) => p !== name)) await this.#dir.remove(part);
    if (there.has(name)) await this.#dir.remove(name);
    return found.length > 0;
  }

  async #writeByMove(name: string, bytes: Uint8Array): Promise<void> {
    const temp = tempName(name);
    try {
      await this.#dir.write(temp, bytes);
      // A pointer left from generations mode would shadow the file about to be written: it goes first.
      await this.#dir.remove(pointerName(name));
      await this.#dir.replace(temp, name);
    } catch (error) {
      await this.#dir.remove(temp).catch(() => undefined);
      throw error;
    }
    // The generations are the old file's now. Failing to remove them harms nothing: no pointer names them.
    for (const n of await this.#generations(name)) await this.#dir.remove(generationName(name, n)).catch(() => undefined);
  }

  async #writeGeneration(name: string, bytes: Uint8Array): Promise<void> {
    const generations = await this.#generations(name);
    const next = Math.max(-1, ...generations) + 1;
    const generation = generationName(name, next);
    try {
      await this.#dir.write(generation, bytes);
      await this.#dir.write(pointerName(name), bytesOf(String(next)));
    } catch (error) {
      await this.#dir.remove(generation).catch(() => undefined);
      throw error;
    }
    // The generation before this one stays, in case this one proves unreadable; older ones go.
    for (const n of generations) if (n < next - 1) await this.#dir.remove(generationName(name, n)).catch(() => undefined);
    // A plain file from before the mode changed is the old file's.
    await this.#dir.remove(name).catch(() => undefined);
  }

  async #generations(name: string): Promise<number[]> {
    const prefix = `${name}.g`;
    return (await this.#dir.list())
      .filter((entry) => entry.startsWith(prefix))
      .map((entry) => GENERATION.exec(entry)?.[1])
      .filter((digits): digits is string => digits !== undefined)
      .map(Number)
      .filter(Number.isSafeInteger);
  }
}
