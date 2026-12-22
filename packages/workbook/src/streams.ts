import type { Compression } from "./package.ts";

// DEFLATE by the platform's own streams, which browsers, Node and Bun all have. Declared here, as the language's own library
// doesn't know them and this package takes no platform's types.

interface Reader {
  read(): Promise<{ readonly done: boolean; readonly value?: Uint8Array }>;
  cancel(): Promise<void>;
}
interface Pair {
  readonly readable: { getReader(): Reader };
  readonly writable: { getWriter(): { write(bytes: Uint8Array): Promise<void>; close(): Promise<void> } };
}
declare const DecompressionStream: new (format: "deflate-raw") => Pair;
declare const CompressionStream: new (format: "deflate-raw") => Pair;

async function through(bytes: Uint8Array, pair: Pair, limit: number): Promise<Uint8Array> {
  const writer = pair.writable.getWriter();
  // What goes wrong with the bytes is said by the reader too; here it is only kept from being said twice.
  const written = writer
    .write(bytes)
    .then(() => writer.close())
    .catch(() => undefined);
  const reader = pair.readable.getReader();
  const pieces: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    length += value.length;
    if (length > limit) {
      await reader.cancel().catch(() => undefined);
      throw new RangeError("too large");
    }
    pieces.push(value);
  }
  await written;
  const all = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    all.set(piece, at);
    at += piece.length;
  }
  return all;
}

export const platformCompression: Compression = {
  unpack: (bytes, limit) => through(bytes, new DecompressionStream("deflate-raw"), limit),
  pack: (bytes) => through(bytes, new CompressionStream("deflate-raw"), Number.POSITIVE_INFINITY),
};
