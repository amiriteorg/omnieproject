// The origin's private file system (OPFS) as the `Dir` atomic.ts writes through, and the person's directory in it.
// Worker only: the synchronous access handle that writes a file exists nowhere else.

import type { Dir } from "./atomic.ts";
import type { Scope } from "./layout.ts";

/** The parts of the File System API used here (TypeScript's DOM types lack `move` and the sync access handle). */
export interface SyncAccess {
  truncate(size: number): void;
  write(bytes: Uint8Array, options: { at: number }): number;
  flush(): void;
  close(): void;
}
export interface OpfsFile {
  readonly kind: "file";
  readonly name: string;
  getFile(): Promise<File>;
  createSyncAccessHandle(): Promise<SyncAccess>;
  /** Renames within the directory: `move(name)`, or in the engines that want both, `move(directory, name)`. */
  move(name: string): Promise<void>;
  move(directory: OpfsDir, name: string): Promise<void>;
}
export interface OpfsDir {
  readonly kind: "directory";
  readonly name: string;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<OpfsFile>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<OpfsDir>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  values(): AsyncIterable<OpfsFile | OpfsDir>;
  keys(): AsyncIterable<string>;
}

const notFound = (error: unknown) => error instanceof DOMException && error.name === "NotFoundError";

/** A `Dir` over an OPFS directory. */
export function opfsDir(dir: OpfsDir): Dir {
  return {
    async read(name) {
      try {
        const file = await (await dir.getFileHandle(name)).getFile();
        return new Uint8Array(await file.arrayBuffer());
      } catch (error) {
        if (notFound(error)) return null;
        throw error;
      }
    },
    async write(name, bytes) {
      const handle = await dir.getFileHandle(name, { create: true });
      const access = await handle.createSyncAccessHandle();
      try {
        access.truncate(0);
        access.write(bytes, { at: 0 });
        access.flush();
      } finally {
        access.close();
      }
    },
    async replace(from, to) {
      const handle = await dir.getFileHandle(from);
      try {
        await handle.move(to);
      } catch (error) {
        // WebKit's `move` takes the directory and the name together. A TypeError is the arguments, not the file.
        if (!(error instanceof TypeError)) throw error;
        await handle.move(dir, to);
      }
    },
    async remove(name) {
      try {
        await dir.removeEntry(name);
      } catch (error) {
        if (!notFound(error)) throw error;
      }
    },
    async stat(name) {
      try {
        const file = await (await dir.getFileHandle(name)).getFile();
        return { size: file.size, lastModified: file.lastModified };
      } catch (error) {
        if (notFound(error)) return null;
        throw error;
      }
    },
    async list() {
      const names: string[] = [];
      for await (const name of dir.keys()) names.push(name);
      return names;
    },
  };
}

/** The person's directory, `/<organization id>/<user id>/`, made if it isn't there. */
export async function scopeDir(scope: Scope): Promise<OpfsDir> {
  let dir = (await navigator.storage.getDirectory()) as unknown as OpfsDir;
  for (const segment of scope) dir = await dir.getDirectoryHandle(segment, { create: true });
  return dir;
}

/** Removes a person's directory, `/<organization id>/<user id>/`, and all in it (W3b, clearing at sign-out). Gone already is
 * no fault. */
export async function removeScopeDir(scope: Scope): Promise<void> {
  const root = (await navigator.storage.getDirectory()) as unknown as OpfsDir;
  let org: OpfsDir;
  try {
    org = await root.getDirectoryHandle(scope[0]);
  } catch (error) {
    if (notFound(error)) return;
    throw error;
  }
  try {
    await org.removeEntry(scope[1], { recursive: true });
  } catch (error) {
    if (!notFound(error)) throw error;
  }
  // The organization's directory goes too where it is left empty: its name alone says this browser was used for it.
  for await (const _ of org.keys()) return;
  try {
    await root.removeEntry(scope[0]);
  } catch (error) {
    if (!notFound(error)) throw error;
  }
}
