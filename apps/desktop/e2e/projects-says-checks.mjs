// Projekter thinks out loud (DESIGN.md, place 3 of docs/plans/thinking-out-loud.md): the sentence above the status tabs
// answers what the chosen tab's projects come to, summed exactly; a tab, a sort or Escape moves the same rows to their
// places (a same-document View Transition), and nothing moves under reduced motion; a press is answered within 100 ms,
// and on a production build none of its frames is long; axe-core's WCAG 2.2 A and AA rules in both themes. Invented data
// only; nothing is sent anywhere.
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
// What the View Transition animates: the groups of the rows (each named project-row-<its place in the read>). A glide's
// animations start a frame or two after the press (once the old places are kept and the new ones drawn): waited for.
const rowGroups = (pg) =>
  pg.evaluate(() =>
    document
      .getAnimations()
      .map((a) => a.effect?.pseudoElement ?? "")
      .filter((e) => e.startsWith("::view-transition-group(project-row-")),
  );
// Whether a glide started within 3 s: false (and the check says so) rather than the suite stopping.
const glideStarted = (pg) =>
  pg
    .waitForFunction(
      () => document.getAnimations().some((a) => (a.effect?.pseudoElement ?? "").startsWith("::view-transition-group(project-row-")),
      null,
      { timeout: 3000 },
    )
    .then(
      () => true,
      () => false,
    );
const named = (pg) => pg.locator("tbody tr").evaluateAll((trs) => trs.filter((tr) => tr.style.viewTransitionName !== "").length);
// A press names the rows at once and the glide lets go of the names when it is done (lib/glide.ts): the list has settled
// when no row is named and nothing of a View Transition still runs.
const settle = (pg) =>
  pg.waitForFunction(
    () =>
      [...document.querySelectorAll("tbody tr")].every((tr) => tr.style.viewTransitionName === "") &&
      document.getAnimations().every((a) => !(a.effect?.pseudoElement ?? "").startsWith("::view-transition")),
  );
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
    "the list leads with its answer: the money over budget, summed exactly, and what else needs action",
    (await says(pg)) === "2 projekter er i alt 170.450,50 kr. over budget, og 1 kræver handling",
    await says(pg),
  );
  // The same figure the key figures give under Tilbage af budget, worked out from the same rows.
  const kpi = flat(await pg.locator(".kpi").filter({ hasText: "Tilbage af budget" }).innerText());
  check("…the same 170.450,50 kr. Tilbage af budget says is over", kpi.includes("2 over budget · 170.450,50 kr."), kpi);
  const look = await sentence.evaluate((el) => {
    const s = getComputedStyle(el);
    const h1 = getComputedStyle(document.querySelector("h1"));
    return { size: s.fontSize, weight: s.fontWeight, color: s.color, ink: h1.color, live: el.getAttribute("aria-live") };
  });
  check(
    "…at 20px, semibold, in the titles' solid ink, said to a screen reader as it changes",
    look.size === "20px" && look.weight === "600" && look.color === look.ink && look.live === "polite",
    JSON.stringify(look),
  );
  check("the head says its title alone (the tabs count, the sentence answers)", (await pg.locator(".view-head .subtitle").count()) === 0);

  // ── Take hold: each tab, its own answer ──
  const expected = [
    ["Over budget", "2 projekter er i alt 170.450,50 kr. over budget", 2],
    ["Kræver handling", "1 projekt kræver handling", 1],
    ["På sporet", "1 projekt er på sporet, med 830.000,00 kr. tilbage af budgettet", 1],
    ["Mangler data", "Mangler data: 1 uden Budgetark, 1 ikke i e-conomic, 1 ikke læst fra e-conomic", 3],
  ];
  for (const [name, sentenceText, count] of expected) {
    await tab(pg, name).click();
    await settle(pg);
    const rows = await pg.locator("tbody tr").count();
    check(
      `${name}: the sentence says the tab's ${count} project(s)`,
      (await says(pg)) === sentenceText && rows === count,
      `${await says(pg)} · ${rows} rows`,
    );
  }
  await tab(pg, "Alle projekter").click();
  await settle(pg);

  // The search is a lookup, with its own count: a keystroke leaves the answer be.
  const before = await says(pg);
  await pg.getByRole("searchbox", { name: "Søg projekt" }).fill("gade");
  check("the search leaves the sentence be", (await says(pg)) === before && (await pg.locator("tbody tr").count()) < 7, await says(pg));
  await pg.getByRole("searchbox", { name: "Søg projekt" }).fill("");

  // ── Same marks: the rows glide ──
  await tab(pg, "Over budget").click();
  // During the glide every row shown is named (the old ones, then the new); at rest none.
  const whileGliding = await pg.locator("tbody tr").evaluateAll((trs) => ({
    rows: trs.length,
    named: trs.filter((tr) => tr.style.viewTransitionName.startsWith("project-row-")).length,
  }));
  const glided = await glideStarted(pg);
  const groups = await rowGroups(pg);
  // Over budget keeps Alle's first two rows (036 and 041, the 1st and 4th of the read): they glide; the others fade out.
  check(
    "a tab moves the same rows: the rows that stay glide, each in its own group",
    glided && groups.toSorted().join(" ") === "::view-transition-group(project-row-0) ::view-transition-group(project-row-3)",
    glided ? groups.join(" ") : "no glide started",
  );
  await settle(pg);
  check(
    "…named only while they glide (a list at rest names nothing)",
    whileGliding.rows > 0 && whileGliding.named === whileGliding.rows && (await named(pg)) === 0,
    `${whileGliding.named} of ${whileGliding.rows} named while gliding`,
  );
  await tab(pg, "Alle projekter").click();
  await settle(pg);
  const order = await rowNumbers(pg);
  await pg.locator("thead button.sort").filter({ hasText: "Nr." }).click();
  const sortGlided = await glideStarted(pg);
  const moving = await pg.evaluate(
    () =>
      document
        .getAnimations()
        .filter((a) => (a.effect?.pseudoElement ?? "").startsWith("::view-transition-group(project-row-"))
        .map((a) => {
          const k = a.effect.getKeyframes();
          return k[0]?.transform !== k.at(-1)?.transform;
        })
        .filter(Boolean).length,
  );
  await settle(pg);
  const sorted = await rowNumbers(pg);
  check(
    "a sort moves the rows from their old places to their new ones",
    sortGlided && moving > 0 && sorted.join() !== order.join() && sorted.length === order.length,
    `${sortGlided ? moving : "no glide started, 0"} moved · ${order.join(" ")} → ${sorted.join(" ")}`,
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
    back.pressed?.startsWith("Alle projekter") &&
      back.focused?.startsWith("Alle projekter") &&
      (await pg.locator("tbody tr").count()) === 7 &&
      (await says(pg)) === "2 projekter er i alt 170.450,50 kr. over budget, og 1 kræver handling",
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
  await tab(pg, "Alle projekter").click();
  await settle(pg);
  const times = [];
  for (const name of [
    "Over budget",
    "Kræver handling",
    "Alle projekter",
    "Mangler data",
    "Alle projekter",
    "På sporet",
    "Alle projekter",
  ]) {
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
  const namedNow = await named(pg);
  // Long enough for a glide to have started had one been asked for.
  await pg.waitForTimeout(400);
  const groups = await rowGroups(pg);
  check(
    "under reduced motion nothing glides, and the tab's answer is there at once",
    groups.length === 0 && namedNow === 0 && (await says(pg)) === "2 projekter er i alt 170.450,50 kr. over budget",
    `${groups.length} groups · ${namedNow} named`,
  );
  await pg.context().close();
}

// ── Til underskrift, and English ──
{
  const pg = await page({ data: withUnsigned });
  await tab(pg, "Til underskrift").click();
  await settle(pg);
  check(
    "Til underskrift: the unsigned changes and their sum, exactly",
    (await says(pg)) === "2 ændringer venter på underskrift, i alt 50.000,50 kr.",
    await says(pg),
  );
  await pg.context().close();
}
{
  const pg = await page({ lang: "en", width: 390 });
  check(
    "in English, on a phone",
    (await says(pg)) === "2 projects are DKK 170,450.50 over budget in all, and 1 needs attention" &&
      (await pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0,
    await says(pg),
  );
  await pg.context().close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
