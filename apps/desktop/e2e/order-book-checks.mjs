// Nøgletal › Ordrebogen in the demo build (`vite --mode demo`), on the fixed clock: the pile and its sentence; a slice
// taken by the keyboard, by the handles and by dragging, its figures summed exactly (the table a screen reader reads adds
// up to them); the slice laid out by project, each row one press from its project; Læg tilbage and Escape; reduced
// motion (nothing travels); the frame's cost while the dots move; English; and axe-core's WCAG 2.2 A and AA rules in
// every state, light and dark. Invented data only. Not part of run.mjs (the demo's records):
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/order-book-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page({ width = 1280, reduced = false, english = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: reduced ? "reduce" : "no-preference" });
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(url);
  await pg.getByRole("heading", { name: /^(Projekter|Projects)$/ }).waitFor({ timeout: 30_000 });
  // A narrow window keeps the places in a drawer, opened from the top bar.
  if (width < 700) await pg.locator(".topbar button").first().click();
  if (english) await pg.getByRole("button", { name: "EN", exact: true }).first().click();
  await pg
    .locator(".places")
    .getByRole("button", { name: /^(Nøgletal|Key figures)$/ })
    .click();
  await pg.locator(".kf-order-book").waitFor({ timeout: 15_000 });
  return pg;
}
const flat = (s) => s.replace(/\s+/g, " ").replace(/−/g, "-").trim();
const panel = (pg) => pg.locator(".kf-order-book");
const sentence = async (pg) => flat(await panel(pg).locator("p[aria-live]").innerText());
const figure = async (pg, label) =>
  flat(
    await panel(pg)
      .locator("dl > div")
      .filter({ has: pg.locator("dt", { hasText: new RegExp(`^${label}$`) }) })
      .innerText(),
  );
/** Øre from "14.155.800,00 kr.". */
const ore = (text) => {
  const m = /(-?[\d.]+),(\d\d)/.exec(text);
  return m ? BigInt(m[1].replace(/\./g, "")) * 100n + BigInt(m[2]) : null;
};
const rows = (pg) => panel(pg).locator(".order-plot button");
const audit = async (pg) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () => {
    const r = await window.axe.run(document.querySelector(".kf-order-book"), {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return r.violations.map(
      (v) =>
        `${v.id}: ${v.nodes
          .map((n) => n.target.join(" "))
          .slice(0, 3)
          .join("; ")}`,
    );
  });
};

// ── The pile ────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  const said = await sentence(pg);
  check("the pile says where half the order book's money earns", /^Halvdelen af ordrebogen tjener \d+,\d % eller mere$/.test(said), said);
  check("its unit is said beside the title", /10\.000 kr\. solgt/.test(flat(await panel(pg).locator("header").innerText())));
  const sold = await figure(pg, "Solgt");
  const table = await panel(pg)
    .locator("table tbody tr")
    .evaluateAll((trs) => trs.map((tr) => tr.children[2]?.textContent ?? ""));
  const total = table.reduce((a, t) => a + (ore(t) ?? 0n), 0n);
  check("the table a screen reader reads has every project in the pile", table.length === 7, `${table.length}`);
  check("Solgt is the table's projects added up exactly", ore(sold) === total, `${sold} vs ${total}`);
  check("with nothing chosen, Andel is the whole order book", /Hele ordrebogen/.test(await figure(pg, "Andel")));
  check(
    "the project the pile leaves out is said under it, and why",
    (await panel(pg).getByText("Ikke med: 1 uden Budgetark.").count()) === 1,
  );
  check(
    "the canvas is drawing only, out of the accessibility tree",
    (await panel(pg)
      .locator("canvas")
      .evaluate((c) => c.closest("[aria-hidden='true']") !== null)) === true,
  );
  check(
    "the pile's dots are drawn (the canvas has its size)",
    (await panel(pg)
      .locator("canvas")
      .evaluate((c) => c.width > 0 && c.height > 0)) === true,
  );
  const v = await audit(pg);
  check("axe: the pile, light", v.length === 0, v.join(" | "));

  // ── A slice by the keyboard: DG fra and DG til, native sliders ─────────────────────────────────────────────────
  const from = panel(pg).getByRole("slider", { name: "DG fra" });
  const to = panel(pg).getByRole("slider", { name: "DG til" });
  await to.focus();
  for (let i = 0; i < 10; i++) await pg.keyboard.press("ArrowLeft");
  check(
    "a slider used from the keyboard shows the ring around the pile",
    (await panel(pg)
      .locator(".order-plot")
      .evaluate((e) => getComputedStyle(e).boxShadow)) !== "none",
  );
  const one = await sentence(pg);
  check("DG til takes a slice and says how much is in it", /^[\d,]+ mio\. kr\. har en DG på [\d,]+–[\d,]+ %$/.test(one), one);
  check("the slider says its value as a percentage", /%$/.test((await to.getAttribute("aria-valuetext")) ?? ""));
  await from.focus();
  for (let i = 0; i < 3; i++) await pg.keyboard.press("ArrowRight");
  const narrower = await sentence(pg);
  check("DG fra narrows it from the other side", narrower !== one, `${one} → ${narrower}`);
  const chosen = await sentence(pg);
  const share = await figure(pg, "Andel");
  check("Andel says how big a share the slice is", /1 kr\. af \d+|\d+ %/.test(share), share);
  const lowest = await figure(pg, "Laveste DG");
  check("Laveste DG names the lowest project in the slice", /\d+,\d %\s?\S/.test(lowest), lowest);
  await pg.keyboard.press("Enter");
  await rows(pg).first().waitFor({ timeout: 5000 });
  const rowCount = await rows(pg).count();
  const projects = Number(/(\d+) projekt/.exec(await figure(pg, "Solgt"))?.[1] ?? 1);
  check("Enter lays the slice out by project, a row each", rowCount === projects, `${rowCount} rows, ${projects} projects`);
  const byProject = await sentence(pg);
  check(
    "by project, the sentence says what is invoiced and what is still to invoice",
    /er faktureret\.|Det hele er faktureret/.test(byProject),
    `${chosen} → ${byProject}`,
  );
  check("Læg tilbage is offered", await panel(pg).getByRole("button", { name: "Læg tilbage" }).isVisible());
  const v2 = await audit(pg);
  check("axe: by project, light", v2.length === 0, v2.join(" | "));
  const name = flat(
    await rows(pg)
      .first()
      .evaluate((b) => b.textContent ?? ""),
  );
  check(
    "a row's name starts with what it shows, then says invoiced and sold, and that it opens",
    /^.+ \d+,\d %, .+ faktureret af .+ kr\. Åbner projektet$/.test(name),
    name,
  );
  await from.focus();
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(100);
  check("Escape puts the slice back in the pile", (await rows(pg).count()) === 0);
  check("… and keeps it chosen", /har en DG på/.test(await sentence(pg)));
  await pg.keyboard.press("Escape");
  check("Escape again lets go of it", /^Halvdelen/.test(await sentence(pg)));

  // ── A slice by hand, and its project opened ────────────────────────────────────────────────────────────────────
  const box = await panel(pg).locator(".order-plot").boundingBox();
  await pg.mouse.move(box.x + 4, box.y + box.height * 0.6);
  await pg.mouse.down();
  await pg.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.6, { steps: 10 });
  check("while dragging it says to let go", /Slip for at se projekterne/.test(flat(await panel(pg).locator(".order-plot").innerText())));
  await pg.mouse.up();
  await rows(pg).first().waitFor({ timeout: 5000 });
  check("letting go lays the slice out by project", (await rows(pg).count()) > 0);
  // The audit of 2026-12-21 (charts 3): after a drag the keyboard was on the page, where Escape put nothing back.
  check(
    "after the drag the keyboard is on DG fra",
    await panel(pg)
      .getByRole("slider", { name: "DG fra" })
      .evaluate((e) => e === document.activeElement),
  );
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(100);
  check("… so Escape puts the slice back in the pile", (await rows(pg).count()) === 0);
  await pg.keyboard.press("Enter");
  await rows(pg).first().waitFor({ timeout: 5000 });
  const first = flat(await rows(pg).first().locator("span").first().innerText());
  await rows(pg).first().click();
  const opened = await pg
    .getByRole("heading", { level: 1, name: new RegExp(first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/…$/, "")) })
    .waitFor({ timeout: 10_000 })
    .then(
      () => true,
      () => false,
    );
  check("a row opens its project", opened, first);

  await pg.goBack().catch(() => {});
  await pg.locator(".places").getByRole("button", { name: "Nøgletal", exact: true }).click();
  await panel(pg).waitFor();
  const again = panel(pg).getByRole("slider", { name: "DG fra" });
  await again.focus();
  for (let i = 0; i < 8; i++) await pg.keyboard.press("ArrowRight");
  check("back on Nøgletal, DG fra takes a slice", /har en DG på/.test(await sentence(pg)), await sentence(pg));

  // ── Dark ────────────────────────────────────────────────────────────────────────────────────────────────────────
  await pg.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await pg.waitForTimeout(200);
  const v3 = await audit(pg);
  check("axe: a slice, dark", v3.length === 0, v3.join(" | "));
  await again.focus();
  await pg.keyboard.press("Enter");
  await rows(pg).first().waitFor({ timeout: 5000 });
  const v4 = await audit(pg);
  check("axe: by project, dark", v4.length === 0, v4.join(" | "));

  // ── What a frame costs while the dots move ─────────────────────────────────────────────────────────────────────
  await again.focus();
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(900);
  const cost = await pg.evaluate(async () => {
    const f = document.querySelector(".kf-order-book canvas").dots;
    const times = [];
    const draw = f.draw.bind(f);
    f.draw = (now) => {
      const t0 = performance.now();
      draw(now);
      times.push(performance.now() - t0);
    };
    document.querySelector(".kf-order-book input[type=range]").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await new Promise((r) => setTimeout(r, 1400));
    f.draw = draw;
    times.sort((a, b) => a - b);
    return { frames: times.length, p95: times[Math.floor(times.length * 0.95)] ?? 0, max: times.at(-1) ?? 0 };
  });
  check("the dots move over many frames, not in one jump", cost.frames >= 20, `${cost.frames} frames`);
  check(
    "a frame of moving dots draws in under 8 ms (95th percentile)",
    cost.p95 < 8,
    `p95 ${cost.p95.toFixed(2)} ms, max ${cost.max.toFixed(2)} ms`,
  );
  await pg.context().close();
}

// ── Reduced motion: nothing travels ───────────────────────────────────────────────────────────────────────────────
{
  const pg = await page({ reduced: true });
  await panel(pg).getByRole("slider", { name: "DG til" }).focus();
  for (let i = 0; i < 10; i++) await pg.keyboard.press("ArrowLeft");
  await pg.keyboard.press("Enter");
  await rows(pg).first().waitFor({ timeout: 5000 });
  const moving = await pg.evaluate(() => document.querySelector(".kf-order-book canvas").dots.moving);
  check("under reduced motion the dots are simply in their rows", moving === false, String(moving));
  await pg.context().close();
}

// ── English, on a phone ───────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page({ width: 390, english: true });
  const said = await sentence(pg);
  check("English: the pile's sentence", /^Half the order book earns \d+\.\d% or more$/.test(said), said);
  const fits = await panel(pg).evaluate((p) => p.scrollWidth <= p.clientWidth + 1);
  // The page too: what a screen reader reads, hidden, mustn't widen it (a table is as wide as its cells, sr-only or not).
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth);
  check("on a phone neither the panel nor the page is wider than the screen", fits && wide <= 390, `${wide}px`);
  await pg.context().close();
}

await browser.close();
for (const r of results) console.log(r);
if (errors.length) console.log(`FAIL  no page errors  (${errors.join(" | ")})`);
const failed = results.filter((r) => r.startsWith("FAIL")).length + (errors.length ? 1 : 0);
console.log(`\n${results.length - failed + (errors.length ? 1 : 0)} pass, ${failed} fail`);
process.exit(failed ? 1 : 0);
