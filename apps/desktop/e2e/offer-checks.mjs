// Tilbud on a project's page: the workbook's offer sheet and its calculation, as the reading process sends them. The
// figures, the price table (types at quantity 0 apart), the lines not adding up, the schedule, options and terms
// behind disclosures, a sheet that can't be read, a workbook without one, English, and a narrow window. Takes a folder
// for screenshots as its second argument. Invented data only: no client's names or figures.
import { launch } from "./browser.mjs";
import { p } from "./tl-data.mjs";
import { ai, offer, settings } from "./tl-data-sheets.mjs";

const v = (amount) => ({ state: "amount", amount });

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) =>
  s
    .split(/[\n\t]/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" | ")
    .replace(/[\u00a0\u202f]/g, " ");

/** The invented portfolio with project 036's Plan given this offer; `without` leaves the field out. */
function data(o = offer, { without = false } = {}) {
  const d = structuredClone(p);
  const row = d.projects.find((r) => r.number === "036");
  if (!without) row.plan.offer = o;
  return d;
}

async function open(d, { lang = "da", width = 1280, theme = "dark" } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 1000 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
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
const dir = process.argv[3];

{
  const pg = await open(data());
  const panel = pg.getByRole("region", { name: "Tilbud", exact: true });
  check("a project whose workbook has an offer has Tilbud, tagged with its sheet", (await panel.count()) === 1);
  const text = await textOf(pg, ".offer-panel");
  check(
    "the offer's number, date and the last day it holds",
    text.includes("Tilbud nr. 036-2025 · dateret 14. marts 2025 · gyldigt til 13. maj 2025"),
    text.slice(0, 300),
  );
  check(
    "the figures: offered ex. VAT, the calculated cost, DB with DG, and the calculated hours",
    text.includes("Tilbudt ekskl. moms | 1.840.000,00 kr.") &&
      text.includes("Kalkuleret kostpris | 1.520.000,00 kr.") &&
      text.includes("Dækningsbidrag (DB) | 320.000,00 kr. | Dækningsgrad (DG) 17,4 %") &&
      text.includes("Kalkulerede timer | 1.240,0 t"),
    text.slice(0, 500),
  );
  check(
    "the price table: a line with its detail, quantity, unit price and total",
    text.includes("Type A ca. 1500 x 3000 mm - inkl. 2 fags dør | korte indspændinger | 14 | 110.000,00 kr. | 1.540.000,00 kr."),
    text,
  );
  check(
    "shared costs under their own heading, and the total with its VAT",
    text.includes("Fællesudgifter | Myndighedsbehandling | 1 | 120.000,00 kr. | 120.000,00 kr.") &&
      text.includes("Tilbud i alt inkl. moms heraf moms 460.000,00 kr. | 2.300.000,00 kr."),
    text,
  );
  check("a type at quantity 0 isn't in the table", !text.includes("Type C ca. 1000 x 2000 mm - fransk altan | 0"), text);
  const unincluded = pg.locator(".offer-panel details.offer-unincluded");
  check("… but waits under a disclosure that counts it", (await unincluded.locator("summary").innerText()).includes("(1)"));
  check("the lines add up, so nothing is said about them", (await pg.locator(".offer-differs").count()) === 0);
  for (const [cls, shown] of [
    ["offer-schedule", "7 - 8 uger"],
    ["offer-options", "Ny trælysning fra gulv til loft"],
    ["offer-terms", "Indvendigt malerarbejde indgår ikke i tilbuddet."],
  ]) {
    const hidden = !(await pg.getByText(shown, { exact: false }).first().isVisible());
    await pg.locator(`.offer-panel details.${cls} summary`).click();
    const visible = await pg.getByText(shown, { exact: false }).first().isVisible();
    check(`${cls}: waits under a quiet disclosure`, hidden && visible);
  }
  check(
    "what was held back, which sheet of which file, and where the calculation is from",
    text.includes("2 tekster er holdt tilbage, fordi de lignede kontaktoplysninger.") &&
      text.includes("Fra arket Tilbud i 036 - Strandvejen 12.xlsx.") &&
      text.includes("Kalkulationen er fra arket Budgetfordeling, ekskl. moms. Gearing 1,60."),
    text,
  );
  const bar = flat(await pg.locator(".section-bar").innerText());
  check("the section bar leads to Tilbud", bar.includes("Tilbud"), bar);
  if (dir) await pg.locator(".offer-panel").screenshot({ path: `${dir}/offer-da-dark.png` });
  await pg.close();
}

{
  const pg = await open(data({ ...offer, linesTotal: v("2299000") }));
  check(
    "lines that don't add up to the offer are said, with both figures",
    (await textOf(pg, ".offer-differs")).includes("Linjerne giver 2.299.000,00 kr., men tilbuddet siger 2.300.000,00 kr."),
  );
  await pg.close();
}

{
  const pg = await open(data({ ...offer, problem: { code: "missing-columns", params: { columns: "Stk. pris" } }, lines: [] }));
  check(
    "a sheet that can't be read says why, and shows nothing else",
    (await textOf(pg, ".offer-panel")).includes("Tilbuddet (arket Tilbud) kan ikke læses: pristabellen har ingen kolonne Stk. pris.") &&
      (await pg.locator(".offer-figures").count()) === 0,
  );
  await pg.close();
}

{
  const pg = await open(data({ ...offer, calculation: null }));
  const text = await textOf(pg, ".offer-panel");
  check(
    "without a calculation sheet: only the offered figure, and why",
    !text.includes("Kalkuleret kostpris") && text.includes("Projektmappen har intet kalkulationsark"),
    text.slice(0, 300),
  );
  await pg.close();
}

{
  const pg = await open(data(offer, { without: true }));
  check("a workbook without an offer has no Tilbud", (await pg.locator(".offer-panel").count()) === 0);
  await pg.close();
}

{
  const pg = await open(data(), { lang: "en", theme: "light" });
  const text = await textOf(pg, ".offer-panel");
  check(
    "in English",
    text.includes("Offer no. 036-2025 · dated") &&
      text.includes("Offered excl. VAT") &&
      text.includes("Contribution ratio (DG) 17.4%") &&
      text.includes("Offer total incl. VAT"),
    text.slice(0, 400),
  );
  if (dir) await pg.locator(".offer-panel").screenshot({ path: `${dir}/offer-en-light.png` });
  await pg.close();
}

for (const width of [900, 390]) {
  const pg = await open(data(), { width });
  const wide = await pg.$$eval(".offer-panel, .offer-panel *", (els) => {
    const panel = document.querySelector(".offer-panel")?.getBoundingClientRect();
    return els
      .filter((e) => panel && e.getBoundingClientRect().right > panel.right + 1 && !e.classList.contains("sr-only"))
      .map((e) => e.className || e.tagName);
  });
  check(`at ${width}px nothing runs out of the panel`, wide.length === 0, wide.slice(0, 5).join(", "));
  if (dir) await pg.locator(".offer-panel").screenshot({ path: `${dir}/offer-${width}.png` });
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" / "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
