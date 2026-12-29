// Every page looks like the others (the owner, 2026-12-22: "Update UI/UX consistency all pages"): its answer is the same
// size, in the same place, with the same room under it; the buttons of its bar are one height; its headings and its
// tables' heads are drawn alike; and where the window is narrow, no page has an empty bar. Measured on a computer, an iPad
// and a phone, in the state a page is first seen in. Needs the demo build, for its data:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/consistent-checks.mjs http://127.0.0.1:4810/
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch({ folded: true });
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

// Each place, and whether it leads with a sentence: I dag and Budgetter lead with their tiles (what waits, how much; checked in
// tiles-checks.mjs), Regneark is a place to drop a file, Indstillinger a list of choices.
const PLACES = {
  "i-dag": false,
  regneark: false,
  tilbud: true,
  kalkulationer: true,
  projekter: true,
  tidslinje: true,
  bemanding: true,
  tillaeg: true,
  stade: true,
  timer: true,
  underentreprenoerer: true,
  noegletal: true,
  budgetter: false,
  betalingsplaner: true,
  "fejl-i-budgetark": true,
  datakilder: true,
  indstillinger: false,
};

const measure = (pg) =>
  pg.evaluate(() => {
    const main = document.querySelector("main");
    const seen = (e) => e.getClientRects().length > 0 && !e.closest(".sr-only") && getComputedStyle(e).visibility !== "hidden";
    const box = (e) => e.getBoundingClientRect();
    const look = (e) => {
      const s = getComputedStyle(e);
      return `${s.fontSize} ${s.fontWeight}`;
    };
    const bar = main.querySelector(".page-bar");
    const inBar = [...bar.querySelectorAll(".view-actions button, .view-actions input")].filter((e) => seen(e) && box(e).width > 0);
    const answer = [...main.querySelectorAll(".answer")].find(seen) ?? null;
    let said = null;
    if (answer) {
      const s = getComputedStyle(answer);
      const at = box(answer);
      // The first words under it.
      const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
      let next = Number.POSITIVE_INFINITY;
      while (walk.nextNode()) {
        const el = walk.currentNode.parentElement;
        if (!walk.currentNode.textContent.trim() || answer.contains(el) || !seen(el)) continue;
        const range = document.createRange();
        range.selectNodeContents(walk.currentNode);
        const top = range.getBoundingClientRect().top;
        if (top >= at.bottom - 1) next = Math.min(next, top);
      }
      // Or the control that filters it, where there was no room for it beside the answer (its words are its options').
      for (const el of main.querySelectorAll("select, input")) {
        if (seen(el) && box(el).top >= at.bottom - 1) next = Math.min(next, box(el).top);
      }
      said = {
        look: `${s.fontSize}/${s.lineHeight} ${s.fontWeight}`,
        // From the bar, so a banner over it (Timer's, a month not approved) counts for itself.
        top: Math.round(at.top - box(bar).bottom),
        first: answer.previousElementSibling === null || answer.previousElementSibling === bar,
        left: Math.round(at.left - (box(bar).left + Number.parseFloat(getComputedStyle(bar).paddingLeft))),
        under: Math.round(next - at.bottom),
      };
    }
    return {
      answer: said,
      bar: { height: Math.round(box(bar).height), words: bar.innerText.trim() !== "" || inBar.length > 0 },
      buttons: [...new Set(inBar.map((e) => Math.round(box(e).height)))],
      h2: [...new Set([...main.querySelectorAll("h2")].filter(seen).map(look))],
      h3: [...new Set([...main.querySelectorAll("h3")].filter(seen).map(look))],
      heads: [
        ...new Set([...main.querySelectorAll("table:not(.team-table) thead th")].filter((e) => seen(e) && e.innerText.trim()).map(look)),
      ],
      // Where each table's first words stand, from the edge of the tile it is on: heads and lines alike, but Timer's grid.
      tables: [...main.querySelectorAll("table:not(.team-table)")].filter(seen).flatMap((table) => {
        const edge = box(table.closest(".panel") ?? table).left;
        return [table.querySelector("thead th"), table.querySelector("tbody tr > :first-child")]
          .filter((cell) => cell && seen(cell) && cell.innerText.trim())
          .map((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            // The words': a row's tick, unseen until it is pointed at, stands in the margin before them.
            const tick = cell.querySelector(":scope > .pick-box");
            if (tick) range.setStartAfter(tick);
            return Math.round(range.getBoundingClientRect().left - edge);
          });
      }),
      wide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });

const differ = (rows, of) => {
  const by = new Map();
  for (const [name, m] of rows) {
    const key = String(of(m));
    by.set(key, [...(by.get(key) ?? []), name]);
  }
  return by;
};
const said = (by) => [...by].map(([k, names]) => (by.size === 1 ? k : `${k}: ${names.join(", ")}`)).join(" · ");

for (const [size, width, height] of [
  ["a computer", 1280, 900],
  ["an iPad", 820, 1180],
  ["a phone", 390, 844],
]) {
  const touch = width < 900;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch });
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  const pages = [];
  for (const [place, answers] of Object.entries(PLACES)) {
    await pg.goto("about:blank");
    await pg.goto(`${url}#/${place}`);
    await pg.locator("main .page-bar").waitFor({ state: "attached" });
    if (answers)
      await pg
        .locator("main .answer")
        .first()
        .waitFor()
        .catch(() => undefined);
    await pg.waitForTimeout(400);
    pages.push([place, await measure(pg)]);
  }
  const answering = pages.filter(([place]) => PLACES[place]);
  const none = answering.filter(([, m]) => m.answer === null).map(([p]) => p);
  check(`${size}: every page that has one leads with its answer`, none.length === 0, none.join(", ") || `${answering.length} pages`);
  const have = answering.filter(([, m]) => m.answer !== null);
  const looks = differ(have, (m) => m.answer.look);
  check(`${size}: the answer is one size`, looks.size === 1, said(looks));
  const left = have.filter(([, m]) => m.answer.left !== 0).map(([p, m]) => `${p} ${m.answer.left}`);
  check(`${size}: it stands at the page's edge`, left.length === 0, left.join(", "));
  // Timer's banner, on a month whose deadline has gone, stands over its answer.
  const tops = differ(
    have.filter(([p]) => p !== "timer"),
    (m) => m.answer.top,
  );
  const top = [...tops.keys()].map(Number);
  check(`${size}: and as far under the bar on every page`, Math.max(...top) - Math.min(...top) <= 1, said(tops));
  const under = have.map(([p, m]) => [p, m.answer.under]);
  const room = under.map(([, n]) => n);
  check(
    `${size}: with room under it, about the same everywhere`,
    Math.min(...room) >= 14 && Math.max(...room) <= 48,
    under.map(([p, n]) => `${p} ${n}`).join(", "),
  );
  const buttons = pages.filter(([, m]) => m.buttons.length > 0);
  const heights = differ(buttons, (m) => m.buttons.join("+"));
  check(`${size}: the bar's buttons are one height`, heights.size === 1 && [...heights.keys()][0] === (touch ? "44" : "32"), said(heights));
  const h2 = differ(
    pages.filter(([p, m]) => p !== "tilbud" && m.h2.length > 0),
    (m) => m.h2.join("+"),
  );
  // Tilbud's groups are rows of its one list.
  check(`${size}: a section's heading is one size`, h2.size === 1, said(h2));
  const h3 = differ(
    pages.filter(([, m]) => m.h3.length > 0),
    (m) => m.h3.join("+"),
  );
  check(`${size}: and so is a part's`, h3.size <= 1, said(h3));
  const heads = differ(
    pages.filter(([, m]) => m.heads.length > 0),
    (m) => m.heads.join("+"),
  );
  // But the month's grid in Timer, whose heads are its days.
  check(`${size}: every table's head is drawn alike`, heads.size === 1, said(heads));
  // As far in as the headings on the tiles: 20px, five of the scale's steps.
  const off = pages.filter(([, m]) => m.tables.some((x) => Math.abs(x - 20) > 1)).map(([p, m]) => `${p} ${m.tables.join(" ")}`);
  check(`${size}: every table's first words stand as far in on their tile`, off.length === 0, off.join(", "));
  const empty = pages.filter(([, m]) => !m.bar.words && m.bar.height > 4).map(([p, m]) => `${p} ${m.bar.height}`);
  check(`${size}: no page has an empty bar`, empty.length === 0, empty.join(", "));
  const wide = pages.filter(([, m]) => m.wide).map(([p]) => p);
  check(`${size}: nothing is wider than the window`, wide.length === 0, wide.join(", "));
  await context.close();
}

check("no page errors", errors.length === 0, errors.join("; "));
await browser.close();
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
