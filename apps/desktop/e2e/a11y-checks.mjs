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
// The audit of 2026-12-21 (shell 4): no skip link, 21 sidebar stops before the page. It is the stop before the sidebar's
// first, shown when it has the focus, and takes the keyboard to the page's heading.
{
  await pg.locator("#places-drawer").getByRole("button").first().focus();
  await pg.keyboard.press(SHIFT_TAB);
  const skip = await pg.evaluate(() => {
    const el = document.activeElement;
    const r = el?.getBoundingClientRect();
    return { text: el?.textContent?.trim(), width: Math.round(r?.width ?? 0), outline: el ? getComputedStyle(el).outlineStyle : "" };
  });
  check(
    "a skip link, Gå til indhold, is the stop before the sidebar, in sight with its ring",
    skip.text === "Gå til indhold" && skip.width > 60 && skip.outline === "solid",
    JSON.stringify(skip),
  );
  await pg.keyboard.press("Enter");
  const at = await pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent?.trim()}`);
  check("Enter on it puts the keyboard on the page's heading", at === "H1:Projekter", at);
}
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

// The audit of 2026-12-21: the top bar's two buttons drew their focus in a colour defined nowhere, so no ring showed;
// and a button's ring was the accent at half strength, about 2.2:1 against the light page (WCAG 1.4.11 asks 3:1).
async function opened(width) {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  await page.addInitScript(
    ([pf, s, a]) => {
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [p, settings, ai],
  );
  await page.goto(process.argv[2]);
  await page.getByRole("heading", { name: "Projekter" }).waitFor();
  return page;
}
/** The keyboard's focus mark on the element with the focus: its colour (an outline, or a ring drawn as a box shadow), how
 * wide, and its contrast with the page's ground behind it. */
const focusMark = (page) =>
  page.evaluate(async () => {
    // A glass button's shadows ease in (.pill): read the ring once they have.
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null)));
    const el = document.activeElement;
    const s = getComputedStyle(el);
    // Any CSS colour (rgb, oklab, a colour mix) as the sRGB a canvas paints it, with its alpha.
    const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    const rgba = (c) => {
      pen.clearRect(0, 0, 1, 1);
      pen.fillStyle = "#000";
      pen.fillStyle = c;
      pen.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    // A ring is a shadow with no blur that spreads outward; the first one that can be seen.
    const ring = s.boxShadow
      .split(/,(?![^(]*\))/)
      .map((part) => /^\s*(.+?)\s+0px\s+0px\s+0px\s+([\d.]+)px\s*$/.exec(part))
      .find((m) => m && Number(m[2]) > 0 && rgba(m[1])[3] > 0);
    const outline = s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0;
    const colour = outline ? s.outlineColor : ring?.[1];
    if (!colour) return { name: el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 20), contrast: 0 };
    const ground = rgba(getComputedStyle(document.body).backgroundColor);
    const [r, g, b, alpha] = rgba(colour);
    const over = [r, g, b].map((v, i) => v * alpha + ground[i] * (1 - alpha));
    const lum = (rgb) =>
      rgb
        .map((v) => v / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const [hi, lo] = [lum(over), lum(ground.slice(0, 3))].sort((x, y) => y - x);
    return {
      name: el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 20),
      width: outline ? s.outlineWidth : `${ring?.[2]}px`,
      contrast: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100,
    };
  });
{
  const narrow = await opened(600);
  const marks = [];
  for (const name of ["Åbn menuen", "Søg eller gå til…"]) {
    await narrow.getByRole("button", { name }).first().focus();
    await narrow.keyboard.press(SHIFT_TAB);
    await narrow.keyboard.press(TAB);
    marks.push(await focusMark(narrow));
  }
  check(
    "the top bar's two buttons show the keyboard's focus, 2px, at 3:1 or more",
    marks.every((m) => m.width === "2px" && m.contrast >= 3),
    JSON.stringify(marks),
  );
  await narrow.close();
  const wide = await opened(1280);
  const button = wide.locator("main button[data-slot=button]").first();
  await button.focus();
  await wide.keyboard.press(SHIFT_TAB);
  await wide.keyboard.press(TAB);
  const mark = await focusMark(wide);
  check("a button's focus ring stands out from the light page at 3:1 or more", mark.contrast >= 3, JSON.stringify(mark));
  await wide.close();
}
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
