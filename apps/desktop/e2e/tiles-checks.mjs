// The look Omnie opens on (the owner's choice of 2026-12-23): pictures first and few words. Projekter as rings, a project as
// tiles that each lead to a part of it, a line to drag through the months, the bar of places at a phone's foot; and the
// list, with every figure, one press away. Needs the demo build, for its projects:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/tiles-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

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

{
  const pg = await open("projekter");
  const rings = pg.locator(".projects-tiles li");
  const first = pg.locator(".chips button").first();
  const said = flat(await first.innerText());
  await first.click();
  const narrowed = await rings.count();
  check(
    "what costs money is said first, and pressed it narrows to those",
    said === "2 over budget" && narrowed === 2,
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

  await pg.locator(".look").click();
  await pg.locator("main table").first().waitFor();
  await pg.reload();
  await pg.locator("main table").first().waitFor();
  check("the list, with every figure, is one press away and stays chosen", (await pg.locator(".projects-tiles").count()) === 0);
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
    (await pg.locator("#months-title").isVisible()) === false && (await pg.locator("#ending-title").isVisible()),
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
    (await pg.locator("#months-title").isVisible()) && (await hash(pg)) === "#/projekter/036",
    await hash(pg),
  );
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
  for (const place of [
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
  ]) {
    await go(pg, place);
    if (await pg.locator("main h1").evaluate((e) => e.scrollWidth > e.clientWidth + 1)) cut.push(place);
    if ((await over(pg, 390)) > 0) wide.push(place);
  }
  check("no page's name is cut on a phone", cut.length === 0, cut.join(", "));
  check("no page is wider than a phone", wide.length === 0, wide.join(", "));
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
  await pg.context().close();
}

for (const theme of ["light", "dark"]) {
  for (const [name, options] of [
    ["a phone", PHONE],
    ["a desktop", DESK],
  ]) {
    const pg = await open("projekter", options, theme);
    for (const place of ["projekter", "projekter/036", "projekter/036/betaling", "i-dag"]) {
      if (place !== "projekter") await go(pg, place);
      const found = await audit(pg);
      check(`axe finds nothing on ${place} on ${name} (${theme})`, found.length === 0, found.join("; "));
    }
    await pg.context().close();
  }
}

// Nothing grows or slides for a person who has asked for less motion.
{
  const pg = await open("projekter", { ...DESK, reducedMotion: "reduce" });
  const moving = await pg.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
  const drawn = await pg.locator(".tile-draw").evaluateAll((l) => l.filter((e) => getComputedStyle(e).animationName !== "none").length);
  check("nothing is drawn in motion where less is asked for", moving === 0 && drawn === 0, `${moving}, ${drawn}`);
  await pg.context().close();
}

check("no page error", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
if (results.some((r) => r.startsWith("FAIL"))) process.exitCode = 1;
