// An .xlsx file is a zip of XML parts. This reads the zip's list and keeps every part's own bytes, opened only when asked
// for, so a file saved again has every part Omnie didn't touch exactly as it came.

/** What the platform does for this package: raw DEFLATE both ways. `unpack` gives up past `limit` bytes. */
export interface Compression {
  unpack(bytes: Uint8Array, limit: number): Promise<Uint8Array>;
  pack(bytes: Uint8Array): Promise<Uint8Array>;
}

/** Why a file isn't opened. */
export type FileProblem = "not-excel" | "protected-or-old" | "damaged" | "too-large";
export class FileError extends Error {
  readonly problem: FileProblem;
  constructor(problem: FileProblem) {
    super(problem);
    this.name = "FileError";
    this.problem = problem;
  }
}

/** The most a file may hold unpacked, in one part and in all: a small file made to unpack without end stops here. */
export const MAX_PART = 100 * 1024 * 1024;
export const MAX_UNPACKED = 300 * 1024 * 1024;
const MAX_PARTS = 5000;

// In every browser, Node and Bun, though not in the language's own library: declared for this file alone.
declare class TextDecoder {
  decode(bytes: Uint8Array): string;
}
declare class TextEncoder {
  encode(text: string): Uint8Array;
}

interface Part {
  /** 0 stored, 8 deflated. */
  readonly method: number;
  readonly checksum: number;
  readonly size: number;
  readonly packed: Uint8Array;
}

const END = 0x06054b50;
const LISTED = 0x02014b50;
const LOCAL = 0x04034b50;
/** The start of the older format, which a password-protected .xlsx is wrapped in too. */
const COMPOUND = 0xe011cfd0;

export class Package {
  private readonly parts: ReadonlyMap<string, Part>;
  private readonly compression: Compression;
  /** The file as it came. */
  readonly bytes: Uint8Array;
  private constructor(bytes: Uint8Array, parts: ReadonlyMap<string, Part>, compression: Compression) {
    this.bytes = bytes;
    this.parts = parts;
    this.compression = compression;
  }

  static open(bytes: Uint8Array, compression: Compression): Package {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length > 8 && view.getUint32(0, true) === COMPOUND) throw new FileError("protected-or-old");
    let end = bytes.length - 22;
    // The end record may have a comment of up to 64 KiB after it.
    const furthest = Math.max(0, end - 0xffff);
    while (end >= furthest && view.getUint32(end, true) !== END) end -= 1;
    if (end < furthest || end < 0) throw new FileError("not-excel");
    try {
      return new Package(bytes, listed(view, bytes, end), compression);
    } catch (e) {
      if (e instanceof RangeError) throw new FileError("damaged");
      throw e;
    }
  }

  names(): string[] {
    return [...this.parts.keys()];
  }
  has(name: string): boolean {
    return this.parts.has(name);
  }
  /** A part as text; "" where there is none. */
  async text(name: string): Promise<string> {
    const part = this.parts.get(name);
    if (!part) return "";
    let bytes = part.packed;
    if (part.method !== 0) {
      try {
        bytes = await this.compression.unpack(part.packed, MAX_PART);
      } catch {
        throw new FileError(part.size > MAX_PART ? "too-large" : "damaged");
      }
    }
    return new TextDecoder().decode(bytes);
  }

  /** The file again with these parts written anew (null: left out), every other one as it came. */
  async with(changes: ReadonlyMap<string, string | null>): Promise<Uint8Array> {
    const parts = new Map(this.parts);
    for (const [name, text] of changes) {
      if (text === null) parts.delete(name);
      else {
        const bytes = new TextEncoder().encode(text);
        parts.set(name, { method: 8, checksum: checksum(bytes), size: bytes.length, packed: await this.compression.pack(bytes) });
      }
    }
    return joined(parts);
  }
}

function listed(view: DataView, bytes: Uint8Array, end: number): Map<string, Part> {
  const count = view.getUint16(end + 10, true);
  if (count > MAX_PARTS) throw new FileError("too-large");
  const parts = new Map<string, Part>();
  let at = view.getUint32(end + 16, true);
  let unpacked = 0;
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== LISTED) throw new FileError("damaged");
    const packedSize = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const [nameLength, extraLength, commentLength] = [
      view.getUint16(at + 28, true),
      view.getUint16(at + 30, true),
      view.getUint16(at + 32, true),
    ];
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (view.getUint32(local, true) !== LOCAL) throw new FileError("damaged");
    const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (from + packedSize > bytes.length) throw new FileError("damaged");
    unpacked += size;
    if (size > MAX_PART || unpacked > MAX_UNPACKED) throw new FileError("too-large");
    parts.set(name, {
      method: view.getUint16(at + 10, true),
      checksum: view.getUint32(at + 16, true),
      size,
      packed: bytes.subarray(from, from + packedSize),
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return parts;
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function checksum(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC[(c ^ b) & 255] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 1 January 1980, the first day a zip can say: the same workbook gives the same bytes whenever it is saved. */
const FIRST_DAY = 0x21;

function joined(parts: ReadonlyMap<string, Part>): Uint8Array {
  const pieces: Uint8Array[] = [];
  const list: Uint8Array[] = [];
  let offset = 0;
  const record = (length: number, fields: readonly (readonly [number, number, 2 | 4])[]) => {
    const bytes = new Uint8Array(length);
    const view = new DataView(bytes.buffer);
    for (const [at, value, width] of fields) width === 4 ? view.setUint32(at, value, true) : view.setUint16(at, value, true);
    return bytes;
  };
  for (const [name, p] of parts) {
    const title = new TextEncoder().encode(name);
    pieces.push(
      record(30, [
        [0, LOCAL, 4],
        [4, 20, 2],
        [6, 0x800, 2],
        [8, p.method, 2],
        [12, FIRST_DAY, 2],
        [14, p.checksum, 4],
        [18, p.packed.length, 4],
        [22, p.size, 4],
        [26, title.length, 2],
      ]),
      title,
      p.packed,
    );
    list.push(
      record(46, [
        [0, LISTED, 4],
        [4, 20, 2],
        [6, 20, 2],
        [8, 0x800, 2],
        [10, p.method, 2],
        [14, FIRST_DAY, 2],
        [16, p.checksum, 4],
        [20, p.packed.length, 4],
        [24, p.size, 4],
        [28, title.length, 2],
        [42, offset, 4],
      ]),
      title,
    );
    offset += 30 + title.length + p.packed.length;
  }
  const listLength = list.reduce((n, b) => n + b.length, 0);
  const all = [
    ...pieces,
    ...list,
    record(22, [
      [0, END, 4],
      [8, parts.size, 2],
      [10, parts.size, 2],
      [12, listLength, 4],
      [16, offset, 4],
    ]),
  ];
  const out = new Uint8Array(offset + listLength + 22);
  let at = 0;
  for (const piece of all) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}
