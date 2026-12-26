// Fra salg til DB (Nøgletal) in the demo build, on the fixed clock: the flow from what each project is sold for to the kinds
// of cost // of cost and the DB; that it opens as one flow, with each project a press away and every one beside the others a press
// away too, remembered; that its figures are the page's own; a project given a project given the whole picture and its neighbours one press
// away; a kind of cost brought forward, with what it takes in each project; the keyboard's way through it; a finger's, on a
// phone and a tablet, with no name cut and nothing moving under it; the same figures as a table; reduced motion; English;
// and axe-core's WCAG 2.2 A and AA rules, light and dark. Invented data only.
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/money-flow-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { ENGINE, launch, TAB } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/\s+/g, " ").replace(/−/g, "-").trim();

async function open(
  browser,
  { width = 1280, height = 900, dark = false, touch = false, reduced = false, english = false, each = true } = {},
) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    hasTouch: touch,
    reducedMotion: reduced ? "reduce" : "no-preference",
  });
  const pg = await ctx.newPage();
  await pg.addInitScript(
    ([d, en]) => {
      if (d) localStorage.setItem("omnie.theme.chosen", "dark");
      if (en) localStorage.setItem("omnie.lang", "en");
    },
    [dark, english],
  );
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}#/noegletal`);
  await pg.locator(".money-flow").first().waitFor({ timeout: 30_000 });
  // Each project beside the others is a press away, where there is width for it.
  if (each && width >= 700) {
    await pg.locator(".flow-shown").click();
    // Off the button again: its own ground fading is not the chart's.
    await pg.mouse.move(2, 2);
    await settled(pg);
  }
  return pg;
}
const flow = (pg) => pg.locator(".money-flow");
const from = (pg, name) => flow(pg).locator('.flow-name[data-side="from"]').filter({ hasText: name });
const to = (pg, name) => flow(pg).locator('.flow-name[data-side="to"]').filter({ hasText: name });
const says = async (pg) => flat(await flow(pg).locator(".flow-says").innerText());
const settled = (pg) => pg.waitForTimeout(700);
const bands = (pg, state) =>
  flow(pg)
    .locator(state ? `[data-link="${state}"]` : "[data-link]")
    .count();
const focused = (pg) => pg.evaluate(() => document.activeElement?.closest(".flow-name")?.firstElementChild?.textContent ?? "");
const audit = async (pg, root) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async (at) => {
    const r = await window.axe.run(document.querySelector(at), {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return r.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(" ")}`);
  }, root);
};

const browser = await launch();

// ── How it opens: one flow ──────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await open(browser, { each: false });
  await settled(pg);
  const picks = flow(pg).locator(".flow-pick");
  const whole = async () => flat(await flow(pg).locator(".flow-whole").innerText());
  check(
    "it opens as one flow: every project's together, seven bands, and the seven projects in a row over it",
    (await bands(pg)) === 7 && (await picks.count()) === 7 && (await whole()).startsWith("Alle projekter 14,2 mio. kr."),
    `${await bands(pg)} bands, ${await picks.count()} projects, ${await whole()}`,
  );
  const lines = new Set(await picks.evaluateAll((l) => l.map((e) => e.offsetTop))).size;
  check("the row is at most two lines on a small computer", lines <= 2, String(lines));
  await flow(pg).locator("svg.sankey-reveal").scrollIntoViewIfNeeded();
  const spot = await flow(pg)
    .locator("[data-link]")
    .nth(1)
    .evaluate((e) => {
      const l = e.getTotalLength();
      const [a, b] = [e.getPointAtLength(l * 0.05), e.getPointAtLength(l * 0.93)];
      const m = e.getScreenCTM();
      return { x: m.e + (a.x + b.x) / 2, y: m.f + (a.y + b.y) / 2 };
    });
  await pg.mouse.move(spot.x, spot.y);
  const line = flat(await flow(pg).locator(".flow-line").innerText());
  check("a band pointed at is said to be every project's", /^Alle projekter → .+: [\d.]+ kr\.$/.test(line), line);
  await pg.mouse.click(spot.x, spot.y);
  await pg.mouse.move(2, 2);
  await settled(pg);
  check(
    "a band pressed brings its kind forward at once",
    (await bands(pg, "lit")) === 1 && (await bands(pg, "faded")) === 6,
    await says(pg),
  );
  await flow(pg).getByRole("button", { name: "Læg tilbage" }).click();
  await picks.filter({ hasText: "Strandvejen 12" }).click();
  await settled(pg);
  check(
    "a project in the row has the whole picture, and the row stays",
    (await says(pg)) === "Strandvejen 12: Af hver 100 kr. bliver 12 kr. til DB" &&
      (await bands(pg)) === 7 &&
      (await picks.count()) === 7 &&
      (await flow(pg).getByRole("button", { name: "Åbn projektet" }).isVisible()),
    await says(pg),
  );
  // From the page's top: further down its fixed bar lies over the panel's title.
  await pg.evaluate(() => scrollTo(0, 0));
  const wrong = await audit(pg, ".kf-flow");
  check("nothing wrong in it for a screen reader", wrong.length === 0, wrong.join(" | "));
  await picks.filter({ hasText: "Strandvejen 12" }).click();
  await settled(pg);
  check("pressed again, every project's together", (await whole()).startsWith("Alle projekter"));

  // Each beside the others, and that choice kept.
  const shown = flow(pg).locator(".flow-shown");
  const at = await shown.boundingBox();
  await shown.click();
  await settled(pg);
  check(
    "each project beside the others is one press away, and the way back where the finger is",
    (await bands(pg)) === 47 &&
      (await picks.count()) === 0 &&
      flat(await shown.innerText()) === "Vis samlet" &&
      Math.abs((await shown.boundingBox()).y - at.y) < 1,
    `${await bands(pg)} bands`,
  );
  await pg.reload();
  await flow(pg).first().waitFor();
  await settled(pg);
  check("and is how it opens the next time", (await bands(pg)) === 47, `${await bands(pg)} bands`);
  await shown.click();
  await settled(pg);
  check("put together again", (await bands(pg)) === 7 && (await picks.count()) === 7);
  await pg.context().close();
}

// ── Each beside the others, and the page's own figures ──────────────────────────────────────────────────────────────────
{
  const pg = await open(browser);
  const expected = flat(await pg.locator(".key-figures > .kpi").nth(1).innerText());
  check(
    "its answer is the page's expected DG, as kroner of every 100",
    expected.includes("16,3 %") && (await says(pg)) === "Af hver 100 kr. bliver 16 kr. til DB",
    `${expected} | ${await says(pg)}`,
  );
  const names = (await flow(pg).locator('.flow-name[data-side="from"] > span:first-child').allInnerTexts()).map(flat);
  check(
    "every project with a Budgetark, the most sold first",
    names.length === 7 && names[0] === "Amagerbrogade 140" && names[6] === "Nørre Allé 7",
    names.join(" | "),
  );
  const kinds = (await flow(pg).locator('.flow-name[data-side="to"] > span:first-child').allInnerTexts()).map(flat);
  check(
    "the DB first, then the kinds of cost by size, what is left over last",
    kinds.join(" | ") === "DB | Egen montage | Altaner | Ekstern håndværker | Øvrige eksterne omkostninger | Øvrige | Ikke på en linje",
    kinds.join(" | "),
  );
  check(
    "a band from each project to each it has: Nørre Allé 7, and 041, closed, have nothing on no line",
    (await bands(pg)) === 47,
    String(await bands(pg)),
  );
  check(
    "no key or number is drawn for a screen reader twice",
    (await flow(pg).locator("svg.sankey-reveal").getAttribute("aria-hidden")) === "true",
  );

  // The table: its foot is the chart's sums, and the page's Solgt and DB.
  await pg.locator(".kf-flow").getByRole("button", { name: "Vis som tabel" }).click();
  const table = pg.locator(".flow-table");
  const num = (s) => Number(s.replace(/[^\d-]/g, ""));
  const cells = async (row) => (await row.locator("td").allInnerTexts()).map((s) => num(flat(s)));
  const foot = await cells(table.locator("tfoot tr"));
  const body = [];
  for (const row of await table.locator("tbody tr").all()) body.push(await cells(row));
  const sums = foot.map((_, i) => body.reduce((n, r) => n + r[i], 0));
  check(
    "as a table: each row's costs and DB are its sale, and the foot is the rows'",
    body.length === 7 &&
      body.every((r) => Math.abs(r[0] - r.slice(1).reduce((a, b) => a + b, 0)) <= r.length) &&
      foot.every((f, i) => Math.abs(f - sums[i]) <= body.length),
    foot.join(" "),
  );
  const inTable = await audit(pg, ".kf-flow");
  check("nothing wrong in the table for a screen reader", inTable.length === 0, inTable.join(" | "));
  await pg.locator(".kf-flow").getByRole("button", { name: "Vis som diagram" }).click();

  // ── A project alone ───────────────────────────────────────────────────────────────────────────────────────────────
  await from(pg, "Strandvejen 12").click();
  await settled(pg);
  check(
    "a project pressed has the whole picture, and its own answer",
    (await says(pg)) === "Strandvejen 12: Af hver 100 kr. bliver 12 kr. til DB" && (await bands(pg)) === 7,
    `${await says(pg)}, ${await bands(pg)} bands`,
  );
  check("it is said to be chosen", (await from(pg, "Strandvejen 12").getAttribute("aria-pressed")) === "true");
  await from(pg, "Nørre Allé 7").click();
  await settled(pg);
  check("its neighbour is one press away", (await says(pg)).startsWith("Nørre Allé 7: ") && (await bands(pg)) === 6);
  await flow(pg).getByRole("button", { name: "Læg tilbage" }).click();
  await settled(pg);
  check(
    "put back: every project again, and the keyboard is still in the chart",
    (await bands(pg)) === 47 && (await says(pg)) === "Af hver 100 kr. bliver 16 kr. til DB" && (await focused(pg)) !== "",
    await focused(pg),
  );

  // ── A kind of cost ────────────────────────────────────────────────────────────────────────────────────────────────
  await to(pg, "Altaner").click();
  await settled(pg);
  check(
    "a kind of cost pressed: what it takes of every 100, its seven bands forward and the rest back",
    (await says(pg)) === "Altaner: 32 kr. af hver 100 kr." && (await bands(pg, "lit")) === 7 && (await bands(pg, "faded")) === 40,
    await says(pg),
  );
  const strand = flat(await from(pg, "Strandvejen 12").innerText());
  check("and what it takes in each project, beside its name", strand === "Strandvejen 12 34 % Altaner af salget", strand);
  await from(pg, "Strandvejen 12").click();
  await settled(pg);
  check(
    "both at once",
    (await says(pg)) === "Strandvejen 12, Altaner: 34 kr. af hver 100 kr." && (await bands(pg, "lit")) === 1,
    await says(pg),
  );

  // To the project's own page.
  await flow(pg).getByRole("button", { name: "Åbn projektet" }).click();
  await pg.getByRole("heading", { name: "Strandvejen 12", level: 1 }).waitFor({ timeout: 15_000 });
  check("the way to the project's page", true);
  await pg.context().close();
}

// ── The keyboard ───────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await open(browser);
  check("two stops for Tab, not thirteen", (await flow(pg).locator(".flow-name[tabindex='0']").count()) === 2);
  await flow(pg).locator('.flow-name[data-side="from"]').first().focus();
  await pg.keyboard.press("ArrowDown");
  const second = await focused(pg);
  await pg.keyboard.press("End");
  const last = await focused(pg);
  await pg.keyboard.press("ArrowDown");
  check(
    "the arrows go through the projects, and stop at the last",
    second === "Lyngby Hovedgade 22" && last === "Nørre Allé 7" && (await focused(pg)) === last,
    `${second} | ${last}`,
  );
  await pg.keyboard.press("Home");
  await pg.keyboard.press("ArrowRight");
  const across = await focused(pg);
  check("and across to what is beside it", across === "DB", across);
  await pg.keyboard.press("ArrowLeft");
  check("and back", (await focused(pg)) === "Amagerbrogade 140", await focused(pg));
  await pg.keyboard.press(TAB);
  check("Tab goes to the other side", (await focused(pg)) === "DB", await focused(pg));
  await pg.keyboard.press("ArrowDown");
  await pg.keyboard.press("Enter");
  await settled(pg);
  check("Enter brings a kind forward", (await says(pg)).startsWith("Egen montage: ") && (await bands(pg, "lit")) === 7, await says(pg));
  await pg.keyboard.press("Escape");
  check("Escape puts it back, the focus where it was", (await bands(pg, "plain")) === 47 && (await focused(pg)) === "Egen montage");

  // The mouse on a band: what it is, on the one line, and nothing moves.
  const before = await flow(pg).locator("svg.sankey-reveal").boundingBox();
  const spot = await flow(pg)
    .locator("[data-link]")
    .nth(1)
    .evaluate((e) => {
      const l = e.getTotalLength();
      const [a, b] = [e.getPointAtLength(l * 0.05), e.getPointAtLength(l * 0.93)];
      const m = e.getScreenCTM();
      return { x: m.e + (a.x + b.x) / 2, y: m.f + (a.y + b.y) / 2 };
    });
  await pg.mouse.move(spot.x, spot.y);
  const line = flat(await flow(pg).locator(".flow-line").innerText());
  const after = await flow(pg).locator("svg.sankey-reveal").boundingBox();
  check(
    "a band pointed at says its project, its kind and its kroner",
    /^.+ → .+: [\d.]+ kr\.$/.test(line) && (await bands(pg, "lit")) === 1,
    line,
  );
  check("and nothing moves", before?.y === after?.y);
  check("no wrong for a screen reader, by day", (await audit(pg, ".kf-flow")).length === 0, (await audit(pg, ".kf-flow")).join(" | "));
  await pg.context().close();

  const night = await open(browser, { dark: true });
  await from(night, "Strandvejen 12").click();
  await settled(night);
  const wrong = await audit(night, ".kf-flow");
  check("nor by night, with a project chosen", wrong.length === 0, wrong.join(" | "));
  await night.context().close();
}

// ── Reduced motion, and English ────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await open(browser, { reduced: true });
  await from(pg, "Strandvejen 12").click();
  await pg.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const running = await flow(pg).evaluate((e) => e.getAnimations({ subtree: true }).length);
  check(
    "under reduced motion the next picture is simply there",
    (await bands(pg)) === 7 && running === 0,
    `${await bands(pg)} bands, ${running}`,
  );
  await pg.context().close();

  const en = await open(browser, { english: true });
  await to(en, "In-house labour").click();
  const text = flat(await en.locator(".kf-flow").innerText());
  check(
    "in English: DKK, never kr.",
    (await says(en)) === "In-house labour: DKK 32 of every DKK 100" && !/\bkr\b/.test(text),
    await says(en),
  );
  await en.context().close();
}
await browser.close();

// ── A finger: a phone, the smallest phone, a tablet ────────────────────────────────────────────────────────────────
{
  const tiles = await launch({ tiles: true });
  for (const [width, height] of [
    [390, 844],
    [320, 700],
    [834, 1194],
  ]) {
    const pg = await open(tiles, { width, height, touch: true });
    const at = `at ${width}px`;
    const room = await flow(pg)
      .locator(".flow-name")
      .evaluateAll((all) => {
        const box = all.map((e) => ({ side: e.dataset.side, r: e.getBoundingClientRect(), e }));
        const svg = all[0].closest(".money-flow").querySelector("svg").getBoundingClientRect();
        const under = box.some((a, i) =>
          box.some((b, j) => j > i && a.side === b.side && a.r.bottom > b.r.top + 0.5 && b.r.bottom > a.r.top + 0.5),
        );
        const over = box.filter((b) => b.side === "from").some((a) => box.filter((b) => b.side === "to").some((b) => a.r.right > b.r.left));
        const cut = all.filter((e) => {
          const [name, figure] = e.children;
          return (
            name.scrollHeight > name.clientHeight + 3 ||
            name.scrollWidth > name.clientWidth + 1 ||
            figure.scrollWidth > figure.clientWidth + 1
          );
        });
        // A word broken in two.
        const split = all.filter((e) => {
          const text = e.firstElementChild.firstChild;
          return [...text.data.matchAll(/\p{L}+/gu)].some((m) => {
            const range = document.createRange();
            range.setStart(text, m.index);
            range.setEnd(text, m.index + m[0].length);
            return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1;
          });
        });
        return {
          // As laid out: a moved box is measured a hair off (43.99994).
          least: Math.min(...box.map((b) => b.e.offsetHeight)),
          inside: box.every((b) => b.r.left >= svg.left - 1 && b.r.right <= svg.left + svg.width + 1),
          under,
          over,
          cut: [...cut, ...split].map((e) => e.firstElementChild.textContent),
        };
      });
    check(
      `${at} each name has a finger's room, none over another`,
      room.least >= 44 && !room.under && !room.over && room.inside,
      JSON.stringify(room),
    );
    check(`${at} no name is cut or broken`, room.cut.length === 0, room.cut.join(", "));
    const top = () =>
      flow(pg)
        .locator("svg.sankey-reveal")
        .evaluate((e) => Math.round(e.getBoundingClientRect().top + scrollY));
    const before = await top();
    // On a phone one flow at a time: every project's together, and each a press away in the row over it.
    const phone = width < 560;
    const picks = flow(pg).locator(".flow-pick");
    if (phone) {
      const said = flat(await flow(pg).locator(".flow-whole").innerText());
      check(
        `${at} all the projects are one flow, its seven bands, and the projects a row to choose from`,
        (await bands(pg)) === 7 && (await picks.count()) === 7 && said.startsWith("Alle projekter 14,2 mio. kr."),
        `${await bands(pg)} bands, ${await picks.count()} projects, ${said}`,
      );
      const seen = await picks.evaluateAll((l) => l.map((e) => e.getBoundingClientRect().height));
      check(`${at} each has a finger's room`, Math.min(...seen) >= 44, seen.join());
    }
    const lyngby = phone ? picks.filter({ hasText: "Lyngby Hovedgade 22" }) : from(pg, "Lyngby Hovedgade 22");
    await lyngby.scrollIntoViewIfNeeded();
    await lyngby.tap();
    await settled(pg);
    check(
      `${at} a tap gives a project the whole picture, and says it is chosen`,
      (await bands(pg)) === 7 &&
        (await says(pg)).startsWith("Lyngby Hovedgade 22: ") &&
        (await lyngby.getAttribute("aria-pressed")) === "true",
      await says(pg),
    );
    await to(pg, "Altaner").tap();
    await settled(pg);
    check(
      `${at} and a kind of cost comes forward, the chart where it was`,
      (await bands(pg, "lit")) === 1 && (await top()) === before,
      `${before} → ${await top()}`,
    );
    const wide = await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(`${at} the page is no wider than the screen`, wide <= 0, `${wide}px`);
    await pg.context().close();
  }
  // A tablet as it opens: one flow, the projects over it with a finger's room.
  const tablet = await open(tiles, { width: 834, height: 1194, touch: true, each: false });
  const high = await flow(tablet)
    .locator(".flow-pick, .flow-shown")
    .evaluateAll((l) => l.map((e) => e.getBoundingClientRect().height));
  check(
    "at 834px it opens as one flow, each project and the way to all of them with a finger's room",
    (await bands(tablet)) === 7 && high.length === 8 && Math.min(...high) >= 44,
    `${await bands(tablet)} bands, ${high.join()}`,
  );
  const past = await tablet.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check("and the page is no wider than the screen", past <= 0, `${past}px`);
  await tablet.context().close();
  const pg = await open(tiles, { width: 390, height: 844, touch: ENGINE !== "webkit" });
  await pg.locator(".kf-flow-tile .tile-more").click();
  await pg.locator("#kf-flow").waitFor();
  check("the tile leads to its section", await pg.locator("#kf-flow").isVisible());
  await tiles.close();
}

for (const r of results) console.log(r);
if (errors.length) console.log(`FAIL  no page errors  (${errors.join(" | ")})`);
const failed = results.filter((r) => r.startsWith("FAIL")).length + (errors.length ? 1 : 0);
console.log(`\n${results.length - failed + (errors.length ? 1 : 0)} pass, ${failed} fail`);
process.exit(failed ? 1 : 0);
