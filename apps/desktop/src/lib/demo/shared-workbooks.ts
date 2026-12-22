import { holdsUnsaved } from "../unsaved.ts";
import {
  type ErasedBook,
  keptFrom,
  type SavedBook,
  type SentBook,
  type SharedBooks,
  type SharedHead,
  type SharedResult,
  type SharedVersion,
  sha256Of,
} from "../workbooks/shared.ts";
import { DEMO_PERSON } from "./records.ts";

// The demo's shared workbooks (ADR-0012 step 3): kept in the page's memory, with the portal's rules as to versions. Nothing
// is sent, and all of it is gone when the page is.

interface Version {
  readonly info: SharedVersion;
  readonly file: string;
  readonly changes: SentBook["changes"];
}
interface Book {
  head: SharedHead;
  readonly files: Map<string, Uint8Array>;
  readonly versions: Version[];
}

/** `who` is who asks: the demo's office, or in a test a colleague of theirs. */
export function demoSharedBooks(
  now: () => Date,
  who: () => { readonly id: string; readonly name: string } = () => DEMO_PERSON,
): SharedBooks {
  const books = new Map<string, Book>();
  const erased: ErasedBook[] = [];
  holdsUnsaved(() => books.size > 0);
  const gone = <T>(): SharedResult<T> => ({ ok: false, why: "gone" });
  const put = async (book: Book, { about, changes, file }: SentBook): Promise<SavedBook | null> => {
    const sum = typeof file === "string" ? file : await sha256Of(file);
    if (typeof file !== "string") book.files.set(sum, file.slice());
    if (!book.files.has(sum)) return null;
    const { id, name } = who();
    const at = now().toISOString();
    const version = book.versions.length + 1;
    book.head = { ...book.head, ...about, version, updatedAt: at, updatedByName: name };
    const info = {
      version,
      at,
      by: id,
      byName: name,
      note: null,
      sha256: await sha256Of(new TextEncoder().encode(JSON.stringify(changes))),
    };
    book.versions.push({ info, file: sum, changes: structuredClone(changes) });
    return { head: book.head, file: sum };
  };
  return {
    list: async () => ({
      ok: true,
      value: {
        books: [...books.values()].map((b) => b.head).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        erased: [...erased],
      },
    }),
    open: async (id, n) => {
      const book = books.get(id);
      const it = book?.versions[(n ?? book.head.version) - 1];
      const bytes = it && book?.files.get(it.file);
      const kept = bytes && keptFrom(it.changes, bytes);
      return book && it && bytes && kept ? { ok: true, value: { head: book.head, shown: it.info, file: it.file, bytes, kept } } : gone();
    },
    history: async (id) => {
      const book = books.get(id);
      return book ? { ok: true, value: book.versions.map((v) => v.info).reverse() } : gone();
    },
    add: async (sent) => {
      const id = crypto.randomUUID();
      const [at, { name }] = [now().toISOString(), who()];
      const head = { ...sent.about, id, version: 0, createdAt: at, createdByName: name, updatedAt: at, updatedByName: name };
      const book: Book = { head, files: new Map(), versions: [] };
      const saved = await put(book, sent);
      if (!saved) return { ok: false, why: "unexpected" };
      books.set(id, book);
      return { ok: true, value: saved };
    },
    save: async (id, version, sent) => {
      const book = books.get(id);
      if (!book) return gone();
      if (book.head.version !== version) return { ok: true, value: { kept: false, head: book.head } };
      const saved = await put(book, sent);
      return saved ? { ok: true, value: { kept: true, saved } } : { ok: false, why: "unexpected" };
    },
    erase: async (id, note) => {
      if (!books.delete(id)) return gone();
      erased.unshift({ id, at: now().toISOString(), byName: who().name, note });
      return { ok: true, value: null };
    },
  };
}
