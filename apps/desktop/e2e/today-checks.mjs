// I dag in the demo build (`vite --mode demo`), on the fixed clock (Tuesday 15 December): what waits, said in a sentence;
// an instalment marked invoiced by its number alone, taken back, and kept in its plan; subcontractors' invoices approved in
// one press, a pile by the keyboard; what is written elsewhere, with the way there; nothing moving under the next press,
// on a phone too; English; the page with nothing to do; and axe-core's WCAG 2.2 A and AA rules, light and dark. Invented
// data only. Not part of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/today-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/\s+/g, " ").trim();

async function page(width = 1280) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(url);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor({ timeout: 30_000 });
  return pg;
}
const place = async (pg, name) => {
  const menu = pg.getByRole("button", { name: /^(Åbn menuen|Open menu)$/ }).first();
  if (await menu.isVisible()) await menu.click();
  await pg.locator(".places").getByRole("button", { name }).first().click();
};
const toToday = async (pg, name = "I dag") => {
  await place(pg, name);
  await pg.locator(".today-says").waitFor({ timeout: 15_000 });
};
const says = async (pg) => flat(await pg.locator(".today-says").innerText());
const task = (pg, text) => pg.locator(".today [data-task]").filter({ hasText: text });
const heard = async (pg) => flat(await pg.locator(".today-heard").innerText());
const focused = async (pg) => flat(await pg.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""));
const tops = (pg) => pg.locator(".today [data-task]").evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().top)));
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
const VALBY = "046 Valby Langgade 60";
const FOCUSED_NEXT = "Godkend 60.000 kr. af faktura KF-131 fra Fugemester Nord ApS";

// ── What waits, and an instalment invoiced ──
{
  const pg = await page();
  check("I dag is the first place in the menu", flat(await pg.locator(".places button").first().innerText()) === "I dag");
  await toToday(pg);
  check(
    "it leads with what it is worth to act, and what waits",
    (await says(pg)) === "592 t kr. kan faktureres, og 6 godkendelser venter på dig",
    await says(pg),
  );
  const due = flat(await task(pg, VALBY).first().innerText());
  check(
    "the instalment past its day says its project, name, how late and how much",
    due.includes("Betaling efter montage af altaner og døre") && due.includes("12 dage over 591.500") && due.includes("591.500"),
    due,
  );
  const number = pg.getByLabel(`Fakturanummer, Betaling efter montage af altaner og døre, ${VALBY}`, { exact: true });
  await pg.getByRole("button", { name: /^Markér som faktureret/ }).click();
  check(
    "without a number it asks for it, and the keyboard is in the field",
    (await pg.getByText("Skriv fakturaens nummer.").count()) === 1 && (await number.evaluate((e) => e === document.activeElement)),
  );
  await number.fill("2052");
  const were = await tops(pg);
  await number.press("Enter");
  await pg.getByText("Faktureret · 2052").waitFor();
  check(
    "the number and Enter mark it invoiced, with Fortryd; the sentence follows at once",
    (await says(pg)) === "6 godkendelser venter på dig" &&
      (await task(pg, VALBY)
        .first()
        .getByRole("button", { name: /^Fortryd/ })
        .count()) === 1,
    await says(pg),
  );
  // The review of 2026-12-22: the focus went on to "Godkend 60.000", so Enter twice after a number approved an invoice.
  await pg.keyboard.press("Enter");
  await pg.waitForTimeout(300);
  check(
    "Enter again approves nothing: the keyboard is on the heading after it, not on a Godkend",
    (await pg.locator(".today-decide [data-done]").count()) === 0 &&
      (await pg.evaluate(() => document.activeElement?.id)) === "today-decide",
    await pg.evaluate(() => document.activeElement?.id ?? ""),
  );
  check("…it is said to a screen reader", (await heard(pg)).endsWith("er faktureret med nummer 2052."), await heard(pg));
  await task(pg, VALBY)
    .first()
    .getByRole("button", { name: /^Fortryd/ })
    .click();
  await number.waitFor();
  check(
    "Fortryd: not invoiced, its number still in the field to correct",
    (await says(pg)).startsWith("592 t kr. kan faktureres") && (await number.inputValue()) === "2052",
    `${await says(pg)} | ${await number.inputValue()}`,
  );
  // Another project's plan has 1052 already.
  await number.fill("1052");
  await number.press("Enter");
  check(
    "a number another project's plan has is refused, with whose it is",
    (await pg.getByText(/^1052 står allerede på 0\d\d /).count()) === 1 && (await pg.locator(".today-invoice [data-done]").count()) === 0,
  );
  await number.fill("2053");
  await number.press("Enter");
  await pg.getByText("Faktureret · 2053").waitFor();
  check("no line has moved", JSON.stringify(await tops(pg)) === JSON.stringify(were), `${were} | ${await tops(pg)}`);
  await task(pg, VALBY)
    .first()
    .getByRole("button", { name: /^Fortryd/ })
    .waitFor({ state: "detached", timeout: 12_000 });
  check(
    "after its seconds it is kept for good, and stays in its place until the page is left",
    (await pg.getByText("Faktureret · 2053").count()) === 1 && JSON.stringify(await tops(pg)) === JSON.stringify(were),
  );
  await place(pg, /^Betalingsplaner/);
  await pg.locator(".payment-plan-records").waitFor();
  await pg.locator(".payment-plans-table").getByRole("button", { name: VALBY }).click();
  await pg.locator(".payment-plan-editor").waitFor();
  const kept = await pg.locator(".payment-plan-editor input").evaluateAll((all) => all.some((i) => i.value === "2053"));
  check("the plan has the invoice's number", kept);
  await pg.close();
}

// ── A pile approved by the keyboard ──
{
  const pg = await page();
  await toToday(pg);
  const were = await tops(pg);
  await pg.getByRole("button", { name: FOCUSED_NEXT, exact: true }).focus();
  await pg.keyboard.press("Enter");
  await pg.waitForFunction(() => document.activeElement?.getAttribute("aria-label")?.startsWith("Godkend 24.000"));
  await pg.keyboard.press("Enter");
  await pg.waitForFunction(() => document.activeElement?.getAttribute("aria-label")?.startsWith("Godkend 169.490"));
  check(
    "Enter, Enter: two approved, each with its Fortryd, the sentence counting down",
    (await pg.locator(".today-decide [data-done]").count()) === 2 && (await says(pg)).endsWith("4 godkendelser venter på dig"),
    await says(pg),
  );
  const now = await tops(pg);
  check("…and nothing has moved", JSON.stringify(now) === JSON.stringify(were), `${were} | ${now}`);
  const axeGoing = await audit(pg);
  check("axe, with things done and to be taken back", axeGoing.length === 0, axeGoing.join(", "));
  const partial = flat(await task(pg, "Nordlys Altanmontage").innerText());
  check(
    "one beyond the work says what can be approved of it, and why",
    partial.includes("169.490 af 195.000") && partial.includes("25.510 kr. over stade"),
    partial,
  );
  const unjudged = task(pg, "Glasværket Amager");
  check(
    "one nothing measures isn't approved blind: it has the way to look at it",
    (await unjudged.getByRole("button", { name: /^Godkend/ }).count()) === 0,
  );
  await task(pg, "Højt & Sikkert")
    .getByRole("button", { name: /^Fortryd/ })
    .click();
  await task(pg, "Fugemester Nord")
    .getByRole("button", { name: /^Fortryd/ })
    .waitFor({ state: "detached", timeout: 15_000 });
  // The review of 2026-12-22: the line went as it was frozen, the list closed up, and the press on its way approved
  // another firm's 169.490.
  check(
    "one frozen keeps its place, so the next press lands where it was aimed",
    flat(await task(pg, "Fugemester Nord").innerText()).includes("Godkendt 60.000") &&
      JSON.stringify(await tops(pg)) === JSON.stringify(were),
    `${were} | ${await tops(pg)} | ${flat(await task(pg, "Fugemester Nord").innerText()).slice(-60)}`,
  );
  await unjudged.getByRole("button", { name: /Underentreprenører$/ }).click();
  await pg.locator(".ue-decisions").waitFor();
  await pg.getByRole("combobox").first().waitFor();
  check("its way leads to Underentreprenører", (await pg.locator(".ue-decisions").innerText()).includes("Glasværket Amager"));
  await toToday(pg);
  check(
    "the one frozen is gone, the one taken back still waits",
    (await task(pg, "Fugemester Nord").count()) === 0 && (await task(pg, "Højt & Sikkert").count()) === 1,
  );
  // What is written elsewhere, with the way there.
  await task(pg, "1 timeseddel, november 2026").getByRole("button", { name: "Åbn Timer" }).click();
  await pg.getByRole("heading", { name: "Timer", level: 1 }).waitFor();
  await toToday(pg);
  await task(pg, "Uden betalingsplan").getByRole("button", { name: "Lav betalingsplan" }).click();
  await pg.locator(".payment-plan-editor").waitFor();
  check(
    "a job sold without a payment plan starts one",
    (await pg.getByRole("heading", { level: 1 }).innerText()).includes("048 Lyngby Hovedgade 22"),
  );
  await pg.close();
}

// ── The job handed on ──
// The walk through a job, 2026-12-28: a won quote waited for its approval, and management's I dag said all was decided.
{
  const pg = await page();
  await toToday(pg);
  const quote = task(pg, "Parkvej 60");
  check(
    "a won quote waits to be approved, with whose it is and what it is worth",
    flat(await quote.innerText()) === "Parkvej 60 Vundet tilbud · Andelsforeningen Parken 1.164.800 Se" &&
      (await quote.getByRole("button", { name: "Se og godkend: Vundet tilbud, Parkvej 60" }).count()) === 1,
    flat(await quote.innerText()),
  );
  check(
    "many jobs sold without a budget are one thing to do, not a list of them",
    (await task(pg, "6 job uden budget").count()) === 1 && (await task(pg, /Uden budget/).count()) === 0,
  );
  await task(pg, "6 job uden budget").getByRole("button", { name: "Åbn Budgetter" }).click();
  await pg.locator(".budgets-ready").waitFor();
  check("…and lead to Budgetter", (await pg.evaluate(() => location.hash)) === "#/budgetter");
  await toToday(pg);
  await quote.getByRole("button", { name: "Se og godkend: Vundet tilbud, Parkvej 60" }).click();
  await pg.locator(".calculation-editor").waitFor();
  await pg
    .getByRole("button", { name: /^Godkend/ })
    .first()
    .click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.getByRole("textbox", { name: "Hvorfor den godkendes" }).fill("Kunden har sagt ja");
  await dialog.getByRole("button", { name: /^Godkend/ }).click();
  await dialog.waitFor({ state: "detached" });
  await toToday(pg);
  check(
    "approved, it no longer waits, and is a job to budget",
    (await task(pg, "Parkvej 60").count()) === 0 && (await task(pg, "7 job uden budget").count()) === 1,
    await says(pg),
  );
  await pg.close();
}

// ── A key held down ──
// The review of 2026-12-22: holding Enter for a second approved four invoices, 278.490 kr.
{
  const pg = await page();
  await toToday(pg);
  await pg
    .locator(".today-decide")
    .getByRole("button", { name: /^Godkend 60\.000/ })
    .focus();
  for (let i = 0; i < 25; i++) {
    await pg.keyboard.down("Enter");
    await pg.waitForTimeout(35);
  }
  await pg.keyboard.up("Enter");
  await pg.waitForTimeout(300);
  const made = await pg.locator(".today-decide [data-done]").count();
  check("Enter held down approves one, not one after another", made === 1, String(made));
  await pg.close();
}

// ── On a phone, in the dark, and in English ──
{
  const pg = await page(390);
  await toToday(pg);
  // One list at a time, under the tile that is pressed: nothing is said twice.
  const tile = (name) => pg.locator(".today-tile").filter({ hasText: name });
  const lists = () => pg.locator(".today-lists h2").evaluateAll((all) => all.map((h) => h.id).join());
  check(
    "a phone shows the first list alone, its tile pressed",
    (await lists()) === "today-invoice" && (await tile("Fakturér").getAttribute("aria-pressed")) === "true",
    await lists(),
  );
  await tile("Godkend").click();
  check(
    "another tile shows its list in the same place, and the page stays where it was",
    (await lists()) === "today-decide" &&
      (await tile("Godkend").getAttribute("aria-pressed")) === "true" &&
      (await tile("Fakturér").getAttribute("aria-pressed")) === "false" &&
      (await pg.evaluate(() => scrollY)) === 0,
    await lists(),
  );
  // The invoices, below the quote that waits.
  const five = pg.locator(".today-decide [data-task]").filter({ hasNot: pg.getByRole("button", { name: /^Se og godkend/ }) });
  await five
    .first()
    .getByRole("button", { name: /^Godkend/ })
    .click();
  await five
    .first()
    .getByRole("button", { name: /^Fortryd/ })
    .click();
  check(
    "…where one is approved and taken back",
    (await five.count()) === 5 && (await pg.locator(".today-decide [data-done]").count()) === 0,
  );
  await tile("Følg op").click();
  check("…and what to follow up", (await lists()) === "today-follow" && (await pg.locator(".today-follow [data-task]").count()) === 6);
  await tile("Fakturér").click();
  const number = pg.locator(".today-invoice input").first();
  await number.fill("2052");
  const were = await tops(pg);
  await pg.getByRole("button", { name: /^Markér som faktureret/ }).click();
  await pg.getByText("Faktureret · 2052").waitFor();
  check(
    "on a phone nothing moves under the thumb either",
    JSON.stringify(await tops(pg)) === JSON.stringify(were),
    `${were} | ${await tops(pg)}`,
  );
  check("…and nothing runs off the side", (await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0);
  const menu = pg.getByRole("button", { name: "Åbn menuen" }).first();
  await menu.click();
  await pg.getByRole("button", { name: "Mørk" }).first().click();
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(500);
  const dark = await audit(pg);
  check("axe, on a phone in the dark", dark.length === 0, dark.join(", "));
  await menu.click();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await toToday(pg, "Today");
  await tile("Approve").click();
  check(
    "in English",
    / wait for you$/.test(await says(pg)) && !/[æøå]/i.test(await pg.locator("#today-decide").innerText({ timeout: 5_000 })),
    await says(pg),
  );
  await pg.close();
}

// ── An order whose invoice should be booked by now ──
{
  const pg = await page();
  await toToday(pg);
  const order = task(pg, "Stillads, 5 uger");
  const says = flat(await order.innerText());
  check(
    "an order expected last month is asked about, with its project and amount",
    says.includes("038 Østerbrogade 88") && says.includes("Ventet i november 2026") && says.includes("22.000"),
    says,
  );
  // In sight before it is pressed, so what is measured is the page and not the check scrolling down to it.
  await order.getByRole("button", { name: /^Fakturaen er bogført/ }).scrollIntoViewIfNeeded();
  const were = await tops(pg);
  await order.getByRole("button", { name: /^Fakturaen er bogført/ }).click();
  await order.getByText("Fjernet").waitFor();
  check(
    "booked, it is taken out in its place, and nothing moves",
    JSON.stringify(await tops(pg)) === JSON.stringify(were),
    `${were} | ${await tops(pg)}`,
  );
  check("and that is heard", (await heard(pg)).includes("er fjernet fra det disponerede"), await heard(pg));
  await order.getByRole("button", { name: /^Fortryd/ }).click();
  await order.getByRole("button", { name: /^Fakturaen er bogført/ }).waitFor();
  await pg.waitForTimeout(300);
  await order.getByRole("link").click();
  await pg.locator(".commitment-row").first().waitFor();
  const rows = (await pg.locator(".commitment-row .commitment-description").allInnerTexts()).map(flat);
  check(
    "Fortryd puts it back where it was, and its name leads to the project's orders",
    rows.length === 2 && rows[0].startsWith("Stillads, 5 uger"),
    rows.join(" | "),
  );
  await pg.goBack();
  await order.waitFor();
  check("Back comes to I dag again", (await pg.evaluate(() => location.hash)) === "#/i-dag");
  await order.getByRole("button", { name: /^Fakturaen er bogført/ }).click();
  await order.getByText("Fjernet").waitFor();
  await order.getByRole("link").click();
  await pg.locator(".commitment-row").first().waitFor();
  check("taken out, it is no longer among them", (await pg.locator(".commitment-row").count()) === 1);
  await pg.close();
}

// ── Gå til finds it by what it is for ──
{
  const pg = await page();
  await pg.keyboard.press("ControlOrMeta+k");
  await pg.locator("dialog.palette input").fill("opgaver");
  await pg.keyboard.press("Enter");
  await pg.locator(".today-says").waitFor();
  check("Gå til finds it by a word for it", true);
  const light = await audit(pg);
  check("axe, as it opens", light.length === 0, light.join(", "));
  await pg.close();
}

// ── The first thing in the morning, and where it was left later the same day ──
// The owner, 2026-12-21: the office opens on I dag.
{
  const early = await launch({ morning: true });
  const context = await early.newContext();
  const open = async () => {
    const pg = await context.newPage();
    pg.on("pageerror", (e) => errors.push(String(e)));
    await pg.goto(url);
    await pg.locator("main h1").waitFor({ timeout: 30_000 });
    return pg;
  };
  const heading = async (pg) => flat(await pg.locator("main h1").innerText());
  const first = await open();
  check("the first time it is opened that day, it opens on I dag", (await heading(first)) === "I dag", await heading(first));
  await place(first, /^Stade/);
  await first.getByRole("heading", { name: "Stade", level: 1 }).waitFor();
  const later = await open();
  check("later the same day it opens where it was left", (await heading(later)) === "Stade", await heading(later));
  await later.evaluate(() => localStorage.setItem("omnie.day", "2026-12-14"));
  const next = await open();
  check("the next day, on I dag again", (await heading(next)) === "I dag", await heading(next));
  await early.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
