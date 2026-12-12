// A minimal, bounded reader for .xlsx worksheets: cell values only, as Excel cached them. Formulas are never
// evaluated, macros and external links are never followed, and anything outside the bounds below is refused
// rather than read partly (plan §4.4). No dependencies: the archive is read here and inflated with the
// platform's DecompressionStream (Bun, Node, Workers and browsers).
//
// This belongs to Omnie Connect's import pipeline (IMP-001); it lives here to drive the demo until then.

declare const DecompressionStream: new (format: "deflate-raw") => { readable: unknown; writable: unknown };
declare class Blob {
  constructor(parts: readonly Uint8Array[]);
  stream(): { pipeThrough(transform: unknown): unknown };
}
declare class Response {
  constructor(body: unknown);
  readonly body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } } | null;
}
declare class TextDecoder {
  constructor(label: "utf-8", options: { fatal: boolean });
  decode(input: Uint8Array): string;
}

export const LIMITS = {
  fileBytes: 20 * 1024 * 1024,
  entries: 2000,
  entryBytes: 32 * 1024 * 1024,
  totalBytes: 64 * 1024 * 1024,
  rows: 5000,
  columns: 200,
  cells: 200_000,
  strings: 200_000,
} as const;

export class XlsxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XlsxError";
  }
}

// The workbook as a whole is beyond the reader's limits: nothing more is read from it.
export class XlsxLimitError extends XlsxError {
  constructor(message: string) {
    super(message);
    this.name = "XlsxLimitError";
  }
}

export type CellValue =
  | { readonly kind: "number"; readonly text: string }
  | { readonly kind: "string"; readonly text: string }
  | { readonly kind: "error"; readonly text: string }
  | { readonly kind: "boolean"; readonly value: boolean };

export interface Sheet {
  readonly name: string;
  // rows[r][c], zero-based; a missing cell is undefined.
  readonly rows: readonly (readonly (CellValue | undefined)[])[];
  // Hidden in Excel (state "hidden" or "veryHidden").
  readonly hidden?: boolean;
  // The workbook counts dates from 1904 (old Excel for Mac), not 1900: a date cell's number means another day.
  readonly date1904?: boolean;
}

interface Entry {
  readonly name: string;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localOffset: number;
}

const u16 = (b: Uint8Array, o: number) => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const utf8 = new TextDecoder("utf-8", { fatal: true });

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function entries(zip: Uint8Array): Map<string, Entry> {
  if (zip.length > LIMITS.fileBytes) throw new XlsxError("file too large");
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (u32(zip, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new XlsxError("not a zip archive");
  const count = u16(zip, eocd + 10);
  const cdOffset = u32(zip, eocd + 16);
  if (count > LIMITS.entries) throw new XlsxError("too many entries");
  if (count === 0xffff || cdOffset === 0xffffffff) throw new XlsxError("zip64 is not supported");

  const out = new Map<string, Entry>();
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (u32(zip, p) !== 0x02014b50) throw new XlsxError("corrupt central directory");
    const flags = u16(zip, p + 8);
    if (flags & 1) throw new XlsxError("encrypted entries are not supported");
    const nameLength = u16(zip, p + 28);
    const entry: Entry = {
      method: u16(zip, p + 10),
      crc: u32(zip, p + 16),
      compressedSize: u32(zip, p + 20),
      size: u32(zip, p + 24),
      localOffset: u32(zip, p + 42),
      name: utf8.decode(zip.subarray(p + 46, p + 46 + nameLength)),
    };
    if (entry.size > LIMITS.entryBytes) throw new XlsxError(`entry too large: ${entry.name}`);
    out.set(entry.name, entry);
    p += 46 + nameLength + u16(zip, p + 30) + u16(zip, p + 32);
  }
  return out;
}

async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = new Response(stream).body?.getReader();
  if (!reader) throw new XlsxError("cannot inflate");
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.length;
    // The declared size can lie; the inflated output is what counts.
    if (total > limit) {
      await reader.cancel();
      throw new XlsxError("entry inflates beyond its limit");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

class Archive {
  readonly #zip: Uint8Array;
  readonly #entries: Map<string, Entry>;
  #total = 0;

  constructor(zip: Uint8Array) {
    this.#zip = zip;
    this.#entries = entries(zip);
  }

  has(name: string): boolean {
    return this.#entries.has(name);
  }

  async text(name: string): Promise<string> {
    const e = this.#entries.get(name);
    if (!e) throw new XlsxError(`missing ${name}`);
    // Checked before inflating, so a workbook past its budget costs nothing more to refuse.
    const left = LIMITS.totalBytes - this.#total;
    if (e.size > left) throw new XlsxLimitError("archive inflates beyond its limit");
    const z = this.#zip;
    if (u32(z, e.localOffset) !== 0x04034b50) throw new XlsxError(`corrupt entry ${name}`);
    const start = e.localOffset + 30 + u16(z, e.localOffset + 26) + u16(z, e.localOffset + 28);
    const raw = z.subarray(start, start + e.compressedSize);
    if (raw.length !== e.compressedSize) throw new XlsxError(`truncated entry ${name}`);
    let bytes: Uint8Array;
    if (e.method === 0) bytes = raw;
    else if (e.method === 8) {
      try {
        // The declared size can lie, so the inflated output is bounded by what the budget has left.
        bytes = await inflate(raw, Math.min(LIMITS.entryBytes, left));
      } catch (err) {
        if (err instanceof XlsxError) throw err.message.includes("beyond") ? new XlsxLimitError(err.message) : err;
        throw new XlsxError(`corrupt entry ${name}`);
      }
    } else throw new XlsxError(`unsupported compression in ${name}`);
    if (bytes.length !== e.size || crc32(bytes) !== e.crc) throw new XlsxError(`corrupt entry ${name}`);
    this.#total += bytes.length;
    try {
      return utf8.decode(bytes);
    } catch {
      throw new XlsxError(`${name} isn't valid UTF-8`);
    }
  }
}

// XML is read with patterns, never with a parser that expands entities or fetches DTDs: only the five
// predefined entities and numeric references are decoded.
function decodeXml(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});/g, (_, e: string) => {
    if (e === "amp") return "&";
    if (e === "lt") return "<";
    if (e === "gt") return ">";
    if (e === "quot") return '"';
    if (e === "apos") return "'";
    const code = e.startsWith("#x") ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decodeXml(m[1] ?? "") : undefined;
};

interface Element {
  readonly attrs: string;
  readonly body: string | null; // null for a self-closing element
}

// Every <tag …>…</tag> or <tag …/> in order. The scan only moves forward, so reading takes time linear in
// the input: an element without its end tag is an error, never a rescan of the rest of the file.
function* elements(xml: string, tag: string): Generator<Element> {
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let pos = 0;
  for (;;) {
    const start = xml.indexOf(open, pos);
    if (start < 0) return;
    const next = xml.charAt(start + open.length);
    if (next !== ">" && next !== "/" && !/\s/.test(next)) {
      pos = start + open.length;
      continue;
    }
    const headEnd = xml.indexOf(">", start);
    if (headEnd < 0) throw new XlsxError(`unterminated <${tag}>`);
    if (xml.charAt(headEnd - 1) === "/") {
      yield { attrs: xml.slice(start + open.length, headEnd - 1), body: null };
      pos = headEnd + 1;
      continue;
    }
    const end = xml.indexOf(close, headEnd + 1);
    if (end < 0) throw new XlsxError(`unterminated <${tag}>`);
    yield { attrs: xml.slice(start + open.length, headEnd), body: xml.slice(headEnd + 1, end) };
    pos = end + close.length;
  }
}

const first = (xml: string, tag: string): Element | undefined => elements(xml, tag).next().value ?? undefined;

// The visible text of a string item: its <t> runs, without phonetic hints (<rPh>).
function itemText(xml: string): string {
  let visible = "";
  let pos = 0;
  for (;;) {
    const s = xml.indexOf("<rPh", pos);
    if (s < 0) break;
    const e = xml.indexOf("</rPh>", s);
    if (e < 0) throw new XlsxError("unterminated <rPh>");
    visible += xml.slice(pos, s);
    pos = e + "</rPh>".length;
  }
  visible += xml.slice(pos);
  let out = "";
  for (const t of elements(visible, "t")) out += decodeXml(t.body ?? "");
  return out;
}

function sharedStrings(xml: string): string[] {
  const out: string[] = [];
  for (const si of elements(xml, "si")) {
    if (out.length >= LIMITS.strings) throw new XlsxError("too many shared strings");
    out.push(itemText(si.body ?? ""));
  }
  return out;
}

function columnIndex(ref: string): number {
  const letters = /^([A-Z]{1,3})\d+$/.exec(ref)?.[1];
  if (!letters) throw new XlsxError(`bad cell reference ${ref.slice(0, 12)}`);
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function cellRef(row: number, col: number): string {
  let s = "";
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return `${s}${row + 1}`;
}

function cells(xml: string, strings: readonly string[]): (CellValue | undefined)[][] {
  const rows: (CellValue | undefined)[][] = [];
  let count = 0;
  for (const row of elements(xml, "row")) {
    const r = Number(attr(row.attrs, "r")) - 1;
    if (!Number.isInteger(r) || r < 0 || r >= LIMITS.rows) throw new XlsxError("row outside the supported range");
    const line: (CellValue | undefined)[] = [];
    // A formatted empty row is written self-closing: it has no cells.
    for (const c of elements(row.body ?? "", "c")) {
      if (++count > LIMITS.cells) throw new XlsxError("too many cells");
      const ref = attr(c.attrs, "r");
      if (!ref) throw new XlsxError("cell without a reference");
      const col = columnIndex(ref);
      if (col >= LIMITS.columns) throw new XlsxError("column outside the supported range");
      const type = attr(c.attrs, "t") ?? "n";
      const body = c.body ?? "";
      const v = first(body, "v")?.body ?? undefined;
      let value: CellValue | undefined;
      if (type === "inlineStr") value = { kind: "string", text: itemText(first(body, "is")?.body ?? "") };
      else if (v === undefined) value = undefined;
      else if (type === "s") {
        const s = strings[Number(v)];
        if (s === undefined) throw new XlsxError("missing shared string");
        value = { kind: "string", text: s };
      } else if (type === "str") value = { kind: "string", text: decodeXml(v) };
      else if (type === "e") value = { kind: "error", text: decodeXml(v) };
      else if (type === "b") value = { kind: "boolean", value: v === "1" };
      else value = { kind: "number", text: v.trim() };
      line[col] = value;
    }
    rows[r] = line;
  }
  for (let i = 0; i < rows.length; i++) rows[i] ??= [];
  return rows;
}

// A workbook's worksheets, read one at a time: finding the sheet that holds the data needn't keep every sheet in
// memory. Chart sheets, dialog sheets and macro sheets are not worksheets and are left out.
export interface Workbook {
  readonly sheets: readonly { readonly name: string; readonly hidden: boolean }[];
  readonly date1904: boolean;
  read(index: number): Promise<Sheet>;
}

const MAX_SHEETS = 100;

export async function openWorkbook(file: Uint8Array): Promise<Workbook> {
  const zip = new Archive(file);
  const workbook = await zip.text("xl/workbook.xml");
  const pr = first(workbook, "workbookPr");
  const date1904 = /^(1|true)$/i.test((pr && attr(pr.attrs, "date1904")) ?? "");
  const declared = [...elements(workbook, "sheet")];
  if (declared.length === 0) throw new XlsxError("workbook has no sheets");
  if (declared.length > MAX_SHEETS) throw new XlsxError("too many sheets");
  const rels = [...elements(await zip.text("xl/_rels/workbook.xml.rels"), "Relationship")];
  const sheets: { name: string; hidden: boolean; path: string }[] = [];
  for (const s of declared) {
    const id = attr(s.attrs, "r:id");
    const rel = rels.find((r) => attr(r.attrs, "Id") === id);
    const type = rel ? attr(rel.attrs, "Type") : undefined;
    if (type !== undefined && !type.endsWith("/worksheet")) continue;
    const target = rel ? attr(rel.attrs, "Target") : undefined;
    if (!target || target.includes("..") || /^[a-z]+:/i.test(target)) throw new XlsxError("worksheet target outside the workbook");
    const state = attr(s.attrs, "state");
    sheets.push({
      name: attr(s.attrs, "name") ?? "",
      hidden: state === "hidden" || state === "veryHidden",
      path: target.startsWith("/") ? target.slice(1) : `xl/${target}`,
    });
  }
  if (sheets.length === 0) throw new XlsxError("workbook has no worksheets");
  let strings: string[] | null = null;
  return {
    sheets: sheets.map(({ name, hidden }) => ({ name, hidden })),
    date1904,
    async read(index) {
      const s = sheets[index];
      if (!s) throw new XlsxError("no such sheet");
      strings ??= zip.has("xl/sharedStrings.xml") ? sharedStrings(await zip.text("xl/sharedStrings.xml")) : [];
      return { name: s.name, hidden: s.hidden, date1904, rows: cells(await zip.text(s.path), strings) };
    },
  };
}

// The first worksheet in the workbook's own order, with cached values.
export async function readFirstSheet(file: Uint8Array): Promise<Sheet> {
  return (await openWorkbook(file)).read(0);
}
