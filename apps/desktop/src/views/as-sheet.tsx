import { type DesktopUi, fill, formatDateTime, type Lang } from "@omnie/localization";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { DropHint, FilePick, useFileDrop } from "../components/file-pick.tsx";
import type { MoreAction } from "../components/more-menu.tsx";
import { LINK } from "../components/page.tsx";
import { errorText } from "../components.tsx";
import type { Book, Report } from "../lib/export.ts";
import { api, capabilities, errorCode } from "../lib/ipc.ts";
import type { Rows, SheetRead } from "../lib/sheet-back.ts";
import { cn } from "../lib/utils.ts";
import { FILE_BYTES } from "../lib/web/layout.ts";
import { cameBack, hasSheets, openAsSheet } from "../lib/workbooks/handoff.ts";

// A record worked in as a spreadsheet (the owner, 2026-12-22: every view opened and edited like Excel): opened in Regneark
// with its formulas, or saved for Excel, and read back into the record as one step Undo takes back. The same for a budget, a
// payment plan, a stade and a person's month of hours; what each one's sheet holds is in lib/*-file.ts. A sheet that can't
// be read changes nothing, says which cells, and is a press from being opened again as it was left.

/** What the page says of it: `undo` where a step was made, `again` opens the sheet that wasn't taken. */
export interface SheetSaid {
  readonly text: string;
  readonly undo?: boolean;
  readonly alert?: boolean;
  readonly again?: () => void;
  /** Takes the sheet all the same, where the record was changed after it was made. */
  readonly use?: () => void;
}
const ACCEPT = ".xlsx,.xlsm";

export interface RecordFile {
  /** What A1 holds in a sheet of this kind. */
  readonly mark: string;
  /** The words the file is named by. */
  readonly words: readonly string[];
  readonly book: (when: string) => Book;
  /** What makes the sheet's change to the record, or `SAME`. */
  readonly read: (rows: Rows) => SheetRead<() => void>;
}
export interface RecordSheet {
  readonly t: DesktopUi;
  readonly lang: Lang;
  /** The key it is given back under: the record's, and new ones' too. */
  readonly returns: string;
  /** The record is here, read. */
  readonly ready: boolean;
  /** It may be changed: else its sheet is a copy. */
  readonly editable: boolean;
  /** The record as it now is, as a sheet and back; its code loads when it is asked for, not with the page. */
  readonly load: () => Promise<RecordFile>;
  /** The record as a list, for CSV, where it has one. */
  readonly list?: (() => Promise<Report>) | undefined;
  readonly say: (said: SheetSaid) => void;
  /** Saves the record: a sheet given back with nothing to look at is saved with it, once (the audit of 2026-12-26). */
  readonly keep?: (() => void) | undefined;
  /** The person is on the way to Regneark. */
  readonly leaving?: (() => void) | undefined;
}

/** What a menu of the record offers for it, and what is drawn on the page meanwhile. */
export function useRecordSheet(it: RecordSheet): { readonly actions: readonly (MoreAction | false)[]; readonly parts: ReactNode } {
  const { t, lang, ready, editable } = it;
  const b = t.sheetBack;
  const now = useRef(it);
  now.current = it;
  const [busy, setBusy] = useState(false);
  const pick = useRef<(() => void) | null>(null);

  const out = async (as: "sheet" | "xlsx" | "csv") => {
    if (busy) return;
    setBusy(true);
    try {
      const { exportName, reportCsv } = await import("../lib/export.ts");
      const { words, book } = await it.load();
      const { stamped } = await import("../lib/sheet-check.ts");
      const made = () => stamped(book(formatDateTime(lang, new Date().toISOString())), lang);
      const name = exportName(words, new Date(), as === "csv" ? "csv" : "xlsx");
      if (as === "sheet") {
        const bytes = await api.workbookBytes(made());
        now.current.leaving?.();
        openAsSheet(name, bytes, editable ? it.returns : null);
        return;
      }
      const list = as === "csv" ? await it.list?.() : undefined;
      const done = list ? await api.saveExport(name, reportCsv(list, lang)) : await api.saveWorkbook(name, made());
      if (typeof done === "string") it.say({ text: fill(t.export.saved, { name: done }) });
      else if (done) it.say({ text: fill(t.export.downloaded, { name: done.downloaded }) });
    } catch (error) {
      it.say({ text: errorText(t, errorCode(error)), alert: true });
    } finally {
      setBusy(false);
    }
  };

  /** `back`: it is the sheet worked in here, which is kept nowhere else once it has been given back. */
  const take = async (file: File, back = false) => {
    const said = (text: string, bytes: Uint8Array | null, use?: () => void) =>
      now.current.say({
        text,
        alert: true,
        ...(use ? { use } : {}),
        ...(bytes && hasSheets(capabilities)
          ? {
              again: () => {
                now.current.leaving?.();
                openAsSheet(file.name, bytes, now.current.editable ? now.current.returns : null);
              },
            }
          : {}),
      });
    if (file.size > FILE_BYTES) {
      said(fill(b.unreadable, { name: file.name }), null);
      return;
    }
    now.current.say({ text: fill(b.reading, { name: file.name }) });
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { cellsSaid, sheetProblemText, sheetRead } = await import("../lib/sheet-back.ts");
      const { changedSince, writtenOver } = await import("../lib/sheet-check.ts");
      const sheet = await sheetRead(bytes, (await now.current.load()).mark);
      // Against the record as it is once the file is read: it may have been changed meanwhile.
      const record = await now.current.load();
      const read: SheetRead<() => void> = sheet ? record.read(sheet.rows) : { ok: false, reason: "not-ours" };
      if (!read.ok) {
        // Its cells can be put right; another file's can't be made this one's.
        said(sheetProblemText(t, file.name, read), back || read.reason === "problems" ? bytes : null);
        return;
      }
      if (!now.current.editable) {
        said(b.closed, bytes);
        return;
      }
      const over = sheet ? writtenOver(sheet, record.book("")) : [];
      const notTaken = over.length === 0 ? "" : ` ${fill(b.over, { cells: cellsSaid(t, over) })}`;
      if (read.value === SAME) {
        if (over.length === 0) now.current.say({ text: b.same });
        else said(fill(b.over, { cells: cellsSaid(t, over) }), bytes);
        return;
      }
      if (sheet && changedSince(sheet, record.book(""), lang)) {
        said(b.since + notTaken, bytes, () => {
          void now.current.load().then((then) => {
            const taken = then.read(sheet.rows);
            if (!taken.ok) return said(sheetProblemText(t, file.name, taken), bytes);
            taken.value();
            now.current.say({ text: b.changed + notTaken, undo: true });
          });
        });
        return;
      }
      read.value();
      const keep = back && over.length === 0 ? now.current.keep : undefined;
      // Undo once it is saved: pressed while it is, the save would come over it.
      now.current.say({ text: b.changed + notTaken, undo: !keep });
      keep?.();
    } catch {
      said(fill(b.unreadable, { name: file.name }), null);
    }
  };
  // Come back from Regneark, once the record is here to take it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: as the record is ready.
  useEffect(() => {
    if (!ready) return;
    const file = cameBack(it.returns);
    if (file) void take(file, true);
  }, [ready]);
  const dropping = useFileDrop(ready && editable, (file) => void take(file));

  return {
    actions: [
      hasSheets(capabilities) && { icon: "sheet", label: t.export.asSheet, run: () => void out("sheet"), disabled: busy },
      { icon: "export", label: t.calculation.file.export, run: () => void out("xlsx"), disabled: busy },
      it.list !== undefined && { icon: "export", label: t.export.asCsv, run: () => void out("csv"), disabled: busy },
      editable && { icon: "import", label: t.calculation.file.import, run: () => pick.current?.() },
    ],
    parts: (
      <>
        {editable ? <FilePick pick={pick} accept={ACCEPT} onFile={(file) => void take(file)} /> : null}
        {dropping ? <DropHint text={t.calculation.file.drop} /> : null}
      </>
    ),
  };
}
/** Saves what a change made just before leaves on the page, once it is there: `save` of the render that has it, which answers
 * whether it did (and says why not itself). */
export function useKeepNext(dirty: boolean, save: () => Promise<boolean>, saved: () => void): () => void {
  const wanted = useRef(false);
  useEffect(() => {
    if (!wanted.current) return;
    wanted.current = false;
    if (dirty) void save().then((done) => done && saved());
  });
  return () => {
    wanted.current = true;
  };
}
/** The sheet says what the record does. */
export const SAME = () => undefined;

/** What the page says, with the way back from it: Undo, or the sheet again. */
export function SheetMessage({
  t,
  said,
  undo,
  className,
}: {
  t: DesktopUi;
  said: SheetSaid;
  /** Takes the last step back, where there is one. */
  undo: (() => void) | null;
  className?: string;
}) {
  const ways = [
    said.use && { label: t.sheetBack.use, run: said.use },
    said.again ? { label: t.sheetBack.again, run: said.again } : said.undo && undo ? { label: t.calculation.undo, run: undo } : null,
  ];
  return (
    <p
      className={cn("banner m-0", className, said.use ? "warning" : said.alert ? "critical" : "note")}
      role={said.alert ? "alert" : "status"}
    >
      {said.text}
      {ways.map((way) =>
        way ? (
          <Fragment key={way.label}>
            {" "}
            <button type="button" className={LINK} onClick={way.run}>
              {way.label}
            </button>
          </Fragment>
        ) : null,
      )}
    </p>
  );
}
