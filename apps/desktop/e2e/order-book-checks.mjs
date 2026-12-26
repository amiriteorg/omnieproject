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
import { launch, TAB } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page({ width = 1280, reduced = false, english = false, dpr = 1 } = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height: 900 },
    deviceScaleFactor: dpr,
    reducedMotion: reduced ? "reduce" : "no-preference",
  });
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(url);
  await pg.getByRole("heading", { name: /^(Projekter|Projects)$/ }).waitFor({ timeout: 30_000 });
  // A narrow window keeps the places in a drawer, opened from the bar at its foot.
  if (width < 700) await pg.locator('.tabbar button[aria-controls="places-drawer"]').click();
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
  // The audit of 2026-12-22: the piles had no names, so the picture said nothing of whose money stood where.
  const piles = await panel(pg)
    .locator(".order-pile-name")
    .evaluateAll((l) =>
      l.map((e) => {
        const r = e.getBoundingClientRect();
        return { text: e.textContent, left: r.left, right: r.right, y: Math.round(r.top) };
      }),
    );
  const named = [...piles].sort((a, b) => a.left - b.left);
  check(
    "each pile says whose it is, no name over another",
    // Two at the same DG share a pile, and its name says how many more: every project is in one.
    piles.reduce((n, x) => n + 1 + Number(/ \+(\d+)$/.exec(x.text)?.[1] ?? 0), 0) === 7 &&
      piles.some((x) => x.text === "Strandvejen 12") &&
      named.every((x, i) => i === 0 || x.left >= named[i - 1].right - 1 || Math.abs(x.y - named[i - 1].y) >= 16),
    JSON.stringify(named.map((x) => x.text)),
  );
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
  // Reached by the keyboard, as a keyboard user reaches it (from DG fra): Firefox doesn't call a slider focused by script
  // focus-visible when a key is pressed on it (Chrome does).
  await from.focus();
  await pg.keyboard.press(TAB);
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
  await panel(pg).locator(".order-plot").scrollIntoViewIfNeeded();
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

// ── The axis's labels inside the plot, clear of its focus ring ───────────────────────────────────────────────────────
// The review of 2026-12-21: a ring drawn 4px round the plot, while a handle has the keyboard, ran through "12 %" and
// "24 %", each centred on the plot's edge and so half outside it.
for (const width of [1440, 390]) {
  const pg = await page({ width });
  await panel(pg).getByRole("slider", { name: "DG fra" }).focus();
  await pg.keyboard.press("ArrowRight");
  const { labels, out } = await panel(pg)
    .locator(".order-plot")
    .evaluate((plot) => {
      const p = plot.getBoundingClientRect();
      // "12 %": the space before the sign is a no-break one.
      const labels = [...plot.querySelectorAll("span")]
        .filter((s) => /^\d+(,\d+)?\s?%$/.test(s.textContent.trim()) && !s.closest(".liquid-tip"))
        .map((s) => ({ text: s.textContent.trim(), r: s.getBoundingClientRect() }));
      const out = labels
        .filter(({ r }) => r.left < p.left - 0.5 || r.right > p.right + 0.5 || r.bottom > p.bottom + 0.5)
        .map(({ text, r }) => `${text} ${Math.round(r.left - p.left)}..${Math.round(r.right - p.left)} of ${Math.round(p.width)}`);
      return { labels: labels.length, out };
    });
  check(
    `${width}px: the axis's labels sit inside the plot, clear of the ring round it`,
    labels >= 2 && out.length === 0,
    `${labels} labels; ${out.join("; ")}`,
  );
  await pg.context().close();
}

// ── At rest, the DG the sentence names is marked on the pile ─────────────────────────────────────────────────────────
// The review of 2026-12-21: "Halvdelen af ordrebogen tjener 17,4 % eller mere" named a point the picture didn't show.
{
  const pg = await page();
  const said = await sentence(pg);
  const dg = /(\d+,\d)\s?%/.exec(said)?.[1] ?? "?";
  const mark = await panel(pg)
    .locator(".order-plot")
    .evaluate((plot) => {
      const m = plot.querySelector(".order-median");
      if (!m) return null;
      const p = plot.getBoundingClientRect();
      const r = m.getBoundingClientRect();
      // The axis's labels as "17 %" → x, to read where the mark stands between them.
      const ticks = [...plot.querySelectorAll("span")]
        .filter((s) => /^\d+\s?%$/.test(s.textContent.trim()))
        .map((s) => ({ v: Number.parseInt(s.textContent, 10), x: s.getBoundingClientRect() }));
      return {
        text: m.textContent.replace(/\s+/g, " ").trim(),
        x: r.left - p.left,
        inside: r.left >= p.left && r.right <= p.right && r.top >= p.top,
        hidden: m.closest("[aria-hidden='true']") !== null,
        ticks: ticks.map((t) => ({ v: t.v, x: t.x.left + t.x.width / 2 - p.left, left: t.x.left - p.left, right: t.x.right - p.left })),
      };
    });
  const v = Number(dg.replace(",", "."));
  const below = mark?.ticks.filter((t) => t.v <= v).at(-1);
  const above = mark?.ticks.find((t) => t.v > v);
  check(
    "at rest the pile marks the DG its sentence names, labelled with it, drawing only",
    Boolean(mark?.text.includes(dg) && mark.inside && mark.hidden),
    JSON.stringify(mark && { text: mark.text, x: Math.round(mark.x), inside: mark.inside, hidden: mark.hidden }),
  );
  check(
    "the mark stands between the axis's labels on either side of that DG",
    Boolean(mark && below && above && mark.x >= below.left && mark.x <= above.right),
    JSON.stringify({ dg, x: mark && Math.round(mark.x), below, above }),
  );
  // Taken, the slice has its own figures: the mark steps away.
  await panel(pg).getByRole("slider", { name: "DG til" }).focus();
  for (let i = 0; i < 6; i++) await pg.keyboard.press("ArrowLeft");
  check("with a slice taken the mark is gone", (await panel(pg).locator(".order-median").count()) === 0);
  await pg.context().close();
}

// ── Vis som tabel: the plot's table, in its place, and back ────────────────────────────────────────────────────────
// The design review of 2026-12-21: every other chart has a table to look at; Ordrebogen had one for a screen reader only.
{
  const pg = await page();
  const rest = await sentence(pg);
  // A slice taken first is put back with the table: the table is every project.
  await panel(pg).getByRole("slider", { name: "DG til" }).focus();
  for (let i = 0; i < 6; i++) await pg.keyboard.press("ArrowLeft");
  const sliced = await sentence(pg);
  await panel(pg).getByRole("button", { name: "Vis som tabel" }).click();
  const shown = panel(pg).locator(".order-table table");
  const head = (await shown.locator("thead th").allInnerTexts()).map(flat);
  const body = await shown.locator("tbody tr").evaluateAll((trs) => trs.map((tr) => [...tr.children].map((c) => c.textContent.trim())));
  check(
    "Vis som tabel shows the plot's table in its place: Projekt, DG, Solgt, Faktureret, a row for each project in the pile",
    (await panel(pg).locator(".order-plot").isHidden()) &&
      (await shown.isVisible()) &&
      head.join("|") === "Projekt|DG|Solgt|Faktureret" &&
      body.length === 7 &&
      body.every((r) => r.length === 4 && r[0] !== "" && /%$/.test(r[1]) && /kr\.$/.test(r[2])),
    `${head.join("|")} · ${body.length} rows`,
  );
  check("one table in the panel, not the shown one and the hidden one", (await panel(pg).locator("table").count()) === 1);
  check(
    "the slice taken is put back, and the sentence says the whole book again",
    sliced !== rest && (await sentence(pg)) === rest,
    `${sliced} → ${await sentence(pg)}`,
  );
  const v = await audit(pg);
  check("axe: the table shown", v.length === 0, v.join(" | "));
  await panel(pg).getByRole("button", { name: "Vis som diagram" }).click();
  await pg.waitForTimeout(400);
  check(
    "Vis som diagram brings the pile back, drawn, and the table goes back to a screen reader's",
    (await panel(pg).locator(".order-plot").isVisible()) &&
      (await panel(pg).locator(".order-table").count()) === 0 &&
      (await panel(pg).locator("table").count()) === 1 &&
      (await panel(pg)
        .locator("canvas")
        .evaluate((c) => c.width > 0 && c.height > 0 && c.getBoundingClientRect().width > 100)),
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

// ── On a phone, a dot still to invoice is told from an invoiced one ───────────────────────────────────────────────
// Where a dot is two device pixels, a line inside its edge covers all of it; the paler blue is what must tell them
// apart. The dots' colours are read off the canvas over the panel's own colour: 3:1 or more, light at 1× and dark at 3×.
for (const { dpr, dark } of [
  { dpr: 1, dark: false },
  { dpr: 3, dark: true },
]) {
  const pg = await page({ width: 390, reduced: true, dpr });
  if (dark)
    await pg.evaluate(() => {
      document.documentElement.dataset.theme = "dark";
    });
  await panel(pg).getByRole("slider", { name: "DG til" }).focus();
  await pg.keyboard.press("ArrowLeft");
  await pg.keyboard.press("Enter");
  await rows(pg).first().waitFor({ timeout: 5000 });
  await pg.waitForTimeout(300);
  const seen = await pg.evaluate(() => {
    const c = document.querySelector(".kf-order-book canvas");
    const f = c.dots;
    const scale = c.width / c.getBoundingClientRect().width;
    const img = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    const ground = (getComputedStyle(document.querySelector(".kf-order-book")).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
    const lin = (c) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    // As LOOK numbers them in dot-field.ts: 4 is still to invoice, 5 is invoiced.
    const sums = { 4: [0, 0, 0, 0], 5: [0, 0, 0, 0] };
    for (let i = 0; i < f.count; i++) {
      const look = f.looks[i];
      if (look !== 4 && look !== 5) continue;
      const p = f.at(i);
      const [x0, y0, n] = [Math.round(p.x * scale), Math.round(p.y * scale), Math.round(p.s * scale)];
      for (let y = y0; y < y0 + n; y++)
        for (let x = x0; x < x0 + n; x++) {
          const o = (y * c.width + x) * 4;
          const a = img[o + 3] / 255;
          for (let k = 0; k < 3; k++) sums[look][k] += img[o + k] * a + (ground[k] ?? 255) * (1 - a);
          sums[look][3]++;
        }
    }
    const lum = (s) => 0.2126 * lin(s[0] / s[3]) + 0.7152 * lin(s[1] / s[3]) + 0.0722 * lin(s[2] / s[3]);
    const [l1, l2] = [lum(sums[5]), lum(sums[4])];
    return {
      side: Math.round((f.at(0).s ?? 0) * scale),
      ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
      both: sums[5][3] > 0 && sums[4][3] > 0,
    };
  });
  check(
    `on a phone at ${dpr}×${dark ? ", dark" : ""}, a dot still to invoice is 3:1 or more from an invoiced one`,
    seen.both && seen.ratio >= 3,
    `${seen.ratio.toFixed(2)}:1, dots ${seen.side} device px`,
  );
  // Its swatch in the sentence stays on the line of the amount it stands for, not left at the end of the line above.
  const apart = await panel(pg)
    .locator("p[aria-live] span[aria-hidden]")
    .nth(1)
    .evaluate((key) => {
      const amount = [...key.parentElement.querySelectorAll("b")].find(
        (b) => key.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
      const [k, line] = [key.getBoundingClientRect(), amount?.getClientRects()[0]];
      return line ? Math.abs(k.top + k.height / 2 - (line.top + line.height / 2)) : 999;
    });
  check(`on a phone at ${dpr}×, the paler swatch stays with its amount`, apart < 8, `${apart.toFixed(1)}px apart`);
  await pg.context().close();
}

await browser.close();
for (const r of results) console.log(r);
if (errors.length) console.log(`FAIL  no page errors  (${errors.join(" | ")})`);
const failed = results.filter((r) => r.startsWith("FAIL")).length + (errors.length ? 1 : 0);
console.log(`\n${results.length - failed + (errors.length ? 1 : 0)} pass, ${failed} fail`);
process.exit(failed ? 1 : 0);
