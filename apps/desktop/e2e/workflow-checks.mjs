// Indstillinger › Arbejdsgang in the demo build (`vite --mode demo`): how the organization works (docs/plans/org-settings.md),
// kept in the demo's store with the portal's rules (lib/demo/records.ts). "Betalt": e-conomic's word first by default; the
// mark chosen in a press, said, taken back with Fortryd and with ⌘Z, and kept across places; English; and axe-core's WCAG
// 2.2 A and AA rules on the section, light and dark. Invented data only. Not part of run.mjs (the desktop's dev server has
// no records):
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/workflow-checks.mjs http://127.0.0.1:4797/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4797/";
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
const toPlace = (pg, name) => pg.getByRole("navigation").getByRole("button", { name }).first().click();
/** Indstillinger, at Arbejdsgang. */
async function toWorkflow(pg, settings = /^Indstillinger/, section = "Arbejdsgang") {
  await toPlace(pg, settings);
  await pg.locator(".workflow").waitFor({ timeout: 15_000 });
  await pg.locator("nav[aria-label]").last().getByRole("button", { name: section, exact: true }).click();
}
const pressed = (pg, group) =>
  pg
    .getByRole("group", { name: group })
    .locator("[aria-pressed=true]")
    .innerText()
    .then((s) => s.trim());
/** axe-core's WCAG 2.2 A and AA rules on the part of the page the selector names: what they find. */
const audit = async (pg, within) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async (selector) => {
    const r = await window.axe.run(document.querySelector(selector), {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return r.violations.map(
      (v) =>
        `${v.id}: ${v.nodes
          .map((n) => n.target.join(" "))
          .slice(0, 3)
          .join("; ")}`,
    );
  }, within);
};

// "Betalt": e-conomic first by default; the mark chosen in a press, said with Fortryd, which takes it back, as ⌘Z does.
{
  const pg = await page();
  await toWorkflow(pg);
  const section = pg.locator("#settings-workflow");
  check(
    "Arbejdsgang is a section of Indstillinger, with its own icon in the list of sections",
    (await section.getByRole("heading", { name: "Arbejdsgang", level: 2 }).count()) === 1 &&
      (await pg.locator("nav[aria-label=Afsnit]").getByRole("button", { name: "Arbejdsgang" }).locator("svg").count()) === 1,
  );
  check(
    "Betalt: e-conomic's word first, as the owner set the default",
    (await pressed(pg, "Betalt")) === "e-conomic",
    await pressed(pg, "Betalt"),
  );
  await pg.getByRole("group", { name: "Betalt" }).getByRole("button", { name: "Markeringen" }).click();
  const said = pg.locator(".workflow-said");
  await said.waitFor();
  check(
    "the mark chosen in a press: kept at once and said, with Fortryd",
    (await pressed(pg, "Betalt")) === "Markeringen" && flat(await said.innerText()) === "En markering i Omnie afgør Betalt. Fortryd",
    flat(await said.innerText()),
  );
  await said.getByRole("button", { name: "Fortryd" }).click();
  await pg.locator(".workflow-said", { hasText: "Fortrudt" }).waitFor({ timeout: 5000 });
  check("Fortryd takes it back to e-conomic", (await pressed(pg, "Betalt")) === "e-conomic");
  await pg.getByRole("group", { name: "Betalt" }).getByRole("button", { name: "Markeringen" }).click();
  await pg.locator(".workflow-said", { hasText: "En markering" }).waitFor();
  await pg.locator("body").click({ position: { x: 900, y: 860 } });
  // ⌘Z on every system: the page is told it is on a Mac (browser.mjs).
  await pg.keyboard.press("Meta+z");
  const back = await pg
    .locator(".workflow-said", { hasText: "Fortrudt" })
    .waitFor({ timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
  check("…and so does ⌘Z", back && (await pressed(pg, "Betalt")) === "e-conomic");
  // Kept: chosen again, it is the choice after another place.
  await pg.getByRole("group", { name: "Betalt" }).getByRole("button", { name: "Markeringen" }).click();
  await pg.locator(".workflow-said", { hasText: "En markering" }).waitFor();
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await toWorkflow(pg);
  await pg.getByRole("group", { name: "Betalt" }).locator("[aria-pressed=true]").waitFor();
  check("the choice is kept: still the mark after another place", (await pressed(pg, "Betalt")) === "Markeringen");
  for (const theme of ["light", "dark"]) {
    await pg.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await pg.waitForTimeout(200);
    const found = await audit(pg, "#settings-workflow");
    check(`axe, Arbejdsgang (${theme})`, found.length === 0, found.join(", "));
  }
  await pg.close();
}

// "Betalt" from both, on the demo's plan for 048 (whose first instalment e-conomic bills with 1061, not paid): marked in
// a press with today's date, said with Fortryd; the day changed; e-conomic's word first, so its "not paid" is said with
// the way to take the mark out; then the mark first (Arbejdsgang), so the instalment is paid by hand with e-conomic's
// word beside it, and the summary counts it paid.
const SOLD = "Lyngby Hovedgade 22, solgt";
const HEADING = "048 Lyngby Hovedgade 22: betalingsplan";
const message = (pg) =>
  pg
    .locator(".payment-plan-message")
    .innerText()
    .then(flat)
    .catch(() => "");
const flaws = (pg) => pg.locator("[data-flaw]").evaluateAll((els) => els.map((e) => e.getAttribute("data-flaw")));
/** A day as the page writes it in Danish: "15. december 2026". */
const longDa = (day) =>
  new Intl.DateTimeFormat("da-DK", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );
{
  const pg = await page();
  await toPlace(pg, /^Betalingsplaner/);
  await pg.getByRole("button", { name: `Lav betalingsplan: ${SOLD}` }).click();
  await pg.getByRole("heading", { name: HEADING, level: 1 }).waitFor();
  const mark = pg.getByRole("button", { name: "Marker Solgt betalt" });
  check("an instalment not paid offers its mark, not pressed", (await mark.getAttribute("aria-pressed")) === "false");
  await mark.click();
  const day = pg.getByLabel("Betalt den, Solgt", { exact: true });
  const line = pg.locator('[data-paid="hand"]');
  // The demo's own today, as the page has it: the day the mark is given.
  const today = await day.inputValue();
  check(
    "marked in a press: paid by hand today, said with Fortryd, and the payments counting it",
    (await mark.getAttribute("aria-pressed")) === "true" &&
      /^\d{4}-\d{2}-\d{2}$/.test(today) &&
      flat(await line.innerText()).startsWith("Markeret betalt") &&
      (await message(pg)) === `Solgt er markeret betalt ${longDa(today)}. Fortryd` &&
      flat(await pg.locator(".payment-plan-paid-summary").innerText()) === "1 markeret betalt i Omnie",
    `${await day.inputValue()} | ${await message(pg)}`,
  );
  await pg.locator(".payment-plan-message").getByRole("button", { name: "Fortryd" }).click();
  check("Fortryd takes the mark out", (await mark.getAttribute("aria-pressed")) === "false" && (await line.count()) === 0);
  await mark.click();
  await day.fill("2026-12-01");
  check("its day can be changed", (await day.inputValue()) === "2026-12-01");

  // e-conomic's word first (the default): 1061 isn't paid, so the mark is said to be in doubt, with the way out.
  await pg.getByLabel("Faktura, Solgt", { exact: true }).fill("1061");
  const payments = pg.locator(".payment-plan-payments");
  await payments.getByRole("button", { name: "Hent betalinger fra e-conomic" }).click();
  await payments.getByRole("button", { name: "Hent igen" }).waitFor();
  const disputed = pg.locator('[data-flaw="paid-disputed"]');
  check(
    "e-conomic's word first: its 'not paid' shown, the mark said to be in doubt with Fjern markeringen",
    (await flaws(pg)).includes("paid-disputed") &&
      flat(await disputed.innerText()).includes(`Solgt er markeret betalt ${longDa("2026-12-01")}, men e-conomic siger ikke betalt`) &&
      (await pg.locator('[data-paid="disputed"]').count()) === 1 &&
      (await pg.locator('[data-paid="overdue"], [data-paid="open"]').count()) === 1,
    `${(await flaws(pg)).join()} | ${flat(await disputed.innerText().catch(() => ""))}`,
  );
  await disputed.getByRole("button", { name: "Fjern markeringen" }).click();
  check(
    "Fjern markeringen takes it out, said with Fortryd",
    (await mark.getAttribute("aria-pressed")) === "false" &&
      !(await flaws(pg)).includes("paid-disputed") &&
      (await message(pg)).startsWith("Markeringen af Solgt er fjernet"),
    await message(pg),
  );
  await pg.locator(".payment-plan-message").getByRole("button", { name: "Fortryd" }).click();
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });

  // The mark first: chosen in Arbejdsgang, the instalment is paid by hand, e-conomic's word beside it.
  await toWorkflow(pg);
  await pg.getByRole("group", { name: "Betalt" }).getByRole("button", { name: "Markeringen" }).click();
  await pg.locator(".workflow-said").waitFor();
  // Opened from the project's page, by the plan's own record.
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.getByText("Lyngby Hovedgade 22").first().click();
  await pg.locator(".project-payment-plan").getByRole("button", { name: "Åbn betalingsplan" }).click();
  await pg.getByRole("heading", { name: HEADING, level: 1 }).waitFor();
  await pg.locator(".payment-plan-payments").getByRole("button", { name: "Hent betalinger fra e-conomic" }).click();
  await pg.locator(".payment-plan-payments").getByRole("button", { name: "Hent igen" }).waitFor();
  const hand = flat(await pg.locator('[data-paid="hand"]').innerText());
  const summary = flat(await pg.locator(".payment-plan-paid-summary").innerText());
  check(
    "the mark first: paid by hand, e-conomic's word beside it, nothing in doubt, and the payments counting it paid",
    hand.startsWith("Markeret betalt") &&
      /e-conomic: Forfalde[nr]/.test(hand) &&
      !(await flaws(pg)).some((f) => f === "paid-disputed" || f === "invoice-overdue") &&
      summary.startsWith("1 betalt"),
    `${hand} | ${summary} | ${(await flaws(pg)).join()}`,
  );
  for (const theme of ["light", "dark"]) {
    await pg.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await pg.waitForTimeout(200);
    const found = await audit(pg, ".payment-plan-editor");
    check(`axe, the plan with an instalment marked paid (${theme})`, found.length === 0, found.join(", "));
  }
  await pg.close();
}

// English, on a phone: every word whole, and the choice within the screen.
{
  const pg = await page(390);
  await pg.getByRole("button", { name: "Åbn menu" }).first().click();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await toWorkflow(pg, /^Settings/, "Workflow");
  const group = pg.getByRole("group", { name: "Paid" });
  const box = await group.boundingBox();
  check(
    "in English on a phone: Workflow › Paid, e-conomic first, the choice within the screen",
    (await pressed(pg, "Paid")) === "e-conomic" && box !== null && box.x >= 0 && box.x + box.width <= 390,
    JSON.stringify(box),
  );
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
