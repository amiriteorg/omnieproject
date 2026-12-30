// A page on paper, in the demo build (`vite --mode demo`): Udskriv in the export menu, ⌘P, and the browser's own menu. What is
// only for the screen is gone, nothing is cut at the sheet's edge, a grid has every row, the dark theme prints as the light
// one, and the page is as it was once it is printed. Invented data only. Not part of run.mjs:
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/print-checks.mjs http://127.0.0.1:4797/
import { ENGINE, launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const browser = await launch({ folded: true, grid: true });
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function open(place, { width = 1280, height = 900, theme = "light", ...more } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, ...more });
  await context.addInitScript((t) => {
    localStorage.setItem("omnie.theme.chosen", t);
    window.__printed = [];
    // The dialog is the browser's: here it says what it was given, and is closed at once.
    window.print = () => {
      const main = document.querySelector("main");
      window.__printed.push({ theme: document.documentElement.dataset.theme, width: Math.round(main.getBoundingClientRect().width) });
      window.dispatchEvent(new Event("afterprint"));
    };
  }, theme);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${url}#/${place}`);
  await page.locator("main h1").first().waitFor();
  await page.waitForTimeout(700);
  return page;
}
/** From the browser's menu: told first, then laid out for paper, as narrow as the sheet. */
const toPaper = async (page) => {
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  const { height } = page.viewportSize();
  await page.emulateMedia({ media: "print" });
  await page.setViewportSize({ width: 703, height });
};
const fromPaper = async (page, width) => {
  await page.setViewportSize({ width, height: page.viewportSize().height });
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
};

const PLACES = [
  "i-dag",
  "projekter",
  "projekter/036",
  "projekter/036/alt",
  "projekter/036/kalkyle",
  "tidslinje",
  "noegletal",
  "bemanding",
  "tillaeg",
  "tilbud",
  "kalkulationer",
  "budgetter",
  "betalingsplaner",
  "stade",
  "timer",
  "underentreprenoerer",
  "historik",
  "datakilder",
  "indstillinger",
];
{
  const left = [];
  const cut = [];
  for (const place of PLACES) {
    const page = await open(place);
    await toPaper(page);
    const seen = await page.evaluate(() => {
      const shown = (s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length > 0).length;
      const main = document.querySelector("main").getBoundingClientRect();
      // Beyond the page's own edge, unless something round it cuts it there on the screen too.
      const over = [...document.querySelectorAll("main *")].filter((e) => {
        const r = e.getBoundingClientRect();
        if (r.width < 1 || r.height < 1 || r.right <= main.right + 1.5) return false;
        for (let up = e.parentElement; up && up.tagName !== "MAIN"; up = up.parentElement)
          if (getComputedStyle(up).overflowX !== "visible") return false;
        return getComputedStyle(e).visibility !== "hidden" && !e.closest(".sr-only");
      });
      return {
        only: shown('aside, .tabbar, .view-actions, main nav, .find-bar, .save-bar, main [data-slot="button"]:not(.tabs *)'),
        over: over.slice(0, 2).map((e) => `${e.tagName}.${String(e.className?.baseVal ?? e.className).slice(0, 40)}`),
      };
    });
    if (seen.only > 0) left.push(`${place} ${seen.only}`);
    if (seen.over.length > 0) cut.push(`${place}: ${seen.over.join(", ")}`);
    await page.context().close();
  }
  check(`on paper, none of ${PLACES.length} pages has what is only for the screen`, left.length === 0, left.join("; "));
  check("and none runs past the sheet's edge", cut.length === 0, cut.join("; "));
}

{
  // A low window: the grid draws a few of its 18 rows.
  const page = await open("kalkulationer", { height: 420, theme: "dark" });
  const rows = () => page.locator('main [role="grid"] [role="rowheader"]').count();
  const before = await rows();
  const dark = await page.evaluate(() => document.documentElement.dataset.theme);
  await toPaper(page);
  const on = await rows();
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  const chosen = await page.locator("main [role=grid] [data-current]").count();
  check("a grid on paper has every row", before < on && on >= 19, `${before} on the screen, ${on} on paper`);
  check("and no cell marked as chosen", chosen === 0, String(chosen));
  check("the dark theme prints as the light one", dark === "dark" && theme === "light", `${dark}, ${theme}`);
  await fromPaper(page, 1280);
  const after = await page.evaluate(() => [
    document.documentElement.dataset.theme,
    document.documentElement.dataset.paper ?? "",
    document.documentElement.style.length,
  ]);
  check(
    "printed, the page is as it was: dark, a grid, a few rows",
    after.join() === "dark,,0" && (await rows()) === before,
    `${after.join()} ${await rows()}`,
  );
  await page.context().close();
}

{
  const page = await open("projekter");
  await page.getByRole("button", { name: "Eksportér" }).click();
  await page.getByRole("menuitem", { name: "Udskriv" }).click();
  await page.waitForFunction(() => window.__printed.length > 0);
  await page.keyboard.press("Meta+p");
  await page.waitForFunction(() => window.__printed.length > 1);
  const printed = await page.evaluate(() => window.__printed);
  check("Udskriv in the export menu and ⌘P each print once", printed.length === 2, JSON.stringify(printed));
  check(
    "and the page is itself again",
    await page.evaluate(() => document.documentElement.dataset.paper === undefined && document.querySelector("aside") !== null),
  );
  await page.context().close();
}

{
  // A phone's page is printed as a computer's: its pictures are drawn again at that width.
  const page = await open("noegletal", { width: 390, height: 844, hasTouch: true });
  await page.keyboard.press("Meta+p");
  await page.waitForFunction(() => window.__printed.length > 0);
  const [printed] = await page.evaluate(() => window.__printed);
  check("from a phone, the page on paper is as wide as a computer's", printed.width === 1004, String(printed.width));
  await page.context().close();
}

if (ENGINE === "chromium") {
  // The sheets themselves: every one has something on it, and a list of eight projects is one.
  const page = await open("projekter");
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  const n = (pdf.match(/\/Type\s*\/Page\b/g) ?? []).length;
  const [wide, high] = (/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/.exec(pdf) ?? []).slice(1).map(Number);
  check("Projekter, a wide grid, is one sheet turned across", n === 1 && wide > high, `${n}, ${wide} × ${high}`);
  await page.context().close();
} else {
  results.push("SKIP  Projekter, a wide grid, is one sheet turned across  (only Chrome writes a PDF here)");
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
