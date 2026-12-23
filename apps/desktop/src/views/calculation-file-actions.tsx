import type { Calculation } from "@omnie/finance";
import { type DesktopUi, fill, formatDateTime, type Lang } from "@omnie/localization";
import { useRef } from "react";
import { QuietButton } from "../components/panel.tsx";
import { errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { calculate } from "../lib/calculation.ts";
import { calculationBook, calculationFromSheet, FILE_MARK, fileProblemsText } from "../lib/calculation-file.ts";
import { api, errorCode } from "../lib/ipc.ts";
import { sheetRead } from "../lib/sheet-back.ts";
import { changedSince, type ReadSheet, stamped, writtenOver } from "../lib/sheet-check.ts";
import { EXTENSIONS, FILE_BYTES } from "../lib/web/layout.ts";

// A sales calculation to Excel and back (module 1c), for the editor and the list: one press saves the workbook (with live
// formulas, lib/calculation-file.ts), one press (or a file dropped on the page) reads one back. The file is read by the
// web build's worker, as the sheet view reads a workbook; nothing of it is kept but the calculation it comes to.

const ACCEPT = EXTENSIONS.map((e) => `.${e}`).join(",");

/** What a picked file came to: the calculation in it, or what to say. */
export type Imported =
  | {
      readonly ok: true;
      readonly name: string;
      readonly title: string;
      readonly calculation: Calculation /** Figures written over that Omnie works out, by their cells. */;
      readonly over: readonly string[];
      readonly sheet: ReadSheet | null;
    }
  /** `cells`: it is a calculation, with cells to put right. */
  | { readonly ok: false; readonly text: string; readonly cells?: true };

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
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sheet = await sheetRead(bytes.slice(), FILE_MARK).catch(() => null);
    const view = await api.viewWorkbookBytes(`import.${extension}`, bytes);
    if (!view.sheet) return { ok: false, text: view.problem === "too-large" ? fill(f.tooLarge, { name }) : errorText(t, "unreadable") };
    const read = calculationFromSheet(view.sheet.rows, view.sheet.totalRows, lang, t.calculation);
    if (read.ok) {
      const { calculation, title } = read;
      const over = sheet ? writtenOver(sheet, calculationBook(t.calculation, title, calculation, calculate(calculation), "")) : [];
      return { ok: true, name, title, calculation, over, sheet };
    }
    if (read.reason === "not-a-calculation") return { ok: false, text: fill(f.notCalculation, { name }) };
    if (read.reason === "too-large") return { ok: false, text: fill(f.tooLarge, { name }) };
    return { ok: false, text: fill(f.notRead, { name, problems: fileProblemsText(t.calculation, read.problems) }), cells: true };
  } catch (error) {
    return { ok: false, text: errorText(t, errorCode(error)) };
  }
}

/** It says itself what it was made from, so it is known later whether the calculation was changed since. */
const bookNow = (t: DesktopUi, lang: Lang, title: string, calculation: Calculation) =>
  stamped(calculationBook(t.calculation, title, calculation, calculate(calculation), formatDateTime(lang, new Date().toISOString())), lang);
/** Whether this calculation holds something else than when the sheet was made. */
export const calculationSince = (t: DesktopUi, lang: Lang, sheet: ReadSheet | null, calculation: Calculation): boolean =>
  sheet !== null && changedSince(sheet, calculationBook(t.calculation, "", calculation, calculate(calculation), ""), lang);

/** The calculation as the workbook it is saved as, to be worked in as a spreadsheet. */
export async function calculationSheet(
  t: DesktopUi,
  lang: Lang,
  title: string,
  calculation: Calculation,
): Promise<{ readonly name: string; readonly bytes: Uint8Array }> {
  const { exportName } = await import("../lib/export.ts");
  const book = bookNow(t, lang, title, calculation);
  return { name: exportName([title], new Date(), "xlsx"), bytes: await api.workbookBytes(book) };
}

/** Saves the calculation as a workbook, where the person places it (or as a download): what to say when it is done. */
export async function saveCalculationFile(t: DesktopUi, lang: Lang, title: string, calculation: Calculation): Promise<string> {
  try {
    const { exportName } = await import("../lib/export.ts");
    const name = exportName([title], new Date(), "xlsx");
    const book = bookNow(t, lang, title, calculation);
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
        {/* On a phone its sign alone, so the bar stays on one line. */}
        <span className="max-[600px]:sr-only">{label}</span>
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
