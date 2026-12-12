// The chosen folder's handle, kept in IndexedDB under the person's key (ADR-0009 decision 3), so the next person on this
// browser can't use it. A handle is structured-cloneable; the browser asks for permission again on a later visit.

import { FOLDER_HANDLE_KEY } from "./layout.ts";

const DATABASE = "omnie-web";
const STORE = "handles";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexeddb"));
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = work(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("indexeddb"));
    });
  } finally {
    db.close();
  }
}

/** The kept folder handle, or null. */
export async function loadFolderHandle(): Promise<FileSystemDirectoryHandle | null> {
  const value = await run<unknown>("readonly", (store) => store.get(FOLDER_HANDLE_KEY));
  return typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "directory"
    ? (value as FileSystemDirectoryHandle)
    : null;
}

export async function saveFolderHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  await run("readwrite", (store) => store.put(handle, FOLDER_HANDLE_KEY));
}

export async function forgetFolderHandle(): Promise<void> {
  await run("readwrite", (store) => store.delete(FOLDER_HANDLE_KEY));
}
