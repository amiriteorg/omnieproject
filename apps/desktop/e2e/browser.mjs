// The browser the checks drive: Chrome or Chromium, headless, at OMNIE_E2E_CHROME or else the usual place on this
// platform (DEFAULTS). With OMNIE_E2E_ENGINE=webkit, Playwright's own WebKit build instead (headless), the engine of
// the Mac app's WKWebView; Chrome stays the default. With OMNIE_E2E_ENGINE=firefox, Playwright's own Firefox build
// (headless): only the web build's checks (web-checks.mjs) use it, since the desktop's webview is never Firefox.
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, firefox, webkit } from "playwright-core";

/** Where screenshots and saved workbooks go: OMNIE_E2E_OUT, or a folder in the system's temporary directory. */
export const OUT = process.env.OMNIE_E2E_OUT ?? join(tmpdir(), "omnie-e2e");
mkdirSync(OUT, { recursive: true });

const DEFAULTS = {
  darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  linux: "/usr/bin/chromium",
  win32: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
};

/** The moment every page lives in: the invented portfolio's "now", mid-December 2026, so a check that reads this
 * month reads the same on any day it runs (the review of #57). Timers keep running. */
export const NOW = new Date("2026-12-15T12:00:00+01:00");

/** The app's own platform, a Mac, as a page tells it (app.tsx reads it for ⌘ or Ctrl): so a check presses ⌘ on any
 * system it runs on, Linux in CI included, as the owner does. */
export const MAC_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";

/** The engine the checks run in: "chromium" (the default), "webkit" (OMNIE_E2E_ENGINE=webkit) or, for the web build's
 * checks, "firefox". A check that needs an emulation Playwright's WebKit lacks reads this to skip only that assertion,
 * and says why. */
export const ENGINE = ["webkit", "firefox"].includes(process.env.OMNIE_E2E_ENGINE ?? "") ? process.env.OMNIE_E2E_ENGINE : "chromium";
if (process.env.OMNIE_E2E_ENGINE && !["chromium", "webkit", "firefox"].includes(process.env.OMNIE_E2E_ENGINE)) {
  throw new Error(`OMNIE_E2E_ENGINE is "chromium", "webkit" or "firefox", not "${process.env.OMNIE_E2E_ENGINE}".`);
}

/** The keys that move the focus to the next (or the previous) control. WebKit on a Mac tabs only to text fields unless
 * macOS's Keyboard navigation is on; ⌥Tab is Safari's Tab to every control, as a keyboard user has it. Chrome: Tab. */
export const TAB = ENGINE === "webkit" ? "Alt+Tab" : "Tab";
export const SHIFT_TAB = ENGINE === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab";

/** Presses a button that is to keep (or be given back) the focus: in Chrome, a click. WebKit on a Mac doesn't focus a
 * button on a click (Safari's way: a mouse press leaves the focus on nothing), so under WebKit it is pressed as a
 * keyboard or VoiceOver user presses it: focused, then Enter. */
export async function pressButton(button) {
  if (ENGINE === "webkit") await button.press("Enter");
  else await button.click();
}

/** Safari on a Mac, as WKWebView tells a page: the user agent under OMNIE_E2E_ENGINE=webkit. */
export const SAFARI_MAC_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15";

/** Every section of a project's page a person can open (src/lib/folds.ts), as the app remembers them open: fold-checks.mjs
 * holds this against what "Fold alt ud" writes. */
export const ALL_OPEN =
  "costs-title,kalkyle-title,months-title,since-close-title,figures-title,project-budget-title,to-sign,economic-costs,project-payment-plan,payments-title,project-stade,project-subcontracts,documents-title,offer-title,hours-title,commitments-title,phase-title,crew-on,fitters-title,sources-title";

/** What such a person has left on their computer (src/lib/look.ts, app.tsx). */
const LEFT_AS_LISTS = {
  ...Object.fromEntries(
    ["projects", "project", "payment-plans", "stade", "key-figures", "subcontracts", "change-orders", "calculations", "hours"].map(
      (place) => [`omnie.look.${place}`, "list"],
    ),
  ),
  "omnie.quotes.view": "list",
  "omnie.menu": "open",
};

/** What one has who has chosen the tiles wherever a computer opens on the grid instead. */
const LEFT_AS_TILES = {
  ...Object.fromEntries(
    ["projects", "payment-plans", "stade", "change-orders", "calculations", "subcontracts", "hours"].map((place) => [
      `omnie.look.${place}`,
      "tiles",
    ]),
  ),
  "omnie.quotes.view": "tiles",
};

/** A context or page as `launch` leaves it: the day pinned, and the app opened as it was left. For a context `launch` can't make, as
 * WebKit's persistent one (web-checks.mjs). */
export async function leftAs(target, { morning = false, folded = false, tiles = false, grid = false } = {}) {
  await target.clock.setFixedTime(NOW);
  // Opened earlier the same day, so Omnie opens where it was left (Projekter, where nowhere yet), not on I dag as it does
  // the first time each day: today-checks.mjs checks that, with `morning`.
  if (!morning)
    await target.addInitScript(
      (day) => {
        try {
          localStorage.setItem("omnie.day", day);
        } catch {}
      },
      NOW.toISOString().slice(0, 10),
    );
  if (!folded)
    await target.addInitScript((open) => {
      try {
        if (localStorage.getItem("omnie.project.open") === null) localStorage.setItem("omnie.project.open", open);
      } catch {}
    }, ALL_OPEN);
  if (!grid)
    await target.addInitScript(
      (kept) => {
        try {
          for (const [key, value] of Object.entries(kept)) if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
        } catch {}
      },
      tiles ? LEFT_AS_TILES : LEFT_AS_LISTS,
    );
  return target;
}

/** The browser, its pages and contexts on [`NOW`], each telling the page it is on a Mac. `morning`: Omnie not opened yet
 * that day. `folded`: a project's page as it first is, its sections folded; the other checks read those sections, so they
 * are a person who has opened them all. `grid`: nothing chosen yet, so a computer opens on its grids (grid-checks.mjs).
 * `tiles`: every place as tiles, as a phone first has them, and the menu a rail of icons (tiles-checks.mjs, frame-checks.mjs);
 * the other checks are a person who has chosen the list, all of a project on one
 * page, and the menu unfolded, whose figures they read. */
export async function launch({ morning = false, folded = false, tiles = false, grid = false } = {}) {
  const agent = ENGINE === "webkit" ? SAFARI_MAC_AGENT : MAC_AGENT;
  const browser =
    ENGINE === "webkit"
      ? await webkit.launch({ headless: true })
      : ENGINE === "firefox"
        ? await firefox.launch({ headless: true })
        : await launchChrome();
  const pin = (target) => leftAs(target, { morning, folded, tiles, grid });
  const newPage = browser.newPage.bind(browser);
  const newContext = browser.newContext.bind(browser);
  browser.newPage = async (options) => pin(await newPage({ userAgent: agent, ...options }));
  browser.newContext = async (options) => pin(await newContext({ userAgent: agent, ...options }));
  return browser;
}

function launchChrome() {
  const executablePath = process.env.OMNIE_E2E_CHROME ?? DEFAULTS[process.platform];
  if (!executablePath) throw new Error("Set OMNIE_E2E_CHROME to a Chrome or Chromium executable.");
  return chromium.launch({ executablePath, headless: true });
}

/** A page once opened: its heading is there, and what it opens on has been read. The heading comes first, so a check that
 * reads a list right after it can find none yet on a busy machine (main, 2026-12-29 and 2026-12-30). */
export async function opened(page) {
  await page.locator("main h1").first().waitFor();
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"], [class~="motion-safe:animate-spin"]'));
}

/** Omnie's own question before something is done (lib/ask-first.ts), answered: with what it does, or with Annullér. */
export async function answered(page, yes) {
  const asked = page.getByRole("alertdialog");
  await asked.waitFor({ timeout: 10_000 });
  const buttons = asked.getByRole("button");
  await (yes ? buttons.last() : buttons.first()).click();
  await asked.waitFor({ state: "detached" });
}
