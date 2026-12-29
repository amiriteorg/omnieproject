// Stade (module 6) in the demo build (`vite --mode demo`): the demo's invented stades, kept in the page's memory with the
// portal's rules (lib/demo/records.ts). The list's figures, each project's newest month and where the money is, month by
// month, its chart moved with the keyboard; a project's stade opened, its chart and months, a month added with last
// month's figures, Enter moving down a part's column, a completion that fell said with its way to the figure, taken back
// with Undo, and saved with ⌘S; a stade started for a project without one, its month due added from what is said, its
// parts worth less than the project said and put right in a press; under-invoicing said with the way to the payment plan;
// the stade exported as CSV and as a workbook; the project's page with its stade and the way to it; English in a narrow
// window; and axe-core's WCAG 2.2 A and AA rules on the list and the editor, light and dark. Invented data only. Not part
// of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/stade-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch, NOW } from "./browser.mjs";
import { headlineDa, largestOf, oreOf } from "./headline.mjs";
import { fromMenu } from "./menu.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();

/** The words split across two lines in the cells `selector` finds: none where every column is wide enough for its
 * longest word. Words a screen reader alone hears (sr-only, 1px wide) aren't on the screen and aren't counted. */
async function brokenWords(pg, selector) {
  return pg.locator(selector).evaluateAll((cells) =>
    cells.flatMap((cell) => {
      const out = [];
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.parentElement?.closest(".sr-only")) continue;
        for (const m of n.data.matchAll(/\S+/g)) {
          const r = document.createRange();
          r.setStart(n, m.index);
          r.setEnd(n, m.index + m[0].length);
          if (new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1) out.push(m[0]);
        }
      }
      return out;
    }),
  );
}

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const MOD = process.platform === "darwin" ? "Meta" : "Control";

// The focused field's figure, and whether all of it is selected, so typing replaces it (the QC of 2026-12-20: focus put in a
// field after Tilføj or Enter kept the cursor at the end, and "98" typed over 95 became "9598").
const selection = (pg) =>
  pg.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLInputElement ? { value: el.value, all: el.selectionStart === 0 && el.selectionEnd === el.value.length } : null;
  });
async function page(width = 1280) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  // From no payment plan, as a firm starts (the demo otherwise has one per project under way).
  await pg.addInitScript(() => localStorage.setItem("omnie.demo.plans", "none"));
  pg.on("pageerror", (e) => errors.push(String(e)));
  pg.on("dialog", (d) => void d.accept());
  await pg.goto(url);
  await pg.getByRole("heading", { name: /^(Projekter|Projects)$/ }).waitFor({ timeout: 30_000 });
  return pg;
}
const toStade = async (pg, name = "Stade") => {
  await pg.getByRole("navigation").getByRole("button", { name }).click();
  await pg.locator(".stade-records, .stade-editor").first().waitFor({ timeout: 15_000 });
};
const flaws = (pg) => pg.locator("[data-flaw]").evaluateAll((els) => els.map((e) => e.getAttribute("data-flaw")));
const message = (pg) =>
  pg
    .locator(".stade-message")
    .innerText()
    .catch(() => "");
/** Text with the no-break spaces Intl puts before "%" made plain. */
const spaced = (text) => text.replace(/[\u00a0\u202f]/g, " ");
/** A number as the page writes it in Danish ("1.234.567,5") read back. */
const kroner = (text) =>
  Number(
    text
      .replace(/[^\d,−-]/g, "")
      .replace(",", ".")
      .replace("−", "-"),
  );
const audit = async (pg) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () => {
    const r = await window.axe.run(document, {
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
const monthName = (d) => new Intl.DateTimeFormat("da-DK", { month: "long", year: "numeric" }).format(d);
// The page's clock is the checks' fixed one (browser.mjs).
const now = NOW;
const lastMonth = monthName(new Date(now.getFullYear(), now.getMonth() - 1, 1));
// The month a stade is due for: this one from the 20th, else the one just ended (lib/stade-record.ts).
const due = now.getDate() >= 20 ? monthName(new Date(now.getFullYear(), now.getMonth(), 1)) : lastMonth;
const after = monthName(new Date(now.getFullYear(), now.getMonth(), 1));

// ── The list ──────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await toStade(pg);
  const rows = await pg.locator(".stade-table tbody tr").evaluateAll((trs) => trs.map((tr) => tr.innerText.replace(/\s+/g, " ")));
  check(
    "each project's newest month, its completion in Danish, work done, invoiced and the difference in words",
    rows.length === 4 &&
      rows[0].startsWith("036 Strandvejen 12") &&
      /95,0 %/.test(rows[0]) &&
      /Ikke faktureret [\d.]+/.test(rows[0]) &&
      /Forud [\d.]+/.test(rows[1]),
    rows.join(" | "),
  );
  // The audit of 2026-12-20: 041's Budgetark ends in October, its stade in November, and the list said its invoicing
  // wasn't known and left it out of the figures. What was invoiced by October's end is taken, and said to be from then:
  // the month under the figure, and that it is the Budgetark's in the figure's tooltip and to a screen reader.
  const asOf = await pg
    .locator(".stade-table tbody tr")
    .nth(2)
    .locator("td [title]")
    .evaluateAll((els) => els.map((e) => `${e.title}: ${e.querySelector("[aria-hidden=true]")?.textContent}`));
  check(
    "a stade past the Budgetark's last month takes what was invoiced by then, and says when that was",
    rows[2].startsWith("041") &&
      rows[2].includes("1.486.000") &&
      rows[2].includes("Budgetarket pr. oktober 2026") &&
      asOf.join("|") === "Budgetarket pr. oktober 2026: okt. 2026" &&
      !rows[2].includes("kendes ikke"),
    `${rows[2]} | ${asOf.join("|")}`,
  );
  // The table's foot adds up the rows above it, work done and invoiced; the money chart's newest month, the same day's,
  // gives the projects' under-invoicing summed, over the same four projects.
  const column = async (n) =>
    (await pg.locator(`.stade-table tbody tr td:nth-of-type(${n})`).allInnerTexts()).reduce((a, x) => a + kroner(x.split("\n")[0]), 0);
  const foot = (await pg.locator(".stade-table tfoot tr.stade-total").locator("th, td").allInnerTexts()).map((x) => x.trim());
  check(
    "the table's foot: work done and invoiced, each the projects' own summed",
    foot[0] === "I alt" &&
      kroner(foot[1]) > 0 &&
      kroner(foot[1]) === (await column(2)) &&
      kroner(foot[2]) > 0 &&
      kroner(foot[2]) === (await column(3)),
    `${foot.join(" | ")} · rows ${await column(2)} ${await column(3)}`,
  );
  const unders = rows.flatMap((r) => [...r.matchAll(/Ikke faktureret ([\d.]+)/g)].map((m) => kroner(m[1])));
  const now = (await pg.locator(".stade-money-chart .readout").innerText()).replace(/\s+/g, " ");
  const under = kroner(/Ikke faktureret ([\d.]+)/.exec(now)?.[1] ?? "");
  check(
    "what is not invoiced is the projects' own summed, over the four whose invoicing is known",
    unders.length === 2 && Math.abs(under - unders.reduce((a, b) => a + b, 0)) < 1 && now.includes("4 projekter"),
    `${now} | ${unders.join(" + ")}`,
  );
  // Where the money is: one stop, moved with the keyboard; its words are its value's.
  const chart = pg.locator(".stade-money-chart [role=slider]");
  await chart.focus();
  const newest = await chart.getAttribute("aria-valuetext");
  await pg.keyboard.press("Home");
  const first = await chart.getAttribute("aria-valuetext");
  await pg.keyboard.press("ArrowRight");
  const second = await chart.getAttribute("aria-valuetext");
  const readout = await pg.locator(".stade-money-chart .readout").innerText();
  check(
    "where the money is: the newest month first, Home and the arrows move it, and the readout follows",
    newest.includes(lastMonth) && first !== newest && second !== first && readout.startsWith(second.split(": ")[0].split(". ").at(-1)),
    `${newest.slice(0, 90)} | ${second.slice(0, 60)} | ${readout.slice(0, 40)}`,
  );
  // Focused from the keyboard, the chart wears the accent's ring, not the hover tint (a 6 % wash nobody sees).
  const ring = await chart.evaluate((e) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--accent)";
    document.body.append(probe);
    const accent = getComputedStyle(probe).color;
    probe.remove();
    const style = getComputedStyle(e);
    return { outline: style.outlineColor, width: style.outlineWidth, style: style.outlineStyle, accent };
  });
  check(
    "focused from the keyboard, its ring is the accent colour",
    ring.outline === ring.accent && ring.width === "2px" && ring.style === "solid",
    JSON.stringify(ring),
  );
  // The audit of 2026-12-20 (C10): as a table, every month at once, the newest last, with what each column is.
  const months = Number((await chart.getAttribute("aria-valuemax")) ?? -1) + 1;
  const panel = pg.locator(".stade-money");
  await panel
    .getByRole("button", { name: "Vis som tabel" })
    .click({ timeout: 5_000 })
    .catch(() => {});
  const table = panel.getByRole("table", { name: "Hvor er pengene" });
  const heads = (await table.locator("thead th").allInnerTexts()).map((h) => h.trim());
  const body = await table.locator("tbody tr").allInnerTexts();
  check(
    "where the money is, as a table: a row a month, the newest last, under- and over-invoiced each a column",
    body.length === months &&
      body.at(-1)?.startsWith(lastMonth) &&
      heads.join("|") === "Måned|Udført|Faktureret|Underfaktureret|Overfaktureret|Projekter",
    `${heads.join("|")} | ${body.length}/${months} | ${body.at(-1)?.slice(0, 40)}`,
  );
  // One format in a column: whole kroner, said under the table, as Måned for måned says it.
  check(
    "its amounts are whole kroner, and it says so",
    body.length > 0 && !body.some((r) => /\d,\d\d/.test(r)) && (await panel.getByText("Afrundet til hele kr.").count()) === 1,
    body.find((r) => /\d,\d\d/.test(r)) ?? "",
  );
  await panel
    .getByRole("button", { name: "Vis som diagram" })
    .click({ timeout: 5_000 })
    .catch(() => {});
  check("and back to the chart", (await panel.getByRole("slider").count()) === 1);
  const waiting = await pg.locator(".stade-waiting li").allInnerTexts();
  check("projects without a stade, each with a way to start one", waiting.length === 3 && waiting[0].includes("039"), waiting.join(" | "));
  // The audit of 2026-12-20 (M10): at 390 the list split "95, / 0 / %", "nov. 202 / 6" and "Østerbroga / de 88". On a
  // phone every word is whole.
  await pg.setViewportSize({ width: 390, height: 844 });
  await pg.waitForTimeout(300);
  const split = await brokenWords(pg, ".stade-table th, .stade-table td");
  check("on a phone, no word in the list is split across lines", split.length === 0, split.join(" | "));
  await pg.close();
}

// ── The answer first, and one project taken from the portfolio's (place 5 of docs/plans/thinking-out-loud.md) ──────────
{
  const says = async (pg) => spaced(await pg.locator(".stade-says-text").innerText());
  // The money chart's readout, exact in whole kroner: its newest month is the day the sentence speaks of.
  const readout = async (pg) => spaced((await pg.locator(".stade-money-chart .readout").innerText()).replace(/\s+/g, " "));
  const foot = async (pg) => spaced((await pg.locator(".stade-table tfoot tr.stade-total").innerText()).replace(/\s+/g, " ")).trim();
  const show = (pg) => pg.locator("select.stade-show");
  // The bars that glide (index.css .money-bar): the running transitions of their shape.
  const gliding = (pg) =>
    pg.evaluate(
      () =>
        document
          .getAnimations()
          .filter((a) => a instanceof CSSTransition && a.transitionProperty === "d" && a.effect?.target?.classList.contains("money-bar"))
          .length,
    );
  const settled = (pg) => pg.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const ticks = (pg) => pg.locator(".stade-money-chart svg text").allTextContents();
  // The bars are never drawn under another month's name, not on the way in either: every shape they have had, from the first.
  {
    const first = await page();
    await first.addInitScript(() => {
      window.slid = 0;
      const look = () => {
        window.slid = Math.max(
          window.slid,
          document.getAnimations().filter((a) => a instanceof CSSTransition && a.effect?.target?.classList.contains("money-bar")).length,
        );
        requestAnimationFrame(look);
      };
      look();
    });
    await first.reload();
    await toStade(first);
    await first.locator(".money-bar").first().waitFor();
    await first.setViewportSize({ width: 1100, height: 900 });
    await first.waitForTimeout(500);
    const slid = await first.evaluate(() => window.slid);
    check("Hvor er pengene's bars never slide sideways as the page comes or changes its width", slid === 0, `${slid} moving`);
    await first.close();
  }
  const pg = await page();
  await toStade(pg);
  // Short, in the unit of the larger (the owner's decision 17 of 2026-12-21); the figures under it are exact.
  const all = "386 t kr. ikke faktureret · 81 t kr. forud";
  check(
    "Stade leads with its answer: what is still to invoice and what is invoiced ahead, said short",
    (await says(pg)) === all,
    await says(pg),
  );
  const figures = await readout(pg);
  check(
    "…the money chart gives the same sums to the krone",
    figures === `${lastMonth} Ikke faktureret 385.940 Faktureret forud 81.332 4 projekter`,
    figures,
  );
  const ore = (re) => (re.test(figures) ? oreOf(`${re.exec(figures)[1]},00 kr.`) : null);
  const under = ore(/Ikke faktureret ([\d.]+)/);
  const over = ore(/Faktureret forud ([\d.]+)/);
  check(
    "…which the sentence says in the unit of the larger, rounded half away from zero",
    under !== null &&
      over !== null &&
      (await says(pg)) ===
        `${headlineDa(under, largestOf(under, over))} ikke faktureret · ${headlineDa(over, largestOf(under, over))} forud`,
    `${under} · ${over}`,
  );
  const rows = await pg.locator(".stade-table tbody tr").evaluateAll((trs) => trs.map((tr) => tr.innerText.replace(/\s+/g, " ")));
  const sum = (re) => rows.flatMap((r) => [...r.matchAll(re)].map((m) => kroner(m[1]))).reduce((a, b) => a + b, 0);
  check(
    "…and the rows' own differences, in whole kroner, add up to them",
    Math.abs(sum(/Ikke faktureret ([\d.]+)/g) - 385940) < 1 && Math.abs(sum(/Forud ([\d.]+)/g) - 81332) < 1,
    `${sum(/Ikke faktureret ([\d.]+)/g)} · ${sum(/Forud ([\d.]+)/g)}`,
  );
  const look = await pg.locator(".stade-says-text").evaluate((el) => {
    const s = getComputedStyle(el);
    const h1 = getComputedStyle(document.querySelector("h1"));
    return { size: s.fontSize, weight: s.fontWeight, color: s.color, ink: h1.color, live: el.getAttribute("aria-live") };
  });
  check(
    "…at 20px, semibold, in the titles' solid ink, said to a screen reader as it changes",
    look.size === "20px" && look.weight === "590" && look.color === look.ink && look.live === "polite",
    JSON.stringify(look),
  );

  // ── Take hold: a project ──
  const before = await ticks(pg);
  await show(pg).selectOption({ label: "036 Strandvejen 12" });
  const glidingNow = await gliding(pg);
  const one = "90 t kr. ikke faktureret";
  const named = async () => show(pg).evaluate((el) => el.selectedOptions[0]?.textContent?.trim() ?? "");
  check(
    "choosing a project, the sentence says its own, its name in the choice beside it",
    (await says(pg)) === one && (await named()) === "036 Strandvejen 12",
    `${await named()}: ${await says(pg)}`,
  );
  const its = await foot(pg);
  check(
    "…and the table's foot is its: its work done and invoiced, one project counted",
    its === "1 projekt, hvor det fakturerede kendes 1.789.800 1.700.000",
    its,
  );
  const marked = await pg.locator(".stade-table tbody tr[aria-current=true]").allInnerTexts();
  check("…its row is marked, and only its", marked.length === 1 && marked[0].startsWith("036"), marked.join(" | "));
  check("…its bars glide from the portfolio's (the same bars, their shape moving)", glidingNow > 0, `${glidingNow} gliding`);
  await settled(pg);
  const chart = await pg.evaluate(() => ({
    ghost: document.querySelectorAll(".stade-money-chart .money-ghost path").length,
    key: document.querySelector(".stade-money-chart figcaption")?.textContent ?? "",
    // Each month's two bars, their drawn heights.
    bars: Object.fromEntries(
      [...document.querySelectorAll(".stade-money-chart g[data-month]")].map((g) => [
        g.getAttribute("data-month"),
        {
          over: g.querySelector(".money-bar.over")?.getBBox().height ?? 0,
          under: g.querySelector(".money-bar.under")?.getBBox().height ?? 0,
        },
      ]),
    ),
  }));
  // Each month's figures as the chart says them, month by month with the keyboard.
  const money = pg.locator(".stade-money-chart [role=slider]");
  await money.focus();
  await pg.keyboard.press("Home");
  const months = Object.keys(chart.bars);
  const wrong = [];
  for (const month of months) {
    const said = spaced((await money.getAttribute("aria-valuetext")) ?? "");
    // A month no project has reached says so, with no figures, where it said 0 (the audit of 2026-12-21, charts 9).
    const none = said.includes("Intet projekt med stade");
    const under = none ? "0" : (/Ikke faktureret ([\d.]+)/.exec(said)?.[1] ?? "?");
    const over = none ? "0" : (/Faktureret forud ([\d.]+)/.exec(said)?.[1] ?? "?");
    const drawn = chart.bars[month];
    if ((under === "0") !== (drawn.under === 0) || (over === "0") !== (drawn.over === 0))
      wrong.push(`${month}: ${under}/${over} drawn ${drawn.under}/${drawn.over}`);
    await pg.keyboard.press("ArrowRight");
  }
  check(
    "…in front of the portfolio's, faint and named in the key; a month the project has nothing in draws nothing, one it has something in draws it",
    chart.ghost > 0 && chart.key.includes("Alle projekter") && months.length > 0 && wrong.length === 0,
    wrong.join(" | ") || `${months.length} months`,
  );
  check("…on the portfolio's scale: the gridlines stay where they were", (await ticks(pg)).join("|") === before.join("|"));
  const slider = pg.locator(".stade-money-chart [role=slider]");
  check(
    "…and the chart's readout is its money in its newest month",
    spaced((await slider.getAttribute("aria-valuetext")) ?? "").includes("1 projekt"),
    (await slider.getAttribute("aria-valuetext")) ?? "",
  );

  // ── Same marks: Escape, Læg tilbage ──
  await show(pg).focus();
  await pg.keyboard.press("Escape");
  check(
    "Escape on the choice puts every project back: the portfolio's answer, no row marked, no faint bars",
    (await says(pg)) === all &&
      (await pg.locator(".stade-table tbody tr[aria-current]").count()) === 0 &&
      (await pg.locator(".stade-money-chart .money-ghost").count()) === 0 &&
      (await show(pg).evaluate((el) => el === document.activeElement)),
    await says(pg),
  );
  await show(pg).selectOption({ label: "038 Østerbrogade 88" });
  check(
    "a project invoiced ahead says so",
    (await says(pg)) === "81 t kr. faktureret forud" && (await named()) === "038 Østerbrogade 88",
    `${await named()}: ${await says(pg)}`,
  );
  const putBack = pg.getByRole("button", { name: "Læg tilbage" });
  await putBack.click();
  check(
    "Læg tilbage puts them back, goes, and hands the keyboard to the choice",
    (await says(pg)) === all && (await putBack.count()) === 0 && (await show(pg).evaluate((el) => el === document.activeElement)),
    await says(pg),
  );

  // ── Speed: a choice answered within 100 ms ──
  const times = [];
  for (const label of [
    "036 Strandvejen 12",
    "Alle projekter",
    "038 Østerbrogade 88",
    "041 Frederiksberg Allé 3, bagbygning",
    "Alle projekter",
  ]) {
    times.push(
      await pg.evaluate((name) => {
        const el = document.querySelector(".stade-says-text");
        const select = document.querySelector("select.stade-show");
        const was = el.textContent;
        const option = [...select.options].find((o) => o.textContent.trim() === name);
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
          select.value = option.value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        });
      }, label),
    );
  }
  check("every choice is answered within 100 ms", Math.max(...times) < 100, `${times.join(", ")} ms`);

  // ── axe, a project chosen, both themes ──
  await show(pg).selectOption({ label: "036 Strandvejen 12" });
  await settled(pg);
  const scoped = async () => {
    await pg.addScriptTag({ content: axe });
    return pg.evaluate(async () => {
      const r = await window.axe.run(document.querySelector(".stade-records"), {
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
  const light = await scoped();
  check("axe: a project taken from the portfolio's, light", light.length === 0, light.join(" | "));
  await pg.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await pg.waitForFunction(() => document.getAnimations().every((a) => !(a instanceof CSSTransition)));
  const dark = await scoped();
  check("axe: a project taken from the portfolio's, dark", dark.length === 0, dark.join(" | "));
  await pg.close();
}
{
  // Under reduced motion the project's bars are simply there.
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  // From no payment plan, as a firm starts (the demo otherwise has one per project under way).
  await pg.addInitScript(() => localStorage.setItem("omnie.demo.plans", "none"));
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(url);
  await pg.getByRole("heading", { name: /^(Projekter|Projects)$/ }).waitFor({ timeout: 30_000 });
  await toStade(pg);
  await pg.locator("select.stade-show").selectOption({ label: "036 Strandvejen 12" });
  const moving = await pg.evaluate(
    () => document.getAnimations().filter((a) => a instanceof CSSTransition && a.transitionProperty === "d").length,
  );
  check("under reduced motion a project's bars are there at once, nothing gliding", moving === 0, `${moving} gliding`);
  await pg.close();
}

// ── A project's stade ─────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await toStade(pg);
  await pg.getByRole("button", { name: "036 Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Stade: 036 Strandvejen 12" }).waitFor();
  // The audit of 2026-12-20: opening a stade left the focus on the page.
  check(
    "a stade opens with the focus on its heading",
    await pg
      .waitForFunction(
        () => document.activeElement?.matches("main h1") && document.activeElement.textContent?.startsWith("Stade: 036"),
        null,
        {
          timeout: 2_000,
        },
      )
      .then(
        () => true,
        () => false,
      ),
    await pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent?.trim().slice(0, 40)}`),
  );
  const look = await flaws(pg);
  check("an under-invoiced project says so, with the way to its payment plan", look.includes("under-invoiced"), look.join());
  // The audit of 2026-12-20 (C10): the chart was announced by its legend, not its title.
  check(
    "its chart is a figure named by its title",
    (await pg.getByRole("figure", { name: "Udført og faktureret", exact: true }).count()) === 1,
  );
  const progress = pg.locator(".stade-progress-chart [role=slider]");
  const text = await progress.getAttribute("aria-valuetext");
  check(
    "its chart says the newest month's work done and the difference",
    text.includes(lastMonth) && /Ikke faktureret [\d.]+/.test(text),
    text,
  );

  // A month added: last month's figures, the first part ready to type over.
  const add = pg.getByRole("button", { name: `Tilføj ${after}` });
  const canAdd = (await add.count()) > 0;
  if (canAdd) {
    await add.click();
    await pg.waitForFunction(() => document.activeElement?.getAttribute("aria-label")?.endsWith("procent færdig"));
    const said = await message(pg);
    const cells = await pg.locator(`tr[data-month] >> nth=-1 >> input[inputmode=decimal]`).evaluateAll((els) => els.map((e) => e.value));
    const focused = await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"));
    check(
      "a month added with last month's figures, the first part's field focused",
      said.startsWith(`${after} tilføjet med sidste måneds tal`) &&
        cells.join() === "95,95,95" &&
        focused === `Opgang A, ${after}, procent færdig`,
      `${said} | ${cells} | ${focused}`,
    );
    const added = await selection(pg);
    check(
      "the added month's figure is selected, so typing replaces it",
      added?.all === true && added.value === "95",
      JSON.stringify(added),
    );
    await pg.keyboard.press(`${MOD}+a`);
    await pg.keyboard.type("90");
    await pg.locator("[data-flaw=fell]").waitFor({ timeout: 5_000 });
    const fell = spaced(await pg.locator("[data-flaw=fell]").innerText());
    check("a completion that fell is said, in Danish figures", fell.startsWith(`Opgang A faldt fra 95,0 % til 90,0 % i ${after}`), fell);
    await pg.getByRole("button", { name: "Gå til tallet" }).click();
    const back = await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"));
    check("its fix goes to the figure", back === `Opgang A, ${after}, procent færdig`, back);
    // Enter moves down a part's column, as in a sheet: from the month before to this one.
    await pg.getByLabel(`Opgang B, ${lastMonth}, procent færdig`).focus();
    await pg.keyboard.press("Enter");
    const down = await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"));
    check("Enter moves down a part's column", down === `Opgang B, ${after}, procent færdig`, down);
    const moved = await selection(pg);
    check("…with the figure there selected", moved?.all === true && moved.value === "95", JSON.stringify(moved));
    await pg.getByRole("button", { name: "Fortryd" }).first().click();
    check("Undo takes the change back", !(await flaws(pg)).includes("fell"), (await flaws(pg)).join());
    await pg.keyboard.press(`${MOD}+s`);
    await pg.locator(".save-bar").waitFor({ state: "detached", timeout: 10_000 });
    check("saved with ⌘S as the next version", (await message(pg)).startsWith("Gemt som version 2"), await message(pg));
  } else {
    check(`the next month (${after}) can be added`, false, "no button");
  }

  // Exported as the page shows it, saved through the browser's save dialog, stood in for.
  await pg.evaluate(() => {
    window.__saved = [];
    window.showSaveFilePicker = async (options) => ({
      name: options.suggestedName,
      createWritable: async () => ({
        write: async (blob) => {
          window.__saved.push({ name: options.suggestedName, bytes: [...new Uint8Array(await blob.arrayBuffer())] });
        },
        close: async () => {},
      }),
    });
  });
  for (const as of [/^CSV/, /^Eksportér til Excel/]) {
    await fromMenu(pg, as);
    await pg.waitForFunction((n) => window.__saved.length === n, as.source.includes("CSV") ? 1 : 2, { timeout: 15_000 });
  }
  const saved = await pg.evaluate(() => window.__saved);
  const csv = new TextDecoder().decode(new Uint8Array(saved[0]?.bytes ?? []));
  check(
    "exported: each month's parts, the whole, work done, invoiced and the difference; and the parts' values",
    /"Måned";"Opgang A %";"Opgang B %";"Tillægsaftale nr\. 1 Ekstra gelænder %";"Samlet %";"Udført";"Faktureret";"Forskel";"Note"/.test(
      csv,
    ) &&
      csv.includes('"Opgang A";1040000') &&
      /^stade.*036.*\.csv$/.test(saved[0]?.name ?? ""),
    `${saved[0]?.name} ${csv.slice(0, 160)}`,
  );
  // The workbook: a zip (its first bytes), with the one sheet worked in, which can be read back (sheet-back-checks.mjs).
  const book = Buffer.from(saved[1]?.bytes ?? []);
  check(
    "exported as a workbook, the parts and the months in one sheet",
    book.subarray(0, 4).join(",") === "80,75,3,4" &&
      book.includes("xl/worksheets/sheet1.xml") &&
      !book.includes("xl/worksheets/sheet2.xml") &&
      /^stade.*036.*\.xlsx$/.test(saved[1]?.name ?? ""),
    `${saved[1]?.name} ${book.length} bytes`,
  );

  // Under-invoicing: its fix opens the project's payment plan.
  const said = await pg.getByText(/^Projektets godkendte omsætning: /).innerText();
  const revenue = kroner(said.split(":")[1] ?? "");
  await pg.getByRole("button", { name: "Planlæg en rate i betalingsplanen" }).click();
  await pg.locator(".payment-plan-editor").waitFor({ timeout: 15_000 });
  const plan = await pg.locator(".payment-plan-editor h1").innerText();
  check("under-invoicing's fix opens the project's payment plan", plan.includes("036"), plan);
  // 036 has no sold calculation: the plan starts at the Budgetark's approved revenue, spread over the phases, and says so;
  // not at 0 with four empty rows under a note that they have a share each.
  // The field the sum stated is written in (the page's Kontraktsum figure has the same name).
  const sum = await pg
    .locator('[data-fix="stated"] input')
    .inputValue()
    .catch(() => "");
  const started = spaced(
    await pg
      .locator(".payment-plan-message")
      .innerText()
      .catch(() => ""),
  );
  const rows = await pg.locator(".payment-plan-editor [data-flaw]").evaluateAll((els) => els.map((e) => e.getAttribute("data-flaw")));
  check(
    "with no sold calculation, it starts at the Budgetark's approved revenue, the rows adding up to it",
    revenue > 0 && kroner(sum) === revenue && !rows.includes("off-contract"),
    `${revenue} | ${sum} | ${rows}`,
  );
  check(
    "and its note says where the sum came from",
    started.includes("Budgetarkets godkendte omsætning") && !started.includes("Planen begynder med en andel"),
    started,
  );
  await pg.close();
}

// ── Invoiced ahead of the work ───────────────────────────────────────────────────────────────────────────────────────
// The audit of 2026-12-20 (M16): 038, invoiced 81.332 ahead of its work, said "Intet at se på".
{
  const pg = await page();
  await toStade(pg);
  await pg.getByRole("button", { name: "038 Østerbrogade 88" }).click();
  await pg.getByRole("heading", { name: "Stade: 038 Østerbrogade 88" }).waitFor();
  const look = await flaws(pg);
  const over = pg.locator('[data-flaw="over-invoiced"]');
  const said = spaced(await over.innerText({ timeout: 2_000 }).catch(() => "")).replace(/\s+/g, " ");
  check(
    "an over-invoiced project says so, and asks whether its stade is set too low",
    /^[\d.]+ faktureret forud, november 2026\. Er stadet sat for lavt\?/.test(said),
    `${look.join()} | ${said}`,
  );
  await over
    .getByRole("button", { name: "Gå til november 2026" })
    .click({ timeout: 5_000 })
    .catch(() => {});
  check(
    "its way goes to the month's first figure, to correct it",
    await pg.evaluate(() => document.activeElement?.closest("[data-fix]")?.getAttribute("data-fix")?.startsWith("cell-2026-11-") ?? false),
    await pg.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label") ?? ""}`),
  );
  await pg.close();
}

// ── A figure in error isn't saved as its last good value ────────────────────────────────────────────────────────────────
// The audit of 2026-12-21: "120" in a 0–100 field showed its error, yet ⌘S saved 12 %, and Overfaktureret 81.332 became
// 854.732. ⌘S says which field to fix, puts the person in it, and saves nothing.
{
  const pg = await page();
  await toStade(pg);
  await pg.getByRole("button", { name: "036 Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Stade: 036 Strandvejen 12" }).waitFor();
  const field = pg.getByLabel("Opgang A, november 2026, procent færdig", { exact: true });
  const was = await field.inputValue();
  // Typed as a person types it: "12" on the way is a good figure, so there is something to save.
  await field.fill("");
  await field.pressSequentially("120");
  await pg.keyboard.press("Tab");
  await pg.keyboard.press(process.platform === "darwin" ? "Meta+s" : "Control+s");
  await pg.waitForTimeout(400);
  const said = spaced(
    await pg
      .locator(".stade-message")
      .innerText()
      .catch(() => ""),
  ).replace(/\s+/g, " ");
  check(
    "⌘S with a figure out of range saves nothing, says which, and puts the person in it",
    said === "Ret »Opgang A, november 2026, procent færdig« først." &&
      (await field.evaluate((e) => e === document.activeElement)) &&
      (await pg.locator(".save-bar").count()) === 1 &&
      (await field.inputValue()) === "120",
    `${said} | was ${was}`,
  );
  await pg.close();
}

// ── A stade started for a project without one ─────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await toStade(pg);
  await pg.getByRole("button", { name: "Opret stade for 039 Amagerbrogade 140" }).click();
  await pg.locator(".stade-editor").waitFor();
  const value = await pg.getByLabel("Værdi af Hele projektet").inputValue();
  const look = await flaws(pg);
  check(
    "it starts as the whole project at its approved revenue (contract and signed changes), its month due said",
    kroner(value) === 3138900 && look.includes("month-missing") && !look.includes("value-differs"),
    `${value} | ${look}`,
  );
  await pg
    .getByRole("button", { name: `Tilføj ${due}` })
    .first()
    .click();
  // The month's first field is given the focus, ready to be typed in.
  await pg.waitForFunction((m) => document.activeElement?.getAttribute("aria-label") === `Hele projektet, ${m}, procent færdig`, due);
  await pg.keyboard.press(`${MOD}+a`);
  await pg.keyboard.type("10");
  await pg.locator("tr[data-month] td.font-semibold").first().waitFor();
  const whole = spaced(await pg.locator("tr[data-month]").first().innerText());
  check(
    "the month due added from what was said; 10 % is 313.890 done",
    whole.includes("10,0 %") && whole.includes("313.890"),
    whole.replace(/\s+/g, " "),
  );
  // Worth less than the project: the rest added as a part of its own, in a press.
  await pg.getByLabel("Værdi af Hele projektet").fill("3000000");
  await pg.locator("[data-flaw=value-differs]").waitFor();
  const differs = await pg.locator("[data-flaw=value-differs]").innerText();
  await pg.getByRole("button", { name: "Tilføj en del på 138.900" }).click();
  const parts = await pg.locator(".stade-parts-table tbody :is(input, textarea)").evaluateAll((els) => els.map((e) => e.value));
  check(
    "parts worth less than the project are said, and the rest added as a part in a press",
    differs.startsWith("Delene er 138.900 mindre værd") &&
      parts.join() === "Hele projektet,3.000.000,Øvrigt,138.900" &&
      !(await flaws(pg)).includes("value-differs"),
    `${differs} | ${parts}`,
  );
  await pg.keyboard.press(`${MOD}+s`);
  await pg.locator(".save-bar").waitFor({ state: "detached", timeout: 10_000 });
  check("saved as version 1", (await message(pg)).startsWith("Gemt. Det er version 1"), await message(pg));
  await pg.getByRole("button", { name: "Alle stader" }).click();
  await pg.locator(".stade-table").waitFor();
  check("the list has it", (await pg.locator(".stade-table tbody tr").count()) === 5);
  await pg.close();
}

// ── The project's page: its stade's newest month and chart, the way to it; and, without one, the way to make it ──────────
{
  const pg = await page();
  await pg.getByText("Strandvejen 12").first().click();
  const panel = pg.locator(".project-stade");
  await panel.getByRole("button", { name: "Åbn i Stade" }).waitFor({ timeout: 15_000 });
  // Where the invoiced figures come from is behind the panel's ⓘ, one press away.
  await panel.getByRole("button", { name: "Forklaring Stade" }).click();
  const said = spaced(await panel.innerText());
  check(
    "the project's page: the newest month's completion, work done, invoiced and the difference, with the chart",
    said.includes("Faktureret fra Budgetarket") &&
      new RegExp(`Stade\\s+[\\d,]+ %\\s+${lastMonth}`).test(said) &&
      /Udført\s+[\d.]+/.test(said) &&
      /(Underfaktureret|Overfaktureret)\s+[\d.]+/.test(said) &&
      (await panel.getByRole("slider").count()) === 1,
    said.replace(/\s+/g, " ").slice(0, 300),
  );
  // The audit of 2026-12-21 (money 8): Hvor ender vi? gave its own answer by cost (about 111.401 done, not invoiced) above
  // the stade's 89.800. It says what the stade says; the estimate by cost waits behind "Sådan regnes det" (2026-12-22).
  await pg
    .locator(".pace-stade")
    .waitFor({ timeout: 5_000 })
    .catch(() => {});
  const stadeSays = /(Underfaktureret|Overfaktureret)\s+([\d.]+)/.exec(said);
  const pace = (
    await pg
      .locator(".ending-pace")
      .innerText()
      .catch(() => "")
  )
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const method = pg.locator(".ending-pace details.ending-method");
  await method.locator("summary").click();
  const byCost = await method.locator(".pace-line").innerText();
  check(
    "Hvor ender vi? says what the stade says, the estimate by cost behind how it is worked out",
    stadeSays !== null &&
      pace[0] === `Stade, ${lastMonth}: ${stadeSays[1].toLowerCase()} ${stadeSays[2]} kr.` &&
      pace.length === 2 &&
      pace[1] === "Sådan regnes det" &&
      byCost.startsWith("Efter omkostning:"),
    `${pace.join(" | ")} | ${byCost}`,
  );
  const projectAxe = await audit(pg);
  check("axe, the project's page with its stade", projectAxe.length === 0, projectAxe.join(", "));
  // What Stade finds on it, counted, leads there; so does its button.
  const look = panel.getByRole("button", { name: /at se på i Stade$/ });
  const lookSaid = (await look.count()) === 1 ? await look.innerText() : "";
  await look.click();
  await pg.getByRole("heading", { name: "Stade: 036 Strandvejen 12", level: 1 }).waitFor({ timeout: 15_000 });
  const there = await flaws(pg);
  check(
    "what Stade finds is counted on the page and leads there",
    /^\d+ at se på i Stade$/.test(lookSaid) && there.length > 0,
    `${lookSaid} | ${there}`,
  );
  await pg
    .getByRole("navigation")
    .getByRole("button", { name: /^Projekter/ })
    .click();
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.getByText("Strandvejen 12").first().click();
  await panel.getByRole("button", { name: "Åbn i Stade" }).click();
  await pg.getByRole("heading", { name: "Stade: 036 Strandvejen 12", level: 1 }).waitFor({ timeout: 15_000 });
  check("its button opens the project's stade", true);

  await pg
    .getByRole("navigation")
    .getByRole("button", { name: /^Projekter/ })
    .click();
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.getByText("Lyngby Hovedgade 22").first().click();
  await panel.getByRole("button", { name: "Opret stade" }).waitFor({ timeout: 15_000 });
  const none = await panel.innerText();
  await panel.getByRole("button", { name: "Opret stade" }).click();
  await pg.getByRole("heading", { name: "Stade: 048 Lyngby Hovedgade 22", level: 1 }).waitFor({ timeout: 15_000 });
  check(
    "a project without one: said, and Opret stade starts it in Stade for the project",
    none.includes("Projektet har intet stade endnu.") && (await pg.getByLabel("Værdi af Hele projektet").count()) === 1,
    none.replace(/\s+/g, " "),
  );
  await pg.close();
}

// ── English, in a narrow window: nothing runs off, the months' table scrolling within its panel ──────────────────────
{
  const pg = await page(700);
  await pg
    .getByRole("button", { name: "Open menu" })
    .or(pg.getByRole("button", { name: "Åbn menu" }))
    .first()
    .click();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await toStade(pg, /^Progress/);
  await pg.getByRole("heading", { name: "Progress", level: 1 }).waitFor();
  const head = await pg.locator(".stade-money h2").innerText();
  const diff = await pg.locator(".stade-table tbody tr").first().innerText();
  const listFits = await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  await pg.getByRole("button", { name: "036 Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Progress: 036 Strandvejen 12", level: 1 }).waitFor();
  const editorFits = await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check(
    "English, a narrow window: where the money is, the difference in words, and the list and the editor fit",
    head === "Where the money is" && /Not invoiced [\d,]+/.test(diff) && listFits && editorFits,
    `${head} | ${diff.replace(/\s+/g, " ")} | ${listFits} ${editorFits}`,
  );
  await pg.close();
}

// ── axe-core's WCAG 2.2 A and AA rules, light and dark ───────────────────────────────────────────────────────────────
for (const theme of ["light", "dark"]) {
  const pg = await page();
  if (theme === "dark") await pg.getByRole("button", { name: "Mørk" }).click();
  await toStade(pg);
  const list = await audit(pg);
  check(`axe, the list (${theme})`, list.length === 0, list.join(", "));
  await pg.getByRole("button", { name: "036 Strandvejen 12" }).click();
  await pg.locator(".stade-editor").waitFor();
  const editor = await audit(pg);
  check(`axe, the editor (${theme})`, editor.length === 0, editor.join(", "));
  // The audit of 2026-12-20 (C18): the shading between the lines, at 12 %, could hardly be seen in dark mode.
  if (theme === "dark") {
    const shading = await pg
      .locator(".stade-progress-chart svg path[class*=fill-series]")
      .evaluateAll((ps) => ps.map((p) => Number(getComputedStyle(p).opacity)));
    check(
      "in dark mode the shading between work done and invoiced is at least 20 %",
      shading.length > 0 && shading.every((o) => o >= 0.2),
      shading.join(" "),
    );
  }
  await pg.close();
}

{
  // The audit of 2026-12-20 (Money 8): with December added for 036 only, Hvor er pengene opened on December, "168.000 …
  // 1 projekt", as if the under-invoicing had shrunk. Now it opens on the newest month every project has reached, and a
  // month only some have reached says how many of them, drawn faded, the key saying why.
  const pg = await page();
  await toStade(pg);
  await pg.getByRole("button", { name: "036 Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Stade: 036 Strandvejen 12", level: 1 }).waitFor({ timeout: 15_000 });
  await pg.getByRole("button", { name: "Tilføj december 2026" }).click();
  await pg.waitForFunction(() => document.activeElement?.getAttribute("aria-label")?.endsWith("procent færdig"));
  await pg.keyboard.press(`${MOD}+s`);
  await pg.locator(".save-bar").waitFor({ state: "detached", timeout: 10_000 });
  await pg.getByRole("button", { name: "Alle stader" }).click();
  const money = pg.locator(".stade-money-chart");
  await money.waitFor({ timeout: 15_000 });
  const opened = (await money.locator(".readout").innerText()).replace(/\s+/g, " ");
  const slider = money.getByRole("slider");
  await slider.focus();
  await pg.keyboard.press("End");
  const december = (await money.locator(".readout").innerText()).replace(/\s+/g, " ");
  const faded = await money.locator("path.partial").count();
  const key = (await money.locator("figcaption").innerText()).replace(/\s+/g, " ");
  check(
    "a December only 036 has reached: Hvor er pengene opens on November, the newest month every project has",
    opened.startsWith("november 2026") && opened.includes("4 projekter"),
    opened,
  );
  // Of the four with a stade, 041 is done (100 % in November): it isn't expected in December, so 036 is 1 of 3.
  check(
    "December says 1 af 3 projekter (041 is done), drawn faded, the key saying why",
    december.startsWith("december 2026") &&
      december.includes("1 af 3 projekter") &&
      faded >= 1 &&
      key.includes("Ikke alle projekter nået endnu"),
    `${december} | ${faded} faded | ${key}`,
  );
  await pg.close();
}

// ── A phone: the months scroll sideways under their names, and say there is more ───────────────────────────────────
// The QC of 2026-12-20: the months table was 888 px in 367 px, Samlet and Forskel out of sight, with no hint.
{
  const pg = await page();
  await toStade(pg);
  await pg.getByRole("button", { name: "036 Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Stade: 036 Strandvejen 12" }).waitFor();
  await pg.setViewportSize({ width: 390, height: 844 });
  await pg.waitForTimeout(200);
  const box = pg.locator(".stade-months .scroll-x");
  const look = () =>
    box.evaluate((el) => {
      const month = el.querySelector("tbody th");
      return {
        fades: el.classList.contains("more"),
        wider: el.scrollWidth > el.clientWidth,
        pinned: month ? Math.round(month.getBoundingClientRect().left - el.getBoundingClientRect().left) : null,
      };
    });
  const start = await look();
  check(
    "on a phone, the months table fades at its edge while there is more to the right",
    start.wider && start.fades,
    JSON.stringify(start),
  );
  await box.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await pg.waitForTimeout(150);
  const end = await look();
  check(
    "…scrolled to its end, no fade, and the month still named at the left edge",
    !end.fades && end.pinned === 0 && (await box.locator("tbody th").first().isVisible()),
    JSON.stringify(end),
  );
  await pg.close();
}

// The audit of 2026-12-22: on a phone a percent lost its decimal ("33,6" cut at "33,").
{
  const pg = await page(390);
  await pg.evaluate(() => {
    location.hash = "#/stade";
  });
  await pg.locator(".stade-table button, main li button").first().click();
  await pg.locator(".stade-months-table").waitFor();
  const cut = await pg
    .locator(".stade-months-table td[data-fix] input")
    .evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.value));
  check("on a phone every percent is shown whole", cut.length === 0, cut.join(", "));
  await pg.close();
}

// 2026-12-29: names longer than their fields were cut: the parts on a phone.
for (const width of [320, 390, 1280]) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}#/stade`);
  await pg.locator("main .row-link").first().click();
  await pg.locator(".stade-parts-table :is(input, textarea)").first().waitFor();
  const got = await pg.locator(".stade-parts-table :is(input, textarea)").evaluateAll((all) => ({
    named: all.filter((e) => e.value !== "" && !/^[\d.,]+$/.test(e.value)).length,
    cut: all.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => e.value),
  }));
  check(`every name and figure is read whole (${width})`, got.named >= 3 && got.cut.length === 0, JSON.stringify(got));
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
