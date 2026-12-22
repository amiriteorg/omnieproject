import { isExcelFile, readWorkbookChanges, WORKBOOK_LIMITS, type WorkbookAbout, type WorkbookChanges } from "@omnie/finance";
import { capabilities } from "../ipc.ts";
import { Desk, type Kept } from "./desk.ts";
import { type Changes, type Clash, changesFrom, clashes, layOn } from "./merge.ts";

// The workbooks the whole office shares (ADR-0012 step 3). On the portal they are the organization's store's
// (web/workbooks.ts); in the demo they are kept in the page's memory, with the same rules (demo/shared-workbooks.ts); the
// desktop app has none. A workbook is only there once a person shares it: until then it is in their own browser alone.

export interface SharedHead extends WorkbookAbout {
  readonly id: string;
  readonly version: number;
  readonly createdAt: string;
  readonly createdByName: string;
  readonly updatedAt: string;
  readonly updatedByName: string;
}
export interface SharedVersion {
  readonly version: number;
  readonly at: string;
  readonly by: string;
  readonly byName: string;
  readonly note: string | null;
  readonly sha256: string;
}
/** What stays of an erased one: that it was there, who erased it, when and why. */
export interface ErasedBook {
  readonly id: string;
  readonly at: string;
  readonly byName: string;
  readonly note: string;
}
export interface OpenedShared {
  readonly head: SharedHead;
  readonly shown: SharedVersion;
  /** The file's SHA-256, to name it by where a save has no other. */
  readonly file: string;
  readonly bytes: Uint8Array;
  readonly kept: Kept;
}
/** A workbook as it is sent: what is said of it, what is changed, and its file, or the name of the one it lies on. */
export interface SentBook {
  readonly about: WorkbookAbout;
  readonly changes: WorkbookChanges;
  readonly file: Uint8Array | string;
  /** The file they lie on, whether it is sent or named. */
  readonly bytes: Uint8Array;
}

export type SharedFailure =
  | "signed-out"
  | "organization-changed"
  | "forbidden"
  | "gone"
  | "too-large"
  | "full"
  | "network"
  | "unavailable"
  | "unexpected";
export type SharedResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly why: SharedFailure };
export interface SavedBook {
  readonly head: SharedHead;
  readonly file: string;
}

export interface SharedBooks {
  /** The newest changed first; the erased for those who are told of them. */
  list(): Promise<SharedResult<{ readonly books: readonly SharedHead[]; readonly erased: readonly ErasedBook[] }>>;
  open(id: string, version?: number): Promise<SharedResult<OpenedShared>>;
  history(id: string): Promise<SharedResult<readonly SharedVersion[]>>;
  add(book: SentBook): Promise<SharedResult<SavedBook>>;
  /** A save made from `version`. Someone saved in between: `kept` is false, and `head` is theirs. */
  save(
    id: string,
    version: number,
    book: SentBook,
  ): Promise<SharedResult<{ readonly kept: true; readonly saved: SavedBook } | { readonly kept: false; readonly head: SharedHead }>>;
  /** Erases it for everyone, for good. */
  erase(id: string, why: string): Promise<SharedResult<null>>;
}

/** Who may do what, as the portal has it (apps/portal/src/workbooks.ts). The page offers by these; the portal decides. */
export const SHARED_ROLES = {
  write: ["management", "finance", "project-manager", "sales"],
  read: ["management", "finance", "project-manager", "sales", "auditor"],
  erase: ["organization-admin"],
} as const;
export const maySharedBooks = (role: string | null, what: keyof typeof SHARED_ROLES): boolean =>
  role !== null && (SHARED_ROLES[what] as readonly string[]).includes(role);

let demo: Promise<SharedBooks> | null = null;
/** The shared workbooks this build has for this person, or none. */
export async function sharedHere(orgId: string | null, role: string | null): Promise<SharedBooks | null> {
  if (!maySharedBooks(role, "read") && !maySharedBooks(role, "erase")) return null;
  if (capabilities.demo) {
    demo ??= import("../demo/shared-workbooks.ts").then((m) => m.demoSharedBooks(() => new Date()));
    return demo;
  }
  if (capabilities.browserStorage && orgId !== null) return (await import("../web/workbooks.ts")).webSharedBooks(orgId);
  return null;
}

// ── What is kept, and what is sent ──────────────────────────────────────────────────────────────────────────────────

export async function sha256Of(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** What was changed since a file, as the page keeps it; null where what was answered isn't that. */
export function keptFrom(changes: unknown, bytes: Uint8Array): Kept | null {
  const read = readWorkbookChanges(changes);
  if (!read.ok || !isExcelFile(bytes)) return null;
  const { cells, looks, widths, written } = read.changes;
  return { cells, looks, ...(widths ? { widths } : {}), ...(written ? { shaped: { bytes, ...written } } : {}) };
}

/** What a workbook is called, and the project it belongs to. */
export type Called = Pick<WorkbookAbout, "name" | "project">;
/** A workbook as it stands, ready to be sent. `came` is the file it was opened from, and `known` its SHA-256 where the store
 * has it: a file is only sent where it isn't there already. Null where it is larger than one may be. */
export async function toSend(desk: Desk, called: Called, came: Uint8Array, known: string | null): Promise<SentBook | null> {
  const kept = desk.kept();
  const about: WorkbookAbout = {
    name: called.name
      .replace(/\p{Cc}/gu, " ")
      .slice(0, WORKBOOK_LIMITS.name)
      .trim(),
    project: called.project,
    sheets: desk.sheets.filter((s) => !s.hidden).length,
    formulas: desk.proof.formulas,
    same: desk.proof.same,
  };
  const { cells, looks, widths, shaped } = kept;
  let changes: WorkbookChanges = {
    cells,
    looks: looks as WorkbookChanges["looks"],
    ...(widths ? { widths } : {}),
    ...(shaped ? { written: { proof: shaped.proof, outdated: shaped.outdated } } : {}),
  };
  let bytes = shaped?.bytes ?? came;
  if (new TextEncoder().encode(JSON.stringify(changes)).length > WORKBOOK_LIMITS.changes || looks.length > WORKBOOK_LIMITS.looks) {
    // More was changed than is kept beside a file: written into one of its own.
    bytes = await desk.save();
    const outdated = [...desk.file.book.formulas()].flatMap((c) => (c.outdated ? [[c.sheet, c.row, c.column] as const] : []));
    changes = { cells: [], looks: [], written: { proof: desk.proof, outdated } };
  }
  if (bytes.length > WORKBOOK_LIMITS.file) return null;
  return { about, changes, bytes, file: known !== null && (await sha256Of(bytes)) === known ? known : bytes };
}

// ── Saving one that others may have saved meanwhile ─────────────────────────────────────────────────────────────────

/** A workbook being worked in, and the version it was opened at. */
export interface Working extends Called {
  readonly id: string;
  readonly desk: Desk;
  readonly version: number;
  /** Its file as it was opened. */
  readonly bytes: Uint8Array;
}
export type Outcome =
  /** `desk` is what to go on working in: another than before where it was laid on what others saved (`with` says who), or
   * written into a file of its own. */
  | {
      readonly kind: "saved";
      readonly head: SharedHead;
      readonly desk: Desk;
      readonly bytes: Uint8Array;
      readonly with: string | null;
    }
  /** The same cells were written in: to be chosen between. Nothing is saved. */
  | { readonly kind: "clash"; readonly clash: Meeting }
  /** Rows, columns or sheets were moved in one of the two, or it is another file: they can't be laid together. */
  | { readonly kind: "apart"; readonly head: SharedHead }
  | { readonly kind: "failed"; readonly why: SharedFailure };
/** Two people's changes to one workbook, met. */
export interface Meeting {
  readonly cells: readonly Clash[];
  readonly mine: Desk;
  readonly theirs: Desk;
  readonly changes: Changes;
  readonly head: SharedHead;
  readonly bytes: Uint8Array;
}

/** As many saves by others in between as one is laid on before it is given up. */
const TRIES = 4;

/** Saves what the person changed. Where others saved since, theirs stays and this is laid on it. */
export async function saveShared(books: SharedBooks, working: Working, english = false): Promise<Outcome> {
  let { desk, version, bytes } = working;
  let together: string | null = null;
  for (let i = 0; i < TRIES; i += 1) {
    const sent = await toSend(desk, working, bytes, await sha256Of(bytes));
    if (!sent) return { kind: "failed", why: "too-large" };
    const got = await books.save(working.id, version, sent);
    if (!got.ok) return { kind: "failed", why: got.why };
    if (got.value.kept) {
      const { head } = got.value.saved;
      // Written into a file of its own, as too much was changed to keep beside one: gone on from there.
      const folded = sent.changes.cells.length === 0 && desk.kept().cells.length > 0;
      const kept = folded ? keptFrom(sent.changes, sent.bytes) : null;
      if (kept) desk = await Desk.open(sent.bytes, kept, english);
      return { kind: "saved", head, desk, bytes: sent.bytes, with: together };
    }
    const met = await meet(books, { ...working, desk, version, bytes }, english);
    if (met.kind !== "met") return met;
    if (met.clash.cells.length > 0) return { kind: "clash", clash: met.clash };
    layOn(met.clash.theirs, met.clash.mine, met.clash.changes);
    ({ theirs: desk, bytes } = met.clash);
    ({ version } = met.clash.head);
    together = met.clash.head.updatedByName;
  }
  return { kind: "failed", why: "unavailable" };
}

async function meet(
  books: SharedBooks,
  { id, desk, version, bytes }: Working,
  english: boolean,
): Promise<{ readonly kind: "met"; readonly clash: Meeting } | Extract<Outcome, { kind: "apart" | "failed" }>> {
  const [was, now] = await Promise.all([books.open(id, version), books.open(id)]);
  if (!was.ok) return { kind: "failed", why: was.why };
  if (!now.ok) return { kind: "failed", why: now.why };
  const { head } = now.value;
  const mine = desk.kept().shaped?.bytes ?? bytes;
  if (was.value.file !== now.value.file || (await sha256Of(mine)) !== was.value.file) return { kind: "apart", head };
  const [base, theirs] = await Promise.all([was.value, now.value].map((o) => Desk.open(o.bytes, o.kept, english)));
  if (!base || !theirs) return { kind: "failed", why: "unexpected" };
  const changes = changesFrom(base, desk);
  const cells = clashes(changes, changesFrom(base, theirs), desk, theirs);
  return { kind: "met", clash: { cells, mine: desk, theirs, changes, head, bytes: now.value.bytes } };
}

/** The two together, once the person has chosen: `theirs` are the cells that stay as the colleague has them. */
export function settled(
  { mine, theirs, changes, head, bytes }: Meeting,
  stay: ReadonlySet<string>,
): Omit<Working, "id" | "name" | "project"> {
  layOn(theirs, mine, changes, stay);
  return { desk: theirs, version: head.version, bytes };
}
