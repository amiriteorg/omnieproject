// The platform as the app's keys are written for it: ⌘ on a Mac, Ctrl elsewhere (lib/keys.ts decides what they do).
// One place, so the sidebar and Gå til always write a shortcut the same way.

/** Whether this is a Mac (or an iPhone or iPad), by the browser's own word. */
export const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);

/** A place's shortcut, for aria-keyshortcuts. */
export const shortcut = (n: number) => `${MAC ? "Meta" : "Control"}+${n}`;

/** A place's shortcut, for the eye: ⌘1 on a Mac, Ctrl 1 elsewhere. */
export const hint = (n: number) => (MAC ? `⌘${n}` : `Ctrl ${n}`);

/** Indstillinger's shortcut: for aria-keyshortcuts, and for the eye. */
export const SETTINGS_SHORTCUT = MAC ? "Meta+," : "Control+,";
export const SETTINGS_HINT = MAC ? "⌘," : "Ctrl ,";
