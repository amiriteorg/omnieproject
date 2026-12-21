// A phone's narrowest width (320px, WCAG 1.4.10's reflow) in the demo build (`vite --mode demo`), on the fixed clock
// (Tuesday 15 December): what the audit of 2026-12-21 found cut or out of reach there stays in reach. Projekter's
// Afslut måned beside the phase filter, Timer's arrows back and forth through the periods, and a project's page, which
// doesn't scroll sideways. Invented data only. Not part of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/narrow-checks.mjs http://127.0.0.1:4810/
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page(width = 320, height = 640) {
  const pg = await browser.newPage({ viewport: { width, height } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(url);
  await pg.getByRole("heading", { name: /^(Projekter|Projects)$/ }).waitFor({ timeout: 30_000 });
  return pg;
}
/** How much of a control can be seen, in per cent of its width: cut by the window, and by every box around it that
 * clips (a box that scrolls sideways counts as cutting too, so a control parked in one shows less than 100). */
const shown = (control) =>
  control.evaluate((el) => {
    const r = el.getBoundingClientRect();
    let left = 0;
    let right = innerWidth;
    for (let box = el.parentElement; box; box = box.parentElement) {
      if (getComputedStyle(box).overflowX === "visible") continue;
      const edge = box.getBoundingClientRect();
      left = Math.max(left, edge.left);
      right = Math.min(right, edge.right);
    }
    const seen = Math.max(0, Math.min(r.right, right) - Math.max(r.left, left));
    return { at: `${Math.round(r.left)}..${Math.round(r.right)}`, shown: Math.round((seen / r.width) * 100) };
  });
const toPlace = async (pg, name) => {
  await pg.getByRole("button", { name: "Åbn menuen" }).first().click();
  await pg.getByRole("navigation").getByRole("button", { name }).first().click();
};

// Projekter: once the phases are read, the phase filter and Afslut måned share a line under the tabs. At 320px they
// didn't fit, the line didn't wrap, and Afslut måned ran past the panel's edge, 77 % of it in sight.
{
  const pg = await page();
  const close = pg.locator(".close-month");
  await close.waitFor({ timeout: 20_000 });
  await pg.locator(".toolbar-under").getByText("Fase", { exact: true }).waitFor({ timeout: 20_000 });
  const it = await shown(close);
  check("Projekter at 320px: Afslut måned is whole, beside the phase filter or under it", it.shown === 100, JSON.stringify(it));
  await pg.close();
}

// Timer: its period and Eksportér, on one line set right, took 330px; Forrige måned ran out past the window's left edge.
{
  const pg = await page();
  await toPlace(pg, /^Timer/);
  const back = pg.getByRole("button", { name: /^Forrige (måned|periode)$/ });
  const ahead = pg.getByRole("button", { name: /^Næste (måned|periode)$/ });
  await back.waitFor({ timeout: 15_000 });
  const marks = [await shown(back), await shown(ahead)];
  check(
    "Timer at 320px: the arrows to the period before and after are whole",
    marks.every((m) => m.shown === 100),
    JSON.stringify(marks),
  );
  await pg.close();
}

// A project's page: its source cards were laid out at least 320px wide, and its offer's price table ran past the panel;
// the page scrolled sideways by 11px.
{
  const pg = await page();
  await pg
    .getByRole("button", { name: /Strandvejen 12/ })
    .first()
    .click();
  await pg.getByRole("heading", { name: /Strandvejen 12/, level: 1 }).waitFor();
  await pg.locator("#sources-title").waitFor({ timeout: 15_000 });
  await pg.locator(".offer-lines table").waitFor({ timeout: 15_000 });
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check("a project's page at 320px doesn't scroll sideways", wide <= 0, `${wide}px`);
  const table = await pg.locator(".offer-lines .scroll-x").count();
  check("…its offer's price table scrolls in its place instead", table === 1, `${table} scroller`);
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
