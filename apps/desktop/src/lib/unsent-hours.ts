// A fitter's hours the portal hasn't got yet, kept on their own device until it has (ADR-0009 §3, the owner's yes of
// 2026-12-30): written where there is no connection, they were lost when the phone closed the page. In IndexedDB, a month
// at a time under `<organization>/<person>/`, so another person on the same phone is never shown them. Gone once they are
// saved, when the person signs out, and after 60 days. The office's corrections are never kept here, nor the demo's hours.

import { changedDays, merged, type Sheet, sheetFrom } from "./my-hours.ts";

/** A month's changes not yet saved: the sheet as the person left it, the days that differ from the saved one, and the
 * version of that saved one (null where there was none). */
export interface Edit {
  readonly sheet: Sheet;
  readonly touched: readonly string[];
  readonly from: number | null;
}
export type Edits = Readonly<Record<string, Edit>>;

const DATABASE = "omnie-hours";
const STORE = "unsent";
/** The longest any are kept (ms). */
export const KEPT_FOR = 60 * 24 * 60 * 60 * 1000;

const keyOf = (org: string, person: string, month: string) => `${org}/${person}/${month}`;

/** What was kept, as an edit; null where it isn't one of the person's for that month, or was kept too long ago. */
export function editFrom(value: unknown, person: string, month: string, now: number): Edit | null {
  try {
    const { at, touched, from, sheet: body } = value as { at: unknown; touched: unknown; from: unknown; sheet: unknown };
    const sheet = sheetFrom(body);
    if (!sheet || sheet.person !== person || sheet.month !== month || !/^\d{4}-\d{2}$/.test(month)) return null;
    if (typeof at !== "number" || now - at > KEPT_FOR) return null;
    if (from !== null && typeof from !== "number") return null;
    if (!Array.isArray(touched) || touched.length === 0) return null;
    if (![...touched, ...sheet.days.map((d) => d.date)].every((d) => typeof d === "string" && d.startsWith(`${month}-`))) return null;
    return { sheet, touched, from };
  } catch {
    return null;
  }
}

/** What to do with a month's hours left unsaved, now that what the portal has (`saved`, at `version`) is read again. */
export type Found =
  /** As it was when they were written, or changed only by the person: to be saved. */
  | { readonly kind: "send"; readonly edit: Edit }
  /** They are there already: only the answer was lost. */
  | { readonly kind: "saved" }
  /** Someone else changed the month, or had days of it approved (`approved`): the rest on top, to look over. */
  | { readonly kind: "look"; readonly edit: Edit | null; readonly approved: boolean };

export function found(
  mine: Edit,
  saved: { readonly sheet: Sheet; readonly version: number } | null,
  /** The person changed it last. */
  own: boolean,
  /** Whether a day can still be changed: not in a period approved. */
  open: (date: string) => boolean,
): Found {
  const version = saved?.version ?? null;
  const allOpen = mine.touched.every(open);
  if (allOpen && mine.from === version) return { kind: "send", edit: mine };
  // The changed days on top of what is there now; the others are as they are there.
  const sheet = merged(saved?.sheet ?? { ...mine.sheet, days: [] }, mine.sheet, new Set(mine.touched.filter(open)));
  const touched = changedDays(saved?.sheet ?? null, sheet);
  const edit = touched.length > 0 ? { sheet, touched, from: version } : null;
  if (!allOpen) return { kind: "look", edit, approved: true };
  if (edit === null) return { kind: "saved" };
  return own ? { kind: "send", edit } : { kind: "look", edit, approved: false };
}

function opened(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexeddb"));
  });
}

// One at a time, in the order asked for: hours saved are never kept again by a write begun before.
let last: Promise<unknown> = Promise.resolve();
function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, answer: (value: T) => void) => void): Promise<T | undefined> {
  const next = last.then(async () => {
    const db = await opened();
    try {
      return await new Promise<T | undefined>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        let answer: T | undefined;
        transaction.oncomplete = () => resolve(answer);
        transaction.onerror = () => reject(transaction.error ?? new Error("indexeddb"));
        transaction.onabort = () => reject(transaction.error ?? new Error("indexeddb"));
        work(transaction.objectStore(STORE), (value) => {
          answer = value;
        });
      });
    } finally {
      db.close();
    }
  });
  last = next.catch(() => undefined);
  return next;
}

/** Keeps a month's changes, in place of what was kept of it. False where the browser can't (a private window, or full). */
export async function keepHours(org: string, person: string, month: string, edit: Edit): Promise<boolean> {
  try {
    await run("readwrite", (store) => store.put({ ...edit, at: Date.now() }, keyOf(org, person, month)));
    return true;
  } catch {
    return false;
  }
}

/** Forgets a month: it is saved, or taken back. */
export async function dropHours(org: string, person: string, month: string): Promise<void> {
  await run("readwrite", (store) => store.delete(keyOf(org, person, month))).catch(() => undefined);
}

/** The person's months kept here. What has been kept too long is deleted, whoever's it is. */
export async function keptHere(org: string, person: string): Promise<Edits> {
  const edits: Record<string, Edit> = {};
  const now = Date.now();
  await run("readwrite", (store) => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const [o, p, month = ""] = String(cursor.key).split("/");
      const at = (cursor.value as { at?: unknown } | null)?.at;
      if (typeof at !== "number" || now - at > KEPT_FOR) cursor.delete();
      else if (o === org && p === person) {
        const edit = editFrom(cursor.value, person, month, now);
        if (edit) edits[month] = edit;
      }
      cursor.continue();
    };
  }).catch(() => undefined);
  return edits;
}

/** Deletes everything of the person's kept here, in every organization: they sign out. */
export async function forgetHours(person: string): Promise<void> {
  await run("readwrite", (store) => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (String(cursor.key).split("/")[1] === person) cursor.delete();
      cursor.continue();
    };
  }).catch(() => undefined);
}
