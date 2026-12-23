/** What the keyboard reaches is brought clear of an unsaved page's bar (.save-bar, sticky over the window's foot). Chrome does
 * it by the page's scroll-padding (index.css); Safari's Tab doesn't heed it, and left a field under the bar (WebKit, the audit
 * of 2026-12-23). Returns what stops it. */
export function keepClearOfBar(): () => void {
  const came = (e: FocusEvent) => {
    const at = e.target;
    if (!(at instanceof HTMLElement) || !at.matches(":focus-visible")) return;
    // After the browser's own scroll to it.
    requestAnimationFrame(() => {
      const bar = document.querySelector(".save-bar");
      if (!bar || bar.contains(at)) return;
      const [field, over] = [at.getBoundingClientRect(), bar.getBoundingClientRect()];
      const under = field.bottom - over.top;
      // Never so far that its top leaves the window.
      if (under > 0 && field.top < over.bottom) window.scrollBy(0, Math.min(under + 12, field.top - 12));
    });
  };
  document.addEventListener("focusin", came);
  return () => document.removeEventListener("focusin", came);
}
