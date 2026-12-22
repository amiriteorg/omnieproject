// Økonomi's months think out loud (DESIGN.md, place 4 of docs/plans/thinking-out-loud.md): the sentence over Måned for
// måned says what the months that have come cost and invoiced, summed exactly and said short (the owner's decision 17 of
// 2026-12-21: in the unit of the larger, the exact amounts in the readout and the columns); drag across the months, or press Shift
// with the arrow keys, to take a span, and the sentence and the readout add it up while the months outside dim; Escape,
// a plain arrow or Læg tilbage puts them back. A month that can't be read is named; to date and as a table there is no
// span; nothing moves under reduced motion; a press is answered within 100 ms; axe-core's WCAG 2.2 A and AA rules in both
// themes. Invented data only (e2e/data.mjs); nothing is sent anywhere.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";
import { ai, portfolio, settings } from "./data.mjs";
import { headlineDa, largestOf, oreOf } from "./headline.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/\s+/g, " ").replaceAll(" ", " ").trim();

async function page({ data = portfolio, lang = "da", width = 1280, reduced = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: reduced ? "reduce" : "no-preference" });
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([p, s, a, language]) => {
      localStorage.setItem("omnie.lang", language);
      localStorage.setItem("omnie.updates.checked", "2026-12-15T11:00:00.000Z");
      const answers = { portfolio: () => p, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [data, settings, ai, lang],
  );
  await pg.goto(url);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: lang === "da" ? "Økonomi" : "Finances" }).waitFor();
  const panel = pg.locator(".finance").filter({ has: pg.locator(".months-says") });
  await panel.scrollIntoViewIfNeeded();
  // The pointer off the chart: a column under it would take the readout.
  await pg.mouse.move(5, 5);
  return { pg, panel };
}
const says = async (pg) => flat(await pg.locator(".months-says").innerText());
const readout = async (pg) => flat(await pg.locator(".readout").innerText());
const column = (pg, i) => pg.locator(".column").nth(i);
// Every bar's opacity once its fade has ended, by its column.
const dims = (pg) =>
  pg.evaluate(async () => {
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
    return [...document.querySelectorAll(".column")].map((c) => [...c.querySelectorAll(".bar")].map((b) => getComputedStyle(b).opacity));
  });
const outsideDim = (opacities, lo, hi) => opacities.every((bars, i) => bars.every((o) => (i < lo || i > hi ? o === "0.3" : o === "1")));
const undimmed = (opacities) => opacities.every((bars) => bars.every((o) => o === "1"));
// A month column's spoken figures, in øre, as its label says them ("–" for a blank: nothing to add).
const ore = (s) => {
  const m = s.replace("−", "-").match(/^(-?)([\d.]+),(\d\d) kr\.$/);
  return m ? BigInt(`${m[1]}${m[2].replaceAll(".", "")}${m[3]}`) : s === "–" ? 0n : null;
};
const kroner = (n) => {
  const neg = n < 0n;
  const s = (neg ? -n : n).toString().padStart(3, "0");
  return `${neg ? "−" : ""}${s.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${s.slice(-2)} kr.`;
};
const spoken = async (pg, i) => {
  const label = flat((await column(pg, i).getAttribute("aria-label")) ?? "");
  const m = label.match(/^[^:]+: omkostninger (.+?), faktureret (.+?)(;|$)/);
  return { cost: m ? ore(m[1]) : null, invoiced: m ? ore(m[2]) : null, label };
};
const audit = async (pg) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () => {
    const r = await window.axe.run(document.querySelector(".months-says").closest(".finance"), {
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

// ── The answer first ────────────────────────────────────────────────────────────────────────────────────────────────
{
  const { pg } = await page();
  const opening = "Til og med december 2026: 1,6 mio. i omkostninger og 1,2 mio. faktureret";
  check("the months lead with their answer: everything up to this month, short", (await says(pg)) === opening, await says(pg));
  // December, the last month that has come, says the same totals to a screen reader, exactly.
  const december = flat((await column(pg, 10).getAttribute("aria-label")) ?? "");
  check(
    "…the same totals December's column says to date, to the øre",
    december.endsWith("i alt til da omkostninger 1.580.450,50 kr., faktureret 1.200.000,00 kr."),
    december,
  );
  const toDate = /omkostninger ([^,]+,\d\d kr\.), faktureret ([^,]+,\d\d kr\.)\.?$/.exec(december);
  const [spent, billed] = [oreOf(toDate?.[1] ?? ""), oreOf(toDate?.[2] ?? "")];
  check(
    "…which the sentence says in the unit of the larger, rounded half away from zero",
    spent !== null &&
      billed !== null &&
      (await says(pg)) ===
        `Til og med december 2026: ${headlineDa(spent, largestOf(spent, billed))} i omkostninger og ${headlineDa(billed, largestOf(spent, billed))} faktureret`,
    `${spent} · ${billed}`,
  );
  const look = await pg.locator(".months-says").evaluate((el) => {
    const s = getComputedStyle(el);
    const h1 = getComputedStyle(document.querySelector("h1"));
    return { size: s.fontSize, weight: s.fontWeight, color: s.color, ink: h1.color, live: el.getAttribute("aria-live") };
  });
  check(
    "…at 16px, under the page's own answer at 20, semibold, in the titles' solid ink, said to a screen reader as it changes",
    look.size === "16px" && look.weight === "590" && look.color === look.ink && look.live === "polite",
    JSON.stringify(look),
  );

  // ── Take hold: Shift and the arrows ──
  await column(pg, 2).focus();
  await pg.keyboard.press("Shift+ArrowRight");
  await pg.keyboard.press("Shift+ArrowRight");
  const sentence = await says(pg);
  const parts = await Promise.all([2, 3, 4].map((i) => spoken(pg, i)));
  const cost = parts.reduce((s, p) => s + (p.cost ?? 0n), 0n);
  const invoiced = parts.reduce((s, p) => s + (p.invoiced ?? 0n), 0n);
  check(
    "Shift and the arrows take April to June: the sentence adds them up",
    sentence === "April–juni 2026: 836 t kr. i omkostninger og 468 t kr. faktureret",
    sentence,
  );
  check(
    "…the three months' own figures, as their columns say them, added up to the øre and said short",
    parts.every((p) => p.cost !== null && p.invoiced !== null) &&
      sentence ===
        `April–juni 2026: ${headlineDa(cost, largestOf(cost, invoiced))} i omkostninger og ${headlineDa(invoiced, largestOf(cost, invoiced))} faktureret`,
    `${kroner(cost)} · ${kroner(invoiced)}`,
  );
  check(
    "…and the readout says the span",
    (await readout(pg)) === "april–juni 2026 · 3 måneder Omkostninger 836.380,50 Faktureret 467.833,34",
    await readout(pg),
  );
  const taken = await dims(pg);
  const wash = await pg.evaluate(() => {
    const box = (el) => el?.getBoundingClientRect();
    const span = box(document.querySelector(".months-span"));
    const cols = [...document.querySelectorAll(".column")].map(box);
    return span ? { left: span.left - cols[2].left, right: span.right - cols[4].right } : null;
  });
  check(
    "…the same bars outside it dim, and the span is washed as one",
    outsideDim(taken, 2, 4) && wash !== null && Math.abs(wash.left) <= 1 && Math.abs(wash.right) <= 1,
    `${JSON.stringify(wash)} · ${JSON.stringify(taken.map((b) => b.join("/")))}`,
  );
  check(
    "…the keyboard is on June, the span's end, and the chart is still one tab stop",
    (await column(pg, 4).evaluate((el) => el === document.activeElement)) && (await pg.locator('.column[tabindex="0"]').count()) === 1,
  );
  await pg.keyboard.press("Shift+ArrowLeft");
  check("Shift and the other arrow take a month back", (await says(pg)).startsWith("April–maj 2026: "), await says(pg));
  // January and February 2027 haven't come: nothing in them, said as such rather than "0,00 kr.".
  await column(pg, 11).focus();
  await pg.keyboard.press("Shift+ArrowRight");
  check(
    "months with nothing in them say so; Shift on a month outside the span starts a new one from it",
    (await says(pg)) === "Januar–februar 2027: intet registreret",
    await says(pg),
  );

  // ── Same marks: Escape, a plain arrow, Læg tilbage ──
  await pg.keyboard.press("Escape");
  check(
    "Escape puts every month back: the opening answer, nothing dimmed, no wash",
    (await says(pg)) === opening && undimmed(await dims(pg)) && (await pg.locator(".months-span").count()) === 0,
    await says(pg),
  );
  await column(pg, 4).focus();
  await pg.keyboard.press("Shift+ArrowRight");
  await pg.keyboard.press("ArrowRight");
  check(
    "a plain arrow lets go of the span and moves on",
    (await says(pg)) === opening && (await readout(pg)).startsWith("august 2026"),
    await readout(pg),
  );

  // ── Take hold: a drag ──
  const from = await column(pg, 5).boundingBox();
  const to = await column(pg, 7).boundingBox();
  await pg.mouse.move(from.x + from.width / 2, from.y + 40);
  await pg.mouse.down();
  await pg.mouse.move(to.x + to.width / 2, to.y + 40, { steps: 6 });
  await pg.mouse.up();
  check(
    "a drag from July to September takes those months",
    (await says(pg)) === "Juli–september 2026: 458 t kr. i omkostninger og 364 t kr. faktureret",
    await says(pg),
  );
  check(
    "…and selects no text",
    (await pg.evaluate(() => getSelection()?.toString() ?? "")) === "",
    await pg.evaluate(() => getSelection()?.toString() ?? ""),
  );
  const putBack = pg.getByRole("button", { name: "Læg tilbage" });
  await putBack.click();
  check(
    "Læg tilbage puts them back, goes, and hands the keyboard to the chart",
    (await says(pg)) === opening &&
      (await putBack.count()) === 0 &&
      (await pg.evaluate(() => document.activeElement?.classList.contains("column") ?? false)),
    await says(pg),
  );

  // ── As a table, and to date: every month that has come, and no span ──
  await column(pg, 2).focus();
  await pg.keyboard.press("Shift+ArrowRight");
  await pg.getByRole("button", { name: "Vis som tabel" }).click();
  check("as a table, the span goes and the sentence says the months that have come", (await says(pg)) === opening, await says(pg));
  await pg.getByRole("button", { name: "Vis som diagram" }).click();
  await pg.getByRole("group", { name: "Visning" }).getByRole("button", { name: "I alt", exact: true }).click();
  await column(pg, 2).focus();
  await pg.keyboard.press("Shift+ArrowRight");
  check(
    "to date, Shift takes no span: a running total is already everything up to its month",
    (await says(pg)) === opening && (await pg.locator(".months-span").count()) === 0,
    await says(pg),
  );
  await pg.getByRole("group", { name: "Visning" }).getByRole("button", { name: "Måned", exact: true }).click();

  // ── Speed: a Shift press answered within 100 ms ──
  await column(pg, 2).focus();
  const times = [];
  for (const key of ["ArrowRight", "ArrowRight", "ArrowLeft", "ArrowRight", "ArrowRight", "ArrowRight"]) {
    times.push(
      await pg.evaluate((k) => {
        const el = document.querySelector(".months-says");
        const was = el.textContent;
        const t0 = performance.now();
        return new Promise((done) => {
          const seen = new MutationObserver(() => {
            if (el.textContent === was) return;
            seen.disconnect();
            done(Math.round(performance.now() - t0));
          });
          seen.observe(el, { childList: true, characterData: true, subtree: true });
          setTimeout(() => {
            seen.disconnect();
            done(Number.POSITIVE_INFINITY);
          }, 2000);
          document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey: true, bubbles: true }));
        });
      }, key),
    );
  }
  check("every Shift press is answered within 100 ms", Math.max(...times) < 100, `${times.join(", ")} ms`);

  // ── axe, with a span taken, both themes ──
  const light = await audit(pg);
  check("axe: the months with a span taken, light", light.length === 0, light.join(" | "));
  await pg.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await pg.waitForFunction(() => document.getAnimations().every((a) => !(a instanceof CSSTransition)));
  const dark = await audit(pg);
  check("axe: the months with a span taken, dark", dark.length === 0, dark.join(" | "));
  await pg.context().close();
}

// ── A month that can't be read: named, and the other series still summed ──
{
  const data = structuredClone(portfolio);
  data.projects[0].plan.finances.months[3].figures.cost = { state: "error" };
  const { pg } = await page({ data });
  check(
    "a month that can't be read is named, and the invoicing still adds up",
    (await says(pg)) === "Til og med december 2026: omkostningerne for juni 2026 kendes ikke og 1,2 mio. faktureret",
    await says(pg),
  );
  await pg.context().close();
}

// ── Reduced motion: the months outside are simply dim ──
{
  const { pg } = await page({ reduced: true });
  await column(pg, 2).focus();
  await pg.keyboard.press("Shift+ArrowRight");
  const now = await pg.evaluate(() =>
    [...document.querySelectorAll(".bar")].map((b) => ({ o: getComputedStyle(b).opacity, t: getComputedStyle(b).transitionProperty })),
  );
  check(
    "under reduced motion the months outside are dim at once, with no fade",
    now.length > 0 && now.every((b) => b.t === "none") && now.some((b) => b.o === "0.3"),
    JSON.stringify(now.slice(0, 3)),
  );
  await pg.context().close();
}

// ── English, on a phone ──
{
  const { pg } = await page({ lang: "en", width: 390 });
  check(
    "in English, on a phone",
    (await says(pg)) === "Through December 2026: 1.6m in costs and 1.2m invoiced" &&
      (await pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0,
    await says(pg),
  );
  await pg.context().close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
