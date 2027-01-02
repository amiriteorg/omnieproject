// Nøgletal (module 9) in the demo build (`vite --mode demo`), on the fixed clock (Tuesday 15 December 2026): the place
// from the sidebar and from Gå til, remembered; its six figures, the same as Stade's and Underentreprenører's own; DG per
// project, the most fallen first, said in words and opened with a press or the keyboard, its page going back to Nøgletal;
// the project left out said; Hvor er pengene and the months; the export as CSV and a workbook; English in a narrow
// window; and axe-core's WCAG 2.2 A and AA rules, light and dark. Invented data only. Not part of run.mjs (the figures
// from the organization's records are the demo's and the portal's):
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/key-figures-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch, SHIFT_TAB, TAB } from "./browser.mjs";
import { headlineDa, largestOf } from "./headline.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page(width = 1280) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  // From no payment plan, as a firm starts (the demo otherwise has one per project under way).
  await pg.addInitScript(() => localStorage.setItem("omnie.demo.plans", "none"));
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(url);
  await pg.getByRole("heading", { name: /^(Projekter|Projects)$/ }).waitFor({ timeout: 30_000 });
  return pg;
}
const PLACE = "Nøgletal";
const toPlace = async (pg, name = PLACE) => {
  await pg.locator(".places").getByRole("button", { name, exact: true }).click();
  await ready(pg, name);
};
// The figures from the records are read after the page is drawn: ready when they no longer say they are being read.
const ready = async (pg, name = PLACE) => {
  await pg.getByRole("heading", { name, level: 1 }).waitFor({ timeout: 15_000 });
  await pg.locator(".kf-margins").waitFor({ timeout: 15_000 });
  await pg.waitForFunction(() => !document.querySelector(".key-figures")?.textContent?.includes("…"), null, { timeout: 15_000 });
};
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
// Spaces as one (Danish figures hold no-break spaces), and a minus as a hyphen.
const flat = (s) => s.replace(/\s+/g, " ").replace(/−/g, "-").trim();
/** A span of months as this browser writes it (formatMonthSpan is Intl's formatRange): Chrome "december 2026–januar
 * 2027", WebKit's newer locale data "december 2026 – januar 2027". The months are the check's, the dash's spacing the
 * engine's. */
const monthSpan = (pg, from, to) =>
  pg
    .evaluate(
      ([f, t]) =>
        new Intl.DateTimeFormat("da-DK", { month: "long", year: "numeric", timeZone: "UTC" }).formatRange(
          new Date(`${f}-01T00:00:00Z`),
          new Date(`${t}-01T00:00:00Z`),
        ),
      [from, to],
    )
    .then(flat);
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** A figure's label, value and note, by its label. */
const figure = async (pg, label) => {
  const key = pg.locator(".key-figures > .kpi").filter({ has: pg.locator("dt", { hasText: new RegExp(`^${label}$`) }) });
  return flat(await key.innerText());
};
/** Whether the chart that shows what moved the margin stands before the figures (the audit of 2026-12-22). */
const pictureFirst = (pg) =>
  pg.evaluate(() => {
    const [chart, figures] = [".kf-margins", ".key-figures"].map((x) => document.querySelector(x));
    return Boolean(chart && figures && chart.compareDocumentPosition(figures) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
const rows = async (pg) => (await pg.locator(".kf-margins li button").allInnerTexts()).map(flat);

// ── The place, its figures, and DG per project ─────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  const names = (await pg.locator(".places button").allInnerTexts()).map((s) => s.trim().split("\n")[0]);
  check(
    "the sidebar has Nøgletal first under Økonomi, without a ⌘ number",
    names.indexOf("Nøgletal") === names.indexOf("Budgetter") - 1 &&
      (await pg.locator(".places").getByRole("button", { name: PLACE }).getAttribute("aria-keyshortcuts")) === null,
    names.join(" | "),
  );
  await toPlace(pg);
  check(
    "it opens there, the current place, and its projects are all there: seven with a DG, and the eighth said",
    (await pg.locator(".places").getByRole("button", { name: PLACE }).getAttribute("aria-current")) === "page" &&
      (await rows(pg)).length === 7 &&
      (await pg.locator(".kf-margins").getByText("Ikke med: 1 uden Budgetark.").isVisible()),
    `${(await rows(pg)).length} projects`,
  );
  const labels = (await pg.locator(".key-figures dt").allInnerTexts()).map(flat);
  check(
    "eight figures, in order",
    labels.join(" | ") ===
      "Solgt | Forventet DG | Faktureret | Til fakturering, 30 dage | Udført, ikke faktureret | Faktureret forud for arbejdet | Forfalden fakturering | Til beslutning",
    labels.join(" | "),
  );
  const sold = await figure(pg, "Solgt");
  // Its budgeted DG is said beside the expected one, on Ordrebogen; its DB and the project without a DG beside it, in the
  // export (below).
  const book = flat(await pg.locator(".kf-order-book").innerText());
  check(
    // The QC of 2026-12-20: Projekter's Solgt (14.395.800), the project without a Budgetark in it; DG without it.
    "sold: Projekter's Solgt, and the DG it was budgeted at",
    sold === "Solgt 14.395.800,00 kr." && book.includes("DG 16,3 % Budget 18,5 %"),
    `${sold} | ${/DG 16,3 % .{0,20}/.exec(book)?.[0] ?? book.slice(-200)}`,
  );
  const expected = await figure(pg, "Forventet DG");
  check(
    "expected DG, and how far it moved since it was sold",
    // With what e-conomic has booked on each line, and on none, since 2026-12-26: 17,1 % by the sheets' own. Since
    // 2026-12-27 the closed 041 ends at what it cost, not at its budget: 16,1 % before.
    expected === "Forventet DG 16,3 % Faldet -2,2 point mod budgettet",
    expected,
  );
  const invoiced = await figure(pg, "Faktureret");
  check(
    "invoiced, as a share of the approved revenue, with its meter",
    invoiced === "Faktureret 7.357.800,00 kr. 51,1 % af solgt" && (await pg.locator(".key-figures .bg-series-invoiced").count()) === 1,
    invoiced,
  );
  const under = await figure(pg, "Udført, ikke faktureret");
  const over = await figure(pg, "Faktureret forud for arbejdet");
  const waiting = await figure(pg, "Til beslutning");
  check(
    "from the records: under- and over-invoiced at each stade's newest month, and the invoices to decide",
    // 041's stade is past its Budgetark's last month: what was invoiced by then counts (the audit of 2026-12-20), so no
    // project is left out; 041 is invoiced in full, so the amounts are as before.
    under === "Udført, ikke faktureret 385.940,00 kr. 4 projekter" &&
      over === "Faktureret forud for arbejdet 81.332,00 kr. 4 projekter" &&
      waiting === "Til beslutning 336.000,00 kr. 5 UE-fakturaer",
    `${under} | ${over} | ${waiting}`,
  );
  // The audit of 2026-12-21 (charts 4): with no payment plan, these said 0,00 while Ind og ud said no plan had a dated
  // instalment. The demo has none until one is made (below, with its instalments undated).
  const soonNow = await figure(pg, "Til fakturering, 30 dage");
  const lateNow = await figure(pg, "Forfalden fakturering");
  check(
    "no payment plan: to invoice and overdue aren't known, said as – with why, never 0,00",
    soonNow === "Til fakturering, 30 dage – Ingen betalingsplan endnu" && lateNow === "Forfalden fakturering – Ingen betalingsplan endnu",
    `${soonNow} | ${lateNow}`,
  );

  const lines = await rows(pg);
  check(
    "DG per project: every project with a Budgetark, the most fallen first",
    lines.length === 7 &&
      lines[0]?.startsWith("036 Strandvejen 12: DG 20,4 % budgetteret, 11,7 % forventet nu, -8,7 point.") &&
      lines[1]?.startsWith("041 Frederiksberg Allé 3, bagbygning: DG 18,6 % budgetteret, 15,2 % forventet nu, -3,4 point.") &&
      // The rest by what e-conomic has booked on none of their lines, each less than the one before: 29.700 of 046's 1.786.000 is 1,6.
      lines[2]?.includes("22,7 % budgetteret, 21,1 % forventet nu, -1,6 point.") &&
      lines[3]?.includes("17,4 % budgetteret, 15,9 % forventet nu, -1,5 point.") &&
      lines[4]?.includes("15,9 % budgetteret, 15,1 % forventet nu, -0,8 point.") &&
      lines[6]?.includes("uændret"),
    lines.join(" / "),
  );
  const fallen = pg.locator(".kf-margins li button").first();
  check(
    "a fall of more than 2 points in the bad colour, with its icon and the points in words",
    (await fallen.locator(".text-bad svg, svg.text-bad").count()) >= 1 &&
      (await fallen.locator(".bg-bad").count()) >= 2 &&
      (await pg.locator(".kf-margins li button").nth(2).locator(".bg-bad").count()) === 0,
  );
  check(
    "the page's one sentence: where DG ends, and how far under the sale",
    flat(await pg.locator(".kf-says").innerText()) === "DG 16,3 % · 2,2 point under budget",
    flat(await pg.locator(".kf-says").innerText()),
  );
  check("its name for a screen reader says the whole line", (await fallen.getAttribute("title"))?.endsWith("−8,7 point.") ?? false);
  // Under DG pr. projekt, once; the Ordrebogen above says it under its own figures (order-book-checks.mjs).
  check("the chart of what moved the margin stands under the answer, before the figures", await pictureFirst(pg));
  check("the project left out is said, and why", (await pg.locator(".kf-margins").getByText("Ikke med: 1 uden Budgetark.").count()) === 1);
  check(
    "Hvor er pengene, and the months added up, below",
    (await pg.locator(".kf-money svg").count()) >= 1 &&
      (await pg.getByText("Budgetarkene for 7 projekter med daterede måneder, lagt sammen: hvad hver måned viser.").count()) === 1,
  );
  // Its axis went "−400 t kr. · 0 · 500 t kr. · 1 mio.": uneven steps, two units (the audit of 2026-12-21, charts 10).
  const axis = (await pg.locator('.kf-money svg:has(text[text-anchor="end"])').first().locator('text[text-anchor="end"]').allTextContents())
    .map((label) => label.replace(/\s+/g, " ").trim())
    .join(" · ");
  check("Hvor er pengene's axis goes in even steps, in one unit", axis === "−0,5 mio. · 0 · 0,5 mio. · 1 mio.", axis);

  // Pressing a project opens its page, which goes back to Nøgletal.
  await fallen.click();
  await pg.getByRole("heading", { name: "Strandvejen 12", level: 1 }).waitFor({ timeout: 15_000 });
  check(
    "a project opens with a press, its page under Nøgletal",
    (await pg.locator(".places").getByRole("button", { name: PLACE }).getAttribute("aria-current")) === "page",
  );
  await pg.keyboard.press("Meta+[");
  await ready(pg).catch(() => {});
  if ((await pg.getByRole("heading", { name: PLACE, level: 1 }).count()) === 0) await pg.goBack();
  await ready(pg);
  check("and back to Nøgletal", (await pg.getByRole("heading", { name: PLACE, level: 1 }).count()) === 1);
  // From the keyboard: the second project, Enter.
  await pg.locator(".kf-margins li button").nth(1).focus();
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: "Frederiksberg Allé 3, bagbygning", level: 1 }).waitFor({ timeout: 15_000 });
  check("and with the keyboard", true);

  // The same figures as the places they come from.
  await pg.locator(".places").getByRole("button", { name: "Stade", exact: true }).click();
  // There they are its money chart's newest month's, and its answer's, short.
  await pg.locator(".stade-money-chart .readout").waitFor({ timeout: 15_000 });
  const stade = flat(await pg.locator(".stade-money-chart .readout").innerText());
  const stadeAnswer = flat(await pg.locator(".stade-says-text").innerText());
  check(
    "under- and over-invoiced as Stade says them",
    stade.includes("Ikke faktureret 385.940 ") &&
      stade.includes("Faktureret forud 81.332 ") &&
      stadeAnswer === "386 t kr. ikke faktureret · 81 t kr. forud",
    `${stade} | ${stadeAnswer}`,
  );
  await pg.locator(".places").getByRole("button", { name: "Underentreprenører" }).click();
  await pg.locator(".ue-decisions").waitFor({ timeout: 15_000 });
  const ue = flat(await pg.locator(".subcontracts dl").first().innerText());
  const toDecide = await pg.locator(".ue-waiting > li.decision").count();
  check(
    "to decide as Underentreprenører says it, five invoices",
    ue.startsWith("Til beslutning 336.000,00 kr. ") && toDecide === 5,
    `${toDecide}: ${ue}`,
  );
  await pg.close();
}

// ── At se på, and its ways to each fix ────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await toPlace(pg);
  const look = pg.locator(".kf-look");
  const head = flat(await look.locator("header").innerText());
  const groups = (await look.locator("h3").allInnerTexts()).map(flat);
  check(
    "At se på: what the modules find, the projects with the most to look at first, the hours last",
    // 041 is closed in e-conomic, so that it ended over its budget is a result and no longer something to look at: 9 before.
    head === "At se på 8 ting på 4 projekter" &&
      groups.join(" | ") ===
        "036 Strandvejen 12 | 041 Frederiksberg Allé 3, bagbygning | 038 Østerbrogade 88 | 046 Valby Langgade 60 | Alle projekter",
    `${head} / ${groups.join(" | ")}`,
  );
  const first = flat(await look.locator(":scope > ul > li").first().innerText());
  check(
    "each said in words with its icon: the fall in DG, over budget, a subcontractor beyond the work, invoiced behind the work",
    first.includes("DG 8,7 point under budget") &&
      // The QC of 2026-12-20: with its amount, the words of the project's page; in whole kroner (the owner,
      // 2026-12-21), the exact amount a press away and in the export.
      first.includes("Over budget med 50.827 kr.") &&
      first.includes("Nordlys Altanmontage ApS NA-2077: 25.510 kr. over stade") &&
      first.includes("89.800 kr. ikke faktureret, november 2026") &&
      (await look.locator(":scope > ul > li").first().locator("svg.text-bad").count()) >= 3,
    first,
  );
  const ore = (await look.locator(":scope > ul > li li").allInnerTexts()).map(flat).filter((l) => /\d,\d\d\s?kr\./.test(l));
  check("At se på's amounts are whole kroner: no line carries øre (the owner, 2026-12-21)", ore.length === 0, ore.join(" | "));
  check(
    "the hours, everyone's: a month not approved by its day",
    (await look.getByText("Timer for november 2026: 1 mangler godkendelse", { exact: true }).count()) === 1,
  );
  // Each way goes to its fix: Underentreprenører for the project, Stade for the project, Timer, the project's page.
  await look.locator(":scope > ul > li").first().getByRole("button", { name: "Åbn i Underentreprenører" }).click();
  await pg.locator(".ue-decisions").waitFor({ timeout: 15_000 });
  check("its way to Underentreprenører shows the place for the project", (await pg.locator("#ue-project").inputValue()) === "036");
  await toPlace(pg);
  await look.locator(":scope > ul > li").first().getByRole("button", { name: "Åbn stade" }).click();
  await pg
    .locator(".stade-editor, [class*='stade-editor']")
    .first()
    .waitFor({ timeout: 15_000 })
    .catch(() => {});
  check("its way to Stade opens the project's stade", (await pg.getByRole("heading", { level: 1 }).first().innerText()).includes("036"));
  await toPlace(pg);
  await look.getByRole("button", { name: "Åbn Timer" }).click();
  await pg.getByRole("heading", { name: "Timer", level: 1 }).waitFor({ timeout: 15_000 });
  check("its way to Timer", true);
  await toPlace(pg);
  // The project's name is the way to its page: no "Åbn projektet" beside each (4 of the panel's 11 buttons in the
  // review of 2026-12-21).
  check(
    "each project's name is its way to its page, with no Åbn projektet beside it",
    (await look.getByRole("button", { name: "Åbn projektet" }).count()) === 0 &&
      (await look.locator(":scope > ul > li h3 button").count()) === (await look.locator(":scope > ul > li h3").count()) - 1,
    `${await look.locator(":scope > ul > li h3 button").count()} of ${await look.locator(":scope > ul > li h3").count()}`,
  );
  await look.getByRole("button", { name: "041 Frederiksberg Allé 3, bagbygning" }).click();
  await pg.getByRole("heading", { name: "Frederiksberg Allé 3, bagbygning", level: 1 }).waitFor({ timeout: 15_000 });
  check("and to a project's page", true);
  await pg.close();
}

// ── In and out before any plan has a dated instalment: the subcontractors alone, and said ───────────────────────────
{
  const pg = await page();
  await toPlace(pg);
  const chart = pg.locator(".kf-in-out");
  await chart.waitFor({ timeout: 15_000 });
  const keys = flat(await chart.locator("figcaption").innerText());
  const drawn = await chart.locator("[role=slider] svg").evaluate((svg) => ({
    invoicing: svg.querySelectorAll(".fill-series-invoiced, .fill-series-invoiced\\/30").length,
    stubs: [...svg.querySelectorAll("path")].filter((p) => p.getAttribute("d") && p.getBBox().height < 1.5).length,
    bars: svg.querySelectorAll("path.fill-series-cost, rect.fill-series-cost").length,
  }));
  check(
    "no plan with dates: the subcontractors' bars and keys only, no customers' keys, and no stub for an empty month",
    keys.includes("UE godkendt") && !keys.includes("Faktureret til kunder") && drawn.invoicing === 0 && drawn.stubs === 0 && drawn.bars > 0,
    `${keys} | ${JSON.stringify(drawn)}`,
  );
  const slider = chart.getByRole("slider");
  check(
    "a month without instalments says so, not invoiced 0",
    ((await slider.getAttribute("aria-valuetext")) ?? "").includes(": Ingen rater"),
    (await slider.getAttribute("aria-valuetext")) ?? "",
  );
  // A tap (a finger) picks a month, and lifting the finger keeps it.
  const before = await slider.getAttribute("aria-valuetext");
  const box = await slider.boundingBox();
  const at = { clientX: (box?.x ?? 0) + 80, clientY: (box?.y ?? 0) + 100, pointerType: "touch", isPrimary: true, bubbles: true };
  await slider.dispatchEvent("pointerdown", at);
  await slider.dispatchEvent("pointerup", at);
  await slider.dispatchEvent("pointerleave", { ...at, bubbles: false });
  const tapped = await slider.getAttribute("aria-valuetext");
  await slider.focus();
  await pg.keyboard.press("Home");
  const first = await slider.getAttribute("aria-valuetext");
  check(
    "a tap on the first month picks it, and lifting the finger keeps it",
    tapped !== before && tapped === first,
    `${tapped} | ${first}`,
  );
  check(
    "the note says why the customers' half is empty",
    (await chart.getByText(/^Ingen betalingsplan har rater med dato endnu/).count()) === 1,
  );
  const toPlans = chart.getByRole("button", { name: "Gå til Betalingsplaner" });
  const offered = (await toPlans.count()) === 1;
  if (offered) {
    await toPlans.click();
    await pg.locator(".payment-plan-records, .payment-plan-editor").first().waitFor({ timeout: 15_000 });
  }
  check(
    "and its way opens Betalingsplaner",
    offered && (await pg.locator(".places").getByRole("button", { name: "Betalingsplaner" }).getAttribute("aria-current")) === "page",
  );
  await pg.close();
}

// ── A payment plan with dates: what is due to invoice, what is overdue, and in and out by month ─────────────────────
{
  const pg = await page();
  await pg.locator(".places").getByRole("button", { name: "Betalingsplaner" }).click();
  await pg.locator(".payment-plan-records, .payment-plan-editor").first().waitFor({ timeout: 15_000 });
  await pg.getByRole("button", { name: "Lav betalingsplan: Lyngby Hovedgade 22, solgt" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: betalingsplan", level: 1 }).waitFor();
  // Before the fixed day (overdue), within 30 days of it, later, and one left without a date: the first, since
  // e-conomic has an invoice on 048, and an instalment it has invoiced isn't overdue (lib/payment-plan-record.test.ts).
  await pg.getByLabel("Dato, Opstart", { exact: true }).fill("2026-12-01");
  await pg.getByLabel("Dato, Udførelse", { exact: true }).fill("2027-01-05");
  await pg.getByLabel("Dato, Aflevering", { exact: true }).fill("2027-03-01");
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg
    .getByText(/gemt/i)
    .first()
    .waitFor({ timeout: 15_000 })
    .catch(() => {});
  await toPlace(pg);
  await pg.locator(".kf-in-out").waitFor({ timeout: 15_000 });
  const soon = await figure(pg, "Til fakturering, 30 dage");
  const late = await figure(pg, "Forfalden fakturering");
  const kroner = (s) => Number((/([\d.]+),(\d\d) kr\./.exec(s)?.slice(1, 3) ?? ["0", "0"]).join(".").replace(/\.(?=\d{3}(\.|$))/g, ""));
  check(
    "to invoice within 30 days, and overdue in the bad colour with its icon, from the plan's dates and shares (40 and 30 %)",
    soon.endsWith(" kr. 1 rate") &&
      late.endsWith("1 rate fra 1. december 2026") &&
      kroner(late) > 0 &&
      Math.abs(kroner(soon) / kroner(late) - 4 / 3) < 1e-9 &&
      (await pg.locator(".key-figures > *", { hasText: "Forfalden fakturering" }).locator(".text-bad svg").count()) === 1,
    `${soon} | ${late}`,
  );
  const look = pg.locator(".kf-look");
  const plan = look.locator(":scope > ul > li").filter({ hasText: "048 Lyngby Hovedgade 22" });
  check(
    "At se på says the instalment overdue, with the way to the plan",
    (await plan.getByText(/^Rate forfalden 1\. december 2026: [\d.]+\skr\.$/).count()) === 1,
    flat(await plan.innerText().catch(() => "")),
  );
  const chart = pg.locator(".kf-in-out");
  const valued = await chart.getByRole("slider").getAttribute("aria-valuetext");
  check(
    "in and out opens on this month, said in words, the overdue invoicing included, and the undated row said",
    // Nøgletal's shared span (the audit of 2026-12-20, C8): December 2025, the sheets' first month, to March 2027, the
    // plan's last.
    (valued ?? "").startsWith("Ind og ud, 16 måneder. december 2026: Faktureret 0 · Planlagt ") &&
      (valued ?? "").includes("heraf forfalden") &&
      (await chart.getByText(/^1 rate uden dato er ikke med: [\d.]+,00\skr\.$/).count()) === 1,
    valued ?? "",
  );
  // Reached by the keyboard, as a keyboard user reaches it: Firefox doesn't call a place focused by script focus-visible
  // when a key is pressed on it (Chrome does), so its ring would be a script's, not a person's.
  await chart.getByRole("slider").focus();
  await pg.keyboard.press(SHIFT_TAB);
  await pg.keyboard.press(TAB);
  await pg.keyboard.press("ArrowRight");
  check(
    "the arrow keys move to the next month",
    ((await chart.getByRole("slider").getAttribute("aria-valuetext")) ?? "").includes("januar 2027: Faktureret 0 · Planlagt "),
  );
  // Focused from the keyboard, the chart wears the accent's ring, not the hover tint (a 6 % wash nobody sees).
  const ring = await chart.getByRole("slider").evaluate((e) => {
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
  // ── Ind og ud thinks out loud (place 4 of docs/plans/thinking-out-loud.md): the answer first, months taken ──
  {
    const says = async () => flat(await chart.locator(".in-out-says").innerText());
    /** Øre from "1.234.567,89 kr." (the n-th amount in a text). */
    const ore = (text, n = 0) => {
      const all = [...text.matchAll(/(-?[\d.]+),(\d\d)\skr\./g)];
      const m = all[n];
      return m ? BigInt(m[1].replace(/\./g, "")) * 100n + BigInt(m[2]) : null;
    };
    const whole = await says();
    const shared = await monthSpan(pg, "2025-12", "2027-03");
    const twoMonths = await monthSpan(pg, "2026-12", "2027-01");
    const look = await chart.locator(".in-out-says").evaluate((el) => {
      const st = getComputedStyle(el);
      return `${st.fontSize} ${st.fontWeight} ${el.getAttribute("aria-live")}`;
    });
    // What is held is said apart from what goes out (the audit of 2026-12-21, charts 2: KF-118's 90.000 held was in
    // "938.000,00 kr. ud", as to decide). Its amounts are short, in the unit of its largest, what comes in (the owner's
    // decision 17 of 2026-12-21): 848.000 out and 90.000 held.
    check(
      "Ind og ud leads with its answer: every month shown, what comes in, what of it is overdue, what goes out, and what is held",
      whole.startsWith(`${capital(shared)}: `) &&
        / ind, heraf .+ forfalden, og 0,8 mio\. ud; 0,1 mio\. holdt$/.test(whole) &&
        look === "16px 590 polite",
      `${whole} · ${look}`,
    );
    check(
      "…and its key names the held invoices' own mark",
      (await chart.locator("figcaption").innerText()).includes("UE holdt"),
      flat(await chart.locator("figcaption").innerText()),
    );
    check(
      "…its overdue the very amount Forfalden fakturering says, said short",
      // The months shown hold both instalments, so what comes in is at least their sum, over a million: its unit.
      ore(late) !== null &&
        ore(soon) !== null &&
        whole.includes(` ind, heraf ${headlineDa(ore(late), ore(late) + ore(soon))} forfalden, og `),
      `${whole} | ${late}`,
    );
    // Back to December, then Shift and the right arrow: December and January taken.
    await chart.getByRole("slider").focus();
    await pg.keyboard.press("ArrowLeft");
    await pg.keyboard.press("Shift+ArrowRight");
    const two = await says();
    const dimmed = await chart.locator("svg g.opacity-30").count();
    check(
      "Shift and an arrow take a span: the sentence says it, summed exactly and said short (December's overdue and January's instalment)",
      two.startsWith(
        `${capital(twoMonths)}: ${headlineDa(ore(late) + ore(soon))} ind, heraf ${headlineDa(ore(late), ore(late) + ore(soon))} forfalden, og `,
      ),
      `${two} | ${soon} | ${late}`,
    );
    check(
      "…the readout sums the same months exactly, and the months outside dim",
      flat(await chart.locator(".readout").innerText()).startsWith(`${twoMonths} · 2 måneder`) &&
        flat(await chart.locator(".readout").innerText()).includes("Planlagt 1.783.040 heraf forfalden 764.160 ") &&
        ore(late) + ore(soon) === 178304000n &&
        dimmed === 14,
      `${flat(await chart.locator(".readout").innerText())} · ${dimmed} dimmed`,
    );
    check(
      "…said in the chart's value too",
      ((await chart.getByRole("slider").getAttribute("aria-valuetext")) ?? "").startsWith(
        `Ind og ud, 16 måneder. ${twoMonths}: Faktureret 0 · Planlagt `,
      ),
    );
    const put = chart.getByRole("button", { name: "Læg tilbage" });
    const offered = (await put.count()) === 1;
    await pg.keyboard.press("Escape");
    check(
      "Læg tilbage is offered while months are taken; Escape puts every month back, the focus kept",
      offered &&
        (await says()) === whole &&
        (await chart.locator("svg g.opacity-30").count()) === 0 &&
        (await put.count()) === 0 &&
        (await pg.evaluate(() => document.activeElement?.getAttribute("role"))) === "slider",
    );
    // A drag across the months takes them too, selects no text, and Læg tilbage lets go.
    const box = await chart.getByRole("slider").boundingBox();
    const y = box.y + box.height / 2;
    await pg.mouse.move(box.x + box.width * 0.4, y);
    await pg.mouse.down();
    await pg.mouse.move(box.x + box.width * 0.55, y, { steps: 5 });
    await pg.mouse.move(box.x + box.width * 0.7, y, { steps: 5 });
    await pg.mouse.up();
    const dragged = await says();
    const selected = await pg.evaluate(() => window.getSelection()?.toString() ?? "");
    check(
      "a drag across the months takes them, and selects no text",
      dragged !== whole && /^[A-ZÆØÅ][a-zæøå]+–[a-zæøå]+ 2026: /.test(dragged) && selected === "",
      `${dragged} · selected "${selected}"`,
    );
    await put.click();
    check(
      "…and Læg tilbage puts every month back, handing the keyboard to the chart",
      (await says()) === whole &&
        (await put.count()) === 0 &&
        (await pg.evaluate(
          () => document.activeElement?.closest(".kf-in-out")?.querySelector("[role='slider']") === document.activeElement,
        )),
    );
    // Under reduced motion the months dim at once.
    await pg.emulateMedia({ reducedMotion: "reduce" });
    await chart.getByRole("slider").focus();
    await pg.keyboard.press("Shift+ArrowLeft");
    // "no span taken" where the keys took none (then the check says so rather than the suite stopping).
    const still = await pg.evaluate(() => {
      const g = document.querySelector(".kf-in-out svg g.opacity-30");
      return g ? getComputedStyle(g).transitionProperty : "no span taken";
    });
    check("under reduced motion nothing fades: the months outside are simply dim", still === "none", still);
    await pg.keyboard.press("Escape");
    await pg.emulateMedia({ reducedMotion: "no-preference" });
    const spanAxe = await (async () => {
      await chart.getByRole("slider").focus();
      await pg.keyboard.press("Shift+ArrowRight");
      return audit(pg);
    })();
    check("axe, a span taken", spanAxe.length === 0, spanAxe.join(", "));
    await pg.keyboard.press("Escape");
  }
  // The audit of 2026-12-20 (C10): the chart could be read only a month at a time. As a table, every month at once.
  await chart
    .getByRole("button", { name: "Vis som tabel" })
    .click({ timeout: 5_000 })
    .catch(() => {});
  const inOutRows = await chart
    .getByRole("table", { name: "Ind og ud, måned for måned" })
    .locator("tbody tr")
    .evaluateAll((rs) => rs.map((r) => r.innerText.replace(/\s+/g, " ").trim()));
  const december = inOutRows.find((r) => r.startsWith("december 2026")) ?? "";
  check(
    "Ind og ud as a table: a row a month in whole kroner, this month's overdue said with its amount, and no chart",
    inOutRows.length === 16 &&
      /heraf forfalden [\d.]+/.test(december) &&
      !inOutRows.some((r) => /\d,\d\d/.test(r)) &&
      (await chart.getByText("Afrundet til hele kr.").count()) === 1 &&
      (await chart.getByRole("slider").count()) === 0,
    inOutRows.join(" | "),
  );
  check(
    "…a held invoice in its own column, apart from those to decide",
    (await chart.getByRole("columnheader", { name: "UE holdt" }).count()) === 1 &&
      inOutRows.filter((r) => r.endsWith(" 90.000")).length === 1,
    inOutRows.filter((r) => r.endsWith(" 90.000")).join(" | "),
  );
  await chart
    .getByRole("button", { name: "Vis som diagram" })
    .click({ timeout: 5_000 })
    .catch(() => {});
  check("and back to the chart", (await chart.getByRole("slider").count()) === 1);
  const money = pg.locator(".kf-money");
  await money
    .getByRole("button", { name: "Vis som tabel" })
    .click({ timeout: 5_000 })
    .catch(() => {});
  const moneyRows = await money.getByRole("table", { name: "Hvor er pengene" }).locator("tbody tr").count();
  check(
    "Hvor er pengene as a table too, and no chart",
    moneyRows >= 1 && (await money.getByRole("slider").count()) === 0,
    `${moneyRows} rows`,
  );
  await money
    .getByRole("button", { name: "Vis som diagram" })
    .click({ timeout: 5_000 })
    .catch(() => {});
  check(
    "with as many months as its chart",
    moneyRows === Number((await money.getByRole("slider").getAttribute("aria-valuemax")) ?? -1) + 1,
    `${moneyRows}`,
  );
  // A phone: the overdue figure's words for a screen reader stay inside the row of figures, so the page isn't wider than it.
  await pg.setViewportSize({ width: 390, height: 900 });
  await pg.waitForTimeout(300);
  const width = await pg.evaluate(() => document.documentElement.scrollWidth);
  check("a phone, with an instalment overdue: nothing wider than the window", width <= 390, `${width}px`);
  // Labelled every few months, the labels still say the year where it starts and where it changes: the first label, and
  // each whose year isn't the label's before it, has its year under it; no other.
  const months = await chart
    .locator("[role=slider] svg text[data-month]")
    .evaluateAll((ts) => ts.map((t) => ({ month: t.dataset.month ?? "", year: t.querySelectorAll("tspan")[1]?.textContent ?? null })));
  check(
    "a phone's month labels say the year first and where it changes",
    months.length >= 3 &&
      new Set(months.map((m) => m.month.slice(0, 4))).size >= 2 &&
      months.every((m, i) =>
        i === 0 || m.month.slice(0, 4) !== months[i - 1].month.slice(0, 4) ? m.year === m.month.slice(0, 4) : m.year === null,
      ),
    months.map((m) => `${m.month}${m.year ? ` ${m.year}` : ""}`).join(" | "),
  );
  await pg.setViewportSize({ width: 1280, height: 900 });
  await plan.getByRole("button", { name: "Åbn betalingsplanen" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: betalingsplan", level: 1 }).waitFor({ timeout: 15_000 });
  check("its way opens the plan", true);
  await pg.close();
}

// ── Gå til, remembered, and the export ─────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await pg.keyboard.press("Meta+k");
  await pg.keyboard.type("nøgle");
  await pg.keyboard.press("Enter");
  await ready(pg);
  check("Gå til finds it", (await pg.getByRole("heading", { name: PLACE, level: 1 }).count()) === 1);
  await pg.reload();
  await ready(pg).catch(() => {});
  check("and it opens there again after a reload", (await pg.getByRole("heading", { name: PLACE, level: 1 }).count()) === 1);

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
  for (const as of [/^CSV/, /^Excel/]) {
    await pg.getByRole("button", { name: "Eksportér" }).click();
    await pg.getByRole("menuitem", { name: as }).click();
    await pg.waitForFunction((n) => window.__saved.length === n, as.source.includes("CSV") ? 1 : 2, { timeout: 15_000 });
  }
  const saved = await pg.evaluate(() => window.__saved);
  const csv = new TextDecoder().decode(new Uint8Array(saved[0]?.bytes ?? []));
  check(
    "exported as CSV: the figures, what to look at, DG per project with the one left out, in and out, and where the money is",
    csv.includes('"Nøgletal";"Beløb";"Procent";"Note"') &&
      csv.includes('"Projekt";"Projektnavn";"Hvad"') &&
      /"Måned";"Faktureret \(betalingsplaner\)";"Planlagt \(betalingsplaner\)";"Heraf forfalden"/.test(csv) &&
      // Which projects those are, and every project's months beside them (2026-12-22: November read 0 where 875.000 was).
      /\d+ af \d+ projekter har en betalingsplan/.test(csv) &&
      csv.includes("Alle projekter, måned for måned") &&
      // With its budgeted DG and DB, and the project they leave out, which the page draws.
      flat(csv).includes('"Solgt";14395800;;"Budget: DG 18,5 % · DB 2.615.800,00 kr. · 1 projekt uden DG"') &&
      csv.includes('"036";"Strandvejen 12"') &&
      // Fra salg til DB: what 036 is sold for, each kind of cost, and what is left.
      csv.includes('"Projekt";"Projektnavn";"Omsætning";"Egen montage";"Altaner"') &&
      /"036";"Strandvejen 12";1884000;630625,55;/.test(csv) &&
      // Hvor godt ramte vi?: the closed project's labour, as calculated and as it ended.
      csv.includes('"Slags omkostning";"Projekt";"Projektnavn";"Lukket i e-conomic";"Projektkalkyle"') &&
      csv.includes('"Egen montage";"041";"Frederiksberg Allé 3, bagbygning";"Ja";') &&
      // The file keeps At se på's amounts exact, as the screen did before it rounded them (the owner, 2026-12-21).
      csv.includes("Over budget med 50.826,66 kr.") &&
      csv.includes("intet Budgetark") &&
      csv.includes('"Måned";"Udført";"Faktureret";"Ikke faktureret";"Faktureret forud"') &&
      /^nøgletal.*\.csv$/.test(saved[0]?.name ?? ""),
    `${saved[0]?.name} ${csv.slice(0, 300)}`,
  );
  const book = Buffer.from(saved[1]?.bytes ?? []);
  check(
    "exported as a workbook, a sheet each",
    book.subarray(0, 4).join(",") === "80,75,3,4" &&
      // The seventh is Fra salg til DB (2026-12-24), the eighth Kalkyle og endt (2026-12-26).
      book.includes("xl/worksheets/sheet8.xml") &&
      !book.includes("xl/worksheets/sheet9.xml") &&
      /^nøgletal.*\.xlsx$/.test(saved[1]?.name ?? ""),
    `${saved[1]?.name} ${book.length} bytes`,
  );
  // The report: what the page says, on paper. The text is in the file as it is read (pdf_write's literals).
  await pg.getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "Rapport (.pdf)" }).click();
  await pg.waitForFunction(() => window.__saved.length === 3, null, { timeout: 15_000 });
  const report = await pg.evaluate(() => window.__saved[2]);
  const paper = Buffer.from(report.bytes).toString("latin1");
  // As the page says it: the letters past ASCII ("·", a no-break space) are octal in the file.
  const says = await pg.locator(".kf-says").innerText();
  const written = [...says].map((c) => (c.charCodeAt(0) > 126 ? `\\${c.charCodeAt(0).toString(8)}` : c)).join("");
  check(
    "exported as a report: who it is from, the page's own sentence and figures, and the projects drawn",
    report.name === "Nøgletal-2026-12-15.pdf" &&
      paper.startsWith("%PDF-1.7") &&
      paper.includes("(Eksempel Altaner A/S)") &&
      paper.includes("(036 Strandvejen 12)") &&
      paper.includes("(Side 1 af ") &&
      says.startsWith("DG ") &&
      paper.includes(`(${written}.)`) &&
      paper.split(" c h ").length > 14,
    `${report.name} ${report.bytes.length} bytes, ${says}`,
  );
  await pg.close();
}

// ── English, in a narrow window ────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page(420);
  await pg.locator('.tabbar button[aria-controls="places-drawer"]').click();
  await pg.getByRole("button", { name: "EN", exact: true }).first().click();
  await toPlace(pg, "Key figures");
  const labels = (await pg.locator(".key-figures dt").allInnerTexts()).map(flat);
  const first = flat((await pg.locator(".kf-margins li button").first().getAttribute("title")) ?? "");
  check(
    "in English: its figures and DG per project",
    labels[0] === "Sold" &&
      labels[1] === "Expected DG" &&
      (await pg.locator(".kf-margins").getByText("Not included: 1 without a Budgetark.").count()) === 1 &&
      first === "036 Strandvejen 12: DG 20.4% budgeted, 11.7% expected now, -8.7 pp.",
    `${labels.join(" | ")} / ${first}`,
  );
  const fits = await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const chart = await pg.locator(".kf-margins").evaluate((e) => e.scrollWidth <= e.clientWidth + 1);
  check("a narrow window: nothing wider than it, DG per project within its panel", fits && chart, `${fits} ${chart}`);
  check(
    "a fall still has its icon where the points beside it aren't shown",
    await pg.locator(".kf-margins li button").first().locator("svg.text-bad").first().isVisible(),
  );
  await pg.close();
}

// ── DG pr. projekt: its scale at every width ─────────────────────────────────────────────────────────────────────────
// The audit of 2026-12-20 (C16): below 700 px the scale was hidden, leaving tick lines without numbers, and the tick
// lines were drawn row by row, so they read as dashed.
{
  const pg = await page();
  await toPlace(pg);
  const chart = pg.locator(".kf-margins .margin-chart");
  // Every gridline as drawn (visible segments, grouped by where they stand): the widest break down any of them between the
  // first row and the last, and how far the scale's numbers are from the lines.
  const measure = () =>
    chart.evaluate((el) => {
      const rows = [...el.querySelectorAll("li")].map((li) => li.getBoundingClientRect());
      const from = (rows[0]?.top ?? 0) + (rows[0]?.height ?? 0) / 2;
      const to = (rows.at(-1)?.top ?? 0) + (rows.at(-1)?.height ?? 0) / 2;
      const lines = new Map();
      const centres = new Map();
      for (const l of el.querySelectorAll("span.w-px")) {
        const r = l.getBoundingClientRect();
        if (r.height === 0 || r.width === 0) continue;
        const x = Math.round(r.left);
        lines.set(x, [...(lines.get(x) ?? []), r]);
        centres.set(x, r.left + r.width / 2);
      }
      let gap = lines.size > 1 ? 0 : 99;
      for (const parts of lines.values()) {
        parts.sort((a, b) => a.top - b.top);
        let reached = from;
        for (const r of parts) {
          if (r.bottom < from || r.top > to) continue;
          gap = Math.max(gap, r.top - reached);
          reached = Math.max(reached, r.bottom);
        }
        gap = Math.max(gap, to - reached);
      }
      // Where each line's middle is, not its rounded left edge plus half a pixel: that rounding alone could put a number
      // 0.75 px from its line at 1.25 (WebKit).
      const at = [...lines.keys()].sort((a, b) => a - b).map((x) => centres.get(x) ?? x);
      const numbers = [...el.querySelectorAll(":scope > div[aria-hidden=true] span.tabular-nums")]
        .filter((n) => n.getBoundingClientRect().width > 0)
        .map((n) => {
          const r = n.getBoundingClientRect();
          return { text: n.textContent, mid: r.left + r.width / 2 };
        });
      const off = numbers.length === at.length ? Math.max(...numbers.map((n, i) => Math.abs(n.mid - (at[i] ?? 0)))) : 99;
      return { gap: Math.round(gap * 10) / 10, numbers: numbers.map((n) => n.text), off: Math.round(off * 10) / 10 };
    });
  const wide = await measure();
  check("DG pr. projekt at 1280: its gridlines run unbroken from row to row", wide.gap <= 0.5, `${wide.gap}px between rows`);
  check(
    "at 1280 its scale's numbers sit on its gridlines",
    wide.numbers.length >= 2 && wide.off <= 1,
    `${wide.numbers.join(" ")}, ${wide.off}px off`,
  );
  // The audit of 2026-12-20 (C10): a screen reader announced each chart by its legend ("Faktureret til kunder / Planlagt
  // …"), not by its title.
  const titles = ["Ind og ud, måned for måned", "Hvor er pengene", "Alle projekter, måned for måned"];
  const unnamed = [];
  for (const name of titles) if ((await pg.getByRole("figure", { name, exact: true }).count()) !== 1) unnamed.push(name);
  check("each chart is a figure named by its title", unnamed.length === 0, unnamed.length ? `not found: ${unnamed.join(" | ")}` : "");
  // The audit of 2026-12-20 (C6): Alle projekter, måned for måned ran on through 11 months to come with nothing in them.
  const months = pg.locator(".kf-months");
  await months.getByRole("button", { name: "Vis som tabel" }).click();
  const firsts = (await months.locator("tbody tr").evaluateAll((trs) => trs.map((tr) => tr.cells[0]?.textContent ?? ""))).map((x) =>
    x.replace(/\s+/g, " ").trim(),
  );
  check(
    "Alle projekter, måned for måned ends at this month: no months to come with nothing in them",
    firsts.length > 1 && /december 2026$/i.test(firsts.at(-1) ?? ""),
    `${firsts.length} months, ${firsts[0]} – ${firsts.at(-1)}`,
  );
  await months.getByRole("button", { name: "Vis som diagram" }).click();
  // The audit of 2026-12-21 (charts 1): the sum was 182.300 short of Faktureret without saying why. The project with no
  // Budgetark is named under the chart, in sight.
  {
    const foot = (await months.locator("footer p").allInnerTexts()).map(flat);
    check(
      "Alle projekter, måned for måned names, in sight, the project it leaves out for want of a Budgetark",
      foot.includes("Uden Budgetark: 52 Servicearbejder 2026") && (await months.getByText("Uden Budgetark:").isVisible()),
      foot.join(" | "),
    );
  }
  // The audit of 2026-12-21 (charts 9): Hvor er pengene said 0 0 0 0 for a month no project had reached.
  {
    const money = pg.locator(".kf-money");
    await money.locator("[role=slider]").focus();
    await pg.keyboard.press("Home");
    const first = flat(await money.locator(".readout").innerText());
    check(
      "Hvor er pengene's first month, which no project has reached, says so, without figures",
      first.startsWith("december 2025") &&
        !first.includes("faktureret 0") &&
        first.includes("Intet projekt med stade og kendt fakturering"),
      first,
    );
    await money.getByRole("button", { name: "Vis som tabel" }).click();
    const cells = (await money.locator("tbody tr").first().locator("td").allInnerTexts()).map(flat);
    check("…and as a table its figures are –, not 0", cells.slice(0, 4).join(" ") === "– – – –", cells.join(" | "));
    await money.getByRole("button", { name: "Vis som diagram" }).click();
  }
  // Place 4 (docs/plans/thinking-out-loud.md): the portfolio's months lead with their answer, as a project's do
  // (e2e/months-says-checks.mjs), summed to the øre from the months' own figures as their columns say them.
  {
    const said = async () => flat(await months.locator(".months-says").innerText()).replaceAll("\u00a0", " ");
    const ore = (x) => {
      const m = x.replace("\u2212", "-").match(/^(-?)([\d.]+),(\d\d) kr\.$/);
      return m ? BigInt(`${m[1]}${m[2].replaceAll(".", "")}${m[3]}`) : x === "–" ? 0n : null;
    };
    const columns = months.locator(".column");
    const figures = async (from, to) => {
      let cost = 0n;
      let invoiced = 0n;
      for (let i = from; i <= to; i++) {
        const label = flat((await columns.nth(i).getAttribute("aria-label")) ?? "").replaceAll("\u00a0", " ");
        const m = label.match(/^[^:]+: omkostninger (.+?), faktureret (.+?)(;|$)/);
        const c = m ? ore(m[1]) : null;
        const v = m ? ore(m[2]) : null;
        if (c === null || v === null) return null;
        cost += c;
        invoiced += v;
      }
      // Added up to the øre here, then said short as the sentence says it (the owner's decision 17 of 2026-12-21).
      const largest = largestOf(cost, invoiced);
      return `${headlineDa(cost, largest)} brugt · ${headlineDa(invoiced, largest)} faktureret`;
    };
    const count = await columns.count();
    const opening = await said();
    const all = await figures(0, count - 1);
    check(
      "Alle projekter, måned for måned leads with its answer: up to this month, summed from its months to the øre, said short",
      all !== null && opening === all,
      `${opening} · ${all}`,
    );
    await columns.nth(count - 3).focus();
    await pg.keyboard.press("Shift+ArrowRight");
    await pg.keyboard.press("Shift+ArrowRight");
    const three = await figures(count - 3, count - 1);
    check(
      "…and Shift takes its last three months, added up the same way",
      three !== null && (await said()) === `Oktober–december 2026: ${three}`,
      `${await said()} · ${three}`,
    );
    await pg.keyboard.press("Escape");
    check("…Escape puts them back", (await said()) === opening, await said());
  }
  await pg.setViewportSize({ width: 390, height: 900 });
  await pg.waitForTimeout(300);
  const phone = await measure();
  check(
    "on a phone it keeps its scale, the numbers on its gridlines",
    phone.numbers.length >= 2 && phone.numbers.every((n) => /%$/.test(n ?? "")) && phone.off <= 1,
    `${phone.numbers.join(" ") || "no numbers"}, ${phone.off}px off`,
  );
  check("on a phone nothing is wider than the window", (await pg.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await pg.close();
}

// ── One colour, one meaning ───────────────────────────────────────────────────────────────────────────────────────────
// The audit of 2026-12-20 (C9): violet was customers' invoicing on Nøgletal but subcontractors' invoices on a project
// and Underentreprenører; a project's "Mangler at fakturere" bar was in the colour of costs; and below the line meant money
// going out in Ind og ud but money owed in Hvor er pengene, the next panel, with nothing in the plot to say so.
{
  const pg = await page();
  await toPlace(pg);
  /** A colour token as the page draws it, rgb(), to compare with what a mark is drawn in. */
  const token = (name) =>
    pg.evaluate((n) => {
      const probe = document.createElement("i");
      probe.style.color = `var(--${n})`;
      document.body.append(probe);
      const rgb = getComputedStyle(probe).color;
      probe.remove();
      return rgb;
    }, name);
  // The words of each label, the arrow before them (↑ above the line, ↓ below) left aside.
  const halves = async (sel) => (await pg.locator(`${sel} svg text`).allTextContents()).map((x) => flat(x).replace(/^[↑↓] /, ""));
  const inOut = await halves(".kf-in-out");
  check(
    "Ind og ud says inside the plot what below the line is",
    inOut.includes("Ud til underentreprenører"),
    inOut.slice(0, 4).join(" | "),
  );
  const money = await halves(".kf-money");
  check(
    "Hvor er pengene says inside the plot what above and below the line are",
    money.includes("Faktureret forud") && money.includes("Udført, ikke faktureret"),
    money.slice(0, 4).join(" | "),
  );
  const [cost, invoiced] = [await token("series-cost"), await token("series-invoiced")];
  await pg.locator(".kf-margins li button").first().click();
  await pg.getByRole("heading", { name: "Strandvejen 12", level: 1 }).waitFor({ timeout: 15_000 });
  const fillOf = (title) =>
    pg
      .locator(".stand")
      .filter({ has: pg.getByRole("heading", { name: title }) })
      .locator(".track > .fill")
      .first()
      .evaluate((e) => getComputedStyle(e).backgroundColor)
      .catch(() => "none");
  const spent = await fillOf(/^(Tilbage af budget|Over budget indtil nu)/);
  const billed = await fillOf(/^(Mangler at fakturere|Faktureret ud over salget med)/);
  check(
    "on a project, the budget's bar is in the colour of costs and the invoicing's in the colour of invoicing",
    spent === cost && billed === invoiced,
    `budget ${spent}, invoiced ${billed}; costs ${cost}, invoicing ${invoiced}`,
  );
  const firms = await pg
    .locator(".firm-bars li > span[aria-hidden=true] > span:nth-of-type(2) > span")
    .evaluateAll((es) => es.map((e) => getComputedStyle(e).backgroundColor));
  check(
    "and the subcontractors' invoices are in the colour of costs, as on Nøgletal",
    firms.length > 0 && firms.every((c) => c === cost),
    `${firms.join(", ")}; costs ${cost}`,
  );
  // The audit of 2026-12-21 (charts 8): what is spent was the glass's slate in the cost table and on Projekter.
  const used = await pg
    .locator(".meter .track > .fill")
    .evaluateAll((es) => [...new Set(es.map((e) => getComputedStyle(e).backgroundColor))]);
  check(
    "the cost table's Forbrug bars are in the colour of costs",
    used.length === 1 && used[0] === cost,
    `${used.join(", ")}; costs ${cost}`,
  );
  await pg
    .getByRole("navigation")
    .getByRole("button", { name: /^Projekter/ })
    .click();
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  const listed = await pg
    .locator("main table tbody .track > .fill")
    .evaluateAll((es) => [...new Set(es.map((e) => getComputedStyle(e).backgroundColor))]);
  check("and so are Projekter's Budget brugt bars", listed.length === 1 && listed[0] === cost, `${listed.join(", ")}; costs ${cost}`);
  await pg.close();
}

// ── High contrast: the marks wear the legend's system colours ────────────────────────────────────────────────────────
// The audit of 2026-12-20 (C13): with forced colours the legend's swatches turned to system colours, but the drawn marks
// kept violet, orange and red, so the legend no longer said which was which.
{
  const pg = await page();
  await pg.emulateMedia({ forcedColors: "active" });
  await toPlace(pg);
  /** A legend swatch's colour, by its words, and the colours the marks of a series are drawn in. */
  const swatch = (chart, words) =>
    pg
      .locator(`${chart} figcaption .key`)
      .filter({ hasText: words })
      .locator("span[aria-hidden=true]")
      .first()
      .evaluate((e) => getComputedStyle(e).backgroundColor)
      .catch(() => "none");
  const marks = (chart, series) =>
    pg
      .locator(`${chart} svg .fill-${series}`)
      .evaluateAll((es) => [...new Set(es.filter((e) => !e.getAttribute("class")?.includes("/")).map((e) => getComputedStyle(e).fill))]);
  const pairs = [
    [".in-out-chart", "UE godkendt", "series-cost"],
    [".stade-money-chart", "Ikke faktureret", "series-earned"],
    [".stade-money-chart", "Faktureret forud", "series-invoiced"],
  ];
  const off = [];
  for (const [chart, words, series] of pairs) {
    const key = await swatch(chart, words);
    const drawn = await marks(chart, series);
    if (drawn.length === 0 || drawn.some((c) => c !== key)) off.push(`${words}: key ${key}, marks ${drawn.join(" ") || "none"}`);
  }
  check("in high contrast every mark is drawn in its legend's colour", off.length === 0, off.join(" | "));
  await pg.close();
}

// ── axe-core's WCAG 2.2 A and AA rules, light and dark ───────────────────────────────────────────────────────────────
for (const theme of ["light", "dark"]) {
  const pg = await page();
  if (theme === "dark") await pg.getByRole("button", { name: "Mørk" }).click();
  await toPlace(pg);
  const list = await audit(pg);
  check(`axe, the place (${theme})`, list.length === 0, list.join(", "));
  // The chart colours as the page has them, monochrome and one blue (the owner, 2026-12-22): told apart by lightness, not
  // hue alone, so they hold for every colour vision and in print; each 3:1 or more on the card; and in dark mode costs the
  // quietest (the audit of 2026-12-20, C18).
  {
    const series = await pg.evaluate(() => {
      const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      const css = getComputedStyle(document.documentElement);
      const [cr, cg, cb] = [1, 3, 5].map((i) =>
        lin(
          Number.parseInt(
            css
              .getPropertyValue("--surface")
              .trim()
              .slice(i, i + 2),
            16,
          ) / 255,
        ),
      );
      const card = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
      const lightness = (hex) => {
        const [r, g, b] = [1, 3, 5].map((i) => lin(Number.parseInt(hex.slice(i, i + 2), 16) / 255));
        const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
        const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
        const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
        const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
        const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const onCard = Math.round((100 * (Math.max(y, card) + 0.05)) / (Math.min(y, card) + 0.05)) / 100;
        return { hex, L: Math.round(L * 1000) / 1000, onCard };
      };
      return Object.fromEntries(
        ["cost", "invoiced", "earned"].map((n) => [n, lightness(css.getPropertyValue(`--series-${n}`).trim().toLowerCase())]),
      );
    });
    const { cost, invoiced, earned } = series;
    const all = [cost, invoiced, earned];
    const apart = [
      [cost, invoiced],
      [cost, earned],
      [invoiced, earned],
    ].map(([x, y]) => Math.abs(x.L - y.L));
    check(
      `the three series are told apart by lightness alone, each 3:1 or more on the card (${theme})`,
      apart.every((d) => d >= 0.1) && all.every((x) => x.onCard >= 3),
      `ΔL ${apart.map((d) => d.toFixed(3)).join(" ")} · ${all.map((x) => `${x.hex} ${x.onCard}:1`).join(", ")}`,
    );
    if (theme === "dark") check("in dark mode costs are the quietest series", cost.L < invoiced.L && cost.L < earned.L);
  }
  await pg.close();
}

{
  // The audit of 2026-12-20 (C8): Nøgletal's three month charts had three spans, bars of two widths, dashed gridlines in
  // one, and "592.923,74 kr." beside "385.940". Now one span, so a month is found in one place in each, drawn alike.
  const pg = await page();
  await toPlace(pg);
  await pg.locator(".kf-months figure").waitFor();
  await pg.waitForTimeout(500);
  const charts = await pg.evaluate(() =>
    [".in-out-chart", ".kf-money figure", ".kf-months figure"].map((sel) => {
      const f = document.querySelector(sel);
      if (!f) return { sel, labels: [], dashed: -1, readout: "" };
      const labels = [...f.querySelectorAll("svg text tspan:first-child, .column-label .month-short")]
        .filter((e) => e.textContent.trim() !== "")
        .map((e) => {
          const b = e.getBoundingClientRect();
          return { t: e.textContent.trim(), x: Math.round(b.left + b.width / 2) };
        });
      const dashed = [...f.querySelectorAll("line, .gridlines > div")].filter((e) => {
        const s = getComputedStyle(e);
        return (s.strokeDasharray !== "" && s.strokeDasharray !== "none") || s.borderTopStyle === "dashed";
      }).length;
      const readout = (f.querySelector(".readout")?.textContent ?? "").replace(/\s+/g, " ").trim();
      return { sel, labels, dashed, readout };
    }),
  );
  const [inOut, money, months] = charts;
  const said = (o) => `${o.sel}: ${o.labels.map((l) => `${l.t}@${l.x}`).join(" ")}`;
  check(
    "Nøgletal's three month charts have one span, each month in the same place in each",
    inOut.labels.length > 1 &&
      [money, months].every(
        (o) =>
          o.labels.length === inOut.labels.length &&
          o.labels.every((l, i) => l.t === inOut.labels[i].t && Math.abs(l.x - inOut.labels[i].x) <= 1),
      ),
    charts.map(said).join(" // "),
  );
  check(
    "drawn alike: no dashed gridline in any of them",
    charts.every((o) => o.dashed === 0),
    charts.map((o) => `${o.sel} ${o.dashed}`).join(", "),
  );
  check(
    "each readout draws its amounts as the others do, without kr.",
    charts.every((o) => o.readout !== "" && !o.readout.includes("kr.")),
    charts.map((o) => o.readout).join(" // "),
  );
  check(
    "Hvor er pengene opens on its newest month with a stade, its span running on to December",
    money.readout.startsWith("november 2026") && money.labels.at(-1)?.t === "dec",
    `${money.readout} // ${said(money)}`,
  );
  await pg.close();
}

{
  // The audit of 2026-12-20 (C7): on a phone each month's readout wrapped to its own height, so the chart under it moved
  // as the month changed, and a mouse resting where the chart had been took the month back from the keys.
  const pg = await page();
  await pg.locator(".places").getByRole("button", { name: "Betalingsplaner" }).click();
  await pg.getByRole("button", { name: "Lav betalingsplan: Lyngby Hovedgade 22, solgt" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: betalingsplan", level: 1 }).waitFor();
  await pg.getByLabel("Dato, Solgt", { exact: true }).fill("2026-12-01");
  await pg.getByLabel("Dato, Opstart", { exact: true }).fill("2027-01-05");
  await pg.getByLabel("Dato, Udførelse", { exact: true }).fill("2027-03-01");
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg
    .getByText(/gemt/i)
    .first()
    .waitFor({ timeout: 15_000 })
    .catch(() => {});
  await toPlace(pg);
  await pg.setViewportSize({ width: 390, height: 900 });
  await pg.waitForTimeout(400);
  // Where the readout is and how tall, and where the chart under it starts, in the page.
  const where = (sel) =>
    pg.locator(sel).evaluate((f) => {
      const box = f.querySelector(".readout-box") ?? f.querySelector(".readout");
      const plot = f.querySelector("[role=slider]") ?? f.querySelector("ul");
      return { h: Math.round(box.getBoundingClientRect().height), top: Math.round(plot.getBoundingClientRect().top + window.scrollY) };
    });
  for (const [name, sel] of [
    ["Ind og ud", ".in-out-chart"],
    ["Hvor er pengene", ".kf-money figure"],
  ]) {
    const slider = pg.locator(sel).getByRole("slider");
    await slider.focus();
    await slider.scrollIntoViewIfNeeded();
    // The mouse at rest just inside the chart's foot: a chart moved up by a shorter readout slides out from under it.
    const b = await slider.boundingBox();
    await pg.mouse.move(b.x + b.width / 2, b.y + b.height - 4);
    await pg.keyboard.press("Home");
    await pg.waitForTimeout(150);
    const last = Number(await slider.getAttribute("aria-valuemax"));
    const steps = [];
    const seen = [];
    for (let i = 0; i <= last; i++) {
      if (i > 0) await pg.keyboard.press("ArrowRight");
      await pg.waitForTimeout(150);
      steps.push(Number(await slider.getAttribute("aria-valuenow")));
      seen.push(await where(sel));
    }
    const heights = [...new Set(seen.map((w) => w.h))];
    const tops = [...new Set(seen.map((w) => w.top))];
    check(
      `${name} on a phone: the readout keeps one height from month to month, so the chart under it stays put`,
      heights.length === 1 && tops.length === 1,
      `heights ${heights.join("/")}, chart tops ${tops.join("/")}`,
    );
    check(
      `${name} on a phone: with the mouse at rest over the chart, → walks every month in order`,
      steps.length > 1 && steps.every((v, i) => v === i),
      steps.join(" "),
    );
  }
  await pg.close();
}
{
  // A project's months chart: one column at a time takes the focus, and the readout above keeps one height too.
  const pg = await page();
  await pg.getByText("Strandvejen 12", { exact: true }).first().click();
  const months = pg
    .locator("figure", { has: pg.locator("ul[aria-label]") })
    .filter({ has: pg.locator(".readout") })
    .first();
  await months.waitFor({ timeout: 15_000 });
  await pg.setViewportSize({ width: 390, height: 900 });
  await pg.waitForTimeout(400);
  const columns = months.locator("ul > li");
  const count = await columns.count();
  const tabStop = months.locator("ul > li[tabindex='0']");
  await tabStop.focus();
  await pg.keyboard.press("Home");
  const seen = [];
  for (let i = 0; i < count; i++) {
    if (i > 0) await pg.keyboard.press("ArrowRight");
    await pg.waitForTimeout(100);
    seen.push(
      await months.evaluate((f) => {
        const box = f.querySelector(".readout-box") ?? f.querySelector(".readout");
        return Math.round(box.getBoundingClientRect().height);
      }),
    );
  }
  check(
    "a project's months chart on a phone: the readout keeps one height from month to month",
    count > 1 && new Set(seen).size === 1,
    `${count} months, heights ${[...new Set(seen)].join("/")}`,
  );
  await pg.close();
}

// The halves' words ("↑ Ind fra kunder", "↓ Udført, ikke faktureret") lie on no bar, at a computer's width and a phone's
// (the QC of 2026-12-20: on a phone "↓ Udført, ikke faktureret" lay on May's bar). They are written in a band past the
// axis's outer lines that no bar reaches.
{
  const pg = await page();
  await toPlace(pg);
  const covered = (selector) =>
    pg.locator(selector).evaluate((root) => {
      const svg = root.querySelector("[role=slider] svg") ?? root.querySelector("svg");
      const words = [...svg.querySelectorAll(".plot-halves text")].map((t) => ({ text: t.textContent, r: t.getBoundingClientRect() }));
      const bars = [...svg.querySelectorAll("path, rect")]
        .filter((e) => (e.getAttribute("class") ?? "").includes("fill-series"))
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0);
      const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return {
        words: words.length,
        on: words.filter((w) => bars.some((b) => meets(w.r, b))).map((w) => w.text),
      };
    });
  for (const width of [1280, 390]) {
    if (width !== 1280) {
      await pg.setViewportSize({ width, height: 900 });
      await pg.waitForTimeout(300);
    }
    for (const [name, selector] of [
      ["Ind og ud", ".kf-in-out"],
      ["Hvor er pengene", ".stade-money-chart"],
    ]) {
      const got = await covered(selector);
      check(`${name}, ${width}px: the halves' words lie on no bar`, got.words > 0 && got.on.length === 0, JSON.stringify(got));
    }
  }
  await pg.close();
}

{
  // The QC of 2026-12-20: the first chart was 24 Tabs into the page, past every way in At se på and every project in DG
  // pr. projekt. A bar of the page's sections, as a project's page has, leads to each, from the keyboard too.
  const pg = await page();
  await toPlace(pg);
  await pg.locator(".kf-money").waitFor({ timeout: 15_000 });
  const bar = pg.getByRole("navigation", { name: "Afsnit" });
  const names = await bar
    .getByRole("button")
    .allInnerTexts()
    .catch(() => []);
  check(
    "Nøgletal's sections bar names its sections, in the page's order",
    names.join(",") === "DG pr. projekt,Fra salg til DB,Ordrebogen, krone for krone,At se på,Ind og ud,Hvor er pengene,Alle projekter",
    names.join(","),
  );
  // From the page's heading: Eksportér, the way to the tiles, Hent nyeste, then the bar.
  await pg.getByRole("heading", { name: PLACE, level: 1 }).focus();
  let tabs = 0;
  for (; tabs < 10; tabs++) {
    await pg.keyboard.press(TAB);
    if (await pg.evaluate(() => document.activeElement?.textContent?.trim() === "Hvor er pengene")) break;
  }
  await pg.keyboard.press("Enter");
  await pg.waitForTimeout(300);
  const at = await pg.evaluate(() => {
    const el = document.activeElement;
    return { tag: el?.tagName, text: el?.textContent?.trim(), top: Math.round(el?.getBoundingClientRect().top ?? -1) };
  });
  check(
    "a chart is a few Tabs away: the bar, then Enter brings its heading to the top, with the focus",
    // Eksportér, the way to the tiles and Hent nyeste, then the bar's sections up to it, one Tab each: nothing else on the way (the first
    // chart, the Ordrebogen, is the bar's first).
    tabs === 3 + names.indexOf("Hvor er pengene") &&
      names.length <= 7 &&
      /^H[23]$/.test(at.tag ?? "") &&
      at.text?.startsWith("Hvor er pengene") &&
      at.top > 0 &&
      at.top < 200,
    `${tabs + 1} Tabs, ${JSON.stringify(at)}`,
  );
  await pg.close();
}

{
  // The audit of 2026-12-21 (charts 4): a plan made from the sold calculation has no dates yet, so its instalments may
  // fall in the 30 days or be overdue: still –, now with how many have no date.
  const pg = await page();
  await pg
    .getByRole("navigation")
    .getByRole("button", { name: /^Betalingsplaner/ })
    .click();
  await pg.getByRole("button", { name: "Lav betalingsplan: Lyngby Hovedgade 22, solgt" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: betalingsplan", level: 1 }).waitFor();
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });
  await pg
    .getByRole("navigation")
    .getByRole("button", { name: /^Nøgletal/ })
    .click();
  await ready(pg);
  const soon = await figure(pg, "Til fakturering, 30 dage");
  const late = await figure(pg, "Forfalden fakturering");
  check(
    "a plan with no dates: to invoice and overdue still –, with how many instalments have no date",
    /^Til fakturering, 30 dage – \d+ rater uden dato$/.test(soon) && /^Forfalden fakturering – \d+ rater uden dato$/.test(late),
    `${soon} | ${late}`,
  );
  await pg.close();
}

// ── The demo as it opens: a payment plan for each project under way (2026-12-21) ─────────────────────────────────────
// The other checks start from no plan, as a firm does; a visitor to the demo starts from one per project under way, so
// the figures and Ind og ud have a customers' half to show.
{
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(url);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor({ timeout: 30_000 });
  await toPlace(pg);
  const soon = await figure(pg, "Til fakturering, 30 dage");
  const late = await figure(pg, "Forfalden fakturering");
  check(
    "as the demo opens, to invoice and overdue come from its plans: 036's last instalment soon, 046's montage overdue",
    soon === "Til fakturering, 30 dage 184.000,00 kr. 1 rate" &&
      /^Forfalden fakturering 591\.500,00 kr\. Forfalden 1 rate fra \d+\. december 2026$/.test(late),
    `${soon} | ${late}`,
  );
  const chart = pg.locator(".kf-in-out");
  await chart.waitFor({ timeout: 15_000 });
  const keys = flat(await chart.locator("figcaption").innerText());
  const drawn = await chart.locator("[role=slider] svg").evaluate((svg) => ({
    invoicing: svg.querySelectorAll(".fill-series-invoiced, .fill-series-invoiced\\/30").length,
    bars: svg.querySelectorAll("path.fill-series-cost, rect.fill-series-cost").length,
  }));
  check(
    "and Ind og ud draws both halves: the customers' invoiced and planned over the line, the subcontractors under it",
    keys.includes("Faktureret til kunder") && keys.includes("Planlagt til kunder") && drawn.invoicing > 0 && drawn.bars > 0,
    `${keys} | ${JSON.stringify(drawn)}`,
  );
  check(
    "its sentence says what comes in, what is overdue, and what goes out",
    flat(await chart.locator(".in-out-says").innerText()).startsWith(
      `${capital(await monthSpan(pg, "2025-12", "2027-05"))}: 7,5 mio. ind, heraf 0,6 mio. forfalden, og 0,8 mio. ud`,
    ),
    flat(await chart.locator(".in-out-says").innerText()),
  );
  const list = await audit(pg);
  check("axe, the place with the plans", list.length === 0, list.join(", "));
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
