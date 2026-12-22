// An accessibility audit with axe-core (WCAG 2.2 A and AA) of every place and open state, dark and light, Danish and
// English. Invented data only. Prints each rule broken, where, and how many times.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

// The invented portfolio to audit: OMNIE_E2E_AXE_DATA names a variant (axe-unsigned.mjs, axe-to-sign.mjs).
const { ai, p, settings } = await import(process.env.OMNIE_E2E_AXE_DATA ?? "./tl-data.mjs");
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const browser = await launch();
const found = new Map();
// An invented crew, with someone on two projects in one week, so the warning under the plan is audited too.
const crew = {
  people: [
    { id: "p1", name: "Ida Holm", role: "Tømrer" },
    { id: "p2", name: "Bo Lind", role: "" },
  ],
  assignments: [
    { id: "a1", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2026-12-14", weeks: 3 },
    { id: "a2", person: "p1", project: "038", projectName: "Østerbrogade 88", from: "2026-12-21", weeks: 1 },
    { id: "a3", person: "p2", project: "999", projectName: "Gammel Kongevej 1", from: "2026-11-02", weeks: 30 },
  ],
};
/** Records a failure under `key`, where it was, and up to four nodes. */
function record(key, where, nodes) {
  const entry = found.get(key) ?? { where: new Set(), nodes: new Set() };
  entry.where.add(where);
  for (const n of nodes.slice(0, 4)) entry.nodes.add(n);
  found.set(key, entry);
}

/** Waits for every animation on the page that ends (an endless one, the hook turning while something is read, is left
 * out) to finish, for at most `ms`. Returns the ones still not finished then, named, so a paused or never-playing
 * animation fails the audit instead of hanging it. */
const settle = (pg, ms = 2000) =>
  pg.evaluate(async (limit) => {
    const ending = document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime));
    const done = Promise.all(ending.map((a) => a.finished.catch(() => null))).then(() => "done");
    const late = new Promise((resolve) => setTimeout(resolve, limit, "late"));
    if ((await Promise.race([done, late])) === "done") return [];
    return ending
      .filter((a) => a.playState !== "finished" && a.playState !== "idle")
      .map((a) => {
        const t = a.effect?.target;
        const slot = t?.getAttribute?.("data-slot");
        const kind = t?.classList?.[0] ? `.${t.classList[0]}` : "";
        const on = t ? `${t.tagName.toLowerCase()}${t.id ? `#${t.id}` : ""}${kind}${slot ? `[data-slot=${slot}]` : ""}` : "?";
        return `${a.animationName ?? a.transitionProperty ?? (a.id || "an animation")} on ${on}, ${a.playState}`;
      });
  }, ms);

/** axe's WCAG 2.2 A/AA rules over `include` (the whole page, or a list of selectors); with `contrastOnly`, colour
 * contrast alone, with how many texts it couldn't judge. */
const axeRun = (pg, include, contrastOnly = false) =>
  pg.evaluate(
    async ([only, contrast]) => {
      const r = await window.axe.run(only ? { include: only.map((s) => [s]) } : document, {
        runOnly: contrast
          ? { type: "rule", values: ["color-contrast"] }
          : { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
      });
      // Text an open menu lies over (the Eksportér menu over Faktureret's label on Projekter, 2026-12-21): hidden by the
      // menu while it is open, so not read then; the menu's own text is judged, and the text under it in every other state.
      const underMenu = (n) => {
        if (!n.any.some((c) => c.data?.messageKey === "bgOverlap")) return false;
        const el = document.querySelector(n.target[0]);
        const box = el?.getBoundingClientRect();
        const top = box ? document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) : null;
        return top?.closest('[role="menu"]') != null && !el.closest('[role="menu"]');
      };
      const unjudged = contrast
        ? r.incomplete.flatMap((v) =>
            v.nodes
              .filter((n) => !/(^|[\s>])select$/.test(n.target.join(" ")))
              .filter((n) => !n.any.some((c) => c.data?.messageKey === "shortTextContent"))
              .filter((n) => !underMenu(n))
              .map((n) => `${n.target.join(" ")} (${n.any.map((c) => c.data?.messageKey ?? c.id).join(", ")})`),
          )
        : [];
      return r.violations
        .map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.map((n) => `${n.target.join(" ")} :: ${(n.failureSummary || "").split("\n").slice(1, 2).join(" ").slice(0, 140)}`),
        }))
        .concat(
          unjudged.length
            ? [
                {
                  id: "color-contrast",
                  impact: "unjudged",
                  help: "texts axe couldn't judge with the glass solid and the gradients off",
                  nodes: unjudged,
                },
              ]
            : [],
        );
    },
    [include, contrastOnly],
  );

// axe can't judge text on see-through glass, on a gradient (the ground's daylight wash, a panel's sheen, a glass
// pill's light) or over a drawn ::before (the sliding lens, the sidebar's frost): it files all of it as incomplete,
// never as a violation, so on its own it judges almost no text in this world. So each audit runs a second time for
// colour contrast alone, over the whole page, with every pane of liquid glass made its opaque fallback
// (--glass-solid, no blur: what a webview without backdrop-filter shows), every background image off, those drawn
// layers hidden and nothing stuck in place (a sticky bar would cover the text scrolled under it), where axe measures
// every ink against the solid fill it sits on. Each of today's gradients lightens what is under dark ink (the light
// sheens and wash, white at up to 95%; in dark, the primary's light under its dark ink) or is faint (ice at 22% or
// less in dark), so the solid fill is the harder test, with two exceptions: the light primary's sheen at its
// brightest (20% white on hover) still leaves its white text 5.13:1, and ink on the lens (its tint, light and sheen), which
// liquid-checks.mjs holds on the rendered pixels (each row's chosen words, both themes), with the lens's ring. A text
// axe still can't judge then is a failure, but for one too short to tell (a lone digit) and a native <select>, which
// the system draws. A gradient added later that darkens what is under light text needs its own measure.
const SOLID =
  ".liquid{background-color:var(--glass-solid)!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}" +
  "*,*::before,*::after{background-image:none!important}" +
  ".lens::before,.frost::before{display:none!important}";

async function audit(pg, where) {
  // What is read, not a frame of an opening: a menu or dialog that springs open fades in over 240ms, so the audit waits
  // for it, at most 2s; one still running then is a failure, named.
  const stuck = await settle(pg);
  if (stuck.length) record("animation still running 2s after the page settled (the audit can't wait for it)", where, stuck);
  await pg.addScriptTag({ content: axe });
  for (const v of await axeRun(pg)) record(`${v.id} (${v.impact}): ${v.help}`, where, v.nodes);
  const solid = await pg.addStyleTag({ content: SOLID });
  // Nothing stuck in place for this pass, so no sticky bar covers the text under it; put back afterwards.
  await pg.evaluate(() => {
    for (const el of document.querySelectorAll("*"))
      if (getComputedStyle(el).position === "sticky") {
        el.dataset.axeSticky = `${el.style.getPropertyValue("position")}|${el.style.getPropertyPriority("position")}`;
        el.style.setProperty("position", "static", "important");
      }
  });
  try {
    for (const v of await axeRun(pg, null, true)) record(`glass solid, gradients off: ${v.id} (${v.impact}): ${v.help}`, where, v.nodes);
  } finally {
    await pg.evaluate(() => {
      for (const el of document.querySelectorAll("[data-axe-sticky]")) {
        const [value, priority] = el.dataset.axeSticky.split("|");
        if (value) el.style.setProperty("position", value, priority);
        else el.style.removeProperty("position");
        delete el.dataset.axeSticky;
      }
    });
    await solid.evaluate((el) => el.remove());
  }
}

// Self-test of the wait: a paused animation is reported, named, within a few seconds, not waited on forever; an endless
// one (a turning ring) is never waited on or reported.
{
  const pg = await browser.newPage();
  await pg.setContent('<div id="paused"></div>');
  await pg.evaluate(() => {
    document
      .getElementById("paused")
      .animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, id: "self-test" })
      .pause();
    document.getElementById("paused").animate([{ rotate: "0deg" }, { rotate: "360deg" }], { duration: 800, iterations: Infinity });
  });
  const started = Date.now();
  const stuck = await settle(pg, 500);
  const took = Date.now() - started;
  if (!(stuck.length === 1 && stuck[0].startsWith("self-test on div#paused, paused") && took < 3000))
    record("self-test: the animation wait didn't report a paused animation quickly", "self-test", [
      `${JSON.stringify(stuck)} after ${took}ms`,
    ]);
  await pg.close();
}
for (const theme of ["dark", "light"]) {
  for (const lang of ["da", "en"]) {
    const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await pg.addInitScript(
      ([pf, s, a, th, lg, c]) => {
        localStorage.setItem("omnie.theme.chosen", th);
        localStorage.setItem("omnie.lang", lg);
        const answers = {
          portfolio: () => pf,
          settings: () => s,
          ai_settings: () => a,
          crew: () => c,
          // Invented e-conomic figures for Fra e-conomic, read on a project's page.
          economic_project: () => ({
            from: "2000-01-01",
            to: "2026-12-15",
            currency: "DKK",
            lines: [
              { number: "10", name: "Materialer", amount: "412500.5" },
              { number: null, name: null, amount: "1250" },
            ],
            total: "413750.5",
            netInvoiced: "650000",
            invoiceCount: 3,
            retrievedAt: "2026-12-15T10:59:00Z",
          }),
        };
        window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
      },
      [p, settings, ai, theme, lang, crew],
    );
    await pg.goto(process.argv[2]);
    await pg.locator("h1").first().waitFor();
    await pg.waitForTimeout(300);
    const tag = `${theme}/${lang}`;
    // The audit is only of the theme it says: if the page didn't come up in the seeded one, that is a failure, not a
    // clean audit of the other theme twice.
    const shown = await pg.locator("html").getAttribute("data-theme");
    if (shown !== theme) {
      const key = `seeded theme not shown: ${theme} seeded, ${shown} shown`;
      const entry = found.get(key) ?? { where: new Set(), nodes: new Set() };
      entry.where.add(tag);
      found.set(key, entry);
    }
    const t =
      lang === "da"
        ? {
            projects: "Projekter",
            timeline: "Tidslinje",
            toFix: "Fejl i Budgetark",
            crew: "Bemanding",
            changeOrders: "Tillæg",
            assign: "Sæt på projekt",
            editIda: /^Ida Holm Tømrer, /,
            sources: "Datakilder",
            settings: "Indstillinger",
            menu: /^Omnie/,
            removeP1: "Fjern Anthropic · claude-opus-5-5",
            preset: "Start fra",
            ask: "Spørg AI",
            export: "Eksportér",
            table: "Vis som tabel",
            addOpen: "Tilføj en udbyder…",
            showSetup: "Opsætning til agenter",
            setupAgain: "Sæt op med en ny kode…",
          }
        : {
            projects: "Projects",
            timeline: "Timeline",
            toFix: "Budgetark issues",
            crew: "Crew",
            changeOrders: "Change orders",
            assign: "Put on a project",
            editIda: /^Ida Holm Tømrer, /,
            sources: "Data sources",
            settings: "Settings",
            menu: /^Omnie/,
            removeP1: "Remove Anthropic · claude-opus-5-5",
            preset: "Start from",
            ask: "Ask AI",
            export: "Export",
            table: "Show as table",
            addOpen: "Add a provider…",
            showSetup: "Setup for agents",
            setupAgain: "Set up with a new code…",
          };
    await audit(pg, `list ${tag}`);
    await pg.locator(".view-actions").getByRole("button", { name: t.export }).click();
    await audit(pg, `export menu ${tag}`);
    await pg.keyboard.press("Escape");
    await pg.locator(".view-actions").getByRole("button", { name: t.ask }).click();
    await pg.locator(".ask").waitFor();
    await audit(pg, `ask ${tag}`);
    await pg.keyboard.press("Escape");
    await pg.keyboard.press("Meta+k");
    await pg.locator(".palette input").waitFor();
    await pg.keyboard.type("bro");
    await audit(pg, `gå til ${tag}`);
    await pg.keyboard.press("Escape");
    await pg.getByRole("button", { name: "Strandvejen 12" }).click();
    await pg.locator(".crumbs").waitFor();
    await pg.waitForTimeout(300);
    await audit(pg, `project ${tag}`);
    await pg.locator(".finance").getByRole("button", { name: t.table }).first().click();
    // From the top: scrolled to that button, a line of the costs was half behind the sections bar, and too small by that alone
    // (it passes with nothing stuck in place).
    await pg.evaluate(() => window.scrollTo(0, 0));
    await audit(pg, `project table ${tag}`);
    await pg.locator("section.economic-costs button:not(.about, .fold)").click();
    await pg.locator("section.economic-costs table").first().waitFor();
    await audit(pg, `project e-conomic ${tag}`);
    // A project ending better than its original budget: the verdict in green, in both themes.
    await pg.locator(".crumbs button").first().click();
    await pg.getByRole("button", { name: "Amagerbrogade 140" }).click();
    await pg.locator(".ending-verdict .verdict-line.better").waitFor();
    await audit(pg, `project better ${tag}`);
    for (const [place, label] of [
      ["timeline", t.timeline],
      ["toFix", t.toFix],
      ["crew", t.crew],
      ["changeOrders", t.changeOrders],
      ["sources", t.sources],
      ["settings", t.settings],
    ]) {
      await pg
        .locator(".places")
        .getByRole("button", { name: new RegExp(`^${label}`) })
        .click();
      await pg.waitForTimeout(300);
      await audit(pg, `${place} ${tag}`);
      if (place === "settings") {
        // Indstillinger (DESK-057): the form for a new provider and the agents' setup shown (each behind its button).
        await pg.getByRole("button", { name: t.addOpen }).click();
        await pg.getByRole("button", { name: t.showSetup }).click();
        await audit(pg, `settings ai ${tag}`);
        // The setup code's form, opened.
        await pg.getByText(t.setupAgain).click();
        await pg.locator("form.setup-code").waitFor();
        await audit(pg, `settings setup code ${tag}`);
        // A list open: a new provider's "Start fra" (the language and the theme are segments since the audit of
        // 2026-12-21, shell 10).
        await pg.locator("form.add-provider").getByRole("combobox", { name: t.preset }).click();
        await pg.getByRole("listbox").waitFor();
        await audit(pg, `settings provider list ${tag}`);
        await pg.keyboard.press("Escape");
        // A removal's question.
        await pg.getByRole("button", { name: t.removeP1 }).click();
        await pg.getByRole("alertdialog").waitFor();
        await audit(pg, `settings remove provider ${tag}`);
        await pg.keyboard.press("Escape");
        await pg.getByRole("alertdialog").waitFor({ state: "detached" });
        // The sidebar's menu.
        await pg.locator("aside").getByRole("button", { name: t.menu }).click();
        await pg.getByRole("menu").waitFor();
        await audit(pg, `sidebar menu ${tag}`);
        await pg.keyboard.press("Escape");
      }
      if (place === "crew") {
        // Its two dialogs, open (including the overlap warning inside the plan dialog).
        await pg.locator(".view-actions").getByRole("button", { name: t.assign }).click();
        await pg.locator("dialog.crew-dialog").waitFor();
        await audit(pg, `crew plan dialog ${tag}`);
        await pg.locator("dialog.crew-dialog select").nth(0).selectOption("p1");
        await pg.locator("dialog.crew-dialog select").nth(1).selectOption("039");
        await pg.locator('dialog.crew-dialog input[type="number"]').fill("3");
        await pg.locator("dialog.crew-dialog .crew-overlap").waitFor();
        await audit(pg, `crew plan dialog overlap ${tag}`);
        await pg.keyboard.press("Escape");
        await pg.locator("dialog.crew-dialog").waitFor({ state: "detached" });
        await pg.getByRole("button", { name: /^036 Strandvejen 12:/ }).click();
        await pg.locator("dialog.crew-dialog").waitFor();
        await audit(pg, `crew edit dialog ${tag}`);
        await pg.keyboard.press("Escape");
        await pg.locator("dialog.crew-dialog").waitFor({ state: "detached" });
        await pg.getByRole("button", { name: t.editIda }).click();
        await pg.locator("dialog.crew-dialog").waitFor();
        await audit(pg, `crew person dialog ${tag}`);
        await pg.keyboard.press("Escape");
        await pg.locator("dialog.crew-dialog").waitFor({ state: "detached" });
      }
    }
    await pg
      .locator(".places")
      .getByRole("button", { name: new RegExp(`^${t.timeline}`) })
      .click();
    await pg.locator(".portfolio-months").getByRole("button", { name: t.table }).click();
    await audit(pg, `timeline table ${tag}`);
    await pg.close();
  }
}
await browser.close();
if (found.size === 0) console.log("no violations");
for (const [key, { where, nodes }] of found) {
  console.log(`\n${key}\n  where: ${[...where].join(", ")}`);
  for (const n of [...nodes].slice(0, 6)) console.log(`  - ${n}`);
}
process.exit(found.size === 0 ? 0 : 1);
