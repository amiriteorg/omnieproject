// Projekter thinks out loud (DESIGN.md, place 3 of docs/plans/thinking-out-loud.md): the sentence above the status tabs
// answers what the chosen tab's projects come to, short, the tab says how many they are and the exact sum is said under it;
// a tab, a sort or Escape moves the same rows to their places (FLIP on the Web Animations API), the press landing in the same
// frame, and nothing moves under reduced motion; a press is answered within 100 ms, and on a production build none of its
// frames is long; axe-core's WCAG 2.2 A and AA rules in both themes. Invented data only; nothing is sent anywhere.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";
import { p as withUnsigned } from "./tl-data-unsigned.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/\s+/g, " ").trim();

async function page({ lang = "da", reduced = false, data = p, width = 1280 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: reduced ? "reduce" : "no-preference" });
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, language]) => {
      localStorage.setItem("omnie.lang", language);
      localStorage.setItem("omnie.updates.checked", "2026-12-15T11:00:00.000Z");
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [data, settings, ai, lang],
  );
  await pg.goto(url);
  await pg.getByRole("heading", { name: lang === "da" ? "Projekter" : "Projects", level: 1 }).waitFor();
  await pg.locator("tbody tr").first().waitFor();
  return pg;
}
const says = async (pg) => flat(await pg.locator(".projects-says").innerText());
const tab = (pg, name) => pg.locator(".tabs .tab").filter({ hasText: new RegExp(`^${name}\\s*\\d+$`) });
const rowNumbers = (pg) => pg.locator("tbody tr td.number").evaluateAll((cells) => cells.map((c) => c.textContent.trim()));
// What a glide animates (lib/glide.ts), started in the press itself: each row's own animations, "glide" by id. A row that
// moved slides (a transform); a row that came in fades in (its opacity).
const glides = (pg) =>
  pg.locator("tbody tr").evaluateAll((trs) =>
    trs.flatMap((tr) =>
      tr
        .getAnimations()
        .filter((a) => a.id === "glide")
        .map((a) => ({
          row: tr.querySelector("td.number")?.textContent.trim(),
          moves: a.effect.getKeyframes().some((k) => k.transform !== undefined && k.transform !== "none"),
        })),
    ),
  );
const rowsOf = (list, moves) =>
  list
    .filter((g) => g.moves === moves)
    .map((g) => g.row)
    .toSorted()
    .join(",");
// The list has settled when no glide runs.
const settle = (pg) =>
  pg.waitForFunction(() => [...document.querySelectorAll("tbody tr")].every((tr) => tr.getAnimations().every((a) => a.id !== "glide")));
const audit = async (pg) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () => {
    const r = await window.axe.run(document.querySelector(".list"), {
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
  const pg = await page();
  const sentence = pg.locator(".projects-says");
  check(
    "the list leads with its answer: the money over budget, in short, and what else needs action",
    (await says(pg)) === "170 t kr. over budget · 1 kræver handling",
    await says(pg),
  );
  // The same figure the key figures give under Tilbage af budget, worked out from the same rows: said there to a screen
  // reader, as the sentence and the tab say it to the eye.
  const kpi = flat(await pg.locator(".kpi").filter({ hasText: "Tilbage af budget" }).innerText());
  check("…and the exact 170.450,50 kr. is said under Tilbage af budget", kpi.includes("heraf 2 over budget med i alt 170.450,50 kr."), kpi);
  const look = await sentence.evaluate((el) => {
    const s = getComputedStyle(el);
    const h1 = getComputedStyle(document.querySelector("h1"));
    return { size: s.fontSize, weight: s.fontWeight, color: s.color, ink: h1.color, live: el.getAttribute("aria-live") };
  });
  check(
    "…at 20px, semibold, in the titles' solid ink, said to a screen reader as it changes",
    look.size === "20px" && look.weight === "590" && look.color === look.ink && look.live === "polite",
    JSON.stringify(look),
  );
  check("the head says its title alone (the tabs count, the sentence answers)", (await pg.locator(".view-head .subtitle").count()) === 0);

  // ── Take hold: each tab, its own answer ──
  const expected = [
    ["Over budget", "170 t kr. over budget", 2],
    ["Kræver handling", "1 kræver handling", 1],
    ["På sporet", "1 projekt er på sporet, med 830 t kr. tilbage af budgettet", 1],
    ["Mangler data", "Mangler data: 1 uden Budgetark, 1 ikke i e-conomic, 1 ikke læst fra e-conomic", 3],
  ];
  for (const [name, sentenceText, count] of expected) {
    await tab(pg, name).click();
    await settle(pg);
    const rows = await pg.locator("tbody tr").count();
    const onTab = (await tab(pg, name).innerText()).replace(/\s/g, "");
    check(
      `${name}: the sentence says what the tab's ${count} project(s) come to, and the tab how many they are`,
      (await says(pg)) === sentenceText && rows === count && onTab === `${name}${count}`.replace(/\s/g, ""),
      `${await says(pg)} · ${rows} rows · ${onTab}`,
    );
  }
  await tab(pg, "Alle").click();
  await settle(pg);

  // The search is a lookup, with its own count: a keystroke leaves the answer be.
  const before = await says(pg);
  await pg.getByRole("searchbox", { name: "Søg projekt" }).fill("gade");
  check("the search leaves the sentence be", (await says(pg)) === before && (await pg.locator("tbody tr").count()) < 7, await says(pg));
  await pg.getByRole("searchbox", { name: "Søg projekt" }).fill("");

  // ── Same marks: the rows glide ──
  // Alle reads 036, 041, 039, 045, 47, 044, 038 (by status); Mangler data keeps 045, 47 and 044, three rows further up.
  await tab(pg, "Mangler data").click();
  const landed = await rowNumbers(pg);
  const up = await glides(pg);
  check(
    "a tab moves the same rows: the three that stay slide up to their places, nothing drawn anew",
    rowsOf(up, true) === "044,045,47" && rowsOf(up, false) === "",
    JSON.stringify(up),
  );
  check("…and the press lands at once: the tab's rows are the list before the glide ends", landed.join() === "045,47,044", landed.join());
  await settle(pg);
  await tab(pg, "Alle").click();
  const down = await glides(pg);
  check(
    "…back to Alle, they slide back while the four that come in fade in",
    rowsOf(down, true) === "044,045,47" && rowsOf(down, false) === "036,038,039,041",
    JSON.stringify(down),
  );
  await settle(pg);
  const rest = await pg.locator("tbody tr").evaluateAll((trs) => trs.filter((tr) => tr.getAttribute("style")).length);
  check("…and at rest nothing of a glide is left on a row", rest === 0, `${rest} rows styled`);
  const order = await rowNumbers(pg);
  await pg.locator("thead button.sort").filter({ hasText: "Nr." }).click();
  const moving = (await glides(pg)).filter((g) => g.moves).length;
  await settle(pg);
  const sorted = await rowNumbers(pg);
  check(
    "a sort moves the rows from their old places to their new ones",
    moving > 0 && sorted.join() !== order.join() && sorted.length === order.length,
    `${moving} moved · ${order.join(" ")} → ${sorted.join(" ")}`,
  );

  // ── Escape puts them back ──
  await tab(pg, "Over budget").click();
  await settle(pg);
  await tab(pg, "Over budget").focus();
  await pg.keyboard.press("Escape");
  await settle(pg);
  const back = await pg.evaluate(() => ({
    pressed: document.querySelector(".tabs .tab[aria-pressed=true]")?.textContent?.trim(),
    focused: document.activeElement?.textContent?.trim(),
  }));
  check(
    "Escape on a tab puts the list back: every project, the Alle tab chosen and focused",
    /^Alle\s*\d+$/.test(back.pressed ?? "") &&
      /^Alle\s*\d+$/.test(back.focused ?? "") &&
      (await pg.locator("tbody tr").count()) === 7 &&
      (await says(pg)) === "170 t kr. over budget · 1 kræver handling",
    JSON.stringify(back),
  );

  // ── Speed: a press answered within 100 ms (the web's INP threshold), with the glide; and no frame of it long (the
  //    glide itself runs on the compositor, so the main thread's part is the one update) ──
  await pg.evaluate(() => {
    window.__long = [];
    new PerformanceObserver((list) => window.__long.push(...list.getEntries().map((e) => Math.round(e.duration)))).observe({
      type: "long-animation-frame",
    });
  });
  // From Alle, whatever the checks above left; a press whose answer doesn't change within 2 s is counted as never answered.
  await tab(pg, "Alle").click();
  await settle(pg);
  const times = [];
  for (const name of ["Over budget", "Kræver handling", "Alle", "Mangler data", "Alle", "På sporet", "Alle"]) {
    times.push(
      await pg.evaluate((label) => {
        const el = document.querySelector(".projects-says");
        const was = el.textContent;
        const button = [...document.querySelectorAll(".tabs .tab")].find((b) => b.textContent.trim().startsWith(label));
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
          button.click();
        });
      }, name),
    );
    await settle(pg);
  }
  const slowest = Math.max(...times);
  check("every press is answered within 100 ms, gliding", slowest < 100, `${times.join(", ")} ms`);
  // Gated on a production build (vite build, then vite preview): React's development build, which the dev server serves,
  // renders several times slower, so there the frames are said, not judged.
  const long = await pg.evaluate(() => window.__long);
  const production = await pg.evaluate(() => document.querySelector('script[src*="/@vite/client"]') === null);
  if (production) check("…and none of their frames is long (over 50 ms)", long.length === 0, `${long.join(", ")} ms`);
  else results.push(`INFO  frames over 50 ms on the dev server (gated on a production build): ${long.join(", ") || "none"}`);

  // ── axe, light ──
  const light = await audit(pg);
  check("axe: the list and its answer, light", light.length === 0, light.join(" | "));
  await tab(pg, "Over budget").click();
  await settle(pg);
  await pg.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  // The controls' colours fade to the new theme (150ms); axe reads the page once they have.
  await pg.waitForFunction(() => document.getAnimations().every((a) => !(a instanceof CSSTransition)));
  const dark = await audit(pg);
  check("axe: a tab's answer, dark", dark.length === 0, dark.join(" | "));
  await pg.context().close();
}

// ── Reduced motion: the new rows are simply there ──
{
  const pg = await page({ reduced: true });
  await tab(pg, "Over budget").click();
  const moved = (await glides(pg)).length;
  check(
    "under reduced motion nothing glides, and the tab's answer is there at once",
    moved === 0 && (await says(pg)) === "170 t kr. over budget" && (await rowNumbers(pg)).join() === "036,041",
    `${moved} glides`,
  );
  await pg.context().close();
}

// ── Til underskrift, and English ──
{
  const pg = await page({ data: withUnsigned });
  await tab(pg, "Til underskrift").click();
  await settle(pg);
  const sold = flat(await pg.locator(".kpi").filter({ hasText: "Solgt" }).innerText());
  check(
    "Til underskrift: what the unsigned changes come to, in short, and how many they are under Solgt",
    (await says(pg)) === "50 t kr. uden underskrift" && sold.includes("+ 50.000,50 kr. uden underskrift (2)"),
    `${await says(pg)} · ${sold}`,
  );
  await pg.context().close();
}
{
  const pg = await page({ lang: "en", width: 390 });
  check(
    "in English, on a phone",
    (await says(pg)) === "DKK 170k over budget · 1 needs attention" &&
      (await pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0,
    await says(pg),
  );
  await pg.context().close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
