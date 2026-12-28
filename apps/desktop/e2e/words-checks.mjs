// How much there is to read on each page, in the demo build (`vite --mode demo`): the owner, 2026-12-28, "still wayyyy too
// much text everywhere". The words on a page's first screen have a cap, and so have the lines of seven words or more: what
// needs explaining is behind an ⓘ, or drawn. The caps only go down. Invented data only. Not part of run.mjs:
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/words-checks.mjs http://127.0.0.1:4797/
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4797/";
/** Each page's caps: words on the first screen of a computer and of a phone, and long lines on the whole page. */
const CAPS = {
  "i-dag": [135, 35, 1],
  projekter: [120, 70, 1],
  "projekter/036/kalkyle": [75, 45, 1],
  "projekter/036/resultat": [130, 80, 0],
  "projekter/036/betaling": [125, 80, 2],
  "projekter/036/stade": [110, 65, 0],
  "projekter/036/hold": [100, 60, 0],
  "projekter/036/kilder": [130, 75, 3],
  tidslinje: [85, 55, 0],
  noegletal: [125, 70, 2],
  "fejl-i-budgetark": [30, 30, 1],
  bemanding: [100, 60, 1],
  tillaeg: [80, 55, 0],
  regneark: [80, 60, 1],
  tilbud: [90, 60, 0],
  kalkulationer: [110, 50, 0],
  budgetter: [60, 55, 0],
  betalingsplaner: [100, 75, 3],
  stade: [85, 60, 0],
  timer: [80, 70, 0],
  underentreprenoerer: [115, 60, 0],
  historik: [115, 90, 0],
  datakilder: [35, 35, 0],
  indstillinger: [70, 50, 1],
};
const LONG = 7;

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);

for (const [at, width, height] of [
  [0, 1440, 900],
  [1, 390, 844],
]) {
  const pg = await browser.newPage({ viewport: { width, height } });
  await pg.goto(url);
  await pg.locator("main h1").first().waitFor({ timeout: 30_000 });
  for (const [place, caps] of Object.entries(CAPS)) {
    await pg.evaluate((p) => {
      location.hash = `#/${p}`;
    }, place);
    await pg.waitForTimeout(1300);
    const { first, long } = await pg.evaluate(
      ({ height, LONG }) => {
        const walk = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
        const long = [];
        let first = 0;
        while (walk.nextNode()) {
          const el = walk.currentNode.parentElement;
          if (!el || el.closest(".sr-only, .demo-banner, script, style, option") || !el.checkVisibility({ visibilityProperty: true }))
            continue;
          const range = document.createRange();
          range.selectNodeContents(walk.currentNode);
          const box = range.getBoundingClientRect();
          if (!box.width || !box.height) continue;
          const words = (walk.currentNode.textContent.match(/\p{L}{2,}/gu) ?? []).length;
          if (box.top < height) first += words;
          if (words >= LONG) long.push(walk.currentNode.textContent.trim());
        }
        return { first, long };
      },
      { height, LONG },
    );
    const on = at === 0 ? "a computer" : "a phone";
    check(`${place} on ${on}: at most ${caps[at]} words on the first screen`, first <= caps[at], String(first));
    if (at === 0)
      check(`${place}: at most ${caps[2]} lines of ${LONG} words or more`, long.length <= caps[2], `${long.length}: ${long.join(" | ")}`);
  }
  await pg.close();
}

console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
