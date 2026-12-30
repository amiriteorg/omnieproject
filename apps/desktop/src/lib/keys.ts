// The app's keys, as one pure decision, so it can be tested: with ⌘ on a Mac (where Ctrl has a text field's own
// meanings, Ctrl K deleting to the end of a line) and Ctrl elsewhere; never with Shift or Alt (AltGr is Ctrl+Alt);
// held down, once. ⌘K: Gå til. ⌘1–⌘6: the places in the sidebar's order, by the key's place on the keyboard
// (number row or keypad), so on any layout. ⌘F: find. ⌘, Indstillinger, as a Mac app's settings always are. ⌘P: Udskriv, in a browser.

export type KeyAction =
  | { readonly kind: "goto" }
  | { readonly kind: "find" }
  | { readonly kind: "settings" }
  | { readonly kind: "print" }
  | { readonly kind: "place"; readonly index: number };

export interface KeyPress {
  readonly key: string;
  readonly code: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly repeat: boolean;
}

/** The letter pressed: the one on the key, or, where that isn't a Latin letter (a Greek or Russian layout), the
 * one at the key's place on a US keyboard. */
function letter(e: KeyPress): string {
  if (/^[a-z]$/i.test(e.key)) return e.key.toLowerCase();
  const at = /^Key([A-Z])$/.exec(e.code);
  return at ? (at[1] ?? "").toLowerCase() : "";
}

export function keyAction(e: KeyPress, mac: boolean, places: number): KeyAction | null {
  const modifier = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!modifier || e.altKey || e.shiftKey || e.repeat) return null;
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
  if (digit) {
    const index = Number(digit[1]) - 1;
    return index < places ? { kind: "place", index } : null;
  }
  // The comma by its character, or by the key's place where a layout puts another there.
  if (e.key === "," || e.code === "Comma") return { kind: "settings" };
  const l = letter(e);
  if (l === "k") return { kind: "goto" };
  if (l === "f") return { kind: "find" };
  if (l === "p") return { kind: "print" };
  return null;
}
