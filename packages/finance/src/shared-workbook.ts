import { type CalculationProblem, isObject, type Json, Reader } from "./calculation.ts";

// A workbook kept for the whole office (ADR-0012 step 3), as the page and the portal both read and write it: what is said of
// it, the cells changed since its file, and how a file and those travel together. The file itself is never read here: the
// portal keeps it byte for byte, and the page works it out.
//
// What a browser sends is either kept or refused, never dropped unsaid, and the page reads what the portal answers just as
// strictly: another person wrote it.

// Everywhere this runs has both; the package names no runtime's types (packages/tsconfig.json).
declare class TextDecoder {
  constructor(label: string, options: { fatal: boolean });
  decode(input: Uint8Array): string;
}
declare class TextEncoder {
  encode(input: string): Uint8Array;
}

export const WORKBOOK_LIMITS = {
  /** The most a file may weigh (ADR-0012 decision 1). */
  file: 20 * 1024 * 1024,
  /** The most the changes beside a file may take as JSON; past it, they are to be written into a new file. */
  changes: 1_500_000,
  name: 200,
  project: 40,
  note: 500,
  sheets: 255,
  rows: 1_048_576,
  columns: 16_384,
  /** The longest a cell's text or formula may be, as Excel has it. */
  cell: 32_767,
  looks: 5_000,
} as const;

/** The colours, lines and number formats a cell's look is changed by, as @omnie/workbook's Restyle has them. */
export type LookChange = Readonly<Record<string, unknown>>;

/** A changed cell: a formula, or a value (an error by its code); none of them where only its look is another. */
export interface ChangedCell {
  readonly s: number;
  readonly r: number;
  readonly c: number;
  readonly f?: string;
  readonly v?: number | string | boolean | null;
  readonly e?: string;
  readonly look: number;
}
/** How many of a file's formulas came out as Excel's own answers, and how many didn't or can't be worked out. */
export interface WorkbookProof {
  readonly formulas: number;
  readonly same: number;
  readonly doubts: number;
}
/** What is kept beside a workbook's file. */
export interface WorkbookChanges {
  readonly cells: readonly ChangedCell[];
  readonly looks: readonly { readonly from: number; readonly change: LookChange }[];
  /** Columns given another width: the sheet, the column, the width. */
  readonly widths?: readonly (readonly [sheet: number, column: number, width: number])[];
  /** Where the file isn't the one that came but one Omnie wrote: how the one that came was proven, and the cells whose
   * answer is Excel's from before something under them changed. */
  readonly written?: {
    readonly proof: WorkbookProof;
    readonly outdated: readonly (readonly [sheet: number, row: number, column: number])[];
  };
}

/** What is said of a workbook beside its file. */
export interface WorkbookAbout {
  readonly name: string;
  /** The project it belongs to, or none. */
  readonly project: string | null;
  readonly sheets: number;
  readonly formulas: number;
  /** How many of them come out as the file says. */
  readonly same: number;
}

type Problems = { readonly ok: false; readonly problems: readonly CalculationProblem[] };
export type ReadWorkbookChanges = { readonly ok: true; readonly changes: WorkbookChanges } | Problems;
export type ReadWorkbookAbout = { readonly ok: true; readonly about: WorkbookAbout } | Problems;

const ERROR = /^#[A-Z0-9/_]{1,20}[!?]?$/;
const COLOR = /^#[0-9a-f]{6}$/i;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
const WEIGHTS = ["thin", "medium", "thick", "dotted", "dashed", "double"];
const whole = (v: unknown, below: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < below;
const words = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !CONTROL.test(v);

const FLAG = (v: unknown) => typeof v === "boolean";
const PAINT = (v: unknown) => v === null || (typeof v === "string" && COLOR.test(v));
const edge = (v: unknown) =>
  v === null ||
  (isObject(v) && Object.keys(v).every((k) => k === "weight" || k === "color") && WEIGHTS.includes(v.weight as string) && PAINT(v.color));
/** What each part of a look may be changed to. */
const LOOK: Readonly<Record<string, (v: unknown) => boolean>> = {
  format: (v) => words(v, 255) && v !== "",
  bold: FLAG,
  italic: FLAG,
  underline: FLAG,
  struck: FLAG,
  wraps: FLAG,
  font: (v) => words(v, 64) && v !== "",
  size: (v) => typeof v === "number" && v >= 1 && v <= 409,
  color: PAINT,
  fill: PAINT,
  across: (v) => v === null || v === "left" || v === "center" || v === "right",
  down: (v) => v === "top" || v === "center" || v === "bottom",
  indent: (v) => whole(v, 251),
  edges: (v) => isObject(v) && Object.entries(v).every(([side, e]) => ["top", "right", "bottom", "left"].includes(side) && edge(e)),
};
const isLook = (v: unknown): v is LookChange => isObject(v) && Object.entries(v).every(([k, x]) => Object.hasOwn(LOOK, k) && LOOK[k]?.(x));

function cell(v: unknown): ChangedCell | null {
  if (!isObject(v)) return null;
  const { s, r, c, f, v: value, e, look, ...rest } = v;
  if (Object.keys(rest).length > 0) return null;
  if (!whole(s, WORKBOOK_LIMITS.sheets) || !whole(r, WORKBOOK_LIMITS.rows) || !whole(c, WORKBOOK_LIMITS.columns)) return null;
  if (!whole(look, 100_000)) return null;
  // One of them at most: a cell doesn't hold two things.
  if ([f, value, e].filter((x) => x !== undefined).length > 1) return null;
  const at = { s, r, c, look };
  if (f !== undefined) return words(f, WORKBOOK_LIMITS.cell) && f !== "" ? { ...at, f } : null;
  if (e !== undefined) return typeof e === "string" && ERROR.test(e) ? { ...at, e } : null;
  if (value === undefined) return at;
  if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return { ...at, v: value };
  return words(value, WORKBOOK_LIMITS.cell) ? { ...at, v: value } : null;
}

const spot = (v: unknown): v is readonly [number, number, number] =>
  Array.isArray(v) &&
  v.length === 3 &&
  whole(v[0], WORKBOOK_LIMITS.sheets) &&
  whole(v[1], WORKBOOK_LIMITS.rows) &&
  whole(v[2], WORKBOOK_LIMITS.columns);
const width = (v: unknown): v is readonly [number, number, number] =>
  Array.isArray(v) &&
  v.length === 3 &&
  whole(v[0], WORKBOOK_LIMITS.sheets) &&
  whole(v[1], WORKBOOK_LIMITS.columns) &&
  typeof v[2] === "number" &&
  v[2] >= 0 &&
  v[2] <= 255;

const MANY = 1_000_000;

/** Reads what is kept beside a file, from parsed JSON. */
export function readWorkbookChanges(body: unknown): ReadWorkbookChanges {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["cells", "looks", "widths", "written"], "");
  const cells: ChangedCell[] = [];
  const seen = new Set<string>();
  for (const [i, v] of r.list(body, "cells", "", MANY).entries()) {
    const read = cell(v);
    if (!read) {
      r.fail(`cells.${i}`, "unknown");
      continue;
    }
    const at = `${read.s}:${read.r}:${read.c}`;
    if (seen.has(at)) r.fail(`cells.${i}`, "duplicate");
    seen.add(at);
    cells.push(read);
  }
  const looks: { from: number; change: LookChange }[] = [];
  for (const [i, v] of r.list(body, "looks", "", WORKBOOK_LIMITS.looks).entries()) {
    if (isObject(v) && Object.keys(v).length === 2 && whole(v.from, 100_000) && isLook(v.change))
      looks.push({ from: v.from, change: v.change });
    else r.fail(`looks.${i}`, "unknown");
  }
  const widths = body.widths === undefined ? [] : r.list(body, "widths", "", MANY);
  widths.forEach((v, i) => {
    if (!width(v)) r.fail(`widths.${i}`, "unknown");
  });
  let written: WorkbookChanges["written"];
  if (body.written !== undefined) {
    const w = body.written;
    const proof = isObject(w) && Object.keys(w).length === 2 ? readProof(w.proof) : null;
    if (!isObject(w) || !proof || !Array.isArray(w.outdated) || !w.outdated.every(spot)) r.fail("written", "unknown");
    else written = { proof, outdated: w.outdated };
  }
  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  return {
    ok: true,
    changes: {
      cells,
      looks,
      ...(widths.length > 0 ? { widths: widths as NonNullable<WorkbookChanges["widths"]> } : {}),
      ...(written ? { written } : {}),
    },
  };
}

function readProof(v: unknown): WorkbookProof | null {
  if (!isObject(v) || Object.keys(v).length !== 3) return null;
  const { formulas, same, doubts } = v;
  return whole(formulas, 1e9) && whole(same, 1e9) && whole(doubts, 1e9) ? { formulas, same, doubts } : null;
}

/** Reads what is said of a workbook: its name, its project and what it holds. */
export function readWorkbookAbout(body: unknown): ReadWorkbookAbout {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["name", "project", "sheets", "formulas", "same"], "");
  const name = r.text(body, "name", "", WORKBOOK_LIMITS.name);
  if (name === "" && r.problems.length === 0) r.fail("name", "missing");
  const project = body.project === null ? null : r.text(body, "project", "", WORKBOOK_LIMITS.project);
  if (project === "" && r.problems.length === 0) r.fail("project", "missing");
  const { sheets, formulas, same } = body;
  if (!whole(sheets, WORKBOOK_LIMITS.sheets + 1)) r.fail("sheets", "out-of-range");
  if (!whole(formulas, 1e9)) r.fail("formulas", "out-of-range");
  if (!whole(same, 1e9)) r.fail("same", "out-of-range");
  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  return { ok: true, about: { name, project, sheets, formulas, same } as WorkbookAbout };
}

/** An Excel file of today's kind is a zip: its first bytes say so. */
export const isExcelFile = (file: Uint8Array): boolean => file[0] === 0x50 && file[1] === 0x4b && file[2] === 3 && file[3] === 4;

// ── A file and what is said of it, in one body ──────────────────────────────────────────────────────────────────────
// Four bytes with the length of the JSON, the JSON, and the file after it. A name in the address would end up in logs, and
// a file as text in JSON would be a third larger.

/** What is said of a file, and the file after it; no file where none goes along. */
export function packed(said: object, file: Uint8Array = new Uint8Array(0)): Uint8Array<ArrayBuffer> {
  const json = new TextEncoder().encode(JSON.stringify(said));
  const out = new Uint8Array(4 + json.length + file.length);
  new DataView(out.buffer).setUint32(0, json.length);
  out.set(json, 4);
  out.set(file, 4 + json.length);
  return out;
}

/** The two again; null where it isn't such a body, or what is said takes more than `most` bytes. */
export function unpacked(
  body: Uint8Array,
  most = WORKBOOK_LIMITS.changes + 100_000,
): { readonly said: Json; readonly file: Uint8Array } | null {
  if (body.length < 4) return null;
  const length = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(0);
  if (length > most || length > body.length - 4) return null;
  try {
    const said: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body.subarray(4, 4 + length)));
    return isObject(said) ? { said, file: body.slice(4 + length) } : null;
  } catch {
    return null;
  }
}
