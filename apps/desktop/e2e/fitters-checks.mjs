// Montører on a project's page (module 7) in the demo build (`vite --mode demo`), on the fixed clock (Tuesday 15
// December): Strandvejen 12's figures (its hours in Omnie, what they cost at the rates, the labour budget and budgeted
// hours used), its crew in order with their hours, and who could be put on; putting a fitter on from today and Fortryd;
// one to come, taken off again; ending someone today, said once and taken back; the day kept for the next one and Enter
// in its field; a change kept on the way to Timer and back; a project with no crew yet, its first fitter making it;
// Timesatser on Timer: one with no rate said with the way to set it, a rate typed and saved with Enter, Fortryd, one set
// ahead and taken off, Escape, and a project's cost following a change; English, in a narrow window; and axe-core's
// WCAG 2.2 A and AA rules, light and dark. Invented data only. Not part of run.mjs (the desktop's dev server
// has no records):
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/fitters-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page(width = 1280) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(url);
  await pg.getByRole("heading", { name: /^(Projekter|Projects)$/ }).waitFor({ timeout: 30_000 });
  return pg;
}
const open = async (pg, name) => {
  await pg.getByText(name, { exact: true }).first().click();
  await pg.locator(".project-fitters li, .project-fitters p").first().waitFor({ timeout: 15_000 });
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
const flat = (s) => s.replace(/\s+/g, " ").trim();
const panel = (pg) => pg.locator(".project-fitters");
const figures = async (pg) => flat(await panel(pg).locator("dl").innerText());
/** Each person's line as the panel writes it: name, days, hours, and the way to end or take them off. */
const lines = async (pg) => (await panel(pg).locator("li").allInnerTexts()).map(flat);
const names = async (pg) => (await panel(pg).locator("li > span:first-child > span:first-child").allInnerTexts()).map(flat);
const options = async (pg) => (await panel(pg).locator("select option").allInnerTexts()).map(flat);
const said = async (pg) => flat(await panel(pg).locator("[role=status], [role=alert]").first().innerText());
const line = (pg, name) => panel(pg).locator("li").filter({ hasText: name });
const putOn = async (pg, name, from = null) => {
  await panel(pg).locator("select").selectOption({ label: name });
  if (from) await panel(pg).locator("input[type=date]").fill(from);
  await panel(pg).getByRole("button", { name: "Sæt på" }).click();
};
const settled = (pg, text) => panel(pg).locator("[role=status]").filter({ hasText: text }).waitFor({ timeout: 10_000 });

const pg = await page();
await open(pg, "Strandvejen 12");

// ── The page's sections bar: every section it has, Montører apart from Bemanding ─────────────────────────────────────
// The audit of 2026-12-21 (shell 9): it left out Hvor ender vi?, Til underskrift, Måned for måned and Montører, and said
// Kilder for Datakilder.
{
  const bar = pg.getByRole("navigation", { name: "Afsnit" });
  const names = await bar.getByRole("button").allInnerTexts();
  check(
    "a project's sections bar names every section its page has, in its order",
    names.join(",") ===
      "Hvor ender vi?,Økonomi,Måned for måned,Tal,Budget,Til underskrift,e-conomic,Betalingsplan,Stade,UE,Tilbud,Timer,Disponeret,Fase,Bemanding,Montører,Datakilder",
    names.join(","),
  );
  // Without its button (as before the fix), the check below says so rather than the run stopping here.
  await bar
    .getByRole("button", { name: "Montører", exact: true })
    .click({ timeout: 5_000 })
    .catch(() => {});
  await pg.waitForTimeout(400);
  // To the top, under the bar, or as near as the page goes: since decision 15 Montører is near its end, under Bemanding.
  const went = await pg.evaluate(() => {
    const s = document.scrollingElement;
    return {
      top: Math.round(document.getElementById("fitters-title")?.getBoundingClientRect().top ?? -1),
      bar: Math.round(document.querySelector(".section-bar")?.getBoundingClientRect().bottom ?? -1),
      end: s ? s.scrollHeight - s.clientHeight - s.scrollTop <= 1 : false,
      focused: document.activeElement?.id ?? "",
    };
  });
  check(
    "Montører brings its own heading to the top, or as near as the page goes, the keyboard on it",
    went.top > went.bar && (went.top < 200 || went.end) && went.focused === "fitters-title",
    JSON.stringify(went),
  );
  await pg.evaluate(() => window.scrollTo(0, 0));
}

// ── Short sections two by two where the page is wide ─────────────────────────────────────────────────────────────────
// The owner's decision 15 of 2026-12-21: 036's page was about 7,060 px tall at 1440 px, one section under the other at
// any width, most of them using little of it. Where the page is 1,100 px wide or more, Budget sits beside Til
// underskrift, Timer beside Disponeret, Fase beside Bemanding and Montører beside Datakilder; narrower, they stay one
// under the other. A pair with one of its two gives it the width, and one with neither leaves no gap.
{
  const PAIRS = [
    ["project-budget-title", "to-sign"],
    ["hours-title", "commitments-title"],
    ["phase-title", "crew-on"],
    ["fitters-title", "sources-title"],
  ];
  /** Each pair's two halves, by their headings: side by side, one under the other, and their widths. */
  const placed = (p) =>
    p.evaluate(
      (pairs) =>
        pairs.map(([a, b]) => {
          const box = (id) => document.getElementById(id)?.closest(".pair > *")?.getBoundingClientRect() ?? null;
          const [l, r] = [box(a), box(b)];
          if (!l || !r) return null;
          return {
            side: Math.round(l.top) === Math.round(r.top) && l.right <= r.left,
            under: l.bottom <= r.top,
            widths: [Math.round(l.width), Math.round(r.width)],
          };
        }),
      PAIRS,
    );
  const narrow = await placed(pg);
  check(
    "at 1280 px the short sections stay one under the other",
    narrow.every((p) => p?.under === true),
    JSON.stringify(narrow),
  );
  // Stacked, each keeps a gap over it: Fase touched Disponeret, as it had a margin only under it.
  const gaps = await pg.evaluate(() => {
    const boxes = [...document.querySelectorAll(".pair > *")].map((e) => e.getBoundingClientRect());
    return boxes.slice(1).map((b, i) => Math.round(b.top - boxes[i].bottom));
  });
  check("stacked, no section touches the one above it", gaps.length >= 7 && gaps.every((g) => g >= 14), gaps.join(" "));
  const wide = await page(1440);
  await open(wide, "Strandvejen 12");
  const pairs = await placed(wide);
  check(
    "at 1440 px Budget, Timer, Fase and Montører each have their pair beside them, the two as wide",
    pairs.every((p) => p?.side === true && Math.abs(p.widths[0] - p.widths[1]) <= 1),
    JSON.stringify(pairs),
  );
  // Without Kalkyle, which has stood between them since 2026-12-25, and the documents since 2026-12-26: neither has a pair. Nor the
  // cost table's row of what e-conomic has booked on no line, there since the same day.
  // The limit was 6,700 px of the 7,059 the page took one under the other. The spacing step went from 3.5 to 4 px on
  // 2026-12-28, which makes both taller: measured then, 6,853 px in pairs and 7,374 one under the other (the pairs laid out
  // as a narrower page lays them out). The limit is the same share of it as before, 6,700 / 7,059 of 7,374: 6,999.
  const tall = await wide.evaluate(() =>
    [".kalkyle", '[aria-labelledby="documents-title"]', ".cost-elsewhere"].reduce(
      (left, own) => left - (document.querySelector(own)?.getBoundingClientRect().height ?? 0),
      document.querySelector("section.view")?.scrollHeight ?? 0,
    ),
  );
  check("036's page is shorter for it, under 6,999 px at 1440 px (7,374 one under the other)", tall > 0 && tall < 6999, `${tall}px`);
  check(
    "nothing on it scrolls sideways",
    (await wide.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) === 0,
  );
  // Lyngby Hovedgade 22 has nothing to sign, and Servicearbejder 2026 no Budgetark, so neither hours nor commitments.
  /** Back to Projekter, and another project from its list (its name there follows its number). */
  const other = async (name) => {
    await wide.locator(".crumbs button").first().click();
    await wide.getByRole("heading", { name: "Projekter" }).waitFor();
    await wide.getByText(name).first().click();
    await wide.locator(".project-fitters li, .project-fitters p").first().waitFor({ timeout: 15_000 });
  };
  await other("Lyngby Hovedgade 22");
  const alone = await wide.evaluate(() => {
    const budget = document.getElementById("project-budget-title")?.closest(".pair > *")?.getBoundingClientRect();
    const pair = document.getElementById("project-budget-title")?.closest(".pair")?.getBoundingClientRect();
    return {
      budget: Math.round(budget?.width ?? 0),
      pair: Math.round(pair?.width ?? -1),
      signs: document.getElementById("to-sign") !== null,
    };
  });
  check(
    "a section whose pair isn't there takes the width",
    !alone.signs && alone.budget > 1000 && alone.budget >= alone.pair,
    JSON.stringify(alone),
  );
  await other("Servicearbejder 2026");
  const empty = await wide.evaluate(() =>
    [...document.querySelectorAll(".pair")].filter((p) => p.children.length === 0).map((p) => getComputedStyle(p).display),
  );
  check("a pair with neither is not drawn, so it leaves no gap", empty.length === 1 && empty[0] === "none", JSON.stringify(empty));
  await wide.close();
}

// ── What the project's hours are, and what they cost ─────────────────────────────────────────────────────────────────
check(
  "the hours in Omnie, this month's under them",
  (await figures(pg)).includes("Timer i Omnie 229,5 t 63,5 t i december"),
  await figures(pg),
);
check("what they cost at the rates, without the rates", (await figures(pg)).includes("Kost efter timesats 92.437,50 kr."));
check(
  "the labour budget and how much the cost has used, with its bar",
  (await figures(pg)).includes("Budget, timeløn 588.240,00 kr. 16 % brugt efter timesats") &&
    (await panel(pg).locator("dl .track").count()) === 2,
);
check("the budgeted hours and how many are registered", (await figures(pg)).includes("Timer i budget 1.240 t 19 % skrevet i Omnie"));

// ── Who is on it ─────────────────────────────────────────────────────────────────────────────────────────────────────
check(
  "the crew: those on it by name, then the one who left, each with their hours",
  (await lines(pg)).join(" | ") ===
    "Mads Kjær Fra 1. apr. 110,5 t Afslut i dag | Sara Lind Fra 1. apr. 119 t Afslut i dag | Peter Holm 1. apr. – 30. sep. Ingen timer",
  (await lines(pg)).join(" | "),
);
check(
  "who could be put on: the fitters not on it now, the one who left among them",
  (await options(pg)).join("|") === "Vælg en montør|Ahmed Rahimi|Jonas Friis|Nora Bech|Peter Holm",
  (await options(pg)).join("|"),
);
check("the day defaults to today", (await panel(pg).locator("input[type=date]").inputValue()) === "2026-12-15");

// Sæt på with no one chosen asks for someone, and saves nothing.
await panel(pg).getByRole("button", { name: "Sæt på" }).click();
check(
  "Sæt på with no one chosen asks for a fitter and changes nothing",
  (await panel(pg).locator("select:invalid").count()) === 1 &&
    (await names(pg)).length === 3 &&
    (await panel(pg).locator("[role=status]").count()) === 0,
);

// ── Putting Jonas on, and Fortryd ────────────────────────────────────────────────────────────────────────────────────
await putOn(pg, "Jonas Friis");
await settled(pg, "Jonas Friis er sat på");
check(
  "putting Jonas on from today says so, with Fortryd",
  (await said(pg)) === "Jonas Friis er sat på projektet fra 15. dec. Fortryd",
  await said(pg),
);
check(
  "Jonas is listed with the others on it, from today, with no hours and the way to take him off",
  (await names(pg)).join("|") === "Jonas Friis|Mads Kjær|Sara Lind|Peter Holm" &&
    flat(await line(pg, "Jonas Friis").innerText()) === "Jonas Friis Fra 15. dec. Ingen timer Fjern" &&
    (await pg.getByRole("button", { name: "Fjern Jonas Friis fra projektet" }).count()) === 1,
  flat(await line(pg, "Jonas Friis").innerText()),
);
check("and he is no longer offered", !(await options(pg)).includes("Jonas Friis"));
check("the choice is cleared for the next", (await panel(pg).locator("select").inputValue()) === "");
await panel(pg).getByRole("button", { name: "Fortryd" }).click();
await settled(pg, "Fortrudt.");
check(
  "Fortryd takes it back: Jonas is off again and offered again",
  (await names(pg)).join("|") === "Mads Kjær|Sara Lind|Peter Holm" &&
    (await options(pg)).includes("Jonas Friis") &&
    (await said(pg)) === "Fortrudt.",
  `${(await names(pg)).join("|")} · ${await said(pg)}`,
);

// ── One to come, taken off ───────────────────────────────────────────────────────────────────────────────────────────
await putOn(pg, "Jonas Friis", "2027-01-04");
await settled(pg, "Jonas Friis er sat på");
check(
  "Jonas from 4 January is listed after those on it, as one to come",
  (await names(pg)).join("|") === "Mads Kjær|Sara Lind|Jonas Friis|Peter Holm" &&
    flat(await line(pg, "Jonas Friis").innerText()).startsWith("Jonas Friis Begynder 4. jan."),
  (await lines(pg)).join(" | "),
);
await pg.getByRole("button", { name: "Fjern Jonas Friis fra projektet" }).click();
await settled(pg, "fjernet");
check(
  "Fjern takes him off, said with Fortryd",
  (await said(pg)) === "Jonas Friis er fjernet fra projektet. Fortryd" && !(await names(pg)).includes("Jonas Friis"),
  await said(pg),
);

// ── Ending Sara today ────────────────────────────────────────────────────────────────────────────────────────────────
await pg.getByRole("button", { name: "Afslut i dag for Sara Lind" }).click();
await settled(pg, "afsluttet");
check(
  "Afslut i dag ends Sara today, said with Fortryd, and isn't offered for her again",
  (await said(pg)) === "Sara Lind er afsluttet på projektet 15. dec. Fortryd" &&
    flat(await line(pg, "Sara Lind").innerText()) === "Sara Lind 1. apr. – 15. dec. 119 t",
  `${await said(pg)} · ${flat(await line(pg, "Sara Lind").innerText())}`,
);
await panel(pg).getByRole("button", { name: "Fortryd" }).click();
await settled(pg, "Fortrudt.");
check(
  "Fortryd has her on it again",
  flat(await line(pg, "Sara Lind").innerText()) === "Sara Lind Fra 1. apr. 119 t Afslut i dag",
  flat(await line(pg, "Sara Lind").innerText()),
);

// ── The day kept for the next, the keyboard, and a change kept ───────────────────────────────────────────────────────
check(
  "the day chosen for one is kept for the next, as a team often starts together",
  (await panel(pg).locator("input[type=date]").inputValue()) === "2027-01-04",
);
await panel(pg).locator("select").selectOption({ label: "Nora Bech" });
await panel(pg).locator("input[type=date]").focus();
await pg.keyboard.press("Enter");
await settled(pg, "Nora Bech er sat på");
check(
  "Enter in the day field puts the fitter on, from that day",
  flat(await line(pg, "Nora Bech").innerText()) === "Nora Bech Begynder 4. jan. Ingen timer Fjern",
  flat(await line(pg, "Nora Bech").innerText()),
);
await panel(pg).getByRole("button", { name: "Se timerne i Timer" }).click();
await pg.locator(".team-grid").waitFor({ timeout: 15_000 });
check("Se timerne i Timer opens Timer", (await pg.getByRole("heading", { name: "Timer", level: 1 }).count()) === 1);
await pg.getByRole("button", { name: "Projekter" }).first().click();
await pg.getByRole("heading", { name: "Projekter" }).waitFor();
await open(pg, "Strandvejen 12");
await panel(pg).locator("li").filter({ hasText: "Nora Bech" }).waitFor({ timeout: 10_000 });
check(
  "the change is kept: Nora is on it when the page is opened again, with no Fortryd left over",
  (await names(pg)).join("|") === "Mads Kjær|Sara Lind|Nora Bech|Peter Holm" && (await panel(pg).locator("[role=status]").count()) === 0,
  (await names(pg)).join("|"),
);
await pg.close();

// ── A project with no crew yet ───────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await open(pg, "Nørre Allé 7");
  const text = flat(await panel(pg).innerText());
  check(
    "a project with no crew says so and how to begin, with no figures",
    text.includes("Ingen montører på projektet endnu. Sæt nogen på, så kan de skrive deres timer på det.") &&
      (await panel(pg).locator("dl").count()) === 0,
    text.slice(0, 160),
  );
  check(
    "every fitter can be put on",
    (await options(pg)).join("|") === "Vælg en montør|Ahmed Rahimi|Jonas Friis|Mads Kjær|Nora Bech|Peter Holm|Sara Lind",
    (await options(pg)).join("|"),
  );
  await putOn(pg, "Ahmed Rahimi");
  await settled(pg, "Ahmed Rahimi er sat på");
  check(
    "the first fitter makes the project's crew",
    (await lines(pg)).join(" | ") === "Ahmed Rahimi Fra 15. dec. Ingen timer Fjern",
    (await lines(pg)).join(" | "),
  );
  await pg.close();
}

// ── Timesatser on Timer, for management and finance ─────────────────────────────────────────────────────────────────
{
  const pg = await page();
  const rates = () => pg.locator(".hour-rates");
  const rateLine = (name) => rates().locator("li").filter({ hasText: name });
  const rateSaid = (text) => rates().locator("[role=status]").filter({ hasText: text }).waitFor({ timeout: 10_000 });
  const field = () => rates().locator("input[inputmode=decimal]");
  await pg.getByRole("navigation").getByRole("button", { name: "Timer", exact: true }).click();
  await rates().locator("li").first().waitFor({ timeout: 15_000 });
  const listed = (await rates().locator("li > span:first-child > span:first-child").allInnerTexts()).map(flat);
  check(
    "Timesatser lists everyone by name, each with their rate and from when",
    listed.join("|") === "Ahmed Rahimi|Jonas Friis|Mads Kjær|Nora Bech|Peter Holm|Sara Lind" &&
      flat(await rateLine("Sara Lind").innerText()) === "Sara Lind Fra 1. december 2025 410,00 kr. Ændr",
    `${listed.join("|")} · ${flat(await rateLine("Sara Lind").innerText())}`,
  );
  const warning = flat(await rates().locator(".banner.warning").innerText());
  check(
    "one with no rate is said above the list, with the way to set it",
    warning === "Jonas Friis: ingen timesats Sæt timesats for Jonas Friis" &&
      flat(await rateLine("Jonas Friis").innerText()) === "Jonas Friis Ingen timesats Sæt timesats",
    warning,
  );
  await rates().getByRole("button", { name: "Sæt timesats for Jonas Friis" }).first().click();
  check(
    "the way to set it opens his line's form, the rate field focused and empty, the day today",
    (await field().evaluate((e) => e === document.activeElement && e.value === "")) &&
      (await rates().locator("form input[type=date]").inputValue()) === "2026-12-15",
  );
  await pg.keyboard.press("Enter");
  check(
    "saving with no rate asks for one, and saves nothing",
    flat(await rates().locator("form [role=alert]").innerText()) === "Skriv en timesats." &&
      (await field().getAttribute("aria-invalid")) === "true" &&
      (await rates().locator("[role=status]").count()) === 0,
  );
  await field().fill("0");
  await pg.keyboard.press("Enter");
  check("a rate of 0 is refused", flat(await rates().locator("form [role=alert]").innerText()) === "En timesats er over 0 kr.");
  await field().fill("425,50");
  await pg.keyboard.press("Enter");
  await rateSaid("Jonas Friis har timesats");
  check(
    "425,50 and Enter saves it, said with Fortryd; the warning goes, and the keyboard is back on his line",
    flat(await rates().locator("[role=status]").innerText()) === "Jonas Friis har timesats 425,50 kr. fra 15. december 2026. Fortryd" &&
      flat(await rateLine("Jonas Friis").innerText()) === "Jonas Friis Fra 15. december 2026 425,50 kr. Ændr" &&
      (await rates().locator(".banner.warning").count()) === 0 &&
      (await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"))) === "Ændr timesats for Jonas Friis",
    flat(await rates().locator("[role=status]").innerText()),
  );
  await rates().getByRole("button", { name: "Fortryd" }).click();
  await rateSaid("Fortrudt.");
  check(
    "Fortryd takes it back, and the warning with it",
    flat(await rateLine("Jonas Friis").innerText()) === "Jonas Friis Ingen timesats Sæt timesats" &&
      (await rates().locator(".banner.warning").count()) === 1,
  );

  // A rate set ahead: the one now stays, the next said beside it, and it can be taken off.
  await rates().getByRole("button", { name: "Ændr timesats for Sara Lind" }).click();
  check("Ændr opens with the rate now in the field", (await field().inputValue()) === "410");
  await field().fill("430");
  await pg.keyboard.press("Escape");
  check(
    "Escape leaves it as it was, the keyboard back on Ændr",
    (await rates().locator("form").count()) === 0 &&
      (await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"))) === "Ændr timesats for Sara Lind" &&
      flat(await rateLine("Sara Lind").innerText()) === "Sara Lind Fra 1. december 2025 410,00 kr. Ændr",
  );
  await rates().getByRole("button", { name: "Ændr timesats for Sara Lind" }).click();
  await field().fill("430");
  await rates().locator("form input[type=date]").fill("2027-01-01");
  await rates().getByRole("button", { name: "Gem" }).click();
  await rateSaid("Sara Lind har timesats 430,00 kr.");
  check(
    "a rate from 1 January keeps the one now, the next said beside it",
    flat(await rateLine("Sara Lind").innerText()) ===
      "Sara Lind Fra 1. december 2025 · Næste: 430,00 kr. fra 1. januar 2027 Fjern 410,00 kr. Ændr",
    flat(await rateLine("Sara Lind").innerText()),
  );
  await rates().getByRole("button", { name: "Fjern timesatsen fra 1. januar 2027 for Sara Lind" }).click();
  await rateSaid("er fjernet");
  check(
    "Fjern takes the next one off",
    flat(await rates().locator("[role=status]").innerText()) === "Timesatsen fra 1. januar 2027 for Sara Lind er fjernet. Fortryd" &&
      flat(await rateLine("Sara Lind").innerText()) === "Sara Lind Fra 1. december 2025 410,00 kr. Ændr",
  );

  // The cost follows: Mads from 1 December at 500 kr. raises what Strandvejen 12's hours cost.
  await rates().getByRole("button", { name: "Ændr timesats for Mads Kjær" }).click();
  await field().fill("500");
  await rates().locator("form input[type=date]").fill("2026-12-01");
  await pg.keyboard.press("Enter");
  await rateSaid("Mads Kjær har timesats 500,00 kr.");
  await pg.getByRole("button", { name: "Projekter" }).first().click();
  await pg.getByRole("heading", { name: "Projekter" }).waitFor();
  await open(pg, "Strandvejen 12");
  await panel(pg).locator("dl").waitFor();
  const costNow = await figures(pg);
  const kroner = Number(
    (/Kost efter timesats ([\d.]+),(\d\d) kr\./.exec(costNow) ?? [])
      .slice(1)
      .join(".")
      .replace(/\.(?=\d{3}\b)/g, ""),
  );
  check("the project's cost follows the new rate", kroner > 92_437.5, costNow);
  await pg.close();
}

// ── Timesatser in English, and axe-core on Timer with a rate's form open ─────────────────────────────────────────────
for (const theme of ["light", "dark"]) {
  const pg = await page();
  if (theme === "dark") await pg.getByRole("button", { name: "Mørk" }).click();
  await pg.getByRole("navigation").getByRole("button", { name: "Timer", exact: true }).click();
  await pg.locator(".hour-rates li").first().waitFor({ timeout: 15_000 });
  await pg.getByRole("button", { name: "Sæt timesats for Jonas Friis" }).first().click();
  await pg.keyboard.press("Enter");
  await pg.locator(".hour-rates form [role=alert]").waitFor();
  const found = await audit(pg);
  check(`axe, Timesatser with a form and its problem (${theme})`, found.length === 0, found.join(", "));
  await pg.close();
}
{
  const pg = await page();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await pg.getByRole("navigation").getByRole("button", { name: "Hours", exact: true }).click();
  await pg.locator(".hour-rates li").first().waitFor({ timeout: 15_000 });
  const text = flat(await pg.locator(".hour-rates").innerText());
  check(
    "Timesatser in English",
    text.startsWith("Hourly rates") &&
      text.includes("Jonas Friis: no rate Set a rate for Jonas Friis") &&
      text.includes("Sara Lind From 1 December 2025 DKK 410.00 Change"),
    text.slice(0, 400),
  );
  await pg.close();
}

// ── English, in a narrow window ──────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page(760);
  await pg
    .getByRole("button", { name: "Open menu" })
    .or(pg.getByRole("button", { name: "Åbn menu" }))
    .first()
    .click();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await pg.keyboard.press("Escape");
  await open(pg, "Strandvejen 12");
  await panel(pg).getByRole("heading", { name: "Fitters" }).waitFor();
  const text = await figures(pg);
  const columns = await panel(pg)
    .locator("dl")
    .evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(" ").length);
  const fits = await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  check(
    "English, a narrow window: the figures in two columns, said in English, and the page fits",
    text.includes("Hours in Omnie 229.5 h 63.5 h in December") &&
      text.includes("16% used at rates") &&
      (await names(pg)).join("|") === "Mads Kjær|Sara Lind|Peter Holm" &&
      (await panel(pg).getByRole("button", { name: "Put on" }).count()) === 1 &&
      columns === 2 &&
      fits,
    `${text} | ${columns} ${fits}`,
  );
  await pg.close();
}

// ── axe-core's WCAG 2.2 A and AA rules, light and dark ───────────────────────────────────────────────────────────────
for (const theme of ["light", "dark"]) {
  const pg = await page();
  if (theme === "dark") await pg.getByRole("button", { name: "Mørk" }).click();
  await open(pg, "Strandvejen 12");
  await putOn(pg, "Jonas Friis");
  await settled(pg, "Jonas Friis er sat på");
  const found = await audit(pg);
  check(`axe, a project's page with Montører (${theme})`, found.length === 0, found.join(", "));
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failed} pass, ${failed} fail`);
process.exit(failed ? 1 : 0);
