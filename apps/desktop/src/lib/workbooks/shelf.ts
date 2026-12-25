import { type Kept, type KeptCell, NOTHING } from "./desk.ts";

// The workbooks a person has open, kept in their own browser (ADR-0012 step 2): each file as it came, and beside it the
// cells changed since. Nothing here sends anything anywhere. Each person in each organization has their own.

/** A workbook on the shelf, as its list shows it. */
export interface Shelved {
  readonly id: string;
  readonly name: string;
  readonly openedAt: string;
  readonly changedAt: string | null;
  readonly sheets: number;
  readonly formulas: number;
  /** How many of them come out as the file says. */
  readonly same: number;
  /** The project it belongs to, where the person has said. */
  readonly project?: string | null;
  /** Changes not saved yet in one the office shares: which version they were made from. Gone from here once saved. */
  readonly of?: { readonly version: number };
}
export interface Shelf {
  /** Whether it is still there tomorrow: the demo's isn't. */
  readonly lasts: boolean;
  list(): Promise<Shelved[]>;
  add(book: Shelved, bytes: Uint8Array): Promise<void>;
  open(id: string): Promise<{ readonly bytes: Uint8Array; readonly kept: Kept } | null>;
  keep(id: string, kept: Kept, at: string): Promise<void>;
  /** Says which project it belongs to; what is changed in it stays. */
  place(id: string, project: string | null): Promise<void>;
  remove(id: string): Promise<void>;
}

const isChanged = (kept: Kept) =>
  kept.shaped !== undefined || kept.cells.length > 0 || (kept.widths?.length ?? 0) > 0 || (kept.filters?.length ?? 0) > 0;
const byNewest = (books: Shelved[]) => books.sort((a, b) => (b.changedAt ?? b.openedAt).localeCompare(a.changedAt ?? a.openedAt));

/** The demo's: gone when the page is. */
export function passingShelf(): Shelf {
  const books = new Map<string, { book: Shelved; bytes: Uint8Array; kept: Kept }>();
  return {
    lasts: false,
    list: async () => byNewest([...books.values()].map((b) => b.book)),
    add: async (book, bytes) => void books.set(book.id, { book, bytes, kept: NOTHING }),
    open: async (id) => {
      const found = books.get(id);
      return found ? { bytes: found.bytes, kept: found.kept } : null;
    },
    keep: async (id, kept, at) => {
      const found = books.get(id);
      if (found) books.set(id, { ...found, kept, book: { ...found.book, changedAt: isChanged(kept) ? at : null } });
    },
    place: async (id, project) => {
      const found = books.get(id);
      if (found) books.set(id, { ...found, book: { ...found.book, project } });
    },
    remove: async (id) => void books.delete(id),
  };
}

const LIST = "list";
const FILES = "files";
const CHANGES = "changes";
interface Row extends Shelved {
  readonly owner: string;
}
const answered = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((done, failed) => {
    request.onsuccess = () => done(request.result);
    request.onerror = () => failed(request.error);
  });

/** The browser's own, for `owner`: one person in one organization, so another who signs in here sees none of them. */
export function browserShelf(owner: string, factory: IDBFactory = indexedDB): Shelf {
  let opened: Promise<IDBDatabase> | null = null;
  const database = () => {
    opened ??= new Promise((done, failed) => {
      const request = factory.open("omnie-workbooks", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(LIST).createIndex("owner", "owner");
        request.result.createObjectStore(FILES);
        request.result.createObjectStore(CHANGES);
      };
      request.onsuccess = () => done(request.result);
      request.onerror = () => failed(request.error);
    });
    // One that couldn't be opened is asked for again next time.
    opened.catch(() => {
      opened = null;
    });
    return opened;
  };
  const key = (id: string) => `${owner}/${id}`;
  /** Everything in `work` is kept, or none of it. */
  const write = async (work: (at: IDBTransaction) => void | Promise<void>): Promise<void> => {
    const t = (await database()).transaction([LIST, FILES, CHANGES], "readwrite");
    const done = new Promise<void>((kept, failed) => {
      t.oncomplete = () => kept();
      t.onerror = () => failed(t.error);
      t.onabort = () => failed(t.error);
    });
    await work(t);
    return done;
  };
  return {
    lasts: true,
    async list() {
      const t = (await database()).transaction(LIST);
      const rows = (await answered(t.objectStore(LIST).index("owner").getAll(owner))) as Row[];
      return byNewest(rows.map(({ owner: _, ...book }) => book));
    },
    add: (book, bytes) =>
      write((t) => {
        t.objectStore(LIST).put({ ...book, owner } satisfies Row, key(book.id));
        t.objectStore(FILES).put(bytes, key(book.id));
      }),
    async open(id) {
      const t = (await database()).transaction([FILES, CHANGES]);
      const [bytes, kept] = await Promise.all([
        answered<Uint8Array | undefined>(t.objectStore(FILES).get(key(id))),
        answered<Kept | KeptCell[] | undefined>(t.objectStore(CHANGES).get(key(id))),
      ]);
      // Before cells had looks of their own (Regneark's first day), the cells were kept alone.
      return bytes ? { bytes, kept: Array.isArray(kept) ? { cells: kept, looks: [] } : (kept ?? NOTHING) } : null;
    },
    keep: (id, kept, at) =>
      write(async (t) => {
        const row = (await answered(t.objectStore(LIST).get(key(id)))) as Row | undefined;
        // Removed in another window meanwhile: nothing to keep them beside.
        if (!row) return;
        t.objectStore(LIST).put({ ...row, changedAt: isChanged(kept) ? at : null }, key(id));
        t.objectStore(CHANGES).put(kept, key(id));
      }),
    place: (id, project) =>
      write(async (t) => {
        const row = (await answered(t.objectStore(LIST).get(key(id)))) as Row | undefined;
        if (row) t.objectStore(LIST).put({ ...row, project }, key(id));
      }),
    remove: (id) =>
      write((t) => {
        for (const store of [LIST, FILES, CHANGES]) t.objectStore(store).delete(key(id));
      }),
  };
}
