import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { capabilities } from "./ipc.ts";

// A page on paper (index.css, @media print): what the stylesheet can't do alone. The dark theme goes on paper as the light
// one; the page is as wide as its pictures were drawn for, since they are measured in script and a browser measures nothing
// again for paper; and a grid, which draws only the rows in sight, draws them all.

/** Where Omnie prints: in a browser. The desktop app's window has no such dialog. */
export const PRINTS = capabilities.browserStorage || capabilities.demo;

/** The page's width before it is set down on paper, in px: a computer's window of 1280. */
export const PAPER = 1004;
/** What an A4 sheet holds between its 12 mm edges, in px: upright, and across. */
const UPRIGHT = 703;
const ACROSS = 1032;
/** Wider than this, in px, goes on a sheet turned across. */
const WIDE = 1200;

/** The width to print at: the page's own where that is a computer's, so nothing in it moves; else PAPER. */
export const paperWidth = (shown: number): number => (shown >= 900 && shown <= 1200 ? Math.round(shown) : PAPER);

let back: (() => void) | null = null;
const heard = new Set<() => void>();
const isPrinting = () => back !== null;
const listen = (changed: () => void) => {
  heard.add(changed);
  return () => void heard.delete(changed);
};
const tell = () =>
  flushSync(() => {
    for (const changed of heard) changed();
  });

/** Whether the page is being printed: from just before, to just after. */
export const usePrinting = (): boolean => useSyncExternalStore(listen, isPrinting, () => false);

/** The sheet turned across, for as long as it is wanted: a browser that can't leaves it upright, and the page fits that. */
let across: CSSStyleSheet | null = null;
const turned = () => {
  if (!across) {
    across = new CSSStyleSheet();
    across.replaceSync("@page { size: landscape; }");
  }
  return across;
};

/** Sets the page as it is to be printed, until `restore`. */
function lay(width: number): void {
  if (back) return;
  const root = document.documentElement;
  const theme = root.dataset.theme;
  back = () => {
    if (theme === undefined) delete root.dataset.theme;
    else root.dataset.theme = theme;
    delete root.dataset.paper;
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== across);
    for (const name of ["--paper", "--paper-fit", "--paper-fit-across"]) root.style.removeProperty(name);
  };
  const fit = (to: number) => {
    root.style.setProperty("--paper", `${to}px`);
    root.style.setProperty("--paper-fit", String(UPRIGHT / to));
    root.style.setProperty("--paper-fit-across", String(ACROSS / to));
  };
  root.dataset.theme = "light";
  root.dataset.paper = "";
  fit(width);
  tell();
  // A grid wider than that is set down whole, on a sheet turned across where upright its words would be too small.
  const wide = Math.max(width, ...[...document.querySelectorAll(".grid-scroll")].map((grid) => grid.scrollWidth + 2));
  if (wide > width) fit(wide);
  if (wide <= WIDE) return;
  const sheet = turned();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  // Said to the page only where the browser took it: one that doesn't know `size` leaves the rule empty.
  if (sheet.cssRules[0]?.cssText.includes("landscape")) root.dataset.paper = "across";
}
function restore(): void {
  if (!back) return;
  back();
  back = null;
  tell();
}

/** From the browser's own menu there is no time to draw a picture again: the page is printed as wide as it is. */
export function watchPrinting(): () => void {
  const before = () => {
    const main = document.querySelector("main");
    const edges = main ? getComputedStyle(main) : null;
    const inside = (main?.clientWidth ?? 0) - Number.parseFloat(edges?.paddingLeft ?? "0") - Number.parseFloat(edges?.paddingRight ?? "0");
    lay(paperWidth(inside));
  };
  window.addEventListener("beforeprint", before);
  window.addEventListener("afterprint", restore);
  return () => {
    window.removeEventListener("beforeprint", before);
    window.removeEventListener("afterprint", restore);
    restore();
  };
}

/** Udskriv, and ⌘P: the page laid out for paper, its pictures drawn again at that width, then the browser's own dialog. */
export async function printPage(): Promise<void> {
  if (back) return;
  lay(PAPER);
  // The pictures measure their room in one frame and are drawn in the next.
  for (let i = 0; i < 3; i += 1) await new Promise((done) => requestAnimationFrame(done));
  window.print();
}
