import type { Calculation } from "@omnie/finance";
import { type DesktopUi, fill, formatDateTime, type Lang } from "@omnie/localization";
import { type RefObject, useEffect, useRef, useState } from "react";
import { QuietButton } from "../components/panel.tsx";
import { errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { calculate } from "../lib/calculation.ts";
import { calculationBook, calculationFromSheet, fileProblemsText } from "../lib/calculation-file.ts";
import { api, errorCode } from "../lib/ipc.ts";
import { EXTENSIONS, FILE_BYTES } from "../lib/web/layout.ts";

// A sales calculation to Excel and back (module 1c), for the editor and the list: one press saves the workbook (with live
// formulas, lib/calculation-file.ts), one press (or a file dropped on the page) reads one back. The file is read by the
// web build's worker, as the sheet view reads a workbook; nothing of it is kept but the calculation it comes to.

const ACCEPT = EXTENSIONS.map((e) => `.${e}`).join(",");

/** What a picked file came to: the calculation in it, or what to say. */
export type Imported =
  | { readonly ok: true; readonly name: string; readonly title: string; readonly calculation: Calculation }
  | { readonly ok: false; readonly text: string };

export async function readCalculationFile(t: DesktopUi, lang: Lang, file: File): Promise<Imported> {
  const f = t.calculation.file;
  const name = file.name;
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (!name.includes(".") || !(EXTENSIONS as readonly string[]).includes(extension)) {
    return { ok: false, text: fill(f.notCalculation, { name }) };
  }
  if (file.size > FILE_BYTES) return { ok: false, text: fill(f.tooLarge, { name }) };
  try {
    // The worker is told the format, never the person's own file name.
    const view = await api.viewWorkbookBytes(`import.${extension}`, new Uint8Array(await file.arrayBuffer()));
    if (!view.sheet) return { ok: false, text: view.problem === "too-large" ? fill(f.tooLarge, { name }) : errorText(t, "unreadable") };
    const read = calculationFromSheet(view.sheet.rows, view.sheet.totalRows, lang);
    if (read.ok) return { ok: true, name, title: read.title, calculation: read.calculation };
    if (read.reason === "not-a-calculation") return { ok: false, text: fill(f.notCalculation, { name }) };
    if (read.reason === "too-large") return { ok: false, text: fill(f.tooLarge, { name }) };
    return { ok: false, text: fill(f.notRead, { name, problems: fileProblemsText(t.calculation, read.problems) }) };
  } catch (error) {
    return { ok: false, text: errorText(t, errorCode(error)) };
  }
}

/** The calculation as the workbook it is saved as, to be worked in as a spreadsheet. */
export async function calculationSheet(
  t: DesktopUi,
  lang: Lang,
  title: string,
  calculation: Calculation,
): Promise<{ readonly name: string; readonly bytes: Uint8Array }> {
  const { exportName } = await import("../lib/export.ts");
  const book = calculationBook(t.calculation, title, calculation, calculate(calculation), formatDateTime(lang, new Date().toISOString()));
  return { name: exportName([title], new Date(), "xlsx"), bytes: await api.workbookBytes(book) };
}

/** Saves the calculation as a workbook, where the person places it (or as a download): what to say when it is done. */
export async function saveCalculationFile(t: DesktopUi, lang: Lang, title: string, calculation: Calculation): Promise<string> {
  try {
    const { exportName } = await import("../lib/export.ts");
    const name = exportName([title], new Date(), "xlsx");
    const book = calculationBook(t.calculation, title, calculation, calculate(calculation), formatDateTime(lang, new Date().toISOString()));
    const saved = await api.saveWorkbook(name, book);
    if (typeof saved === "string") return fill(t.export.saved, { name: saved });
    return saved ? fill(t.export.downloaded, { name: saved.downloaded }) : "";
  } catch (error) {
    return errorText(t, errorCode(error));
  }
}

/** A button that opens the system's file picker for a workbook. */
export function ImportButton({ label, onFile, disabled }: { label: string; onFile: (file: File) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <QuietButton onClick={() => input.current?.click()} disabled={disabled}>
        <Icon name="import" />
        {label}
      </QuietButton>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          // The same file can be picked again after it is changed.
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
    </>
  );
}

/** The file window alone, for an action that is in a menu: `pick` opens it. */
export function FilePick({ pick, onFile }: { pick: RefObject<(() => void) | null>; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    pick.current = () => input.current?.click();
    return () => {
      pick.current = null;
    };
  }, [pick]);
  return (
    <input
      ref={input}
      type="file"
      accept={ACCEPT}
      hidden
      tabIndex={-1}
      aria-hidden="true"
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) onFile(file);
      }}
    />
  );
}

/** A file dragged over the window, while `enabled`: dropped anywhere, it is read as `onFile` says (and never opened by the
 * browser in the page's place). Answers whether one is being dragged over now. */
export function useFileDrop(enabled: boolean, onFile: (file: File) => void): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef(onFile);
  latest.current = onFile;
  useEffect(() => {
    if (!enabled) return;
    // Entering and leaving each element under the pointer: over the window while more were entered than left.
    let depth = 0;
    const files = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
    const enter = (e: DragEvent) => {
      if (!files(e)) return;
      depth += 1;
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!files(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const hover = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      setOver(true);
    };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const file = e.dataTransfer?.files[0];
      if (file) latest.current(file);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", hover);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", hover);
      window.removeEventListener("drop", drop);
      setOver(false);
    };
  }, [enabled]);
  return enabled && over;
}

/** Said while a file is dragged over the page. */
export function DropHint({ text }: { text: string }) {
  return (
    <div
      aria-hidden="true"
      className="drop-hint pointer-events-none fixed inset-3 z-30 grid place-items-center rounded-xl border-2 border-primary border-dashed bg-card/85 font-medium text-title text-ink"
    >
      {text}
    </div>
  );
}
