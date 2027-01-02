// The look Omnie opens on (the owner's choice of 2026-12-23): pictures first and few words. Projekter as rings, a project as
// tiles that each lead to a part of it, a line to drag through the months, the bar of places at a phone's foot; and the
// list, with every figure, one press away. Needs the demo build, for its projects:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/tiles-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { ENGINE, launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const browser = await launch({ folded: true, tiles: true });
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => (s ?? "").replace(/\s+/g, " ").trim();
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const DESK = { viewport: { width: 1440, height: 900 } };

const open = async (place, options = DESK, theme = "light", lang) => {
  const context = await browser.newContext(options);
  await context.addInitScript(
    ([t, l]) => {
      // about:blank, between two places, has no storage.
      try {
        localStorage.setItem("omnie.theme.chosen", t);
        if (l && localStorage.getItem("omnie.lang") === null) localStorage.setItem("omnie.lang", l);
      } catch {}
    },
    [theme, lang],
  );
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await go(pg, place);
  return pg;
};
const go = async (pg, place) => {
  await pg.goto("about:blank");
  await pg.goto(`${url}#/${place}`);
  await pg.locator("main h1").waitFor();
  if (place === "projekter") await pg.locator(".projects-tiles li").first().waitFor();
  if (/^projekter\/\d+$/.test(place)) await pg.locator(".project-tiles .tile").first().waitFor();
  // The records' tiles come last.
  await pg.waitForTimeout(700);
};
const hash = (pg) => pg.evaluate(() => location.hash);
const title = async (pg) => flat(await pg.locator("main h1").innerText());
/** How much further than the window the page reaches: on a phone the window itself grows to hold what is too wide. */
const over = (pg, width) => pg.evaluate((w) => Math.max(innerWidth, document.documentElement.scrollWidth) - w, width);
/** The words a person sees before scrolling. */
const words = (pg) =>
  pg.evaluate(() => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n = 0;
    while (walk.nextNode()) {
      const el = walk.currentNode.parentElement;
      if (!el?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(walk.currentNode);
      const r = range.getBoundingClientRect();
      if (r.width < 3 || r.height < 3 || r.top >= innerHeight || r.bottom <= 0 || el.getBoundingClientRect().width < 3) continue;
      n += (walk.currentNode.textContent.match(/\S*[\p{L}\p{N}]\S*/gu) ?? []).length;
    }
    return n;
  });
const audit = async (pg) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] });
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`);
  });
};

// Projekter: a ring for each project, none cut, the money first.
for (const [name, options] of [
  ["a phone", PHONE],
  ["a 320 px phone", { ...PHONE, viewport: { width: 320, height: 640 } }],
  ["a tablet held upright", { ...PHONE, viewport: { width: 820, height: 1180 } }],
  ["a desktop", DESK],
]) {
  const pg = await open("projekter", options);
  const cut = await pg.locator(".projects-tiles li").evaluateAll((l) =>
    l
      .filter((li) => {
        const tile = li.querySelector(".tile").getBoundingClientRect();
        const box = li.getBoundingClientRect();
        const ring = li.querySelector("svg").getBoundingClientRect();
        return ring.top < tile.top || ring.bottom > tile.bottom || tile.height > box.height + 1 || ring.width !== ring.height;
      })
      .map((li) => li.textContent.trim()),
  );
  const count = await pg.locator(".projects-tiles li").count();
  check(
    `Projekter opens on a ring for each project on ${name}, whole, and nothing past the edge`,
    count === 8 && cut.length === 0 && (await over(pg, options.viewport.width)) <= 0,
    `${count}, ${cut.join("; ")}`,
  );
  if (name === "a phone") {
    const n = await words(pg);
    check("a phone's first screen of Projekter is pictures: at most 55 words", n <= 55, `${n}`);
  }
  await pg.context().close();
}

// The work done, marked on each ring where the project has a stade: at the percent Stade itself says, and said under the name, clear of the ring and inside the tile.
for (const [name, options] of [
  ["a desktop", DESK],
  ["a tablet", { ...PHONE, viewport: { width: 820, height: 1180 } }],
  ["a 320 px phone", { ...PHONE, viewport: { width: 320, height: 640 } }],
]) {
  const pg = await open("projekter", options);
  await pg.locator(".ring-done").first().waitFor();
  const marks = await pg.locator(".projects-tiles li").evaluateAll((l) =>
    l.flatMap((li) => {
      const mark = li.querySelector(".ring-done");
      if (!mark) return [];
      const ring = li.querySelector(".share").getBoundingClientRect();
      const words = li.querySelector(".ring-done-says");
      const range = document.createRange();
      range.selectNodeContents(words);
      const said = range.getBoundingClientRect();
      const tile = li.getBoundingClientRect();
      const clear = said.top >= ring.bottom && said.left >= tile.left && said.right <= tile.right && said.bottom <= tile.bottom;
      const turn = Number(/rotate\(([\d.]+)/.exec(mark.querySelector("rect").getAttribute("transform"))[1]);
      return [{ name: li.innerText.replace(/\s+/g, " "), at: Math.round(turn / 3.6), text: words.textContent, clear }];
    }),
  );
  const stade = await open("stade", DESK);
  const done = Object.fromEntries(
    await stade
      .locator(".stade-gaps li")
      .evaluateAll((l) => l.map((e) => [e.querySelector(".gap-name").textContent, Number(/(\d+)\s% udført/.exec(e.innerText)[1])])),
  );
  check(
    `Projekter on ${name} marks how much of the work is done, as Stade says it`,
    marks.length === 4 &&
      marks.every((m) => {
        const of = Object.entries(done).find(([project]) => m.name.includes(project));
        return of && Math.abs(of[1] - m.at) <= 1 && m.text.includes(`${of[1]}`) && m.clear;
      }),
    JSON.stringify([marks, done]),
  );
  await stade.context().close();
  await pg.context().close();
}

{
  const pg = await open("projekter");
  const rings = pg.locator(".projects-tiles li");
  const first = pg.locator(".chips button").first();
  const said = flat(await first.innerText());
  await first.click();
  const narrowed = await rings.count();
  check(
    "what costs money is said first, and pressed it narrows to those",
    // 041 went past its budget too, and is closed: a result, and no longer over budget.
    said === "1 over budget" && narrowed === 1,
    `${said}, ${narrowed}`,
  );
  await first.click();
  check("pressed again, every project is back", (await rings.count()) === 8);
  await rings.filter({ hasText: "Strandvejen 12" }).getByRole("button").click();
  await pg.locator(".project-tiles").waitFor();
  check(
    "a ring opens its project, at its own address",
    (await hash(pg)) === "#/projekter/036" && (await title(pg)) === "Strandvejen 12",
    await hash(pg),
  );
  await pg.goBack();
  await rings.first().waitFor();
  check("and back leads to the rings again", (await hash(pg)) === "#/projekter", await hash(pg));

  await pg.getByRole("button", { name: "Vis som ark" }).click();
  await pg.locator("[role=grid]").waitFor();
  await pg.reload();
  await pg.locator("[role=grid]").waitFor();
  check("every figure, as a sheet, is one press away and stays chosen", (await pg.locator(".projects-tiles").count()) === 0);
  await pg.getByRole("button", { name: "Vis som fliser" }).click();
  check("and the tiles one press back", (await rings.count()) === 8);
  await pg.context().close();
}

// A project: its tiles say what its parts say.
{
  const pg = await open("projekter/036");
  const dg = flat(await pg.locator(".tile-dg").innerText());
  const invoiced = flat(await pg.locator(".tile-invoiced").innerText());
  await pg.locator(".tile-dg").click();
  await pg.locator("#ending-title").waitFor();
  const ending = flat(await pg.locator("#ending-title").locator("xpath=ancestor::section[1]").innerText());
  const said = /(\d+,\d)/.exec(dg)?.[1];
  check(
    "the DG's tile leads to Resultat, which says the same DG",
    (await hash(pg)) === "#/projekter/036/resultat" && said !== undefined && ending.includes(`${said} %`),
    `${said}, ${await hash(pg)}`,
  );
  check(
    "only that part is shown",
    (await pg.locator("#costs-title").isVisible()) === false &&
      (await pg.locator("#project-payment-plan").isVisible()) === false &&
      (await pg.locator("#ending-title").isVisible()),
  );
  check("which part it is is marked", flat(await pg.locator(".parts [aria-current]").innerText()) === "Resultat");
  await pg.goBack();
  await pg.locator(".tile-dg").waitFor();
  // Also at once, before the part has settled: it once stayed on the part, under the tiles' address.
  await pg.locator(".tile-dg").click();
  await pg.goBack();
  await pg.locator(".tile-dg").waitFor();
  check("back leads to the tiles", (await hash(pg)) === "#/projekter/036", await hash(pg));
  check("the ring of what is invoiced says a percent", /\d+ %/.test(invoiced), invoiced);

  for (const [word, heading] of [
    ["kalkyle", "#costs-title"],
    ["resultat", "#months-title"],
    // As they were called before 2026-12-25, in links and bookmarks.
    ["omkostninger", "#costs-title"],
    ["maaneder", "#months-title"],
    ["betaling", "#project-payment-plan"],
    ["stade", "#project-stade"],
    ["hold", "#crew-on"],
    ["kilder", "#sources-title"],
  ]) {
    await go(pg, `projekter/036/${word}`);
    await pg.locator(heading).waitFor();
    const folded = await pg.evaluate(() =>
      [...document.querySelectorAll("[data-folded]")].filter((e) => e.checkVisibility()).map((e) => e.dataset.fold),
    );
    check(
      `the part ${word} is reached by its address, its sections open`,
      (await pg.locator(heading).isVisible()) && folded.length === 0,
      folded.join(", "),
    );
  }
  await pg.locator(".parts button").last().click();
  await pg.locator("#ending-title").waitFor();
  check(
    "Alt is all of it on one page",
    (await pg.locator("#months-title").isVisible()) && (await hash(pg)) === "#/projekter/036/alt",
    await hash(pg),
  );
  await pg.context().close();
}

// A panel's buttons are never over its words: on a phone they lay on the figures under them (2026-12-25). Nor is there a
// panel whose cards stand on its lower edge, nor a total that isn't under its amounts.
for (const [name, options] of [
  ["a phone", PHONE],
  ["a tablet held upright", { ...PHONE, viewport: { width: 820, height: 1180 } }],
  ["a computer", DESK],
]) {
  const pg = await open("projekter/036", options);
  const [over, near, buttons] = [[], [], []];
  for (const part of ["kalkyle", "resultat", "betaling", "stade", "hold", "kilder"]) {
    await go(pg, `projekter/036/${part}`);
    const found = await pg.evaluate(() => {
      const seen = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true });
      const words = (root) => {
        const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const all = [];
        while (walk.nextNode()) {
          const el = walk.currentNode.parentElement;
          if (!walk.currentNode.data.trim() || !seen(el) || el.getBoundingClientRect().width < 3) continue;
          const range = document.createRange();
          range.selectNodeContents(walk.currentNode);
          for (const r of range.getClientRects()) if (r.width > 2) all.push([r, walk.currentNode]);
        }
        return all;
      };
      const out = { over: [], near: [], buttons: 0 };
      for (const head of document.querySelectorAll("main [data-fold-head]")) {
        if (!seen(head)) continue;
        const panel = head.parentElement;
        const text = words(panel);
        for (const b of head.querySelectorAll(".fold-rest button, .fold-rest a")) {
          if (!seen(b)) continue;
          out.buttons++;
          const r = b.getBoundingClientRect();
          for (const [t, node] of text)
            if (!b.contains(node) && t.left < r.right - 1 && t.right > r.left + 1 && t.top < r.bottom - 1 && t.bottom > r.top + 1)
              out.over.push(`${b.textContent.trim()} on ${node.data.trim()}`);
        }
        for (const card of panel.querySelectorAll(".cards > *"))
          if (panel.getBoundingClientRect().bottom - card.getBoundingClientRect().bottom < 12) out.near.push(head.innerText);
      }
      return out;
    });
    over.push(...found.over);
    near.push(...found.near);
    buttons.push(found.buttons);
  }
  check(
    `on ${name}, no panel's button lies over its words`,
    over.length === 0 && buttons.some((n) => n > 0),
    over.join(" | ") || buttons.join(", "),
  );
  check(`on ${name}, no panel's cards stand on its edge`, near.length === 0, near.join(" | "));
  await go(pg, "projekter/039/betaling");
  const rights = await pg.evaluate(() =>
    [...document.querySelectorAll(".pp-amount, .pp-total > :last-child")].map((e) => Math.round(e.getBoundingClientRect().right)),
  );
  check(`on ${name}, the payment plan's total is under its amounts`, rights.length > 3 && new Set(rights).size === 1, rights.join(", "));
  await pg.context().close();
}

// Betaling: one plan, drawn as a bar of its instalments, with the Budgetark's as a line that says whether it agrees; and
// Resultat: the answer and its picture, with the figures behind them one press away (the audit of 2026-12-25).
for (const [name, options, most] of [
  // The words of each tab: they were 205 and 218 on a phone, 205 and 237 on a computer.
  ["a phone", PHONE, [100, 155]],
  ["a computer", DESK, [100, 175]],
]) {
  const wordsOf = (pg) => pg.locator(".sections").evaluate((e) => (e.innerText.match(/\S*[\p{L}\p{N}]\S*/gu) ?? []).length);
  const pg = await open("projekter/046/betaling", options);
  const states = await pg.locator(".rate-bar > span").evaluateAll((l) => l.map((e) => [e.dataset.state, e.getBoundingClientRect().width]));
  const listed = await pg.locator(".plan-rates li").evaluateAll((l) => l.map((e) => e.dataset.state));
  const amounts = await pg
    .locator(".plan-rates li > span:nth-child(2)")
    .evaluateAll((l) => l.map((e) => Number(e.innerText.replace(/[^\d,]/g, "").replace(",", "."))));
  const [bar, sum] = [states.reduce((n, s) => n + s[1], 0), amounts.reduce((n, a) => n + a, 0)];
  check(
    `on ${name}, Betaling draws each instalment by its amount and state, as its list has them`,
    states.length > 3 &&
      states.map((s) => s[0]).join() === listed.join() &&
      states.every((s, i) => Math.abs(s[1] / bar - amounts[i] / sum) < 0.02) &&
      listed.includes("overdue"),
    `${listed.join(", ")}; ${amounts.join(", ")}`,
  );
  check(
    `on ${name}, it says what is left and how much is invoiced`,
    /^760\.500(,00)? kr\.$/.test(flat(await pg.locator(".rate-left").innerText())) &&
      flat(await pg.locator(".rate-percent").innerText()) === "57 %",
    `${await pg.locator(".rate-left").innerText()}, ${await pg.locator(".rate-percent").innerText()}`,
  );
  const said = await wordsOf(pg);
  check(`on ${name}, Betaling is at most ${most[0]} words`, said <= most[0], `${said}`);
  const sheet = pg.locator(".pp-sheet");
  check(
    `on ${name}, the Budgetark's plan is one line that says it agrees`,
    (await sheet.getAttribute("open")) === null && flat(await sheet.locator("> summary").innerText()).endsWith("Stemmer"),
    flat(await sheet.locator("> summary").innerText()),
  );
  await sheet.locator("> summary").click();
  check(`on ${name}, and opens to its own instalments`, await sheet.locator(".pp-row").first().isVisible());
  const badMoney = await audit(pg);
  check(`on ${name}, Betaling with it open has no axe violation`, badMoney.length === 0, badMoney.join(" | "));
  // Hold and Stade say one thing and draw it; what is typed waits behind its button (the audit of 2026-12-26).
  await go(pg, "projekter/036/hold");
  await pg.locator(".hours-bars").waitFor();
  await pg.locator(".project-fitters li").first().waitFor();
  const hold = await pg.evaluate(() => {
    const box = (q) => document.querySelector(q)?.getBoundingClientRect();
    const [panel, produced, over] = [
      box(".hours-panel"),
      box('.hours-bars [data-of="produced"] .bg-series-earned'),
      box(".hours-bars .scale-over"),
    ];
    const seen = (q) => document.querySelector(q)?.checkVisibility() ?? false;
    return {
      inside: produced.left - panel.left >= 12 && panel.right - over.right >= 12,
      meets: Math.abs(produced.right - over.left),
      share: over.width / produced.width,
      forms: [seen(".phase-form"), seen(".add-fitter"), seen(".hours-figures")],
      says: [...document.querySelectorAll(".hours-bars .scale-says")].map((e) => e.textContent),
      sum: document.querySelector(".fitters-sum").textContent,
    };
  });
  check(
    `on ${name}, Hold draws the hours used past the hours produced, on one scale`,
    hold.inside &&
      hold.meets < 1 &&
      Math.abs(hold.share - 196 / 1153) < 0.01 &&
      hold.says.join("|") === "budget 1.240 t|196 t over det producerede",
    JSON.stringify(hold),
  );
  check(`on ${name}, and no form or budget share is in the way`, hold.forms.every((x) => !x) && !hold.sum.includes("%"), hold.sum);
  await pg.locator(".phase-changing").click();
  check(
    `on ${name}, Skift fase opens it with the choice in hand`,
    (await pg.locator(".phase-form").isVisible()) && (await pg.evaluate(() => document.activeElement?.classList.contains("phase-choice"))),
  );
  await pg.locator(".fitter-adding").click();
  check(`on ${name}, and Sæt på the one for the crew`, await pg.locator(".add-fitter").isVisible());
  const badHold = await audit(pg);
  check(`on ${name}, Hold with both open has no axe violation`, badHold.length === 0, badHold.join(" | "));
  await go(pg, "projekter/036/stade");
  await pg.locator(".stade-says").waitFor();
  await pg.locator(".firms-says").waitFor();
  const stadeTab = [flat(await pg.locator(".stade-says").innerText()), flat(await pg.locator(".firms-says").innerText())];
  check(
    `on ${name}, Stade says how far and what is not invoiced, then what waits for a decision`,
    stadeTab.join("|") === "95 % udført, 90 t kr. ikke faktureret|219 t kr. til beslutning" &&
      (await pg.locator("main .kpi:visible").count()) === 0,
    stadeTab.join(" | "),
  );
  await go(pg, "projekter/036/resultat");
  const [n, figures, drawn] = [await wordsOf(pg), await pg.locator(".ending-figures").isVisible(), await pg.locator(".bridge-row").count()];
  check(
    `on ${name}, Resultat opens on its picture, in at most ${most[1]} words, the figures behind it folded`,
    n <= most[1] && !figures && drawn > 4,
    `${n} words`,
  );
  // Sold, spent and invoiced on one scale: the same budget line through the sale and what is spent, the overrun past it.
  const scale = await pg.locator(".one-scale").evaluate((e) => {
    const box = (q) => e.querySelector(q).getBoundingClientRect();
    const [costs, db, spent, over, invoiced] = [".scale-costs", ".scale-db", ".scale-spent", ".scale-over", ".scale-invoiced"].map(box);
    const lines = [...e.querySelectorAll(".scale-budget")].map((l) => l.getBoundingClientRect().left);
    return {
      whole: db.right - costs.left,
      over: over.width,
      invoiced: invoiced.width,
      line: Math.max(...lines.map((x) => Math.abs(x - over.left)), Math.abs(spent.right - over.left), Math.abs(db.left - over.left - 1)),
      says: [...e.querySelectorAll(".scale-says")].map((x) => x.textContent),
    };
  });
  check(
    `on ${name}, Hvor projektet står is three bars on one scale, the overrun past the budget's line`,
    scale.line < 1.6 &&
      Math.abs(scale.over / scale.whole - 50_827 / 1_884_000) < 0.004 &&
      Math.abs(scale.invoiced / scale.whole - 1_700_000 / 1_884_000) < 0.004 &&
      scale.says.join("|") === "budget 1.520.000 · DB 364.000|50.827 over budget|184.000 mangler",
    JSON.stringify(scale),
  );
  await pg.locator(".ending-rule > details > summary").click();
  check(`on ${name}, and they are one press away`, await pg.locator(".ending-figures").isVisible());
  await pg.context().close();
}

// Every place's name is whole on a tablet held upright, whatever is said beside it.
{
  const pg = await open("tidslinje", { ...PHONE, viewport: { width: 820, height: 1180 } });
  const cut = [];
  for (const place of ["tidslinje", "bemanding", "tilbud", "kalkulationer", "underentreprenoerer", "timer", "regneark", "noegletal"]) {
    await go(pg, place);
    if (await pg.locator("main h1").evaluate((e) => e.scrollWidth > e.clientWidth + 1)) cut.push(place);
  }
  check("on a tablet, every place's name is whole", cut.length === 0, cut.join(", "));
  await pg.context().close();
}

// The line through the months: by keyboard, and dragged.
{
  const pg = await open("projekter/036");
  const line = pg.getByRole("slider", { name: "Måned" });
  const at = () => line.getAttribute("aria-valuetext");
  const shown = async () => flat(await pg.locator(".tile-months .months > div").first().innerText());
  const [now, amounts] = [await at(), await shown()];
  await line.focus();
  await pg.keyboard.press("ArrowLeft");
  await pg.keyboard.press("ArrowLeft");
  const before = await at();
  check(
    "the arrows move the line a month at a time, and the amounts follow",
    /^november 2026/.test(now) && /^september 2026/.test(before) && (await shown()) !== amounts,
    `${now} → ${before}`,
  );
  await pg.keyboard.press("Home");
  const first = await at();
  await pg.keyboard.press("End");
  check("Home and End go to the first month and the last", /^april 2026/.test(first) && (await at()) === now, first);
  const box = await pg.locator(".tile-months .months-hold").boundingBox();
  await pg.mouse.move(box.x + box.width - 20, box.y + 40);
  await pg.mouse.down();
  await pg.mouse.move(box.x + box.width / 2, box.y + 40, { steps: 6 });
  await pg.mouse.up();
  check(
    "dragged, the line follows the pointer, and the page stays where it is",
    (await at()) !== now && (await hash(pg)) === "#/projekter/036",
    await at(),
  );
  await pg.context().close();
}

/** Every place in the menu. */
const EVERY = [
  "i-dag",
  "projekter",
  "tidslinje",
  "noegletal",
  "bemanding",
  "tillaeg",
  "regneark",
  "tilbud",
  "kalkulationer",
  "budgetter",
  "betalingsplaner",
  "stade",
  "timer",
  "underentreprenoerer",
  "datakilder",
  "indstillinger",
  "fejl-i-budgetark",
];
// A phone: the places under the thumb, the title kept in sight, every name whole.
{
  const pg = await open("projekter/036", PHONE);
  const n = await words(pg);
  check("a phone's first screen of a project is pictures: at most 45 words", n <= 45, `${n}`);
  await pg.evaluate(() => scrollTo(0, 500));
  await pg.locator(".topbar").waitFor();
  check("scrolled, the strip says the project", flat(await pg.locator(".topbar").innerText()) === "Strandvejen 12");
  await pg.locator(".topbar button").click();
  await pg.locator(".projects-tiles").waitFor();
  check("and leads back to the projects", (await hash(pg)) === "#/projekter", await hash(pg));
  const bar = pg.locator(".tabbar");
  for (const [name, to] of [
    ["I dag", "#/i-dag"],
    ["Tidslinje", "#/tidslinje"],
    ["Økonomi", "#/noegletal"],
    ["Projekter", "#/projekter"],
  ]) {
    await bar.getByRole("button", { name }).tap();
    await pg.waitForTimeout(250);
    check(
      `${name} is one tap away`,
      (await hash(pg)) === to && (await bar.locator("[aria-current]").getAttribute("aria-label")) === name,
      await hash(pg),
    );
  }
  const small = await bar
    .locator("button")
    .evaluateAll((l) => l.filter((b) => b.getBoundingClientRect().height < 44 || b.getBoundingClientRect().width < 44).length);
  check("every button in the bar is a finger's size", small === 0, `${small}`);
  await bar.getByRole("button", { name: "Åbn menuen" }).tap();
  await pg.waitForTimeout(350);
  const sheet = pg.locator("#places-drawer");
  check(
    "the menu comes up from the foot with every place",
    (await sheet.isVisible()) && (await sheet.getByRole("button", { name: "Bemanding" }).isVisible()),
  );
  await sheet.getByRole("button", { name: "Bemanding" }).tap();
  await pg.waitForTimeout(400);
  check("a place chosen there opens, and the sheet goes", (await hash(pg)) === "#/bemanding" && !(await sheet.isVisible()), await hash(pg));

  const cut = [];
  const wide = [];
  for (const place of EVERY) {
    await go(pg, place);
    if (await pg.locator("main h1").evaluate((e) => e.scrollWidth > e.clientWidth + 1)) cut.push(place);
    if ((await over(pg, 390)) > 0) wide.push(place);
  }
  check("no page's name is cut on a phone", cut.length === 0, cut.join(", "));
  check("no page is wider than a phone", wide.length === 0, wide.join(", "));
  await pg.context().close();

  // An upright tablet has a phone's bar of places and a computer's buttons beside the name (Bemanding's was cut by them).
  const tablet = await open("projekter", { ...PHONE, viewport: { width: 820, height: 1180 } });
  const lost = [];
  for (const place of EVERY) {
    await go(tablet, place);
    if (await tablet.locator("main h1").evaluate((e) => e.scrollWidth > e.clientWidth + 1)) lost.push(place);
  }
  check("nor on a tablet held upright", lost.length === 0, lost.join(", "));
  await tablet.context().close();
}

// What a finger does as it scrolls (the owner's recording of 2026-12-24): the page behind the open menu stays where it is, a
// chart scrolled past isn't touched, and a place opens at its top. The gestures are the browser's own, which only Chrome's
// protocol makes: Playwright's WebKit has no such thing, so it is left out there.
if (ENGINE === "chromium") {
  const pg = await open("betalingsplaner", { ...PHONE, viewport: { width: 393, height: 705 } });
  const cdp = await pg.context().newCDPSession(pg);
  const swipe = async (x, y, yDistance, xDistance = 0) => {
    await cdp.send("Input.synthesizeScrollGesture", { x, y, xDistance, yDistance, gestureSourceType: "touch", speed: 1200 });
    await pg.waitForTimeout(250);
  };
  const page = () => pg.evaluate(() => Math.round(scrollY));
  const sheet = pg.locator("#places-drawer");
  await swipe(200, 500, -300);
  const was = await page();
  await pg.locator(".tabbar").getByRole("button", { name: "Åbn menuen" }).tap();
  await pg.waitForTimeout(400);
  const box = await sheet.boundingBox();
  const top = box?.y ?? 0;
  const first = await sheet.getByRole("button", { name: "I dag" }).boundingBox();
  check("the menu opens with its first place in sight", (first?.y ?? 0) >= top, `${first?.y}`);
  const list = await pg.locator("#places").evaluate((e) => e.parentElement.clientHeight);
  check("the places have most of the menu", list > (box?.height ?? 0) * 0.75, `${list} of ${box?.height}`);
  await swipe(200, 30, 250);
  await swipe(200, top + 25, 250);
  await swipe(200, top + 300, 250);
  await swipe(200, top + 300, 250);
  check(
    "a finger on the menu, or beside it, never scrolls the page behind",
    was > 200 && (await page()) === was,
    `${was} → ${await page()}`,
  );
  await swipe(200, top + 400, -900);
  await swipe(200, top + 400, -300);
  const last = await sheet.getByRole("button", { name: "Indstillinger" }).boundingBox();
  const bar = await pg.locator(".tabbar").boundingBox();
  check(
    "the menu scrolls to its last place, clear of the bar, and the page stays",
    (last?.y ?? 999) + (last?.height ?? 0) <= (bar?.y ?? 0) && (await page()) === was,
    `${last?.y} ${bar?.y}`,
  );

  await go(pg, "projekter");
  const line = pg.locator(".months-hold");
  const month = () => pg.locator(".months-knob").getAttribute("aria-valuenow");
  await line.scrollIntoViewIfNeeded();
  const newest = await month();
  const middle = async () => {
    const b = await line.boundingBox();
    return { x: (b?.x ?? 0) + (b?.width ?? 0) / 2, y: (b?.y ?? 0) + 60 };
  };
  const before = await page();
  let m = await middle();
  await swipe(m.x, m.y, 200);
  check("scrolling with a finger on the line leaves its month", (await page()) !== before && (await month()) === newest, await month());
  await line.scrollIntoViewIfNeeded();
  m = await middle();
  await swipe(m.x, m.y, 0, -80);
  check("a finger across it moves the month", (await month()) !== newest, await month());
  m = await middle();
  await pg.touchscreen.tap(40, m.y);
  await pg.waitForTimeout(100);
  check("and a press on it does", Number(await month()) <= 1, await month());

  await go(pg, "tidslinje");
  const plot = pg.locator("ul:has(> .column)").first();
  await plot.scrollIntoViewIfNeeded();
  const p = await plot.boundingBox();
  const spans = () => pg.locator(".months-span").count();
  const x = (p?.x ?? 0) + (p?.width ?? 0) * 0.6;
  await swipe(x, (p?.y ?? 0) + 60, 180, 24);
  check("scrolling past the months, a little to the side, takes none", (await spans()) === 0, `${await spans()}`);
  await plot.scrollIntoViewIfNeeded();
  const q = await plot.boundingBox();
  await swipe(x, (q?.y ?? 0) + 60, 0, -90);
  check("a finger across them takes them", (await spans()) === 1, `${await spans()}`);

  // A table wider than the phone scrolls sideways only: a pixel too much in its height had it take the first swipe.
  await go(pg, "projekter/036");
  const wide = await pg.evaluate(() => {
    const box = document.createElement("div");
    box.className = "overflow-x-auto";
    box.id = "wide-box";
    box.style.height = "300px";
    const inner = document.createElement("div");
    inner.style.cssText = "width: 900px; height: 302px";
    box.append(inner);
    document.querySelector("main").prepend(box);
    scrollTo(0, 0);
    const b = box.getBoundingClientRect();
    return b.top + 200;
  });
  await swipe(200, wide, -130);
  check("a swipe up over something that scrolls sideways moves the page", (await page()) > 90, `${await page()}`);
  await pg.evaluate(() => scrollTo(0, 0));
  await swipe(200, wide, 0, -150);
  const side = await pg.locator("#wide-box").evaluate((e) => e.scrollLeft);
  check("and one to the side moves that", side > 90, `${side}`);

  // The browser putting the last page's scroll back, as the owner's phone did with its own bar sliding in.
  await go(pg, "projekter");
  await pg.evaluate(() => scrollTo(0, 420));
  await pg.waitForTimeout(100);
  await pg.evaluate(() => {
    const at = scrollY;
    const opened = setInterval(() => {
      if (document.querySelector("main h1")?.textContent !== "Tidslinje") return;
      clearInterval(opened);
      setTimeout(() => {
        scrollTo(0, at);
        window.putBack = scrollY;
      }, 60);
    }, 16);
  });
  await pg.locator(".tabbar").getByRole("button", { name: "Tidslinje" }).tap();
  await pg.waitForTimeout(500);
  const putBack = await pg.evaluate(() => window.putBack);
  check(
    "a place opens at its top though the browser puts the last one's scroll back",
    putBack > 200 && (await page()) === 0,
    `${putBack} → ${await page()}`,
  );
  await swipe(200, 500, -300);
  check("and scrolls as ever", (await page()) > 200, `${await page()}`);
  await pg.context().close();
}

// The records' places open the same way: a large figure or two, a picture for each project or record, and the list one press
// away, there and back.
const RECORDS = [
  // [the address, what it opens on, a mark of its list, the most words on a phone's first screen]
  ["betalingsplaner", ".plans-rings li", ".plans-rings", 60],
  ["stade", ".stade-gaps li", ".stade-gaps", 60],
  ["noegletal", ".kf-tiles .tile", ".kf-tiles", 50],
  ["underentreprenoerer", ".ue-bars li", ".ue-bars", 90],
  ["tillaeg", ".change-stages li", ".change-stages", 90],
  ["kalkulationer", ".stages li", ".stages", 60],
  ["timer", ".hours-people li", ".hours-people", 50],
  ["tilbud", ".quote-tiles .tile", ".quote-tiles", 65],
  ["budgetter", ".budgets-lead .tile", null, 90],
];
// The sale is looked at, not only read (the audit of 2026-12-24): the year's hit rate, months and reasons under Tilbud's tiles, and
// each calculation's size as a bar. And four rings are never three and one alone.
for (const [name, options] of [
  ["a computer", DESK],
  ["a phone", PHONE],
  ["the narrowest phone", { ...PHONE, viewport: { width: 320, height: 568 } }],
  ["a tablet", { ...PHONE, viewport: { width: 820, height: 1180 } }],
]) {
  const pg = await open("tilbud", options);
  const rate = flat(await pg.locator(".quotes-rate").innerText());
  check(
    `Tilbud on ${name} shows the hit rate as a ring`,
    /62 % 8 af 13/.test(rate) && (await pg.locator(".quotes-rate svg circle").count()) === 2,
    rate,
  );
  const out = await pg.locator(".quotes-year section, .quotes-year button").evaluateAll((l) =>
    l.flatMap((box) => {
      const b = box.getBoundingClientRect();
      return [...box.querySelectorAll("svg text, svg path, li span")]
        .map((e) => [e.textContent.slice(0, 20), e.getBoundingClientRect()])
        .filter(([, r]) => r.width > 0 && (r.right > b.right - 6 || r.left < b.left + 6))
        .map(([t, r]) => `${t} ${Math.round(r.right - b.right)}`);
    }),
  );
  check(`…and its pictures stay inside their tiles`, out.length === 0, out.slice(0, 4).join(", "));
  // Each offer is seen: a piece of the ring for each decided, and a part of a stage's bar for each in it.
  const pieces = await pg
    .locator(".quotes-rate .ring-pieces")
    .evaluate((e) => e.getAttribute("stroke-dasharray").split(" ").length / 2 - 1);
  const parts = await pg
    .locator(".quote-tiles .tile")
    .evaluateAll((l) => l.map((e) => e.querySelectorAll(".tile-parts > span").length || e.querySelectorAll(".tile-whose").length));
  check(
    `…each offer is a piece of its own ${name}`,
    pieces === 8 && parts.join() === "2,2,1,8,5",
    `${pieces} of the ring, ${parts.join()}`,
  );
  await pg.locator(".quotes-rate").click();
  check("…pressed, the ring opens every figure", await pg.locator(".quotes-where").isVisible());

  await go(pg, "kalkulationer");
  const off = await pg.locator(".stages li").evaluateAll((l) => {
    const all = l
      .map((e) => {
        const bar = e.querySelector(".card-size");
        const amount = Number([...e.querySelectorAll("span")].find((s) => /^[\d.]+$/.test(s.textContent))?.textContent.replace(/\./g, ""));
        return bar ? { amount, drawn: bar.getBoundingClientRect().width / bar.parentElement.getBoundingClientRect().width } : null;
      })
      .filter(Boolean);
    const most = Math.max(...all.map((a) => a.amount));
    return { n: all.length, off: all.filter((a) => Math.abs(a.drawn - Math.max(0.04, a.amount / most)) > 0.02).length };
  });
  check("each calculation's bar is as long as its price beside the dearest", off.n >= 15 && off.off === 0, JSON.stringify(off));

  for (const [place, rings] of [["betalingsplaner", ".plans-rings li"]]) {
    await go(pg, place);
    const rows = await pg.locator(rings).evaluateAll((l) => {
      const by = {};
      for (const e of l) by[Math.round(e.getBoundingClientRect().top)] = (by[Math.round(e.getBoundingClientRect().top)] ?? 0) + 1;
      return Object.values(by);
    });
    check(`${place}'s four rings leave none alone on ${name}`, rows.length > 0 && new Set(rows).size === 1, rows.join("+"));
  }
  await pg.context().close();
}

// The last pages that were only text (the audit of 2026-12-24): where the figures come from, what to fix, and where a workbook begins.
for (const [name, options] of [
  ["a computer", DESK],
  ["a phone", PHONE],
  ["the narrowest phone", { ...PHONE, viewport: { width: 320, height: 568 } }],
]) {
  const pg = await open("datakilder", options);
  const drawn = await pg.locator(".pairing-picture").evaluate((e) => {
    const [economic, sheet, ...parts] = [...e.children].map((c) => c.getBoundingClientRect());
    const over = (field, part) =>
      part.left >= field.left - 1 && part.right <= field.right + 1 && part.top >= field.top - 1 && part.bottom <= field.bottom + 1;
    return {
      counts: [...e.querySelectorAll("p span:first-child")].map((s) => s.textContent).join(),
      // Where each part lies: in e-conomic's field, in the Budgetarks', or in both.
      fields: parts.map((r) => `${over(economic, r) ? "e" : ""}${over(sheet, r) ? "b" : ""}`).join(),
      filled: [...e.children].slice(0, 2).every((c) => !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(c).backgroundColor)),
      cut: [...e.querySelectorAll(".pairing-project")].filter((c) => c.getBoundingClientRect().right > e.getBoundingClientRect().right)
        .length,
    };
  });
  check(
    `Datakilder on ${name}: a project both know lies where the two fields meet, the others in one`,
    drawn.counts === "1,6,1" && drawn.fields === "e,eb,b" && drawn.filled && drawn.cut === 0,
    JSON.stringify(drawn),
  );
  const said = flat(await pg.locator(".sources-view").innerText());
  check(
    "…and a screen reader is told the same in words",
    said.includes("6 projekter har både") && said.includes("intet e-conomic-projekt: 044"),
    said.slice(-260),
  );
  await pg.locator(".pairing-project", { hasText: "044" }).click();
  await pg
    .getByRole("heading", { level: 1, name: /Nørre Allé 7/ })
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  check(
    "…pressed, a project opens, with the way back to Datakilder",
    /Nørre Allé 7/.test(flat(await pg.locator("h1").first().innerText())),
    flat(await pg.locator("h1").first().innerText()),
  );

  await go(pg, "fejl-i-budgetark");
  const papers = await pg.locator(".sheet-papers button .sr-only").allInnerTexts();
  check(
    `Fejl i Budgetark on ${name}: every sheet is a page, the one to fix first`,
    papers.length === 7 &&
      papers[0] === "039 Amagerbrogade 140: 1 ting at rette" &&
      papers.slice(1).every((s) => s.endsWith("intet at rette")),
    papers.join(" | "),
  );
  const spot = await pg.locator(".cell-spot").evaluate((e) => {
    const at = e.querySelector(".cell-spot-at").getBoundingClientRect();
    const head = (text) => [...e.children].find((c) => c.textContent === text)?.getBoundingClientRect();
    const [, column, row] = /^([A-Z]+)(\d+)$/.exec(e.dataset.cell);
    return {
      cell: e.dataset.cell,
      under: Math.abs((head(column)?.left ?? -99) - at.left) < 1,
      beside: Math.abs((head(row)?.top ?? -99) - at.top) < 1,
    };
  });
  check(
    "…and the cell is drawn under its column and beside its row",
    spot.cell === "G13" && spot.under && spot.beside,
    JSON.stringify(spot),
  );
  await pg
    .locator(".to-fix")
    .getByRole("button", { name: /^Vis ark/ })
    .click();
  check(
    "…with the sheet itself one press away",
    await pg
      .locator(".sheet-viewer")
      .waitFor({ timeout: 8000 })
      .then(
        () => true,
        () => false,
      ),
  );
  await pg.keyboard.press("Escape");

  await go(pg, "regneark");
  const starts = await pg.locator(".start-tile").allInnerTexts();
  check(
    `Regneark on ${name} begins with three pictures`,
    starts.map(flat).join("|") === "Åbn Excel|Nyt regneark|Åbn et eksempel",
    starts.join("|"),
  );
  const [chooser] = await Promise.all([
    pg.waitForEvent("filechooser", { timeout: 4000 }).catch(() => null),
    pg.getByRole("button", { name: "Åbn Excel" }).click(),
  ]);
  check("…the first asks for a file", chooser !== null);
  await pg.getByRole("button", { name: "Nyt regneark" }).click();
  check(
    "…and a new one opens at once",
    await pg
      .locator("#workbook-sheet")
      .waitFor({ timeout: 8000 })
      .then(
        () => true,
        () => false,
      ),
  );
  await pg.context().close();
}

/** The names and states on tiles that end in an ellipsis, or have a word broken in two: a street's name is never split to fit. What
 * only a screen reader is told is a pixel wide, and is left out. */
const clipped = (pg) =>
  pg.locator("main .tile-name, main .tile-name span, main .tile .state-chip span, main .whole-name").evaluateAll((l) => {
    const split = (e) => {
      const text = e.firstChild;
      if (text?.nodeType !== Node.TEXT_NODE) return false;
      return [...text.data.matchAll(/\p{L}+/gu)].some((m) => {
        const range = document.createRange();
        range.setStart(text, m.index);
        range.setEnd(text, m.index + m[0].length);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1;
      });
    };
    const lost = (e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 3 || split(e);
    return [
      ...new Set(l.filter((e) => e.clientWidth > 1 && !e.closest(".sr-only") && lost(e)).map((e) => e.textContent.trim().slice(0, 40))),
    ];
  });
/** Each project's ring: whether its tile is highlighted, and whether it says more than 100 %. */
const highlights = (pg) =>
  pg.locator(".projects-tiles li .tile").evaluateAll((l) => {
    const probe = document.createElement("i");
    probe.style.background = "var(--bad-wash)";
    document.body.append(probe);
    const wash = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return l.map((t) => [getComputedStyle(t).backgroundColor === wash, Number(/(\d+)\s%/.exec(t.textContent)?.[1] ?? 0) > 100]);
  });
/** The discs with no icon, or with no word beside them: a state told by its colour alone. */
const bare = (pg) =>
  pg.locator("main .tone-disc").evaluateAll((l) =>
    l
      .filter((d) => {
        const by = d.closest("button, li, .tile");
        const says = `${by?.textContent ?? ""} ${by?.getAttribute("aria-label") ?? ""}`;
        return !d.querySelector("svg") || !/\p{L}{2}/u.test(says);
      })
      .map((d) => d.dataset.tone),
  );
/** The tiles whose words or pictures reach past them. */
const burst = (pg) =>
  pg.locator("main .tile").evaluateAll((l) =>
    l
      .filter((tile) => {
        const box = tile.getBoundingClientRect();
        return [...tile.querySelectorAll("*")].some((e) => {
          // A drawing's own box, not its strokes: Firefox measures an arc's box wider than what is drawn.
          if (e.closest(".flow-picks, .months, .sr-only") || e.ownerSVGElement) return false;
          const r = e.getBoundingClientRect();
          return r.width > 0 && (r.right > box.right + 1 || r.left < box.left - 1 || r.bottom > box.bottom + 1);
        });
      })
      .map((tile) => tile.textContent.trim().slice(0, 40)),
  );
for (const [name, options] of [
  ["a phone", PHONE],
  ["a 320 px phone", { ...PHONE, viewport: { width: 320, height: 640 } }],
  ["a tablet held upright", { ...PHONE, viewport: { width: 820, height: 1180 } }],
  ["a desktop", DESK],
]) {
  const pg = await open("projekter", options);
  const wrong = [];
  const wordy = [];
  const cut = [];
  for (const [place, tile, , most] of RECORDS) {
    await go(pg, place);
    await pg.locator(tile).first().waitFor();
    const [out, wide] = [await burst(pg), await over(pg, options.viewport.width)];
    if (out.length > 0 || wide > 0) wrong.push(`${place}: ${wide}, ${out.join("; ")}`);
    const n = await words(pg);
    if (n > most) wordy.push(`${place} ${n}`);
    const lost = await clipped(pg);
    if (lost.length > 0) cut.push(`${place}: ${lost.join(", ")}`);
  }
  check(`on ${name} the records' places open on tiles, each holding what is on it`, wrong.length === 0, wrong.join(" | "));
  check(`on ${name} no name or state on a tile is cut`, cut.length === 0, cut.join(" | "));
  if (name === "a phone") check("and their first screens are pictures, with few words", wordy.length === 0, wordy.join(", "));
  await pg.context().close();
}

// On a phone the figures are a list; on a computer a sheet, where the place has one (grid-checks.mjs).
for (const [name, options] of [
  ["a phone", PHONE],
  ["a desktop", DESK],
]) {
  const pg = await open("projekter", options);
  const stuck = [];
  for (const [place, tile, gone] of RECORDS) {
    if (gone === null || place === "tilbud") continue;
    await go(pg, place);
    await pg.locator(tile).first().waitFor();
    await pg.getByRole("button", { name: name === "a phone" ? "Vis som liste" : /^Vis som (ark|liste)$/ }).click();
    await go(pg, place);
    const kept = (await pg.locator(gone).count()) === 0;
    await pg.getByRole("button", { name: "Vis som fliser" }).click();
    await pg.locator(tile).first().waitFor();
    if (!kept) stuck.push(place);
  }
  check(`each keeps the figures once chosen on ${name}, and gives the tiles back`, stuck.length === 0, stuck.join(", "));
  await pg.context().close();
}

{
  const pg = await open("stade");

  // Stade: a figure is a filter.
  await go(pg, "stade");
  const rings = pg.locator(".stade-gaps li");
  const all = await rings.count();
  await pg.locator(".stade-under").click();
  const behind = await rings.allInnerTexts();
  check(
    "Ikke faktureret shows the projects behind, and only those",
    behind.length > 0 && behind.length < all && behind.every((x) => /ikke faktureret/.test(x)),
    behind.map(flat).join("; "),
  );
  await pg.locator(".stade-under").click();
  check("pressed again, every project is back", (await rings.count()) === all);

  // Nøgletal: a tile opens its section of the list, and back leads to the tiles.
  await go(pg, "noegletal");
  await pg.locator(".kf-invoiced").click();
  await pg.locator("#kf-months").waitFor();
  check("a figure opens its section", (await pg.locator(".kf-tiles").count()) === 0 && (await pg.locator("#kf-months").isVisible()));
  await pg.goBack();
  await pg.locator(".kf-tiles").waitFor();
  check("and back leads to the tiles, at Nøgletal", (await hash(pg)) === "#/noegletal", await hash(pg));

  await pg.locator(".kf-look-tile").click();
  await pg.locator("#kf-look").waitFor();
  await pg.waitForTimeout(800);
  const marked = flat(await pg.locator('nav[aria-label="Afsnit"] [aria-current]').innerText());
  check("the section led to is the one marked in the bar", marked === "At se på", marked);

  // Underentreprenører: a firm's bar opens it, and back leads to the bars.
  await go(pg, "underentreprenoerer");
  const firm = pg.locator(".ue-bars li").first();
  await firm.getByRole("button").click();
  await pg.locator(".ue-bars").waitFor({ state: "detached" });
  await pg.goBack();
  await pg.locator(".ue-bars").waitFor();
  check("a firm's bar opens it, and back leads to the bars", (await hash(pg)) === "#/underentreprenoerer", await hash(pg));

  // Kalkulationer: a stage is a filter.
  await go(pg, "kalkulationer");
  const cards = pg.locator(".stages li");
  const every = await cards.count();
  const lost = pg.locator(".stages-lead").getByRole("button", { name: /^Tabt/ });
  await lost.click();
  const shown = await cards.allInnerTexts();
  check(
    "a stage's tile shows its calculations, and says it is pressed",
    shown.length === 5 &&
      shown.length < every &&
      (await pg.locator(".stages .stage").evaluateAll((l) => l.map((e) => e.getAttribute("aria-label")).join())) === "Tabt" &&
      (await lost.getAttribute("aria-pressed")) === "true",
    `${shown.length} of ${every}`,
  );
  await lost.click();
  check("pressed again, every stage is back", (await cards.count()) === every && every === 18, `${await cards.count()} of ${every}`);

  // Tilbud: a quote dropped on a stage's tile moves there, and can be taken back.
  await go(pg, "tilbud");
  const stage = (at) => pg.locator(`.quote-tiles [data-stage="${at}"]`);
  await stage("draft").getByRole("button").click();
  const before = flat(await stage("sent").innerText());
  const quote = pg.locator("main [draggable=true]").first();
  await quote.dragTo(stage("sent"));
  await pg.getByRole("button", { name: /^Fortryd/ }).waitFor();
  check("a quote dropped on a stage's tile goes there", flat(await stage("sent").innerText()) !== before, before);
  await pg.getByRole("button", { name: /^Fortryd/ }).click();
  await pg.waitForTimeout(400);
  check("and Fortryd takes it back", flat(await stage("sent").innerText()) === before, flat(await stage("sent").innerText()));

  // Timer: what is late first, and the way to it; a person's days open their month; back again.
  await go(pg, "timer");
  const person = pg.locator(".hours-people li").first();
  check(
    "people stand by name, never by hours",
    (await pg.locator(".hours-people li").evaluateAll((l) => l.map((x) => x.dataset.person).join())) ===
      "Ahmed Rahimi,Mads Kjær,Nora Bech,Peter Holm,Sara Lind",
  );
  await pg.locator(".hours-look-tile").click();
  await pg.locator("#hours-look").waitFor();
  await pg.goBack();
  await person.waitFor();
  check("At se på leads to what was found, and back to the tiles", (await hash(pg)) === "#/timer", await hash(pg));
  await pg.locator(".hours-late").click();
  await pg.locator(".hours-waiting").waitFor();
  check(
    "what is late opens its own month, with what waits there in ink",
    /November 2026/.test(await pg.locator(".view-actions, header, main").first().innerText()) &&
      (await pg.locator(".hours-late").count()) === 0,
  );
  await person.getByRole("button").click();
  await pg.locator(".hours-people").waitFor({ state: "detached" });
  check("a person's tile opens their month", /Ahmed Rahimi/.test(await pg.locator("main").innerText()));
  await pg.context().close();
}

// What a tile leads to, on a phone: the section itself, not the chart above it that came after it; a plan's answer first.
{
  const pg = await open("noegletal", PHONE);
  await pg.locator(".kf-look-tile").click();
  await pg.locator("#kf-look").waitFor();
  await pg.waitForTimeout(1500);
  const top = await pg.locator("#kf-look").evaluate((e) => Math.round(e.getBoundingClientRect().top));
  check("At se på is at the top once the charts above it are drawn", top >= 0 && top < 200, `${top}`);
  await pg.evaluate(() => window.dispatchEvent(new WheelEvent("wheel")));

  await go(pg, "betalingsplaner");
  await pg.locator(".plans-rings button").first().click();
  await pg.locator(".payment-plan-editor dl").waitFor();
  const order = await pg.evaluate(() => {
    const y = (q) => document.querySelector(`.payment-plan-editor ${q}`).getBoundingClientRect().top;
    return [y("dl.kpis"), y("#payment-plan-rows"), y("[data-fix=vat]")];
  });
  check(
    "a plan opens on what is left to invoice, then its instalments, then what it is made from",
    order[0] < 300 && order[0] < order[1] && order[1] < order[2],
    order.map(Math.round).join(", "),
  );
  const slim = [];
  for (const place of ["tilbud", "timer", "stade", "tillaeg", "kalkulationer"]) {
    await go(pg, place);
    slim.push(
      ...(await pg
        .locator(".page-bar .view-actions button")
        .evaluateAll((l) =>
          l.filter((b) => b.checkVisibility() && b.getBoundingClientRect().width < 40).map((b) => b.getAttribute("aria-label")),
        )),
    );
  }
  check("the buttons beside a page's name are a finger wide", slim.length === 0, slim.join(", "));
  await pg.context().close();
}

// In English, the same, and DKK where there is a currency.
{
  const pg = await open("projekter/036", PHONE, "light", "en");
  const text = flat(await pg.locator("main").innerText());
  check(
    "in English the tiles are English, the money in DKK",
    /Invoiced/.test(text) && !/\bkr\.|Faktureret|Betaling/.test(text),
    text.slice(0, 160),
  );
  const danish = [];
  for (const [place, tile] of RECORDS) {
    await go(pg, place);
    await pg.locator(tile).first().waitFor();
    const tiles = (await pg.locator("main .tile").allInnerTexts()).map(flat).join(" | ");
    const found = /\bkr\.|Faktureret|faktureret|Mangler|mangler|bagud|forud|Forfalden|Godkend|Tabt|Vundet|Timer|\bUden\b|\bikke\b/.exec(
      tiles,
    );
    if (found) danish.push(`${place}: ${found[0]}`);
  }
  check("and so are the records' tiles", danish.length === 0, danish.join(", "));
  await pg.context().close();
}

// What asks for something is told by a colour, an icon and a word together.
{
  const pg = await open("projekter", PHONE);
  const alone = [];
  let discs = 0;
  for (const place of ["projekter", "projekter/036", "i-dag", ...RECORDS.map(([p]) => p)]) {
    await go(pg, place);
    discs += await pg.locator("main .tone-disc").count();
    const found = await bare(pg);
    if (found.length > 0) alone.push(`${place}: ${found.join(", ")}`);
  }
  check("no state is told by its colour alone", discs > 20 && alone.length === 0, `${discs} discs ${alone.join(" | ")}`);
  await go(pg, "projekter");
  const lit = await highlights(pg);
  check(
    "a project past its budget is highlighted, and no other",
    lit.some(([on]) => on) && lit.every(([on, past]) => on === past),
    JSON.stringify(lit),
  );
  await pg.context().close();
}

for (const theme of ["light", "dark"]) {
  for (const [name, options] of [
    ["a phone", PHONE],
    ["a desktop", DESK],
  ]) {
    const pg = await open("projekter", options, theme);
    for (const place of ["projekter", "projekter/036", "projekter/036/betaling", "i-dag", ...RECORDS.map(([p]) => p), "indstillinger"]) {
      if (place !== "projekter") await go(pg, place);
      const found = await audit(pg);
      check(`axe finds nothing on ${place} on ${name} (${theme})`, found.length === 0, found.join("; "));
    }
    await pg.context().close();
  }
}

// Under Windows' high contrast a drawing keeps its own colours unless it is told, on a ground they weren't chosen for.
{
  const pg = await open("projekter/036", { ...PHONE, forcedColors: "active", colorScheme: "dark" });
  const seen = await pg.evaluate(() => {
    const system = (name) => {
      const probe = document.createElement("i");
      probe.style.color = name;
      document.body.append(probe);
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    };
    const [ink, chosen, grey] = [system("CanvasText"), system("Highlight"), system("GrayText")];
    const style = (sel) => getComputedStyle(document.querySelector(sel));
    return {
      icons: [...document.querySelectorAll("svg.icon")].filter((e) => ![ink, grey].includes(getComputedStyle(e).color)).length,
      ring: [Number.parseFloat(style(".share .picture-rest").strokeWidth), Number.parseFloat(style(".share .tile-draw").strokeWidth)],
      lines: [...document.querySelectorAll("path.months-line")].map((e) => getComputedStyle(e).stroke),
      told: [ink, chosen],
      dashed: [...document.querySelectorAll("path.months-line")].map((e) => getComputedStyle(e).strokeDasharray !== "none"),
      edge: style(".tile").borderTopWidth,
    };
  });
  check(
    "in high contrast every icon is seen, a ring's share is told by its width, the months' two lines apart, and a tile has an edge",
    seen.icons === 0 &&
      seen.ring[0] * 3 < seen.ring[1] &&
      seen.lines.join() === seen.told.join() &&
      seen.dashed.join() === "false,true" &&
      seen.edge === "1px",
    JSON.stringify(seen),
  );
  await pg.context().close();
}

// Every picture is as long as what it says (the second review of 2026-12-25), and says what it is of.
{
  const pg = await open("projekter", PHONE);
  await pg.waitForTimeout(900);
  // Where the drawn share ends, its round ends with it, of the whole ring.
  const rings = await pg.locator(".share:has(.tile-draw)").evaluateAll((all) =>
    all.map((ring) => {
      const line = ring.querySelector(".tile-draw");
      const css = getComputedStyle(line);
      const [r, width] = [Number(line.getAttribute("r")), Number.parseFloat(css.strokeWidth)];
      const drawn = Number.parseFloat(css.strokeDasharray);
      const ends = css.strokeLinecap === "round" ? (width / (2 * Math.PI * r)) * 100 : 0;
      return {
        says: Number.parseInt(ring.textContent, 10),
        drawn: Math.round((drawn + ends) * 10) / 10,
        of: ring.querySelector(".ring-of")?.textContent,
      };
    }),
  );
  check(
    "a ring is drawn as far as its figure says, and says it is what is spent",
    rings.length >= 7 && rings.every((r) => Math.abs(r.drawn - Math.min(100, r.says)) < 0.2 && r.of === "brugt"),
    JSON.stringify(rings),
  );
  await pg.context().close();

  // Stade has bars, not rings: Betalingsplaner is the other place with them.
  const other = await open("betalingsplaner", PHONE);
  const ofs = await other.locator(".ring-of").allTextContents();
  await other.context().close();
  check("the same ring elsewhere says what else it is of", ofs.length === 4 && ofs.every((o) => o === "faktureret"), ofs.join());
}
{
  // One DG is one length on every project's gauge: where what it was sold at is marked, against the figure in Nøgletal.
  const turned = [];
  for (const [place, sold] of [
    ["projekter/036", 20.4],
    ["projekter/041", null],
  ]) {
    const pg = await open(place, DESK);
    const at = await pg.locator(".gauge-sold").getAttribute("transform");
    turned.push([sold, Number.parseFloat(at.slice("rotate(".length))]);
    await pg.context().close();
  }
  check(
    "a gauge ends at 30 % on every project, so what was sold is marked where it belongs",
    Math.abs(turned[0][1] - (20.4 / 30) * 180) < 0.6 && turned[1][1] > 0 && turned[1][1] < 180,
    JSON.stringify(turned),
  );

  const pg = await open("noegletal", DESK);
  await pg.waitForTimeout(600);
  const bars = await pg.locator(".kf-columns li:has(button)").evaluateAll((all) =>
    all.map((li) => {
      const [name, bar, figure] = li.querySelector("button").children;
      const box = bar.getBoundingClientRect();
      const mark = bar.querySelector(".kf-sold").getBoundingClientRect();
      return {
        name: name.textContent,
        now: Number(figure.textContent.replace(",", ".")),
        drawn: bar.querySelector(".kf-bar").getBoundingClientRect().width / box.width,
        sold: (mark.left + mark.width / 2 - box.left) / box.width,
        said: li.querySelector("button").getAttribute("aria-label"),
        cut: name.scrollHeight > name.clientHeight + 1,
      };
    }),
  );
  const per = bars[0].drawn / bars[0].now;
  check(
    "each project's DG stands by its name, as long as it is, with a mark at what it was sold at",
    bars.length === 7 &&
      bars.every((b) => {
        const sold = Number(/([\d,]+)\s%/.exec(b.said)?.[1].replace(",", "."));
        return !b.cut && /\p{L}/u.test(b.name) && Math.abs(b.drawn - b.now * per) < 0.01 && Math.abs(b.sold - sold * per) < 0.01;
      }),
    JSON.stringify(bars),
  );
  const months = pg.locator(".tile-months");
  const words = flat(await months.innerText());
  check(
    "the months say they are in all, from which year, and one round amount to measure by",
    /Brugt i alt/.test(words) &&
      /Faktureret i alt/.test(words) &&
      /dec\. 2025/.test(words) &&
      /nov\. 2026/.test(words) &&
      /5,0 mio\./.test(words),
    words,
  );
  const token = (name) =>
    pg.evaluate((n) => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.color = `var(--${n})`;
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    }, name);
  const lines = await months.locator("path.months-line").evaluateAll((l) => l.map((e) => getComputedStyle(e).stroke));
  check(
    "what is spent is grey and what is invoiced blue, as on every other chart",
    lines.join("|") === [await token("series-cost"), await token("series-invoiced")].join("|"),
    lines.join("|"),
  );
  await pg.context().close();
}
{
  // Tillæg and Kalkulationer in one bar, as large as the tiles over it say.
  const pg = await open("kalkulationer", DESK);
  const parts = await pg.locator(".split-bar > span").evaluateAll((l) => l.map((e) => [e.dataset.part, e.getBoundingClientRect().width]));
  const wide = parts.reduce((n, p) => n + p[1], 0);
  const said = { draft: 0.395, sent: 4.2, won: 8.7, lost: 6.4 };
  const all = Object.values(said).reduce((n, v) => n + v, 0);
  check(
    "the calculations are one bar, each stage as large as its tile says",
    parts.length === 4 && parts.every(([key, w]) => Math.abs(w / wide - said[key] / all) < 0.012),
    JSON.stringify(parts),
  );
  const track = await pg
    .locator(".card-size")
    .first()
    .evaluate((e) => getComputedStyle(e.parentElement).backgroundColor);
  check("a price's bar stands on nothing, so it isn't read as progress", track === "rgba(0, 0, 0, 0)", track);
  await pg.context().close();
  const orders = await open("tillaeg", PHONE);
  const three = await orders.locator(".change-stages .split-bar > span").evaluateAll((l) => l.map((e) => e.dataset.part));
  check("the change orders are one bar: unsigned, not invoiced, invoiced", three.join() === "unsigned,not-invoiced,settled", three.join());
  const stands = await orders
    .locator(".change-stages .stage")
    .evaluateAll((l) => l.map((e) => [e.getAttribute("aria-label"), e.querySelectorAll("li").length, e.innerText.replace(/\s+/g, " ")]));
  check(
    "each change order stands under what it needs, with its project and what it is, and says its state once",
    stands.map(([name, n]) => `${name} ${n}`).join() === "Uden underskrift 2,Ikke faktureret 2,Faktureret 4" &&
      /Strandvejen 12 9\.800 Aftaleseddel nr\. 02 Flytning af nedløb/.test(stands[0][2]) &&
      stands.every(([name, , said]) => said.split(name).length === 2),
    JSON.stringify(stands),
  );
  const unsigned = orders.locator(".stages-lead").getByRole("button", { name: /^Uden underskrift/ });
  await unsigned.click();
  check("a change order's stage, pressed, is shown alone", (await orders.locator(".change-stages .stage").count()) === 1);
  await unsigned.click();
  await orders
    .locator(".stages-lead")
    .getByRole("button", { name: /^Faktureret/ })
    .click();
  check(
    "and so is what is invoiced, its tile alone on ink",
    (await orders.locator(".stages-lead > .bg-primary").evaluateAll((l) => l.map((e) => e.innerText.split("\n")[0]).join())) ===
      "Faktureret" &&
      (await orders.locator(".change-stages .stage").evaluateAll((l) => l.map((e) => e.getAttribute("aria-label")).join())) ===
        "Faktureret",
  );
  await orders.context().close();
}
{
  // What is overdue, not all that is left, is in red; and why not to approve is said whole.
  const pg = await open("betalingsplaner", DESK);
  const valby = flat(await pg.locator(".plans-rings li", { hasText: "Valby Langgade 60" }).innerText());
  check("an overdue plan says how much of it to invoice now", /fakturér 592 t kr\./.test(valby) && !/mangler/.test(valby), valby);
  const plan = await pg.locator(".plans-late .rate-bar > span").evaluateAll((l) => l.map((e) => e.dataset.state));
  check(
    "and the plan itself stands beside it, its one late instalment in it",
    plan.length === 5 && plan.filter((x) => x === "overdue").length === 1,
    plan.join(", "),
  );
  await pg.context().close();
  const today = await open("i-dag", DESK);
  const why = await today
    .locator("li[data-task] .text-warn > span")
    .evaluateAll((l) => l.map((e) => [e.textContent, e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1]));
  // An invoice for more than the work can bear says that alone, not also that its firm claims ahead of it.
  check(
    "each reason not to approve is said once, and never cut",
    why.map(([said]) => flat(said)).join("|") === "25.510 kr. over stade|Intet stade" && why.every(([, whole]) => whole),
    JSON.stringify(why),
  );
  await today.context().close();
  const crew = await open("bemanding", DESK);
  const jonas = await crew.locator(".crew-row", { hasText: "Jonas Dahl" }).locator(".crew-double-mark").getAttribute("title");
  check(
    "a person on a project while away has the mark in their row",
    jonas === "Sat på, mens de er væk, i en af disse uger",
    jonas ?? "none",
  );
  // A finger has no tip: pressed, the person's own form says what the mark is for (2026-12-29).
  await crew.locator(".crew-row", { hasText: "Jonas Dahl" }).locator(".crew-double-mark").click();
  const says = await crew.getByRole("dialog").locator(".crew-person-warning").allInnerTexts();
  check("the mark pressed, their form says why", says.join() === "Sat på, mens de er væk, i en af disse uger", says.join());
  await crew.context().close();
}

// The third look (2026-12-25): a lead tile draws whose its amount is, a picture says its own words, DB is green everywhere.
{
  const partsOf = (pg, tile) =>
    pg.locator(`${tile} .tile-parts > span`).evaluateAll((l) => {
      const wide = l.reduce((n, e) => n + e.getBoundingClientRect().width, 0);
      return l.map((e) => [getComputedStyle(e).backgroundColor, Math.round((e.getBoundingClientRect().width / wide) * 100)]);
    });
  const stade = await open("stade", DESK);
  const under = await partsOf(stade, ".stade-under");
  // Valby Langgade 60's 296 and Strandvejen 12's 90 of 386 t kr., as their bars say, in their bars' colours.
  const hue = (name) =>
    stade
      .locator(".stade-gaps li", { hasText: name })
      .locator(".gap-both")
      .evaluate((e) => getComputedStyle(e).backgroundColor);
  check(
    "what isn't invoiced is drawn by project, each in its colour and as large as its share",
    under.length === 2 &&
      under[0][0] === (await hue("Valby Langgade 60")) &&
      under[1][0] === (await hue("Strandvejen 12")) &&
      Math.abs(under[0][1] - 77) <= 1,
    JSON.stringify(under),
  );
  // Each project on its contract: what is both done and invoiced, then the part that is only one of them, in the colour of the
  // money under it; what is owed first, the largest over the rest.
  const gaps = await stade.locator(".stade-gaps li").evaluateAll((l) =>
    l.map((e) => {
      const track = e.querySelector(".gap-track").getBoundingClientRect();
      const wide = (part) => (part ? Math.round((part.getBoundingClientRect().width / track.width) * 100) : 0);
      const part = e.querySelector(".gap-part");
      return {
        said: e.innerText.replace(/\s+/g, " "),
        both: wide(e.querySelector(".gap-both")),
        part: wide(part),
        side: part?.dataset.side ?? null,
        look: part ? getComputedStyle(part).backgroundColor : null,
      };
    }),
  );
  const keys = await stade.locator(".stade-key span").evaluateAll((l) => l.map((e) => getComputedStyle(e).backgroundColor));
  check(
    "Stade draws what isn't invoiced, or is ahead, on each project's contract, and says both",
    gaps.length === 4 &&
      gaps.every((r) => {
        const [, done, invoiced] = /(\d+) % udført ?, (\d+) % faktureret/.exec(r.said) ?? [];
        const side = Number(done) > Number(invoiced) ? "under" : Number(done) < Number(invoiced) ? "over" : null;
        return r.side === side && Math.abs(r.both - Math.min(done, invoiced)) <= 1 && Math.abs(r.part - Math.abs(done - invoiced)) <= 1;
      }) &&
      gaps.every((r) => r.look === null || keys.includes(r.look)) &&
      /Ikke faktureret Faktureret forud/.test(flat(await stade.locator(".stade-key").innerText())),
    JSON.stringify(gaps),
  );
  check(
    "and what is owed comes first, the largest over the rest",
    gaps.map((r) => r.side).join() === "under,under,over," && /Valby/.test(gaps[0].said),
    gaps.map((r) => r.side).join(),
  );
  await stade.context().close();

  const figures = await open("noegletal", DESK);
  const both = [];
  for (const tile of [".kf-under", ".kf-soon"]) both.push((await partsOf(figures, tile)).length);
  const whose = flat((await figures.locator(".tile-whose").allInnerTexts()).join("|"));
  check(
    "so are the amounts on Nøgletal, and one that is a single project's says whose, as a full bar would say all is done",
    both.join() === "2,0" && whose === "Strandvejen 12",
    `${both.join()} ${whose}`,
  );
  check(
    "what is invoiced says of what, and what isn't that its work is done",
    /51 % af salget/.test(flat(await figures.locator(".kf-invoiced").innerText())) &&
      /Udført, ikke faktureret/.test(flat(await figures.locator(".kf-under").innerText())),
  );
  // Fakturér and Godkend are I dag's: Nøgletal says how the projects go, two pictures over four figures.
  const six = await figures.locator(".kf-tiles > *").evaluateAll((l) =>
    l.slice(0, 6).map((e) => {
      const r = e.getBoundingClientRect();
      return [Math.round(r.top), Math.round(r.bottom), Math.round(r.left), Math.round(r.right)];
    }),
  );
  const rows = Object.values(Object.groupBy(six, (r) => r[0]));
  check(
    "Nøgletal opens on two pictures over four figures, in two even rows",
    rows.map((r) => r.length).join() === "2,4" && rows.every((r) => new Set(r.map((x) => x[1])).size === 1),
    JSON.stringify(six),
  );
  const gauge = flat(await figures.locator(".gauge").innerText());
  check("a gauge says what was budgeted and where its scale begins and ends", gauge === "Budget 18,5 % 0 30", gauge);
  await figures.context().close();
  const phone = await open("noegletal", PHONE);
  const rest = phone.locator(".kf-rest-few");
  check(
    "the projects a phone leaves out of DG pr. projekt are counted",
    flat(await rest.innerText()) === "+2" && (await phone.locator(".kf-columns li:has(button):visible").count()) === 5,
    flat(await rest.innerText()),
  );
  await phone.context().close();

  for (const [name, options] of [
    ["a phone", PHONE],
    ["a computer", DESK],
  ]) {
    const pg = await open("projekter/036", options);
    const columns = await pg.locator(".tile-kalkyle").evaluate((tile) => {
      const bars = [...tile.querySelectorAll(".kalkyle-column")];
      return bars.map((c) => ({
        tall: [...c.querySelector(".kalkyle-bar").children].reduce((n, e) => n + e.getBoundingClientRect().height, 0),
        says: Number.parseFloat(c.lastElementChild.textContent.replace(",", ".")),
      }));
    });
    const per = columns[1].tall / columns[1].says;
    check(
      `on ${name}, a Kalkyle column says the amount all of it is`,
      columns.length === 4 && columns.every((c) => Math.abs(c.tall / per - c.says) < 0.06),
      JSON.stringify(columns),
    );
    const words = flat(await pg.locator(".tile-kalkyle").innerText());
    check(`on ${name}, what is realised is said to be so far`, /hidtil 7,6 %/.test(words), words);
    const over = flat(await pg.locator(".tile-worst").innerText());
    check(`on ${name}, an overrun names its two bars`, /Budget 588 t kr\. Brugt 631 t kr\. \+42 t kr\./.test(over), over);
    // Kalkyle has 630.626 for that line, from e-conomic, and so has this: only the months are the sheet's own, and say so.
    const marked = await pg
      .locator(".tile-worst, .tile-why, .tile-months")
      .evaluateAll((l) => l.map((e) => e.querySelector(".from-excel")?.textContent ?? "none"));
    check(`on ${name}, what is the sheet's own says Excel`, marked.join() === "none,none,Excel", marked.join(", "));
    const green = await pg.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("i"));
      // A bar's green, clearer than a word's (index.css).
      probe.style.color = "var(--gain-fill)";
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    });
    await go(pg, "projekter/036/resultat");
    const totals = await pg
      .locator('.bridge-row[data-kind="total"] .bridge-bar')
      .evaluateAll((l) => l.map((e) => getComputedStyle(e).backgroundColor));
    await go(pg, "budgetter");
    const left = await pg.locator(".bar-left").evaluateAll((l) => l.map((e) => getComputedStyle(e).backgroundColor));
    check(
      `on ${name}, DB is the same green in Resultat and Budgetter`,
      // As sold, in the budget, and as expected.
      totals.length === 3 && left.length > 5 && [...totals, ...left].every((c) => c === green),
      [...new Set([...totals, ...left])].join(" | "),
    );
    await pg.context().close();
  }

  const calcs = await open("kalkulationer", DESK);
  const road = await calcs.locator(".stages .stage").evaluateAll((l) =>
    l.map((e) => {
      const tile = [...document.querySelectorAll(".stages-lead > *")].find((x) => x.textContent.startsWith(e.getAttribute("aria-label")));
      const [box, over] = [e.getBoundingClientRect(), tile.getBoundingClientRect()];
      return {
        stage: e.getAttribute("aria-label"),
        under: Math.abs(box.left - over.left) < 1 && Math.abs(box.width - over.width) < 1 && box.top >= over.bottom,
        prices: [...e.querySelectorAll("li button > span:nth-child(2)")].map((x) => Number(x.textContent.replace(/\D/g, ""))),
        // Drawn in outline: an edge all the way round, and the paler colour of a track in it.
        outlined: [...e.querySelectorAll(".card-size")].every((x) => {
          const probe = document.createElement("i");
          probe.style.backgroundColor = "var(--track)";
          x.append(probe);
          const track = getComputedStyle(probe).backgroundColor;
          probe.remove();
          return getComputedStyle(x).borderTopWidth === "1px" && getComputedStyle(x).backgroundColor === track;
        }),
        said: e.innerText.replace(/\s+/g, " "),
      };
    }),
  );
  check(
    "calculations stand under their stage's tile, the dearest first, and a lost one's bar is only its outline",
    road.map((r) => r.stage).join() === "Under arbejde,Sendt,Vundet,Tabt" &&
      road.every((r) => r.under && r.prices.every((v, i) => i === 0 || v <= r.prices[i - 1]) && r.outlined === (r.stage === "Tabt")),
    JSON.stringify(road),
  );
  check(
    "only what is out of step with its stage is said on a row",
    /Parkvej 60 1\.164\.800 Ikke godkendt/.test(road[2].said) &&
      road
        .map((r) => r.said)
        .join(" ")
        .match(/odkendt/g).length === 1,
    road[2].said,
  );
  await calcs.context().close();

  const crew = await open("bemanding", PHONE);
  const hatched = await crew.locator(".crew-away-bar").count();
  const key = (await crew.locator(".crew-away-key:visible").allInnerTexts()).map(flat);
  check(
    "a phone says what the hatched bars are",
    hatched > 0 && key.length === 1 && /Væk/.test(key[0]),
    `${hatched} hatched, ${key.join("; ") || "no key"}`,
  );
  await crew.context().close();
  const time = await open("tidslinje", PHONE);
  const drawn = flat(await time.locator(".portfolio-months").innerText());
  check("a phone's months end where the figures do", !/2027/.test(drawn), drawn);
  await time.context().close();
}

// What moves the DB, on the project's first page: columns that add up, each hanging from where the one before it ended.
for (const [name, options, lang] of [
  ["a phone", PHONE, "da"],
  ["a computer", DESK, "da"],
  ["a computer in English", DESK, "en"],
]) {
  const pg = await open("projekter/036", options, "light", lang);
  const up = options === DESK;
  const why = await pg.locator(".tile-why").evaluate((tile, vertical) => {
    const number = (e) => Number(e.textContent.replace("\u2212", "-").replace(/[^\d-]/g, ""));
    const size = (r) => (vertical ? r.height : r.width);
    const all = [...tile.querySelectorAll(".why-column")];
    const box = tile.getBoundingClientRect();
    return {
      by: number(tile.querySelector(".why-by")),
      columns: all.map((c) => {
        const bar = c.querySelector(".why-bar").getBoundingClientRect();
        // Where it starts and ends along what is measured, the DB's zero first.
        return {
          says: number(c.querySelector(".why-amount")),
          size: size(bar),
          near: vertical ? -bar.bottom : bar.left,
          far: vertical ? -bar.top : bar.right,
        };
      }),
      inside: [...tile.querySelectorAll(".why-name, .why-amount")].every((e) => {
        const r = e.getBoundingClientRect();
        return r.left >= box.left && r.right <= box.right && r.bottom <= box.bottom && e.scrollWidth <= e.clientWidth + 1;
      }),
      names: [...tile.querySelectorAll(".why-name")].map((e) => e.textContent),
    };
  }, up);
  const [first, ...steps] = why.columns;
  const last = steps.pop();
  const per = first.size / first.says;
  check(
    `on ${name}, a project's first page says what moves its DB, and it adds up`,
    steps.length >= 2 &&
      why.by === last.says - first.says &&
      steps.reduce((n, s) => n + s.says, first.says) === last.says &&
      new Set(why.names).size === why.names.length,
    JSON.stringify(why),
  );
  check(
    `on ${name}, each of its bars is as long as its amount and hangs from the one before it`,
    [first, ...steps, last].every((c) => Math.abs(c.size - Math.abs(c.says) * per) < 1.5) &&
      steps.every((c, i) => Math.abs(c.far - (i === 0 ? first.far : steps[i - 1].near)) < 1.5) &&
      Math.abs(steps.at(-1).near - last.far) < 1.5,
    JSON.stringify(why.columns),
  );
  check(`on ${name}, its names and amounts are whole`, why.inside, JSON.stringify(why.names));
  await pg.locator(".tile-why").click();
  const ends = flat(await pg.locator('.bridge-row[data-kind="total"]').last().innerText());
  check(
    `on ${name}, it leads to Resultat, which says the same`,
    (await hash(pg)) === "#/projekter/036/resultat" && Math.round(Number(ends.replace(/\D/g, "")) / 1000) === last.says,
    `${ends} | ${last.says}`,
  );
  await go(pg, "projekter/044");
  check(
    `on ${name}, a DB nothing has moved has no such picture`,
    (await pg.locator(".tile-dg").isVisible()) && (await pg.locator(".tile-why").count()) === 0,
  );
  await pg.context().close();
}

// Two sources, said once by the project's name on every tab; what has no payment plan; whose an amount is; and the rates
// folded (the review of 2026-12-26).
for (const [name, options] of [
  ["a computer", DESK],
  ["a phone", PHONE],
]) {
  const pg = await open("projekter/036", options);
  const note = pg.locator(".sheet-apart");
  const said = [];
  for (const part of ["", "/kalkyle", "/resultat", "/betaling", "/stade", "/hold"]) {
    await go(pg, `projekter/036${part}`);
    said.push(flat(await note.innerText()));
  }
  check(
    `on ${name}, every tab says how far the Budgetark is behind e-conomic`,
    said.every((s) => s === (name === "a phone" ? "Excel −24.320" : "Excel 24 t kr. bagud")),
    said.join(" | "),
  );
  const label = flat((await note.getAttribute("aria-label")) ?? "");
  check("…and a screen reader is told both sums", /^Excel 24 t kr\. bagud.*1\.546\.506,66.*1\.570\.826,66/.test(label), label);
  const [n, h, fresh] = await Promise.all([
    note.boundingBox(),
    pg.locator("main h1").boundingBox(),
    pg.locator(".view-actions").boundingBox(),
  ]);
  check(
    `on ${name}, it stands clear of the name and the buttons`,
    n.x + n.width <= fresh.x + 0.5 && (n.x >= h.x + h.width - 0.5 || n.y + n.height <= h.y + 0.5),
    JSON.stringify([n, h, fresh]),
  );
  await note.click();
  check("and it leads to Kalkyle", (await hash(pg)) === "#/projekter/036/kalkyle", await hash(pg));

  await go(pg, "betalingsplaner");
  await pg.locator(".add-chips li").first().waitFor();
  const without = (await pg.locator(".add-chips li").allInnerTexts()).map(flat);
  check(
    `on ${name}, Betalingsplaner offers a plan to each project with none, and to none without a Budgetark`,
    without.join("|") === "Lyngby Hovedgade 22|Amagerbrogade 140|Nørre Allé 7",
    without.join("|"),
  );
  await pg.locator(".add-chips button", { hasText: "Nørre Allé 7" }).click();
  await pg.locator(".view-head h1", { hasText: "Nørre Allé 7" }).waitFor();
  check("and it begins with its project", true);

  await go(pg, "noegletal");
  const whose = await pg
    .locator(".tile-whose > :last-child")
    .evaluateAll((l) => l.map((e) => [e.textContent, e.getBoundingClientRect().width > 40]));
  check(
    `on ${name}, a mark that stands alone has its project's name`,
    whose.length > 0 && whose.every(([, seen]) => seen),
    JSON.stringify(whose),
  );

  await go(pg, "timer");
  await pg.locator(".hour-rates .rates-all").waitFor();
  const lines = () => pg.locator(".hour-rates li").count();
  const folded = await lines();
  await pg.locator(".hour-rates .banner button").click();
  const one = await lines();
  await pg.locator(".hour-rates form").getByRole("button", { name: "Annullér" }).click();
  await pg.locator(".rates-all").click();
  check(
    `on ${name}, Timer says who has no rate, and lists the rest when asked`,
    folded === 0 && one === 1 && (await lines()) === 6,
    `${folded}, ${one}, ${await lines()}`,
  );
  await pg.context().close();
}

// Nothing grows or slides for a person who has asked for less motion.
{
  const pg = await open("projekter", { ...DESK, reducedMotion: "reduce" });
  const moving = await pg.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
  const drawn = await pg.locator(".tile-draw").evaluateAll((l) => l.filter((e) => getComputedStyle(e).animationName !== "none").length);
  check("nothing is drawn in motion where less is asked for", moving === 0 && drawn === 0, `${moving}, ${drawn}`);
  await pg.context().close();
}

// On Tidslinje too, a project that spends ahead of its work is seen to: the work done is a mark on the bar of its budget.
{
  const pg = await open("tidslinje");
  await pg.locator(".tl-done").first().waitFor();
  const rows = await pg.locator(".tl-row").evaluateAll((l) =>
    l.flatMap((row) => {
      const mark = row.querySelector(".tl-done")?.getBoundingClientRect();
      if (!mark) return [];
      const bar = row.querySelector(".meter .track").getBoundingClientRect();
      const [used, done] = [...row.getAttribute("aria-label").matchAll(/(\d+)\s*%/g)].map((m) => Number(m[1]));
      return [{ used, done, at: ((mark.x + mark.width / 2 - bar.x) / bar.width) * 100 }];
    }),
  );
  check(
    "Tidslinje marks the work done on each bar, on the bar's own scale, and says it",
    rows.length === 4 &&
      rows.every((r) => Math.abs(r.at - (r.done / Math.max(100, r.used)) * 100) < 2.5) &&
      rows.some((r) => r.used > r.done),
    JSON.stringify(rows),
  );
  check("and the key says what the mark is", flat(await pg.locator(".tl-key").innerText()).includes("Udført"));
  // An iPad held upright has the percent without its bar, so the key has no mark to explain (seen in Safari).
  await pg.setViewportSize({ width: 820, height: 1180 });
  await pg.waitForTimeout(300);
  const upright = [
    await pg.locator(".tl-done").evaluateAll((l) => l.filter((e) => e.checkVisibility()).length),
    flat(await pg.locator(".tl-key").innerText()),
  ];
  check(
    "and on an iPad held upright, with no bar to mark, says nothing of it",
    upright[0] === 0 && !upright[1].includes("Udført"),
    upright.join("; "),
  );
  await pg.context().close();
}

// Øre that are nothing aren't drawn, and take no room: Safari on an iPhone gives text of no size its width. An amount is one line.
{
  const pg = await open("projekter/036/kilder", PHONE);
  await pg.locator(".money:visible").first().waitFor();
  const amounts = await pg.locator(".money").evaluateAll((l) =>
    l
      .filter((m) => m.checkVisibility())
      .map((m) => {
        const drawn = [...m.children].filter((c) => !c.className.includes("size-0"));
        const nothing = [...m.children].filter((c) => c.className.includes("size-0"));
        const kr = drawn.at(-1).getBoundingClientRect();
        const first = drawn[0].getBoundingClientRect();
        return {
          text: m.textContent.replace(/\s/g, " "),
          room: nothing.reduce((n, c) => n + c.getBoundingClientRect().width, 0),
          nothing: nothing.length,
          broken: kr.top >= first.bottom,
        };
      }),
  );
  check(
    "an amount with no øre leaves them no room, still has them to copy, and is never broken over two lines",
    amounts.length > 5 && amounts.every((a) => a.room === 0 && !a.broken) && amounts.some((a) => a.nothing > 0 && /,00/.test(a.text)),
    JSON.stringify(amounts.slice(0, 8)),
  );
  await pg.context().close();
}

check("no page error", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
if (results.some((r) => r.startsWith("FAIL"))) process.exitCode = 1;
