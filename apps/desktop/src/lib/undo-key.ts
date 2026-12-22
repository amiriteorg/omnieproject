import { useEffect, useRef } from "react";
import { MAC } from "./platform.ts";

/** ⌘Z (Ctrl Z) takes the page's own last step back, as its Undo button does. In a field that is being written in it is the
 * browser's, for the words; the browser's alone, in every field, put old text back in one the page had since moved on from. */
export function useUndoKey(back: () => void, on: boolean): void {
  const now = useRef(back);
  now.current = back;
  useEffect(() => {
    if (!on) return;
    /** What the field held when it was come to. */
    let field: { readonly it: EventTarget | null; readonly held: string } = { it: null, held: "" };
    const textIn = (it: EventTarget | null) => (it instanceof HTMLInputElement || it instanceof HTMLTextAreaElement ? it.value : "");
    const came = (e: FocusEvent) => {
      field = { it: e.target, held: textIn(e.target) };
    };
    came({ target: document.activeElement } as unknown as FocusEvent);
    const press = (e: KeyboardEvent) => {
      const held = MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!held || e.altKey || e.shiftKey || e.key.toLowerCase() !== "z" || e.defaultPrevented) return;
      if (e.target instanceof HTMLElement && e.target.closest("[role=dialog], [contenteditable]")) return;
      if (field.it === e.target && textIn(e.target) !== field.held) return;
      e.preventDefault();
      now.current();
      // What it holds after the step is what it is come to with.
      requestAnimationFrame(() => {
        field = { it: document.activeElement, held: textIn(document.activeElement) };
      });
    };
    window.addEventListener("focusin", came);
    window.addEventListener("keydown", press);
    return () => {
      window.removeEventListener("focusin", came);
      window.removeEventListener("keydown", press);
    };
  }, [on]);
}
