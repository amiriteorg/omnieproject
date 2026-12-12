// The Budgetarks of the chosen source, read into plans as the desktop reads a folder (src-tauri/src/plans.rs): the files
// by name first, then each one's size against the limit before a byte of it is read, then the plans with every file
// whose project number another file also claims set aside. The reading itself is the WebAssembly core's.

import type { FileCode, Plan } from "../ipc.ts";
import { FILE_BYTES, isBudgetFile, MAX_FILES } from "./layout.ts";
import type { ReadAnswer } from "./reader.ts";

/** A file as a directory lists it: its size and time are known without reading it, its bytes only when asked. */
export interface Entry {
  readonly name: string;
  readonly size: number;
  readonly lastModified: number;
  read(): Promise<Uint8Array>;
}

export interface FileProblem {
  readonly file: string;
  readonly code: FileCode;
}

export interface PlansRead {
  readonly plans: Plan[];
  readonly problems: FileProblem[];
}

/** What each file gave the last time it was read, kept until the file changes (its size or time), as the desktop does. */
export type PlanCache = Map<string, { readonly size: number; readonly lastModified: number; readonly answer: ReadAnswer }>;

/** Which project a number names: "001" and "1" are the same one (omnie_core::overview::small_number). */
export function numberKey(number: string): string {
  return /^[0-9]{1,12}$/.test(number) ? String(Number(number)) : number;
}

/** The plans, with every file whose project number another file also claims set aside as `duplicate-number`: which one is
 * right is for a person to decide (the desktop's `gather`). Files stay in the order given. */
export function gather(results: readonly (readonly [string, ReadAnswer])[]): PlansRead {
  const counts = new Map<string, number>();
  for (const [, answer] of results) {
    if ("ok" in answer) counts.set(numberKey(answer.ok.number), (counts.get(numberKey(answer.ok.number)) ?? 0) + 1);
  }
  const read: PlansRead = { plans: [], problems: [] };
  for (const [file, answer] of results) {
    if (!("ok" in answer)) read.problems.push({ file, code: answer.error });
    else if ((counts.get(numberKey(answer.ok.number)) ?? 0) > 1) read.problems.push({ file, code: "duplicate-number" });
    else read.plans.push(answer.ok);
  }
  return read;
}

/**
 * Reads the Budgetarks among `entries`. More than [`MAX_FILES`] of them is a folder chosen by mistake: nothing is read and
 * `folder` is the one problem, `too-many-files`. A file over the limit is `too-large` by its `size`, before `read()` is
 * called. `readOne` is the core (a trap in it is answered `unreadable` there).
 */
export async function readPlans(
  entries: readonly Entry[],
  folder: string,
  readOne: (bytes: Uint8Array, file: string) => Promise<ReadAnswer>,
  cache: PlanCache = new Map(),
): Promise<PlansRead> {
  const files = entries.filter((e) => isBudgetFile(e.name)).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (files.length > MAX_FILES) return { plans: [], problems: [{ file: folder, code: "too-many-files" }] };
  const results: (readonly [string, ReadAnswer])[] = [];
  const kept: PlanCache = new Map();
  for (const entry of files) {
    const seen = cache.get(entry.name);
    let answer: ReadAnswer;
    let keep = true;
    if (seen && seen.size === entry.size && seen.lastModified === entry.lastModified) {
      answer = seen.answer;
    } else if (entry.size > FILE_BYTES) {
      answer = { error: "too-large" };
    } else {
      try {
        answer = await readOne(await entry.read(), entry.name);
        // The module's own failing isn't its answer about the file: asked again next time.
        keep = !("error" in answer && answer.trapped === true);
      } catch {
        // A file that couldn't be read, or a reader that threw: a failure of the moment, not a fact about the file.
        answer = { error: "unreadable" };
        keep = false;
      }
    }
    if (keep) kept.set(entry.name, { size: entry.size, lastModified: entry.lastModified, answer });
    results.push([entry.name, answer]);
  }
  // Files that are gone are forgotten.
  cache.clear();
  for (const [name, value] of kept) cache.set(name, value);
  return gather(results);
}
