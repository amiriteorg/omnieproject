// Betalingsplan and Timer on a project's page (DESK-068): the workbook's Faktureringsskema and Timeregistrering as the
// reading process sends them. Invoiced and not, the next instalment, e-conomic's invoicing against the sheet's, the
// sheet's notes, hours not filled in and filled in, a workbook without the sheets, a sheet that can't be read, and
// English. Takes a folder for screenshots as its second argument. Invented data only: no client's names or figures.
import { launch } from "./browser.mjs";
import { p } from "./tl-data.mjs";
import { ai, hoursEmpty, hoursFilled, paymentPlan, settings } from "./tl-data-sheets.mjs";

const v = (amount) => ({ state: "amount", amount });

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) =>
  s
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" | ")
    .replace(/[  ]/g, " ");

/** The invented portfolio with project 036's Plan given these sheets; `invoiced` sets e-conomic's card. */
function data({ plan = paymentPlan, hours = hoursEmpty, invoiced = "1200000", paired = true, without = false } = {}) {
  const d = structuredClone(p);
  const row = d.projects.find((r) => r.number === "036");
  // `without`: a Plan as a workbook without the sheets gives it, with neither field.
  if (!without) {
    row.plan.paymentPlan = plan;
    row.plan.hours = hours;
  }
  row.invoiced =
    invoiced === null
      ? { state: "known", amount: "1046000", source: "budgetark" }
      : { state: "known", amount: invoiced, source: "economic" };
  if (!paired) row.economic = null;
  return d;
}

async function open(d, { lang = "da", width = 1280, theme = "dark", forced = false } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 1000 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  if (forced) await pg.emulateMedia({ forcedColors: "active" });
  await pg.addInitScript(
    ([pf, s, a, l, th]) => {
      localStorage.setItem("omnie.lang", l);
      localStorage.setItem("omnie.theme.chosen", th);
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [d, settings, ai, lang, theme],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".stands").waitFor();
  return pg;
}
const textOf = async (pg, selector) =>
  (await pg.locator(selector).count()) > 0 ? flat(await pg.locator(selector).first().innerText()) : "";
const overflowing = (pg, selector) =>
  pg.$$eval(`${selector}, ${selector} *`, (els) =>
    els
      .filter((e) => !e.classList.contains("sr-only") && e.tagName !== "TABLE" && e.scrollWidth > e.clientWidth + 1)
      .map((e) => e.className || e.tagName),
  );

// Betalingsplan: rows, states, figures, next instalment, e-conomic, notes.
{
  const pg = await open(data());
  const panel = pg.getByRole("region", { name: "Betalingsplan Faktureringsskema" });
  check("a project with a payment plan has Betalingsplan, tagged Faktureringsskema", (await panel.count()) === 1);
  const text = await textOf(pg, ".payment-plan");
  check(
    "an invoiced instalment: its amount ex. VAT, Faktureret, the date and the invoice number",
    text.includes("Betaling ved underskrift | 460.000,00 kr. | Faktureret 02.03.2026 · nr. 1043"),
    text,
  );
  check("one not invoiced says so", text.includes("Betaling ved godkendt aflevering | 184.000,00 kr. | Ikke faktureret"), text);
  check(
    "a 0 instalment has nothing to invoice",
    text.includes("Betaling ved opnåelse af byggetilladelse | 0,00 kr. | Intet at fakturere"),
    text,
  );
  check(
    "change orders under their own heading, invoiced or not",
    text.includes("Tillæg og ekstraarbejde | Tillægsaftale nr. 2 - ekstra dør | 34.000,00 kr. | Faktureret 01.09.2026 · nr. 1102") &&
      text.includes("Ekstraarbejde, flytning af radiator | 12.500,00 kr. | Ikke faktureret"),
    text,
  );
  check(
    "the contract sum, what is agreed in all, Faktureret, and Mangler at fakturere with what it is worked out from",
    text.includes(
      "Kontraktsum | 1.840.000,00 kr. | Aftalt i alt (kontrakt + tillæg) | 1.886.500,00 kr. | Faktureret | 1.046.000,00 kr. | Mangler at fakturere | 840.500,00 kr. | Aftalt i alt − faktureret",
    ),
    text,
  );
  check(
    "Næste rate is the first instalment not invoiced with an amount",
    text.includes("Næste rate: | Betaling efter montage af altaner og døre · 644.000,00 kr."),
    text,
  );
  check("the rows' total", text.includes("I alt | 1.886.500,00 kr."), text);
  check(
    "e-conomic's invoiced beside the sheet's, with how far apart (payments-economic-checks.mjs has each state)",
    text.includes("Faktureret i e‑conomic | 1.200.000,00 kr.") &&
      text.includes("e‑conomic siger 154.000,00 kr. mere faktureret end arket."),
    text,
  );
  const status = await pg
    .locator(".payment-plan .pp-status")
    .first()
    .evaluate((e) => ({
      // As it is drawn: the tick's own colour is more green than red or blue (the class it had was a grey).
      green: (() => {
        const [r, g, b] = getComputedStyle(e.querySelector("svg"))
          .color.match(/[\d.]+/g)
          .map(Number);
        return g > r + 20 && g > b + 20;
      })(),
      icon: e.querySelector("svg") !== null,
      word: e.innerText.startsWith("Faktureret"),
    }));
  check(
    "an invoiced state is a status: green with its icon and its word",
    status.green && status.icon && status.word,
    JSON.stringify(status),
  );
  const notes = pg.locator(".payment-plan details.pp-notes");
  const hidden = !(await pg.getByText("Indekseres IKKE jf. kontrakt").isVisible());
  await notes.locator("summary").click();
  const shown = await pg.getByText("Indekseres IKKE jf. kontrakt").isVisible();
  check("the sheet's notes wait under a quiet disclosure", hidden && shown && (await notes.locator("li").count()) === 3);
  check(
    "what was held back as contact details is said",
    text.includes("1 tekst er holdt tilbage, fordi den lignede kontaktoplysninger."),
    text,
  );
  check("it says which sheet of which file", text.includes("Fra arket Faktureringsskema i 036 - Strandvejen 12.xlsx."), text);
  const bar = flat(await pg.locator(".section-bar").innerText());
  check("the section bar leads to Betalingsplan and Timer", bar.includes("Betalingsplan") && bar.includes("Timer"), bar);
  // Without the button, a failed check rather than a stopped suite.
  const lead = pg.locator(".section-bar").getByRole("button", { name: "Betalingsplan" });
  if ((await lead.count()) === 1) await lead.click();
  const focused = await pg.evaluate(() => document.activeElement?.id);
  check("… and takes the focus to the panel's heading", focused === "payments-title", String(focused));
  await pg.close();
}
{
  const pg = await open(data({ invoiced: "1046000" }));
  const text = await textOf(pg, ".payment-plan");
  check("the same as e-conomic says so", text.includes("Stemmer med e‑conomic"), text);
  await pg.close();
}
{
  const pg = await open(data({ invoiced: null, paired: false }));
  const text = await textOf(pg, ".payment-plan");
  check(
    "without e-conomic's figure, nothing is compared, and it says why",
    text.includes("Faktureret i e‑conomic | –") &&
      text.includes("Projektet er ikke parret med et projekt i e‑conomic.") &&
      text.includes("Ikke sammenlignet med e‑conomic.") &&
      !text.includes("e‑conomic siger"),
    text,
  );
  await pg.close();
}
{
  const all = structuredClone(paymentPlan);
  for (const i of all.items)
    if (i.kind === "milestone" && i.exclVat.amount !== "0") i.invoice = { date: "2026-10-01", number: "1200", amount: i.exclVat };
  const pg = await open(data({ plan: all }));
  const text = await textOf(pg, ".payment-plan");
  check("every instalment invoiced: says so for Næste rate", text.includes("Næste rate: | Alle rater med et beløb er faktureret."), text);
  await pg.close();
}
{
  const broken = { ...paymentPlan, problem: { code: "missing-columns", params: { columns: "Nr." } } };
  const pg = await open(data({ plan: broken }));
  const text = await textOf(pg, ".payment-plan");
  check(
    "a payment plan that can't be read says why, and shows no rows",
    text.includes("Betalingsplanen (arket Faktureringsskema) kan ikke læses: kolonnen Nr. mangler.") && !text.includes("Betaling ved"),
    text,
  );
  await pg.close();
}

// Timer.
{
  const pg = await open(data());
  const panel = pg.getByRole("region", { name: "Timer Timeregistrering" });
  check("a project with hours has Timer, tagged Timeregistrering", (await panel.count()) === 1);
  const text = await textOf(pg, ".hours-panel");
  check(
    "hours nobody has filled in say so, never 0",
    text.includes(
      "Budgetterede timer | 76,7 t | Produceret | Ikke udfyldt endnu | Forbrugt | Ikke udfyldt endnu | Afvigelse | Ikke udfyldt endnu",
    ),
    text,
  );
  check(
    "the completion's realised is not filled in either",
    text.includes("Færdiggørelse: Budget 50 % · realiseret ikke udfyldt endnu"),
    text,
  );
  check(
    "Øko's hours, the week and the fitters aren't listed while not filled in",
    !text.includes("Byggeleder") && !text.includes("Denne uge") && !text.includes("Montører"),
    text,
  );
  const sections = pg.locator(".hours-panel details.hours-sections");
  const closed = !(await pg.getByText("Montage af værn").isVisible());
  await sections.locator("summary").click();
  const table = flat(await sections.locator("table").innerText());
  check(
    "the hours budget by section waits under a disclosure, hours only, to the tenth",
    closed &&
      table.includes("Altaner\t31,3 t") &&
      table.includes("Montage af værn\t13,3 t") &&
      table.includes("Stål\t41,4 t") &&
      table.includes("I alt\t76,7 t"),
    table,
  );
  check("a task's own warning from the sheet is shown with it", table.includes("Kontrollér antal, tallet er for højt"), table);
  check("Platform, with no hours, isn't listed", !table.includes("Platform"), table);
  await pg.close();
}
{
  const pg = await open(data({ hours: hoursFilled }));
  const text = await textOf(pg, ".hours-panel");
  check(
    "filled in: produced, used and the deviation, to the tenth",
    text.includes("Produceret | 40,0 t | Forbrugt | 38,5 t | Afvigelse | 1,5 t"),
    text,
  );
  check("the completion, budget and realised", text.includes("Færdiggørelse: Budget 50 % · realiseret 52 %"), text);
  check("Øko's hours once filled in, a 0 beside them a real 0", text.includes("Byggeleder 6,0 t · Ventetid 0,0 t · Vejrlig 0,0 t"), text);
  check("this week's hours and fitters", text.includes("Denne uge: 12,5 t produceret, 10,0 t forbrugt. Montører i denne uge: 2."), text);
  await pg.close();
}
{
  const off = { ...hoursEmpty, difference: v("-2.25") };
  const pg = await open(data({ hours: off }));
  const text = await textOf(pg, ".hours-panel .hours-offer");
  check(
    "hours that differ from the offer calculation say so, as a warning",
    text === "Timetallet afviger −2,3 t fra tilbudskalkulationen. Kontrollér arket.",
    text,
  );
  await pg.close();
}

// The review of #111: held-back labels, text where a figure belongs, sections that don't add up to the budget, and a
// second sheet with the name.
{
  const plan = structuredClone(paymentPlan);
  plan.items[4].label = "";
  plan.also = ["Faktureringsskema (gammel)"];
  // The re-review of #111: a sheet name held back, and text where the invoiced total belongs.
  plan.sheet = "";
  plan.unreadable = ["C21"];
  plan.stated = { ...plan.stated, invoiced: { state: "error" } };
  const hours = {
    ...hoursEmpty,
    budget: v("80"),
    produced: { state: "error" },
    unreadable: ["D18"],
    withheld: 2,
    also: ["Timeregistrering (2)"],
    sections: [{ ...hoursEmpty.sections[0], label: "" }, ...hoursEmpty.sections.slice(1)],
  };
  const pg = await open(data({ plan, hours }));
  const pay = await textOf(pg, ".payment-plan");
  check(
    "a row whose label was held back says so, not a cell",
    pay.includes("(holdt tilbage) | 184.000,00 kr. | Ikke faktureret") && !pay.includes("celle A14"),
    pay,
  );
  check(
    "the other sheet with the name is named, not read",
    pay.includes("Arbejdsbogen har også et ark med navnet, som ikke er læst: Faktureringsskema (gammel)."),
    pay,
  );
  check(
    "a held-back sheet name says so, and text where the invoiced total belongs names its cell",
    pay.includes("Fra arket (holdt tilbage) i 036 - Strandvejen 12.xlsx.") && pay.includes("Kan ikke læses som tal: celle C21."),
    pay,
  );
  await pg.locator(".hours-panel details.hours-sections summary").click();
  const hrs = await textOf(pg, ".hours-panel");
  check(
    "text where a total belongs is a ? and its cell, never not filled in",
    hrs.includes("Produceret | ?") && hrs.includes("Kan ikke læses som tal: celle D18."),
    hrs,
  );
  check(
    "the sections against the sheet's budget, as a warning",
    hrs.includes("Afsnittene giver 76,7 t i alt, men arket siger 80,0 t. Kontrollér arket."),
    hrs,
  );
  check(
    'a held-back section label says so, never "Uden afsnit"',
    hrs.includes("(holdt tilbage)\t4,0 t") && !hrs.includes("Uden afsnit"),
    hrs,
  );
  check(
    "held-back hours texts are counted and said",
    hrs.includes("2 tekster er holdt tilbage, fordi de lignede kontaktoplysninger."),
    hrs,
  );
  await pg.close();
}

// A workbook without the sheets.
{
  const pg = await open(data({ without: true }));
  const panels = await pg.locator(".payment-plan, .hours-panel").count();
  const bar = (await pg.locator(".section-bar").count()) > 0 ? flat(await pg.locator(".section-bar").innerText()) : "";
  check(
    "a workbook without them: no panels, nothing in the section bar",
    panels === 0 && !bar.includes("Betalingsplan") && !bar.includes("Timer"),
    bar,
  );
  await pg.close();
}
{
  const pg = await open(data({ plan: null, hours: null }));
  check("… nor where they are null", (await pg.locator(".payment-plan, .hours-panel").count()) === 0);
  await pg.close();
}

// English.
{
  const pg = await open(data({ hours: hoursFilled }), { lang: "en" });
  const pay = await textOf(pg, ".payment-plan");
  const hrs = await textOf(pg, ".hours-panel");
  check(
    "in English: the payment plan",
    (await pg.getByRole("region", { name: "Payment plan Faktureringsskema" }).count()) === 1 &&
      pay.includes("Betaling ved underskrift | DKK 460,000.00 | Invoiced 02/03/2026 · no. 1043") &&
      pay.includes("Betaling ved godkendt aflevering | DKK 184,000.00 | Not invoiced") &&
      pay.includes("Next instalment: | Betaling efter montage af altaner og døre · DKK 644,000.00") &&
      pay.includes("e‑conomic says DKK 154,000.00 more invoiced than the sheet."),
    pay,
  );
  check(
    "in English: the hours",
    (await pg.getByRole("region", { name: "Hours Timeregistrering" }).count()) === 1 &&
      hrs.includes("Budgeted hours | 76.7 h | Produced | 40.0 h | Used | 38.5 h | Deviation | 1.5 h") &&
      hrs.includes("Completion: Budget 50% · actual 52%"),
    hrs,
  );
  await pg.close();
}
{
  const pg = await open(data(), { lang: "en" });
  const hrs = await textOf(pg, ".hours-panel");
  check("in English: not filled in yet", hrs.includes("Produced | Not filled in yet | Used | Not filled in yet"), hrs);
  await pg.close();
}

// Fit, and the screenshots: both panels at 1280 and 900, dark and light; and under forced colours.
const dir = process.argv[3];
for (const [width, theme] of [
  [1280, "dark"],
  [1280, "light"],
  [900, "dark"],
  [900, "light"],
]) {
  for (const [label, hours] of [
    ["empty", hoursEmpty],
    ["filled", hoursFilled],
  ]) {
    const pg = await open(data({ hours }), { width, theme });
    await pg.locator(".hours-panel details.hours-sections summary").click();
    await pg.locator(".payment-plan details.pp-notes summary").click();
    const over = [...(await overflowing(pg, ".payment-plan")), ...(await overflowing(pg, ".hours-panel"))];
    const wide = await pg.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    check(`nothing runs out of its box (${width}px, ${theme}, hours ${label})`, over.length === 0 && !wide, over.join(","));
    if (dir) {
      // The section bar stays at the window's top and would lie over a panel's head in its picture.
      await pg.evaluate(() => document.querySelector(".section-bar")?.setAttribute("hidden", ""));
      await pg.locator(".payment-plan").screenshot({ path: `${dir}/payment-plan-${width}-${theme}-${label}.png` });
      await pg.locator(".hours-panel").screenshot({ path: `${dir}/hours-${width}-${theme}-${label}.png` });
    }
    await pg.close();
  }
}
{
  const pg = await open(data({ hours: hoursFilled }), { forced: true });
  await pg.locator(".hours-panel details.hours-sections summary").click();
  // Every row's state but "nothing to invoice" (6 of 7) and the hours warning carry an icon, still drawn.
  const icons = await pg.$$eval(".payment-plan .pp-status svg, .hours-panel .hours-warning svg", (svgs) =>
    svgs.filter((s) => s.getBoundingClientRect().width > 0).map((s) => getComputedStyle(s).stroke),
  );
  check(
    "under forced colours, the state icons are drawn in a system colour",
    icons.length === 7 && icons.every((s) => s !== "none"),
    icons.join(","),
  );
  if (dir) {
    await pg.evaluate(() => document.querySelector(".section-bar")?.setAttribute("hidden", ""));
    await pg.locator(".payment-plan .pp-notes summary").click();
    await pg.locator(".payment-plan").screenshot({ path: `${dir}/payment-plan-forced.png` });
    await pg.locator(".hours-panel").screenshot({ path: `${dir}/hours-forced.png` });
  }
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" / "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
