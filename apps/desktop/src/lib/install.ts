import { useSyncExternalStore } from "react";

// Omnie as an app of its own: a window on a computer, an icon on a phone. Chrome and Edge say that it can be installed and ask
// themselves once told to; on an iPhone or iPad it is done by hand, from Safari's Del. Nowhere else is anything offered, nor in
// the installed app itself, nor in the desktop's.

/** Chrome's and Edge's own event, which TypeScript doesn't know. */
interface Offer extends Event {
  prompt(): Promise<unknown>;
}
/** "ask": the browser asks when told to. "by-hand": Safari's Del, Føj til hjemmeskærm. */
export type Install = "ask" | "by-hand" | null;

let offer: Offer | null = null;
const heard = new Set<() => void>();
const say = (next: Offer | null) => {
  offer = next;
  for (const f of heard) f();
};

/** What a browser gives, from what it says of itself: `standalone` is iOS's own word, false in Safari and true from its icon. */
export const installs = (browser: { asks: boolean; standalone: boolean | undefined; touch: boolean }): Install =>
  browser.asks ? "ask" : browser.standalone === false && browser.touch ? "by-hand" : null;

/** Listens from the first: the browser says it once, as the page opens. */
export function watchInstall(): void {
  window.addEventListener("beforeinstallprompt", (e) => {
    // Omnie offers it where it belongs, not over the page.
    e.preventDefault();
    say(e as Offer);
  });
  window.addEventListener("appinstalled", () => say(null));
}

const now = (): Install =>
  installs({
    asks: offer !== null,
    standalone: (navigator as { readonly standalone?: boolean }).standalone,
    touch: navigator.maxTouchPoints > 0,
  });
export const useInstall = (): Install =>
  useSyncExternalStore((f) => {
    heard.add(f);
    return () => heard.delete(f);
  }, now);

/** The browser's own question. It takes its offer once. */
export function install(): void {
  const asks = offer;
  say(null);
  void asks?.prompt();
}
