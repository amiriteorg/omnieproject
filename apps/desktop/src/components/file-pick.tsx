import { type RefObject, useEffect, useRef, useState } from "react";
import { EXTENSIONS } from "../lib/web/layout.ts";

// A file taken in: picked from a menu, or dropped anywhere on the page.

const ACCEPT = EXTENSIONS.map((e) => `.${e}`).join(",");

/** The file window alone, for an action that is in a menu: `pick` opens it. */
export function FilePick({
  pick,
  onFile,
  accept = ACCEPT,
}: {
  pick: RefObject<(() => void) | null>;
  onFile: (file: File) => void;
  accept?: string;
}) {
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
      accept={accept}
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
  return useFilesDrop(enabled, ([file]) => file && onFile(file));
}

/** The same with every file that is dropped. */
export function useFilesDrop(enabled: boolean, onFiles: (files: readonly File[]) => void): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef(onFiles);
  latest.current = onFiles;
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
      const given = [...(e.dataTransfer?.files ?? [])];
      if (given.length > 0) latest.current(given);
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
