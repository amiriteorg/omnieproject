// The shell (DESK-057) against invented data: the sidebar's mark and organization with its menu, the places in their
// two groups with the current one marked by the arm's hook, the e-conomic card that reads again, the language and
// the theme; a page's title in solid ink while a status colour keeps its own; and reduced motion.
// Invented data only; nothing is sent anywhere.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page({ width = 1280, reducedMotion = "no-preference", slowSecond = false } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 820 }, reducedMotion });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, slow]) => {
      window.__reads = 0;
      const answers = {
        // Once the page sets __slow, a read takes its time, so "Læser…" can be seen.
        portfolio: () => {
          window.__reads++;
          return slow && window.__slow ? new Promise(() => {}) : pf;
        },
        settings: () => s,
        ai_settings: () => a,
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [p, settings, ai, slowSecond],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  return pg;
}
const aside = (pg) => pg.locator("aside");

{
  const pg = await page();
  const mark = aside(pg).locator("img[data-omnie-mark]");
  // The standalone glass octopus, on no tile (the owner, 2026-12-10): decoration, loaded, nothing behind it, and its
  // four corners see-through, so a tile can't come back unnoticed.
  const drawn = await mark.evaluate(async (el) => {
    await el.decode();
    const canvas = document.createElement("canvas");
    canvas.width = el.naturalWidth;
    canvas.height = el.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(el, 0, 0);
    const w = el.naturalWidth - 1;
    const h = el.naturalHeight - 1;
    const corners = [
      [0, 0],
      [w, 0],
      [0, h],
      [w, h],
    ].map(([x, y]) => ctx.getImageData(x, y, 1, 1).data[3]);
    return {
      src: el.getAttribute("src"),
      alt: el.getAttribute("alt"),
      loaded: el.complete && el.naturalWidth === 384,
      corners: corners.join(","),
      // Nothing behind it, on the mark or its holder.
      ground: [el, el.parentElement].map((n) => getComputedStyle(n).backgroundColor).join(" "),
    };
  });
  check(
    "the sidebar opens with the standalone octopus, as decoration beside the name and organization",
    (await mark.count()) === 1 &&
      (await mark.getAttribute("aria-hidden")) === "true" &&
      drawn.src === "/omnie.webp" &&
      drawn.alt === "" &&
      drawn.loaded &&
      drawn.corners === "0,0,0,0" &&
      drawn.ground === "rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)" &&
      (await aside(pg)
        .getByRole("button", { name: /^Omnie\s*Eksempel Altaner A\/S/ })
        .count()) === 1,
    JSON.stringify(drawn),
  );
  const groups = await aside(pg).locator(".places p").allInnerTexts();
  const places = await aside(pg).locator(".places button").allInnerTexts();
  check(
    "the places grouped by what they are for, a group with none left out, Indstillinger last",
    groups.map((g) => g.toLowerCase()).join("|") === "udførelse|økonomi|opsætning" &&
      places.map((x) => x.replace(/\s+\d+$/, "").trim()).join("|") ===
        "Projekter|Tidslinje|Bemanding|Tillæg|Nøgletal|Fejl i Budgetark|Datakilder|Indstillinger",
    places.join("|"),
  );
  const marks = () =>
    pg.evaluate(() =>
      [...document.querySelectorAll(".places button")].map(
        (b) => `${b.getAttribute("aria-current") ?? "-"}:${getComputedStyle(b).fontWeight === "500" ? 1 : 0}`,
      ),
    );
  check(
    "the place you are on, and only it, is said and heavier",
    (await marks()).join(" ") === "page:1 -:0 -:0 -:0 -:0 -:0 -:0 -:0",
    (await marks()).join(" "),
  );
  await aside(pg)
    .getByRole("button", { name: /^Indstillinger/ })
    .click();
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  check("pressed, that goes with it", (await marks()).join(" ") === "-:0 -:0 -:0 -:0 -:0 -:0 -:0 page:1", (await marks()).join(" "));
  // The menu under the organization.
  await aside(pg)
    .getByRole("button", { name: /^Omnie/ })
    .click();
  const menu = pg.getByRole("menu");
  await menu.waitFor();
  const items = (await menu.getByRole("menuitem").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim());
  check(
    "its menu: Indstillinger and Datakilder with their shortcuts, reading again, and Om Omnie",
    items.join(" | ") === "Indstillinger ⌘, | Datakilder ⌘6 | Hent nye tal fra e-conomic | Om Omnie",
    items.join(" | "),
  );
  await menu.getByRole("menuitem", { name: "Om Omnie" }).click();
  await pg.waitForTimeout(300);
  check(
    "Om Omnie opens on its section, the keyboard on its heading",
    (await pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent}`)) === "H2:Om Omnie",
  );
  await pg.close();
}

{
  // Reading again, from the card at the sidebar's foot; while it reads, it says so.
  const pg = await page({ slowSecond: true });
  const card = aside(pg)
    .locator("div", { has: pg.getByRole("button", { name: "Hent nye tal" }) })
    .last();
  check("the card says when e-conomic was read", (await card.locator("time").count()) === 1);
  const before = await pg.evaluate(() => {
    window.__slow = true;
    return window.__reads;
  });
  await card.getByRole("button", { name: "Hent nye tal" }).click();
  await pg.waitForTimeout(100);
  check(
    "Hent nye tal reads again, and the card says it is reading",
    (await pg.evaluate(() => window.__reads)) === before + 1 &&
      (await card.innerText()).includes("Læser…") &&
      (await card.getByRole("button", { name: "Hent nye tal" }).isDisabled()),
  );
  const spin = await card
    .locator("svg")
    .first()
    .evaluate((el) => getComputedStyle(el).animationName);
  check("with the hook turning", spin !== "none", spin);
  await pg.close();
  const still = await page({ slowSecond: true, reducedMotion: "reduce" });
  const card2 = aside(still)
    .locator("div", { has: still.getByRole("button", { name: "Hent nye tal" }) })
    .last();
  await still.evaluate(() => {
    window.__slow = true;
  });
  await card2.getByRole("button", { name: "Hent nye tal" }).click();
  await still.waitForTimeout(100);
  const none = await card2
    .locator("svg")
    .first()
    .evaluate((el) => getComputedStyle(el).animationName);
  check("with reduced motion, the hook keeps still", none === "none", none);
  await still.close();
}

{
  // The language and the theme, at the sidebar's foot.
  const pg = await page();
  await aside(pg).getByRole("button", { name: "EN", exact: true }).click();
  await pg.getByRole("heading", { name: "Projects", level: 1 }).waitFor();
  check("EN turns the app to English", (await pg.locator("html").getAttribute("lang")) === "en");
  const light = aside(pg).getByRole("button", { name: "Light", exact: true });
  await light.hover();
  const tip = pg.locator('[data-slot="tooltip-content"]');
  await tip.waitFor();
  check("an icon-only switch says its word on hover too", (await tip.innerText()).startsWith("Light"));
  const dark = aside(pg).getByRole("button", { name: "Dark", exact: true });
  await dark.click();
  check(
    "and the theme turns dark, pressed and remembered as chosen",
    (await pg.locator("html").getAttribute("data-theme")) === "dark" &&
      (await dark.getAttribute("aria-pressed")) === "true" &&
      (await light.getAttribute("aria-pressed")) === "false" &&
      (await pg.evaluate(() => localStorage.getItem("omnie.theme.chosen"))) === "dark",
  );
  const edge = () =>
    aside(pg)
      .locator("img[data-omnie-mark]")
      .evaluate((el) => getComputedStyle(el).filter);
  const darkEdge = await edge();
  await light.click();
  check(
    "and back to light",
    (await pg.locator("html").getAttribute("data-theme")) === "light" &&
      (await pg.evaluate(() => localStorage.getItem("omnie.theme.chosen"))) === "light",
  );
  // The standalone octopus holds its silhouette on the light sidebar: a tight contour and a soft lift, two
  // drop shadows; at night it needs neither.
  const lightEdge = await edge();
  check(
    "the mark has its contour and lift in light, none in dark",
    (lightEdge.match(/drop-shadow\(/g) ?? []).length === 2 && darkEdge === "none",
    `${lightEdge} / ${darkEdge}`,
  );
  await pg.close();
}

{
  // Light is where the app starts (DESK-070), and only a theme the person chose is remembered: opening the app writes
  // none, and a "dark" the versions before the glass world wrote on every start ("omnie.theme") is no choice. A chosen
  // dark is set before the first paint (public/theme.js), so it never shows light first.
  const opened = async (seed) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    const pg = await ctx.newPage();
    await pg.addInitScript(
      ([pf, s, a, stored]) => {
        if (stored) for (const [k, v] of Object.entries(stored)) localStorage.setItem(k, v);
        const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
        window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
        // What the page is before any of the app's own script runs: the theme at the first paint.
        document.addEventListener("DOMContentLoaded", () => {
          window.__first = document.documentElement.dataset.theme;
        });
      },
      [p, settings, ai, seed],
    );
    await pg.goto(process.argv[2]);
    await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
    const r = await pg.evaluate(() => ({
      first: window.__first,
      now: document.documentElement.dataset.theme,
      chosen: localStorage.getItem("omnie.theme.chosen"),
    }));
    await ctx.close();
    return r;
  };
  const fresh = await opened(null);
  check(
    "a first start opens light and remembers no choice",
    fresh.first === "light" && fresh.now === "light" && fresh.chosen === null,
    JSON.stringify(fresh),
  );
  const old = await opened({ "omnie.theme": "dark" });
  check("an older version's automatic dark is no choice: light", old.now === "light" && old.chosen === null, JSON.stringify(old));
  const chosen = await opened({ "omnie.theme.chosen": "dark" });
  check("a chosen dark opens dark, from the first paint", chosen.first === "dark" && chosen.now === "dark", JSON.stringify(chosen));
}

{
  // A page's title and its key figures in solid slate ink, the body's own colour: no gradient text; a status colour
  // keeps its own.
  const pg = await page();
  const look = (sel) =>
    pg
      .locator(sel)
      .first()
      .evaluate((el) => {
        const s = getComputedStyle(el);
        const solid = (s.backgroundClip || s.webkitBackgroundClip) !== "text" && s.backgroundImage === "none";
        return `${solid}|${s.color === getComputedStyle(document.body).color}`;
      });
  check("the title in solid ink", (await look("main h1")) === "true|true", await look("main h1"));
  check("a key figure too", (await look(".kpi-value:not(.neg)")) === "true|true", await look(".kpi-value:not(.neg)"));
  const status = await pg
    .locator(".list .status")
    .first()
    .evaluate((el) => getComputedStyle(el).color);
  check("a status keeps its colour", status !== "rgba(0, 0, 0, 0)", status);
  await pg.close();
}

for (const [w, side] of [
  [900, 200],
  [1440, 232],
]) {
  const pg = await page({ width: w });
  const at = await aside(pg).evaluate((el) => Math.round(el.getBoundingClientRect().width));
  check(
    `at ${w}px the sidebar is ${side}px and nothing runs off`,
    at === side && (await pg.evaluate(() => document.documentElement.scrollWidth)) === w,
    `${at}`,
  );
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
