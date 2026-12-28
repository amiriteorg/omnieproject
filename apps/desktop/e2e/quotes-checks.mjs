// Tilbud (the sales pipeline, ADR-0010 amendment 3) in the demo build: the list, the board and the figures, a quote moved by a press, by dragging
// and back again, why one was lost, its days and where it came from, the way to its calculation and back, a new one, the
// export, the follow-up on I dag, the phone's tabs, 320px, and axe-core's WCAG 2.2 A and AA rules in both themes. The
// quotes are the demo's own, invented. Not part of run.mjs:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/quotes-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();

/** The page is there: its sentence, or in the figures the four of them. */
const LOADED = ".quotes-says, .quotes .kpis";
const says = async (pg) => flat(await pg.locator(".quotes-says").innerText());
/** Another way to see the same quotes. */
const view = (pg, name) => pg.locator(".page-bar").getByRole("button", { name, exact: true }).click();

async function page({ width = 1440, height = 1000, theme = "light", lang = "da", view = "list", ...more } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, ...more });
  await context.addInitScript(
    ([t, l, v]) => {
      localStorage.setItem("omnie.theme.chosen", t);
      localStorage.setItem("omnie.lang", l);
      // Once: the view chosen on the page is the one kept. (launch() leaves every place as its list, so it is always there.)
      if (sessionStorage.getItem("e2e.view")) return;
      sessionStorage.setItem("e2e.view", v);
      localStorage.setItem("omnie.quotes.view", v);
    },
    [theme, lang, view],
  );
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}#/tilbud`);
  await pg.locator(LOADED).first().waitFor({ timeout: 30_000 });
  return pg;
}
const stage = (pg, name) => pg.locator(`[data-stage="${name}"]`);
const card = (pg, title) => pg.locator(`[data-quote="${title}"]`);
const inStage = async (pg, title) => card(pg, title).evaluate((e) => e.closest("[data-stage]").dataset.stage);
const kpi = async (pg, i) => flat(await pg.locator(".quotes .kpi").nth(i).innerText());
const done = async (pg) => flat(await pg.locator(".quote-done").innerText());
const audit = async (pg) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () =>
    (
      await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })
    ).violations.map(
      (v) =>
        `${v.id}: ${v.nodes
          .map((n) => n.target.join(" "))
          .slice(0, 3)
          .join("; ")}`,
    ),
  );
};

{
  const pg = await page();
  const waits = flat(await stage(pg, "due").locator("header").innerText());
  check(
    "one sentence says what is out, and the first group how many wait",
    (await says(pg)) === "4,2 mio. kr. ude" && /^Følg op 2 /.test(waits),
    `${await says(pg)} | ${waits}`,
  );
  const groups = await pg.locator("[data-stage]").evaluateAll((l) => l.map((e) => e.dataset.stage));
  check("the list puts what to follow up first", groups.join() === "due,sent,draft,won,lost", groups.join());
  await pg.getByRole("button", { name: "Fjordgade 17", exact: true }).focus();
  await pg.keyboard.press("ArrowDown");
  await pg.keyboard.press("ArrowDown");
  const at = await pg.evaluate(() => document.activeElement.textContent);
  check("the arrows go from quote to quote, over the groups", at === "Bakkevej 33", at);
  await view(pg, "Tal");
  const numbersSay = flat(await pg.locator(".quotes-numbers-say").innerText());
  check(
    "Tal opens with how many were won, and what most was lost on",
    /^8 af 13 vundet · Pris kostede 2,8 mio\. kr\.$/.test(numbersSay),
    numbersSay,
  );
  check("what is out with customers, and how many", /^Ude hos kunder 4,2 mio\. 4 tilbud$/.test(await kpi(pg, 0)), await kpi(pg, 0));
  check("how many to follow up", /^Følg op 2$/.test(await kpi(pg, 1)), await kpi(pg, 1));
  check("the hit rate says what it counts", /^Hitrate, 12 mdr\. \d+ % \d+ af \d+ · \d+ % i kr\.$/.test(await kpi(pg, 3)), await kpi(pg, 3));
  await view(pg, "Liste");
  const first = flat(await stage(pg, "due").locator("[data-quote]").first().innerText());
  check(
    "the one to follow up longest ago stands first, with its number, customer and price",
    /^Fjordgade 17 2026-013 · Ejerforeningen Fjorden .*Sendt 15\. nov\. .*2 dage over 1\.450\.400$/.test(first),
    first,
  );

  // Won, in one press, and back.
  const out = await says(pg);
  await card(pg, "Fjordgade 17").hover();
  await card(pg, "Fjordgade 17")
    .getByRole("button", { name: /^Vundet/ })
    .click();
  check("a press moves it to Vundet at once", (await inStage(pg, "Fjordgade 17")) === "won" && (await says(pg)) !== out);
  check(
    "…says so, and that it is to be approved",
    (await done(pg)).startsWith("Fjordgade 17 er vundet. Ledelse eller økonomi"),
    await done(pg),
  );
  check("…with the way to approve it", (await card(pg, "Fjordgade 17").getByRole("button", { name: "Godkend…" }).count()) === 1);
  await pg.locator(".quote-done").getByRole("button", { name: "Fortryd" }).click();
  check(
    "Fortryd puts it back as it was, its day to follow up too",
    (await inStage(pg, "Fjordgade 17")) === "due" &&
      (await says(pg)) === out &&
      flat(await card(pg, "Fjordgade 17").innerText()).includes("2 dage over"),
  );

  // Lost, and why.
  await card(pg, "Søndergade 4").hover();
  await card(pg, "Søndergade 4").getByRole("button", { name: /^Tabt/ }).click();
  const why = card(pg, "Søndergade 4").getByLabel(/^Hvorfor/);
  await why.selectOption({ label: "Tid" });
  await pg.waitForTimeout(150);
  const said = flat(await card(pg, "Søndergade 4").innerText());
  await view(pg, "Tal");
  check(
    "lost asks why, and the answer is in its line and in the chart",
    / Tid 631\.000$/.test(said) && /Tid .* · 2/.test(flat(await pg.locator(".quotes-why").innerText())),
    flat(await pg.locator(".quotes-why").innerText()),
  );

  // Dragged from one group to another.
  await view(pg, "Liste");
  await card(pg, "Eksempelvej 7, tilbud").dragTo(stage(pg, "sent"));
  await pg.waitForTimeout(200);
  check(
    "dragged to Sendt it is sent today, to follow up in two weeks",
    (await inStage(pg, "Eksempelvej 7, tilbud")) === "sent" && /er sendt\. Følg op \d+\. \w+/.test(await done(pg)),
    await done(pg),
  );
  await card(pg, "Rosenvangen 14-18")
    .dragTo(stage(pg, "lost"))
    .catch(() => undefined);
  await stage(pg, "won")
    .getByRole("button", { name: /^Vis alle/ })
    .click();
  check("one approved is sold, and stays", (await inStage(pg, "Rosenvangen 14-18")) === "won");

  // Its days and where it came from.
  const bakkevej = card(pg, "Bakkevej 33");
  await bakkevej.getByRole("button", { name: "Mere om Bakkevej 33" }).click();
  await bakkevej.getByRole("button", { name: "+1 md." }).click();
  await bakkevej.getByLabel("Kommer fra").selectOption({ label: "Anbefaling" });
  await bakkevej.getByLabel("Sendt den").fill("2026-12-01");
  await pg.waitForTimeout(300);
  check(
    "its day sent, day to follow up and where it came from are set",
    /Sendt 1\. dec\..*Følg op/.test(flat(await bakkevej.innerText())),
    flat(await bakkevej.innerText()).slice(0, 120),
  );

  // To the calculation and back.
  await bakkevej.getByRole("button", { name: "Bakkevej 33", exact: true }).click();
  await pg.getByRole("heading", { level: 1, name: "Bakkevej 33" }).waitFor();
  const strip = pg.locator(".quote-strip");
  await strip.waitFor();
  check(
    "its calculation says how far it has come",
    (await strip.locator('[aria-current="step"]').innerText()).trim() === "Sendt" && /Sendt 1\. dec\./.test(flat(await strip.innerText())),
    flat(await strip.innerText()),
  );
  check("…with where it came from as it was set", (await strip.getByLabel("Kommer fra").inputValue()) === "recommended");
  await strip.getByRole("button", { name: /^Vundet/ }).click();
  await pg.locator(".quote-done").getByRole("button", { name: "Fortryd" }).waitFor();
  await pg.waitForTimeout(200);
  await pg.getByRole("button", { name: "Alle tilbud" }).click();
  await pg.locator(LOADED).first().waitFor();
  check(
    "…and what is done there is in the list, one press back",
    (await inStage(pg, "Bakkevej 33")) === "won" && pg.url().endsWith("#/tilbud"),
    pg.url(),
  );

  // Sent, then changed: said, with a way to send it again.
  await pg.getByRole("button", { name: "Ahornvej 12", exact: true }).click();
  await pg.getByLabel("DG %").fill("30");
  await pg.getByLabel("DG %").press("Tab");
  await pg.locator(".save-bar").getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".quote-strip").getByText("Ændret siden sendt").waitFor({ timeout: 10_000 });
  check("a calculation changed after it was sent says so", true);
  await pg.getByRole("button", { name: "Alle tilbud" }).click();
  await card(pg, "Ahornvej 12").getByRole("button", { name: "Mere om Ahornvej 12" }).click();
  await card(pg, "Ahornvej 12").getByRole("button", { name: "Sendt igen i dag" }).click();
  await pg.waitForTimeout(200);
  check("…and sent again it no longer does", !(await card(pg, "Ahornvej 12").innerText()).includes("Ændret siden sendt"));

  // A new one, and the export.
  await pg.getByRole("button", { name: "Nyt tilbud" }).click();
  await pg.locator(".calculation-editor").waitFor();
  check("Nyt tilbud starts a calculation", (await pg.getByRole("heading", { level: 1 }).innerText()).trim() === "Ny kalkulation");
  // The audit of 2026-12-22: one begun and not saved was said only in Kalkulationer, so in Tilbud it looked lost.
  await pg
    .getByRole("textbox", { name: /^(Titel|Navn|Overskrift)/ })
    .first()
    .fill("Kladdevej 9");
  await pg.getByRole("button", { name: "Alle tilbud" }).click();
  await pg.locator(LOADED).first().waitFor();
  check(
    "one begun and not saved is said in Tilbud",
    /Kladdevej 9 Ny, ikke gemt/.test(
      flat(
        await pg
          .locator(".quotes-unsaved")
          .innerText()
          .catch(() => ""),
      ),
    ),
  );
  await pg.locator(".quotes-unsaved").getByRole("button", { name: "Kladdevej 9" }).click();
  await pg.locator(".calculation-editor").waitFor();
  check(
    "…and opens as it was left",
    await pg.locator(".calculation-editor input").evaluateAll((l) => l.some((e) => e.value === "Kladdevej 9")),
  );
  await pg.getByRole("button", { name: "Alle tilbud" }).click();
  await pg.locator(LOADED).first().waitFor();
  await pg.getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "Åbn som regneark" }).click();
  await pg.locator("#workbook-sheet").waitFor({ timeout: 15_000 });
  const words = flat(await pg.locator("#workbook-sheet").innerText());
  check(
    "opens as a spreadsheet: every quote with its customer",
    /Fjordgade 17/.test(words) && /Ejerforeningen Fjorden/.test(words),
    words.slice(0, 120),
  );
  await pg.close();
}

// ── I dag ───────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await pg
    .locator("#places")
    .getByRole("button", { name: /^I dag/ })
    .click();
  const task = pg.locator(".today [data-task]").filter({ hasText: "Tilbud uden svar" });
  await task.first().waitFor({ timeout: 20_000 });
  check(
    "a quote to follow up is on I dag",
    (await task.count()) === 2 && flat(await task.first().innerText()).includes("Fjordgade 17"),
    flat(await task.first().innerText()),
  );
  await task
    .first()
    .getByRole("button", { name: /Se tilbud/ })
    .click();
  // The quote itself, not the list it would be looked for in (the audit of 2026-12-26).
  await pg.locator(".calc-offer").first().waitFor();
  const opened = await pg.locator("main").innerText();
  check(
    "…a press from the quote itself, and one back to I dag",
    (await pg.locator("main input").evaluateAll((all) => all.some((i) => i.value === "Fjordgade 17"))) || opened.includes("Fjordgade 17"),
  );
  await pg.locator("main").getByRole("button", { name: "I dag", exact: true }).click();
  await pg.locator(".today").first().waitFor();
  await pg.close();
}

// ── The chart by the keyboard ───────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page({ view: "figures" });
  const chart = pg.getByRole("slider", { name: "Vundet og tabt" });
  await chart.focus();
  const now = await chart.getAttribute("aria-valuetext");
  await pg.keyboard.press("ArrowLeft");
  const before = await chart.getAttribute("aria-valuetext");
  check("the arrows move between months, each said", now !== before && /^november 2026: Vundet /.test(flat(before)), `${now} ← ${before}`);
  await pg.close();
}

// ── A phone, an iPad, and AA, each way to see them ──────────────────────────────────────────────────────────────────
for (const [name, options] of [
  ["a phone", { width: 390, height: 844, hasTouch: true, isMobile: true }],
  ["320px", { width: 320, height: 640, hasTouch: true, isMobile: true }],
  ["an iPad", { width: 820, height: 1180, hasTouch: true, isMobile: true, theme: "dark", lang: "en" }],
  ["a desktop, dark", { theme: "dark" }],
  ["a desktop, light", {}],
])
  for (const way of ["list", "board", "figures"]) {
    const pg = await page({ ...options, view: way });
    const at = `${name}, ${way}`;
    const over = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(`${at}: nothing runs off the side`, over <= 0, `${over}px`);
    if (options.width < 500 && way === "board") {
      const shown = () => pg.locator("[data-stage]:visible").evaluateAll((l) => l.map((e) => e.dataset.stage));
      const was = await shown();
      await pg.getByRole("tab", { name: /^Tabt/ }).click();
      check(
        `${at}: one stage at a time, by its tab`,
        was.join() === "sent" && (await shown()).join() === "lost",
        `${was} → ${await shown()}`,
      );
    }
    if (way !== "figures")
      await pg
        .locator("[data-quote]:visible")
        .first()
        .getByRole("button", { name: /^(Mere om|More about)/ })
        .click();
    if (options.width < 500) {
      // A name's button reaches over its whole line, so the line is what the finger meets.
      const small = await pg
        .locator(".quotes button:visible, .quotes select:visible")
        .evaluateAll((l) =>
          l
            .map((e) => [
              e.innerText || e.ariaLabel,
              Math.round((e.matches(".quote-name") ? e.closest("[data-quote]") : e).getBoundingClientRect().height),
            ])
            .filter(([, h]) => h < 44),
        );
      check(`${at}: nothing under a finger's size`, small.length === 0, JSON.stringify(small));
    }
    const wrong = await audit(pg);
    check(`${at}: nothing breaks AA`, wrong.length === 0, wrong.join(" | "));
    await pg.close();
  }

// The audit of 2026-12-22: won, then approved, Fortryd was still offered and said the quote was back as it was. It wasn't.
{
  const pg = await page();
  await card(pg, "Fjordgade 17").getByRole("button", { name: "Fjordgade 17", exact: true }).click();
  const strip = pg.locator(".quote-strip");
  await strip.getByRole("button", { name: /^Vundet/ }).click();
  const back = pg.locator(".quote-done").getByRole("button", { name: "Fortryd" });
  await back.waitFor();
  await pg.waitForTimeout(200);
  await pg.getByRole("button", { name: "Godkend", exact: true }).click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.getByRole("textbox").fill("Kunden sagde ja");
  await dialog.getByRole("button", { name: "Godkend" }).click();
  await pg.locator(".calc-approved").waitFor();
  await pg.waitForTimeout(400);
  check("a win can't be taken back once its calculation is approved", (await back.count()) === 0);
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
