// Accessibility details axe doesn't test: a tab's focus ring inside the scrolling tab strip, month labels under
// WCAG text spacing, and every banner announced. Invented data only.
import { launch, SHIFT_TAB, TAB } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const pg = await browser.newPage({ viewport: { width: 900, height: 700 } });
await pg.addInitScript(
  ([pf, s, a]) => {
    const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
    window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
  },
  [p, settings, ai],
);
await pg.goto(process.argv[2]);
await pg.getByRole("heading", { name: "Projekter" }).waitFor();
// The first tab, focused from the keyboard: its ring is drawn inside it, so the strip's scrolling doesn't cut it.
await pg.getByRole("button", { name: /^Alle projekter/ }).focus();
await pg.keyboard.press(SHIFT_TAB);
await pg.keyboard.press(TAB);
const ring = await pg.evaluate(() => {
  const el = document.activeElement;
  const s = getComputedStyle(el);
  return { text: el?.textContent?.trim().slice(0, 14), offset: s.outlineOffset, style: s.outlineStyle, width: s.outlineWidth };
});
check(
  "a tab's focus ring is drawn inside it",
  ring.text?.startsWith("Alle projekter") && ring.offset === "-3px" && ring.style === "solid" && ring.width === "2px",
  JSON.stringify(ring),
);
// WCAG 1.4.12 text spacing on a project's month chart: no month label is cut.
await pg.getByRole("button", { name: "Strandvejen 12" }).click();
await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
await pg.addStyleTag({
  content:
    "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }",
});
await pg.waitForTimeout(200);
// The month and year clip across only (for an ellipsis), so their letters are never cut down; measured against the
// old way (clipped all round in a fixed 34px), which cut some.
const cutOf = () =>
  pg.evaluate(
    () =>
      [...document.querySelectorAll(".column-label > span")].filter((el) => {
        if (!el.textContent.trim()) return false;
        const s = getComputedStyle(el);
        return s.overflowY !== "visible" && el.scrollHeight > el.clientHeight + 1;
      }).length,
  );
const aligned = () =>
  pg.evaluate(() => {
    const bars = document.querySelector(".bars")?.getBoundingClientRect();
    const grid = document.querySelector(".gridlines")?.getBoundingClientRect();
    return bars && grid ? Math.abs(bars.bottom - grid.bottom) : null;
  });
const cut = await cutOf();
const offset = await aligned();
const style = await pg.addStyleTag({ content: ".month-short, .month-year { overflow: hidden !important; }" });
const before = await cutOf();
await style.evaluate((el) => el.remove());
check(
  "with WCAG text spacing, no month label is cut (the old way cut some)",
  cut === 0 && before > 0,
  `${cut} cut now, ${before} the old way`,
);
check("and the bars still stand on the gridlines' zero", offset !== null && offset < 0.5, `${offset}px apart`);
// Every banner on the page says what it is to a screen reader.
const banners = await pg.evaluate(() => [...document.querySelectorAll(".banner")].filter((b) => !b.getAttribute("role")).length);
check("every banner has a live role", banners === 0, `${banners} without`);
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
