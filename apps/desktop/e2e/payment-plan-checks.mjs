// Betalingsplaner (module 5) in the demo build (`vite --mode demo`): the demo's invented records, kept in the page's memory
// with the portal's rules (lib/demo/records.ts). The demo's sold calculation waiting for a plan, made into one in a press
// (a share at each phase, adding up to its price), saved with ⌘S; a share changed so the instalments are over the
// contract, said, and put right in a press, then taken back with Undo and put right again; an invoice number written,
// the list's figures and next instalment; Rater, each plan's instalments over the months, against its table; a signed
// change order taken in as an instalment of its own; unsaved changes kept across places; the project's page and its way to the plan; e-conomic's invoicing set beside the plan (module 5c),
// with the way to the invoice, the list's mark and the project's page agreeing; the plan exported as CSV; the invoices
// read one by one (module 5d): a number e-conomic doesn't have and an invoice no instalment names, each said with its
// fix, the instalment then overdue, and the project's page saying so; a second plan for the project said, with the way to the
// first; English in a narrow window; and axe-core's WCAG 2.2 A and AA rules on the project's page, and on the list and the
// editor, light and dark. Invented data only. Not part of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/payment-plan-checks.mjs http://127.0.0.1:4797/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { ENGINE, launch } from "./browser.mjs";
import { fromMenu } from "./menu.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const browser = await launch();

/** The words split across two lines in the cells `selector` finds: none where every column is wide enough for its
 * longest word. Words a screen reader alone hears (sr-only, 1px wide) aren't on the screen and aren't counted. */
async function brokenWords(pg, selector) {
  return pg.locator(selector).evaluateAll((cells) =>
    cells.flatMap((cell) => {
      const out = [];
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.parentElement?.closest(".sr-only")) continue;
        for (const m of n.data.matchAll(/\S+/g)) {
          const r = document.createRange();
          r.setStart(n, m.index);
          r.setEnd(n, m.index + m[0].length);
          if (new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1) out.push(m[0]);
        }
      }
      return out;
    }),
  );
}

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
/** A check of the browser's own date field typed into key by key: Chrome's. Typing 15122026 into a bare page's date
 * field, with no Omnie code, Playwright's WebKit keeps no date and its Firefox 2026-12-12, so there it is said skipped. */
const dateFieldCheck = (name, ok, detail = "") =>
  ENGINE === "chromium"
    ? check(name, ok, detail)
    : results.push(`SKIP  ${name}  (${ENGINE}'s date field keeps other values for the same keys, on a bare page too)`);
const errors = [];
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const SOLD = "Lyngby Hovedgade 22, solgt";
const HEADING = "048 Lyngby Hovedgade 22: betalingsplan";

async function page(width = 1280, { plans = false } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  // From no payment plan, as a firm starts (the demo otherwise has one per project under way).
  if (!plans) await pg.addInitScript(() => localStorage.setItem("omnie.demo.plans", "none"));
  pg.on("pageerror", (e) => errors.push(String(e)));
  pg.on("dialog", (d) => void d.accept());
  await pg.goto(url);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor({ timeout: 30_000 });
  return pg;
}
const toPlace = async (pg, name) => {
  await pg.getByRole("navigation").getByRole("button", { name }).click();
};
const toPlans = async (pg) => {
  await toPlace(pg, /^Betalingsplaner/);
  await pg.locator(".payment-plan-records, .payment-plan-editor").first().waitFor({ timeout: 15_000 });
};
const kpis = (pg) =>
  pg
    .locator("dl.kpis")
    .first()
    .innerText()
    .then((s) => s.replace(/\s+/g, " "));
const message = (pg) =>
  pg
    .locator(".payment-plan-message")
    .innerText()
    .catch(() => "");
const flaws = (pg) => pg.locator("[data-flaw]").evaluateAll((els) => els.map((e) => e.getAttribute("data-flaw")));
const toList = async (pg) => {
  await pg.getByRole("button", { name: "Alle betalingsplaner" }).click();
  await pg.locator(".payment-plan-records").waitFor();
};
/** Text with its runs of white space (and the page's non-breaking ones) as single spaces. */
const flat = (text) => text.replace(/\s+/g, " ").trim();
/** A number as the page writes it in Danish ("1.234.567,5") read back. */
const kroner = (text) =>
  Number(
    text
      .replace(/[^\d,−-]/g, "")
      .replace(",", ".")
      .replace("−", "-"),
  );
const kpi = async (pg, label) => {
  const all = await kpis(pg);
  const m = new RegExp(`${label} ([−\\d.,]+)`).exec(all);
  return m ? kroner(m[1]) : Number.NaN;
};
/** axe-core's WCAG 2.2 A and AA rules on the page, or the part of it the selector names: what they find. */
const audit = async (pg, within = null) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async (selector) => {
    const r = await window.axe.run(selector ? document.querySelector(selector) : document, {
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
/** The demo's sold calculation made into its project's plan, as it starts. */
async function makePlan(pg) {
  await toPlans(pg);
  await pg.getByRole("button", { name: `Lav betalingsplan: ${SOLD}` }).click();
  await pg.getByRole("heading", { name: HEADING, level: 1 }).waitFor();
}
/** A change order for 048, written and signed on Tillæg. */
async function signedChangeOrder(pg) {
  await toPlace(pg, /^Tillæg/);
  await pg.getByRole("button", { name: "Ny aftaleseddel" }).click();
  await pg.getByLabel("Projekt", { exact: true }).selectOption({ label: "048 Lyngby Hovedgade 22" });
  await pg.getByRole("textbox", { name: "Pris for kunden" }).fill("12000");
  await pg.getByLabel("Nr.", { exact: true }).fill("1");
  await pg.getByLabel("Budgetlinje", { exact: true }).fill("Montage");
  await pg.getByRole("button", { name: "Tilføj budgetlinje" }).click();
  await pg.getByLabel("Omkostning, 1", { exact: true }).fill("8000");
  await pg.getByLabel("Status", { exact: true }).selectOption({ label: "Sendt til kunden" });
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });
  await pg.getByRole("button", { name: "Marker som underskrevet" }).click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.getByRole("textbox", { name: "Hvordan kunden har skrevet under" }).fill("Underskrevet på mail");
  await dialog.getByRole("button", { name: "Marker som underskrevet" }).click();
  await pg.locator(".change-order-signed").waitFor();
}

{
  const pg = await page();
  await toPlans(pg);
  const empty = await pg.locator(".payment-plan-records").innerText();
  const waiting = await pg.locator(".payment-plans-waiting").innerText();
  check(
    "none yet: the page says so, and the demo's sold calculation waits for a plan with its price",
    empty.includes("Ingen betalingsplaner endnu") &&
      waiting.startsWith("Uden betalingsplan") &&
      waiting.includes("048 Lyngby Hovedgade 22") &&
      /Solgt for [\d.]+/.test(waiting),
    waiting.slice(0, 200),
  );

  // Made in a press: a share at each phase, adding up to the price; nothing to look at.
  await pg.getByRole("button", { name: `Lav betalingsplan: ${SOLD}` }).click();
  await pg.getByRole("heading", { name: HEADING, level: 1 }).waitFor();
  const rows = await pg.locator("table.payment-plan-rows tbody tr[data-row]").count();
  const phases = await pg.locator("table.payment-plan-rows tbody tr[data-row] select").evaluateAll((els) => els.map((e) => e.value));
  const shares = await Promise.all(
    ["Solgt", "Opstart", "Udførelse", "Aflevering"].map((n) =>
      pg.getByLabel(`Andel af kontraktsummen, ${n}`, { exact: true }).inputValue(),
    ),
  );
  const contract = await kpi(pg, "Kontraktsum");
  const planned = await kpi(pg, "Planlagt");
  check(
    "made from the sale: four instalments at the phases, 20/30/40/10 %, adding up to the contract sum",
    rows === 4 &&
      phases.join() === "solgt,opstart,udfoerelse,aflevering" &&
      shares.join() === "20,30,40,10" &&
      contract > 0 &&
      planned === contract &&
      (await message(pg)).includes("Planen begynder med en andel ved hver fase"),
    `${rows} ${phases.join()} ${shares.join()} ${contract} ${planned}`,
  );
  check(
    "made from the sale: VAT and days net from the offer",
    (await pg.getByRole("textbox", { name: "Moms (%)" }).inputValue()) === "25" &&
      (await pg.getByRole("textbox", { name: "Dage netto" }).inputValue()) === "8",
  );
  // The demo's e-conomic has invoiced the project already (module 5c): said, with the way to the invoice it is likely
  // to be; nothing else to look at.
  const economicText = await pg.locator('[data-flaw="economic-invoiced"]').innerText();
  const economic = kroner(/faktureret ([\d.,]+) ekskl/.exec(economicText)?.[1] ?? "");
  check(
    "made from the sale: only e-conomic's invoicing to look at, with the way to the first instalment's invoice",
    (await flaws(pg)).join() === "economic-invoiced" && economic > 0 && economicText.includes("Skriv fakturaen på Solgt"),
    economicText,
  );
  await pg.locator('[data-flaw="economic-invoiced"]').getByRole("button").click();
  check(
    "its fix: the first instalment's invoice has the focus",
    (await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"))) === "Faktura, Solgt",
  );

  // Exported as the page shows it, as CSV and as an Excel workbook, saved with the browser's save dialog, which is stood
  // in for (a test can't click a system dialog); it keeps what is written.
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
  for (const as of [/^CSV/, /^Eksportér til Excel/]) {
    await fromMenu(pg, as);
    await pg.waitForFunction((n) => window.__saved.length === n, as.source.includes("CSV") ? 1 : 2, { timeout: 15_000 });
  }
  const saved = await pg.evaluate(() => window.__saved);
  const exported = new TextDecoder().decode(new Uint8Array(saved[0]?.bytes ?? []));
  check(
    "exported: the plan's instalments with VAT as invoiced and the totals, as CSV and as a workbook",
    /"Rate";"Fase";"Dato";"Andel";"Beløb ekskl\. moms";"Moms";"Beløb inkl\. moms"/.test(exported) &&
      exported.includes('"Solgt";"Solgt";;"20,00') &&
      exported.includes('"I alt"') &&
      /^betalingsplan.*048.*\.csv$/.test(saved[0]?.name ?? "") &&
      saved[1]?.bytes.slice(0, 4).join(",") === "80,75,3,4" &&
      /\.xlsx$/.test(saved[1]?.name ?? ""),
    saved.map((x) => `${x.name} ${x.bytes.length} bytes`).join(", "),
  );

  // Saved with ⌘S.
  await pg.keyboard.press(`${MOD}+s`);
  await pg.locator(".save-bar").waitFor({ state: "detached" });
  check("saved with ⌘S: version 1", (await message(pg)).includes("version 1"), await message(pg));

  // A share changed: over the contract, said; the fix puts the difference on the last one not invoiced.
  await pg.getByLabel("Andel af kontraktsummen, Solgt", { exact: true }).fill("25");
  await pg.getByLabel("Andel af kontraktsummen, Solgt", { exact: true }).blur();
  const over = await flaws(pg);
  const overText = await pg.locator('[data-flaw="off-contract"]').innerText();
  check(
    "a share changed: the instalments are over the contract, said by how much",
    over.join() === "off-contract,economic-invoiced" &&
      overText.includes("mere end kontraktsummen") &&
      overText.includes("Læg det på Aflevering"),
    overText,
  );
  // The audit of 2026-12-21 (money 5, 14 and 16): the Planlagt card says it too, excl. VAT first as the other cards do;
  // "Ikke gemt" is said once, in the save bar, and the bar takes the person to what there is to look at under the rows.
  const overBy = /giver ([\d.,]+) mere/.exec(overText)?.[1] ?? "?";
  const card = flat(await pg.locator("dl.kpis .kpi").filter({ hasText: "Planlagt" }).innerText());
  check(
    "the Planlagt card: excl. VAT with the total incl., and how far over the contract, with the icon",
    /^Planlagt [\d.,]+ kr\. [\d.,]+ inkl\. moms /.test(card) &&
      card.endsWith(`${overBy} over kontrakten`) &&
      (await pg.locator(".payment-plan-off svg").count()) === 1,
    card,
  );
  const unsavedSaid = await pg.locator(".payment-plan-editor").getByText("Ikke gemt", { exact: true }).count();
  check(
    '…"Ikke gemt" is said once, in the save bar',
    unsavedSaid === 1 && (await pg.locator(".save-bar").getByText("Ikke gemt", { exact: true }).count()) === 1,
    `${unsavedSaid} times`,
  );
  const lookCount = pg.locator(".save-bar .payment-plan-look-count");
  const counted = flat(await lookCount.innerText().catch(() => ""));
  if ((await lookCount.count()) === 1) await lookCount.click();
  const landed = await pg.evaluate(() => {
    const at = document.activeElement;
    const bar = document.querySelector(".save-bar")?.getBoundingClientRect();
    const r = at?.getBoundingClientRect();
    return {
      text: at?.textContent ?? "",
      inLook: at?.closest(".payment-plan-look") !== null,
      seen: Boolean(r && bar && r.top >= 0 && r.bottom <= bar.top),
    };
  });
  check(
    "the save bar says what there is to look at, and takes the person to its first fix, in sight above the bar",
    counted === "2 at se på" && landed.inLook && landed.text === "Læg det på Aflevering" && landed.seen,
    `${counted} | ${JSON.stringify(landed)}`,
  );
  await pg.locator('[data-flaw="off-contract"]').getByRole("button").click();
  const fixed = await flaws(pg);
  const afterFix = await pg.getByLabel("Andel af kontraktsummen, Aflevering", { exact: true }).inputValue();
  check(
    "the fix: the difference on Aflevering, nothing else to look at",
    fixed.join() === "economic-invoiced" && afterFix === "5" && (await message(pg)).includes("er lagt på Aflevering"),
    `${fixed.join()} ${afterFix} ${await message(pg)}`,
  );
  await pg.locator(".payment-plan-message").getByRole("button", { name: "Fortryd" }).click();
  check("Undo takes the fix back", (await flaws(pg)).join() === "off-contract,economic-invoiced");
  await pg.locator('[data-flaw="off-contract"]').getByRole("button").click();

  // An invoice number on the first: invoiced, and the next instalment is the second.
  await pg.getByLabel("Faktura, Solgt", { exact: true }).fill("1042");
  const invoiced = await kpi(pg, "Faktureret");
  check(
    "an invoice number: what it bills is invoiced",
    invoiced > 0 && invoiced === Math.round(contract * 0.25 * 100) / 100,
    `${invoiced}`,
  );
  // The first instalment's amount as e-conomic invoiced it: they agree, and the rest goes on the last.
  await pg.getByLabel("Beløb, Solgt", { exact: true }).fill(String(economic).replace(".", ","));
  await pg.getByLabel("Beløb, Solgt", { exact: true }).blur();
  const agreeing = await flaws(pg);
  await pg.locator('[data-flaw="off-contract"]').getByRole("button").click();
  check(
    "the instalment as e-conomic invoiced it: they agree, and the contract is put right in a press",
    agreeing.join() === "off-contract" && (await flaws(pg)).length === 0 && (await kpi(pg, "Planlagt")) === contract,
    agreeing.join(),
  );
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });
  await toList(pg);
  const row = await pg.locator("table.payment-plans-table tbody tr").first().innerText();
  // What waits now is only the projects on their Budgetark alone, each said to be: no calculation sold waits for its plan.
  const waits = (await pg.locator(".payment-plans-waiting li").allInnerTexts()).map((x) => x.replace(/\s+/g, " "));
  check(
    "the list: the plan with its contract, what is left and the next instalment; no calculation sold waits",
    (await pg.locator("table.payment-plans-table tbody tr").count()) === 1 &&
      row.includes("048") &&
      row.includes("Opstart") &&
      waits.length > 0 &&
      waits.every((x) => x.includes("Budgetark ·") && !x.includes("048")) &&
      / ikke faktureret$/.test(flat(await pg.locator(".plans-say").innerText())),
    `${row.replace(/\s+/g, " ")} | ${waits.join(" | ")} | ${await pg.locator(".plans-say").innerText()}`,
  );

  // A signed change order: said in the plan, taken in as an instalment of its own in a press.
  await signedChangeOrder(pg);
  await toPlans(pg);
  await pg.getByRole("button", { name: "048 Lyngby Hovedgade 22" }).click();
  await pg.getByRole("heading", { name: HEADING, level: 1 }).waitFor();
  const waitingFlaw = await pg.locator('[data-flaw="change-orders-waiting"]').innerText();
  check(
    "a signed change order not invoiced: said, with the way to take it in",
    waitingFlaw.includes("1") && waitingFlaw.includes("Tag den med"),
    waitingFlaw,
  );
  await pg.locator('[data-flaw="change-orders-waiting"]').getByRole("button").click();
  const taken = await pg.locator("table.payment-plan-rows tbody tr[data-row]").last().innerText();
  const takenAmount = await pg
    .locator("table.payment-plan-rows tbody tr[data-row]")
    .last()
    .getByRole("textbox", { name: /^Beløb/ })
    .inputValue();
  check(
    "taken in: an instalment of its own for what it brings in, nothing more to look at",
    (await flaws(pg)).length === 0 &&
      taken.includes("Aftaleseddel 1") &&
      takenAmount === "12.000" &&
      (await message(pg)).includes("Aftalesedler taget med: 1"),
    `${taken.replace(/\s+/g, " ")} ${takenAmount}`,
  );

  // Unsaved changes are kept across places: left for Projekter (shown, so the editor is gone), and back.
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await toPlans(pg);
  const kept = await message(pg);
  const keptRows = await pg.locator("table.payment-plan-rows tbody tr[data-row]").count();
  check("unsaved changes are kept across places", kept.includes("ikke er gemt, er her stadig") && keptRows === 5, `${kept} | ${keptRows}`);
  await pg.keyboard.press(`${MOD}+s`);
  await pg.locator(".save-bar").waitFor({ state: "detached" });

  // The project's page: the plan's figures and the way to it.
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.getByText("Lyngby Hovedgade 22").first().click();
  await pg.locator(".project-payment-plan").getByRole("button", { name: "Åbn betalingsplan" }).waitFor({ timeout: 15_000 });
  const panel = await pg.locator(".project-payment-plan").innerText();
  check(
    "the project's page: the plan's figures, next instalment, and that it agrees with e-conomic",
    panel.includes("Betalingsplan i Omnie") && panel.includes("Næste: Opstart") && panel.includes("Stemmer med e-conomic"),
    panel.replace(/\s+/g, " ").slice(0, 300),
  );
  const ids = await pg.evaluate(() => [...document.querySelectorAll("main h2[id]")].map((h) => h.id));
  check(
    "with a plan in Omnie, the two are read together: the workbook's straight after Omnie's",
    ids.indexOf("project-payment-plan") >= 0 && ids.indexOf("payments-title") === ids.indexOf("project-payment-plan") + 1,
    ids.join(" "),
  );
  const projectAxe = await audit(pg, ".project-payment-plan");
  check("axe, the project's payment plan", projectAxe.length === 0, projectAxe.join(", "));
  await pg.locator(".project-payment-plan").getByRole("button", { name: "Åbn betalingsplan" }).click();
  await pg.getByRole("heading", { name: HEADING, level: 1 }).waitFor();
  check("its button opens the plan", true);

  // The invoices read one by one (module 5d). The demo's e-conomic has one on the project, 1061, for what the first
  // instalment bills, and not paid; the first instalment says 1042, which e-conomic doesn't have.
  const payments = pg.locator(".payment-plan-payments");
  await payments.getByRole("button", { name: "Hent betalinger fra e-conomic" }).click();
  await payments.getByRole("button", { name: "Hent igen" }).waitFor();
  const read = await flaws(pg);
  const unplannedText = await pg.locator('[data-flaw="invoice-unplanned"]').innerText();
  check(
    "the invoices read: a number e-conomic doesn't have, and its invoice no instalment names, each said with its fix",
    read.join() === "invoice-not-found,invoice-unplanned" &&
      (await pg.locator('[data-flaw="invoice-not-found"]').innerText()).includes("Faktura 1042 på Solgt findes ikke") &&
      unplannedText.includes("Faktura 1061") &&
      unplannedText.includes("Skriv den på Opstart") &&
      (await pg.locator('[data-paid="not-found"]').count()) === 1,
    `${read.join()} | ${unplannedText.replace(/\s+/g, " ")}`,
  );
  // Its fix writes the number on the next instalment; Undo takes it back.
  await pg.locator('[data-flaw="invoice-unplanned"]').getByRole("button").click();
  const written = await pg.getByLabel("Faktura, Opstart", { exact: true }).inputValue();
  check(
    "the fix writes it on the next instalment, said with Undo",
    written === "1061" && (await message(pg)).includes("Faktura 1061 er skrevet på Opstart"),
    `${written} ${await message(pg)}`,
  );
  await pg.locator(".payment-plan-message").getByRole("button", { name: "Fortryd" }).click();
  check("Undo takes it back", (await pg.getByLabel("Faktura, Opstart", { exact: true }).inputValue()) === "");
  // The number put right where it was wrong: the first instalment's invoice, overdue, with what is still to be paid.
  await pg.locator('[data-flaw="invoice-not-found"]').getByRole("button", { name: "Ret nummeret" }).click();
  const focused = await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  await pg.keyboard.press(`${MOD}+a`);
  await pg.keyboard.type("1061");
  const after = await flaws(pg);
  const line = await pg.locator("[data-paid]").first().innerText();
  const summary = await payments.locator(".payment-plan-paid-summary").innerText();
  const late = after.join() === "invoice-overdue";
  check(
    "put right: the instalment's invoice found, overdue (or not due yet), with what is outstanding incl. VAT",
    focused === "Faktura, Solgt" &&
      (late
        ? line.startsWith("Forfalden") &&
          summary.includes("1 forfalden") &&
          (await pg.locator('[data-flaw="invoice-overdue"]').innerText()).includes("793.750")
        : after.length === 0 && line.startsWith("Forfalder") && summary.includes("1 ikke forfalden endnu")) &&
      summary.includes("793.750"),
    `${focused} | ${after.join()} | ${line} | ${summary.replace(/\s+/g, " ")}`,
  );
  // The audit of 2026-12-21 (sales 8): the strip of figures was named "Rater", as the list under it.
  check(
    "the editor's figures are named for what they are",
    (await pg.locator('.payment-plan-editor dl.kpis[aria-label="Planens tal"]').count()) === 1,
  );
  const paymentsAxe = await audit(pg, ".payment-plan-editor");
  check("axe, the editor with its payments read", paymentsAxe.length === 0, paymentsAxe.join(", "));
  await pg.keyboard.press(`${MOD}+s`);
  await pg.locator(".save-bar").waitFor({ state: "detached" });
  // The project's page, read from e-conomic there: the plan's payments said too.
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.getByText("Lyngby Hovedgade 22").first().click();
  await pg.locator(".economic-costs").getByRole("button", { name: "Hent fra e-conomic" }).click();
  await pg.locator(".project-payment-plan-paid").waitFor({ timeout: 15_000 });
  const projectPaid = await pg.locator(".project-payment-plan-paid").innerText();
  check(
    "the project's page, read from e-conomic: the plan's payments said",
    projectPaid.startsWith("Betalinger hentet") && projectPaid.includes(late ? "1 forfalden" : "1 ikke forfalden endnu"),
    projectPaid,
  );
  await pg.locator(".project-payment-plan").getByRole("button", { name: "Åbn betalingsplan" }).click();
  await pg.getByRole("heading", { name: HEADING, level: 1 }).waitFor();

  // A second plan for the project: said, with the way to the first.
  await toList(pg);
  await pg.getByRole("button", { name: "Ny betalingsplan" }).click();
  await pg.getByRole("heading", { name: "Ny betalingsplan", level: 1 }).waitFor();
  await pg.locator('select[data-fix="project"]').selectOption("048");
  const second = await flaws(pg);
  check("a second plan for the project: said", second.includes("plan-exists"), second.join());
  await pg.locator('[data-flaw="plan-exists"]').getByRole("button", { name: "Åbn den" }).click();
  await pg.getByRole("heading", { name: HEADING, level: 1 }).waitFor();
  check("its fix opens the project's plan", (await pg.locator("table.payment-plan-rows tbody tr[data-row]").count()) === 5);
  await pg.close();
}

// English, a narrow window: the list and the editor don't run off, the instalments' table scrolling within its panel.
{
  const pg = await page(700);
  await pg
    .getByRole("button", { name: "Open menu" })
    .or(pg.getByRole("button", { name: "Åbn menu" }))
    .first()
    .click();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await toPlace(pg, /^Payment plans/);
  await pg.getByRole("heading", { name: "Payment plans", level: 1 }).waitFor();
  const list = await pg.locator(".payment-plan-records").innerText();
  const listFits = await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  await pg.getByRole("button", { name: `Make payment plan: ${SOLD}` }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: payment plan", level: 1 }).waitFor();
  const editorFits = await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  const rows = await pg.locator("table.payment-plan-rows tbody tr[data-row] select").first().locator("option:checked").innerText();
  check(
    "English, a narrow window: the list and the editor fit, the phases named in English",
    list.includes("Without a payment plan") && listFits && editorFits && rows === "Sold",
    `${listFits} ${editorFits} ${rows}`,
  );
  await pg.close();
}

// axe-core's WCAG 2.2 A and AA rules on the list and the editor, light and dark.
for (const theme of ["light", "dark"]) {
  const pg = await page();
  if (theme === "dark") await pg.getByRole("button", { name: "Mørk" }).click();
  await toPlans(pg);
  const waitingList = await audit(pg);
  check(`axe, the list with a sale waiting (${theme})`, waitingList.length === 0, waitingList.join(", "));
  await makePlan(pg);
  await pg.getByLabel("Andel af kontraktsummen, Solgt", { exact: true }).fill("25");
  await pg.getByLabel("Andel af kontraktsummen, Solgt", { exact: true }).blur();
  const editor = await audit(pg);
  check(`axe, the editor with something to look at (${theme})`, editor.length === 0, editor.join(", "));
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });
  await toList(pg);
  const say = flat(await pg.locator(".plans-say").innerText());
  check("the list's one sentence: what is left to invoice", /^[\d,<]+ (mio\. kr\.|t kr\.) ikke faktureret$/.test(say), say);
  // Saved without an invoice while e-conomic has invoiced: the list says so, by the plan.
  const marked = await pg
    .locator(".payment-plan-economic")
    .innerText()
    .catch(() => "");
  // Marked by its icon too, not by its amber alone (the audit of 2026-12-21).
  const icon = await pg.locator(".payment-plan-economic svg").count();
  check(
    `the list: e-conomic's invoicing marked where the plan differs, with the icon (${theme})`,
    /^e-conomic: [\d.,]+$/.test(marked) && (await pg.locator(".payment-plans-table tbody tr").count()) === 1 && icon === 1,
    `${marked} | ${icon} icon`,
  );
  const list = await audit(pg);
  check(`axe, the list (${theme})`, list.length === 0, list.join(", "));
  await pg.close();
}

// ── An instalment of the contract below 0 ─────────────────────────────────────────────────────────────────────────────
// The audit of 2026-12-20: Opstart at −5.000 showed a share of −0,2 and nothing to look at. A deduction is a change order's.
{
  const pg = await page();
  await makePlan(pg);
  const opstart = pg.getByLabel("Beløb, Opstart", { exact: true });
  await opstart.fill("-5000");
  await opstart.blur();
  const said = flat(
    (await pg
      .locator('[data-flaw="negative-row"]')
      .textContent()
      .catch(() => "")) ?? "",
  );
  check(
    "a contract instalment below 0 is something to look at, said with its name and amount",
    said.startsWith("Opstart er på −5.000."),
    said || (await flaws(pg)).join(","),
  );
  const fix = pg.locator('[data-flaw="negative-row"]').getByRole("button", { name: "Ret beløbet" });
  if ((await fix.count()) === 1) await fix.click();
  check("its fix puts the person in the amount", await opstart.evaluate((e) => e === document.activeElement).catch(() => false));
  // Saved so, its rows don't add up to the contract: the list marks its Planlagt (the audit of 2026-12-20 found only
  // e-conomic's differences said there).
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached", timeout: 10_000 });
  await toList(pg);
  const off = pg.locator(".payment-plans-table tbody tr").first().locator(".plan-off-contract");
  const listed = flat(await off.innerText().catch(() => ""));
  const marked = await off.locator("svg").count();
  check(
    "the list marks the Planlagt of a plan whose rows don't add up to its contract, with the icon and by how much",
    /[\d.]+ (over|under)/.test(listed) && marked === 1,
    `${listed} | ${marked}`,
  );
  await pg.close();
}

// ── A field in error isn't saved as its last good value ─────────────────────────────────────────────────────────────────
// The audit of 2026-12-21: "12x" in Beløb showed its error, yet Gem saved 12 kr., the last value that parsed. Gem and ⌘S
// say which field to fix, put the person in it, and save nothing.
{
  const pg = await page();
  await makePlan(pg);
  const amountField = pg.getByLabel("Beløb, Opstart", { exact: true });
  await amountField.fill("12x");
  await pg.getByLabel("Dato, Solgt", { exact: true }).focus();
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.waitForTimeout(300);
  const said = flat(await message(pg));
  const focused = await amountField.evaluate((e) => e === document.activeElement);
  check(
    "Gem with a field in error saves nothing, says which field, and puts the person in it",
    said === "Ret »Beløb, Opstart« først." &&
      focused &&
      (await pg.locator(".save-bar").count()) === 1 &&
      (await amountField.inputValue()) === "12x",
    `${said} | focused ${focused} | ${await amountField.inputValue()}`,
  );
  await pg.getByLabel("Dato, Solgt", { exact: true }).focus();
  await pg.keyboard.press(process.platform === "darwin" ? "Meta+s" : "Control+s");
  await pg.waitForTimeout(300);
  check(
    "…and so does ⌘S",
    (await amountField.evaluate((e) => e === document.activeElement)) && (await pg.locator(".save-bar").count()) === 1,
  );
  await amountField.fill("12000");
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached", timeout: 10_000 });
  check("put right, it saves", (await pg.locator(".save-bar").count()) === 0);
  await pg.close();
}

// ── Instalments dated against the phases ─────────────────────────────────────────────────────────────────────────────
// The audit of 2026-12-21 (money 6): Aflevering dated before Udførelse was not caught. It is said, with both dates and the
// way to the date that is likely wrong.
{
  const pg = await page();
  await makePlan(pg);
  for (const [name, day] of [
    ["Solgt", "2027-02-01"],
    ["Opstart", "2027-04-10"],
    ["Udførelse", "2027-06-01"],
    ["Aflevering", "2027-03-10"],
  ]) {
    await pg.getByLabel(`Dato, ${name}`, { exact: true }).fill(day);
  }
  await pg.getByLabel("Beløb, Solgt", { exact: true }).focus();
  const said = flat(
    (await pg
      .locator('[data-flaw="date-before-phase"]')
      .textContent()
      .catch(() => "")) ?? "",
  );
  check(
    "an instalment dated before an earlier phase's is something to look at, with both dates",
    said === "Aflevering (10.03.2027) ligger før Udførelse (01.06.2027). Ret datoen",
    said || (await flaws(pg)).join(","),
  );
  const fix = pg.locator('[data-flaw="date-before-phase"]').getByRole("button", { name: "Ret datoen" });
  if ((await fix.count()) === 1) await fix.click();
  const due = pg.getByLabel("Dato, Aflevering", { exact: true });
  check("its fix puts the person in Aflevering's date", await due.evaluate((e) => e === document.activeElement).catch(() => false));
  await due.fill("2027-08-01");
  await pg.getByLabel("Beløb, Solgt", { exact: true }).focus();
  check("dated after Udførelse, nothing is said of it", (await pg.locator('[data-flaw="date-before-phase"]').count()) === 0);
  await pg.close();
}

// ── A date typed, key by key, as a person types it ───────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await makePlan(pg);
  const due = pg.getByLabel("Dato, Solgt", { exact: true });
  await due.focus();
  // Day, month, year: the browser reports each step of the year (0002, 0020, 0202, 2026) as it is typed.
  for (const key of "15122026") await pg.keyboard.press(key);
  const typed = await due.inputValue();
  await pg.keyboard.press("Tab");
  dateFieldCheck(
    "a date typed key by key is kept, and is the instalment's when the field is left",
    typed === "2026-12-15" && (await due.inputValue()) === "2026-12-15" && (await pg.locator(".save-bar").count()) === 1,
    `${typed} | ${await due.inputValue()}`,
  );
  await due.focus();
  await pg.keyboard.press("Backspace");
  await pg.keyboard.press("Tab");
  dateFieldCheck("cleared, the instalment has no date", (await due.inputValue()) === "", await due.inputValue());
  // Dated before today and saved: the list says the instalment is overdue, with its icon, and its sentence what is.
  await due.fill("2026-12-01");
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });
  await toList(pg);
  const row = pg.locator("table tbody tr").filter({ hasText: "048" }).first();
  const next = flat(await row.locator("td").last().innerText());
  const summary = flat(await pg.locator(".plans-say").innerText());
  check(
    "the list: an instalment overdue is said, its state and date first in the bad colour with its icon, then its name",
    next === "Forfaldt 1. december 2026 Solgt" &&
      (await row
        .locator("td")
        .last()
        .evaluate(
          (td) => td.querySelector(".text-bad")?.textContent === "Forfaldt 1. december 2026" && td.querySelectorAll("svg").length === 1,
        )) &&
      /^[\d,]+ mio\. kr\. ikke faktureret · [\d,]+ mio\. kr\. forfaldent$/.test(summary),
    `${next} | ${summary}`,
  );
  // The audit of 2026-12-20 (M10): at 390 the money columns left "Næste rate" one letter wide, and its words broke letter
  // by letter. On a phone every word is whole.
  await pg.setViewportSize({ width: 390, height: 844 });
  await pg.waitForTimeout(300);
  const split = await brokenWords(pg, ".payment-plans-table th, .payment-plans-table td");
  check("on a phone, no word in the list is split across lines", split.length === 0, split.join(" | "));
  // The second design review of 2026-12-21: at 390 Næste rate was a column 87px wide, and one sentence ran to nine lines.
  // On a phone it is under each project's name: its date or state first, then the instalment's name, three lines at most.
  const phone = await pg.locator(".payment-plans-table").evaluate((table) => {
    const lines = (el) => {
      const tops = new Set();
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const r = document.createRange();
        r.selectNodeContents(walk.currentNode);
        for (const b of r.getClientRects()) if (b.width > 0) tops.add(Math.round(b.top));
      }
      return tops.size;
    };
    const column = [...table.querySelectorAll("thead th")].find((th) => th.textContent.trim() === "Næste rate");
    const under = [...table.querySelectorAll(".plan-next-phone")];
    return {
      column: column ? getComputedStyle(column).display : "gone",
      shown: under.filter((u) => u.getBoundingClientRect().height > 0).length,
      rows: table.querySelectorAll("tbody tr").length,
      most: Math.max(...under.map(lines)),
    };
  });
  const under = flat(
    await row
      .locator(".plan-next-phone")
      .innerText({ timeout: 5000 })
      .catch(() => ""),
  );
  check(
    "on a phone, Næste rate is under each project's name, not a column: its date or state first, three lines at most",
    phone.column === "none" && phone.shown === phone.rows && phone.most <= 3 && under === "Forfaldt 1. december 2026 Solgt",
    `${JSON.stringify(phone)} | ${under}`,
  );
  await pg.close();
}

{
  // The QC of 2026-12-20: with no plan in Omnie, the project's page had a card saying so above the Budgetark's payment
  // plan: two Betalingsplan cards. Now one, the Budgetark's, with the way to make one in Omnie in its head where there is
  // a sold calculation to make it from.
  const pg = await page();
  const paymentCards = async () => {
    await pg.locator(".payment-plan").first().waitFor({ timeout: 15_000 });
    await pg.waitForTimeout(500);
    return (await pg.locator("main h2").allInnerTexts()).filter((h) => h.startsWith("Betalingsplan"));
  };
  const make = pg.locator(".payment-plan header").getByRole("button", { name: "Lav betalingsplan i Omnie" });
  await pg.getByText("Strandvejen 12").first().click();
  const without = await paymentCards();
  check(
    "no plan in Omnie, none sold: one payment plan card, the Budgetark's, and nothing to make",
    without.length === 1 && (await pg.locator(".project-payment-plan").count()) === 0 && (await make.count()) === 0,
    without.join(" | "),
  );
  // Back by the crumbs: on a project's page "Projekter" is in them too.
  await pg.locator(".crumbs .crumb").click();
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.getByText("Lyngby Hovedgade 22").first().click();
  const sold = await paymentCards();
  check(
    "no plan in Omnie, one sold: one payment plan card, with the way to make one in its head",
    sold.length === 1 && (await pg.locator(".project-payment-plan").count()) === 0 && (await make.count()) === 1,
    sold.join(" | "),
  );
  if ((await make.count()) === 1) await make.click();
  const opened = await pg
    .getByRole("heading", { name: HEADING, level: 1 })
    .waitFor({ timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  check("it makes the project's plan, in Betalingsplaner", opened);
  await pg.close();
}

// ── The demo as it opens: how far each plan is invoiced, drawn ───────────────────────────────────────────────────────
// The review of 2026-12-21: Betalingsplaner was the one money place with no picture, four rows of figures.
{
  const pg = await page(1280, { plans: true });
  await toPlans(pg);
  // The bars draw in: measured as they end, not part way.
  await pg.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const rows = await pg.locator("table.payment-plans-table tbody tr").evaluateAll((trs) => {
    const probe = document.createElement("i");
    probe.className = "bg-series-invoiced";
    document.body.append(probe);
    const invoicing = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const first = (cell) => cell?.textContent.replace(/\s+/g, " ").trim().split(" ")[0] ?? "";
    return trs.map((tr) => {
      const cell = tr.querySelector(".plan-invoiced");
      const fill = cell?.querySelector(".meter .track .fill");
      // The amount alone: the meter's percent follows it in the cell with no space between.
      const amountOnly = cell?.cloneNode(true);
      amountOnly?.querySelector(".meter")?.remove();
      return {
        project: tr.querySelector("th")?.textContent.trim().slice(0, 3),
        planned: first(tr.children[2]),
        invoiced: first(amountOnly),
        percent: cell?.querySelector(".meter-value")?.textContent.replace(/\s+/g, " ").trim() ?? null,
        share: fill ? fill.getBoundingClientRect().width / fill.parentElement.getBoundingClientRect().width : null,
        tone: fill ? getComputedStyle(fill).backgroundColor === invoicing : false,
      };
    });
  });
  const wrong = rows.filter((r) => {
    const share = kroner(r.invoiced) / kroner(r.planned);
    return r.share === null || Math.abs(r.share - Math.min(share, 1)) > 0.02 || r.percent !== `${Math.round(share * 100)} %` || !r.tone;
  });
  check(
    "each plan's Faktureret has a bar of what is invoiced of what is planned, in invoicing's colour, and its percent",
    rows.length === 4 && wrong.length === 0,
    JSON.stringify(wrong.length ? wrong : rows.map((r) => `${r.project} ${r.percent}`)),
  );
  await pg.close();
}

{
  // Rater (the second design review of 2026-12-21: the page had no picture of its instalments): each plan a row over the
  // months, each instalment a mark in its month, invoiced, to come or overdue by colour and shape; each month's added up
  // under them. Checked against its own table view, which lists every instalment.
  const pg = await page(1280, { plans: true });
  await toPlans(pg);
  const rates = pg.locator(".plan-rates");
  await rates.waitFor({ timeout: 15_000 });
  await rates.getByRole("button", { name: "Vis som tabel" }).click();
  const listed = await rates.locator(".plan-rates-table tbody tr").evaluateAll((trs) =>
    trs.map((tr) => {
      const [, date, amount, state] = [...tr.querySelectorAll("td")].map((td) => td.textContent.replace(/\s+/g, " ").trim());
      return { month: date.replace(/^\d+\.\s*/, ""), amount, state };
    }),
  );
  await rates.getByRole("button", { name: "Vis som diagram" }).click();
  await rates.locator(".rates-body").waitFor();
  const by = (state) => listed.filter((r) => r.state === state).length;
  const drawn = await rates.evaluate((panel) => {
    const probe = (cls) => {
      const i = document.createElement("i");
      i.className = cls;
      document.body.append(i);
      const c = getComputedStyle(i).backgroundColor;
      i.remove();
      return c;
    };
    const violet = probe("bg-series-invoiced");
    const red = probe("bg-bad");
    const shade = panel.querySelector(".rates-track > .row-start-1.self-stretch")?.getBoundingClientRect();
    const marks = [...panel.querySelectorAll(".rate-mark")].map((m) => {
      const inner = m.firstElementChild;
      const c = getComputedStyle(inner);
      const r = inner.getBoundingClientRect();
      return {
        state: [...m.classList].find((k) => k.startsWith("rate-") && k !== "rate-mark")?.slice(5),
        x: r.left + r.width / 2,
        filled: c.backgroundColor,
        ring: c.boxShadow !== "none",
        // Tailwind's rotate-45 is the rotate property, not a transform.
        turned: c.rotate !== "none" || c.transform !== "none",
      };
    });
    return {
      rows: panel.querySelectorAll(".rates-plan").length,
      marks,
      violet,
      red,
      shade: shade ? { left: shade.left, right: shade.right } : null,
      answer: panel.querySelector(".plan-rates-readout p")?.textContent.replace(/\s+/g, " ").trim(),
      months: [...panel.querySelectorAll(".rate-month")].map((li) => ({
        said: li.querySelector(".sr-only")?.textContent ?? "",
        amount: li.querySelector(".rate-month-amount")?.textContent ?? null,
        tall: Math.round([...li.querySelectorAll("span[aria-hidden]")].reduce((a, b) => a + b.getBoundingClientRect().height, 0)),
      })),
    };
  });
  // "april 2026: Faktureret 471.000,00 kr." reads "471" over its bar; two states are added up.
  const thousands = (said) =>
    Math.round(
      [...said.matchAll(/([\d.]+),(\d\d)/g)].reduce((a, [, whole, part]) => a + Number(`${whole.replaceAll(".", "")}.${part}`), 0) / 1000,
    );
  check(
    "each month's bar has its amount over it, in the thousands its row's name says",
    drawn.months.length > 0 &&
      drawn.months.every((m) => Number(m.amount?.replaceAll(".", "")) === thousands(m.said)) &&
      flat(await rates.locator(".rates-total .rates-name").innerText()) === "Pr. måned (t kr.)",
    JSON.stringify(drawn.months),
  );
  const count = (state) => drawn.marks.filter((m) => m.state === state).length;
  check(
    "Rater: a row for each plan, a mark for each dated instalment, as many invoiced, to come and overdue as its table lists",
    drawn.rows === 4 &&
      drawn.marks.length === listed.length &&
      count("invoiced") === by("Faktureret") &&
      count("coming") === by("Kommer") &&
      count("overdue") === by("Forfalden") &&
      drawn.answer === `${by("Faktureret")} af ${listed.length} faktureret · ${by("Forfalden")} forfalden`,
    `${drawn.rows} rows | ${count("invoiced")}/${count("coming")}/${count("overdue")} | table ${by("Faktureret")}/${by("Kommer")}/${by("Forfalden")} | ${drawn.answer}`,
  );
  const wrongLook = drawn.marks.filter((m) =>
    m.state === "invoiced"
      ? m.filled !== drawn.violet || m.turned
      : m.state === "coming"
        ? !m.ring || m.filled === drawn.violet || m.turned
        : m.filled !== drawn.red || !m.turned,
  );
  check(
    "invoiced is filled in invoicing's violet, to come open in its ring, overdue a red diamond: told apart by shape too",
    count("overdue") > 0 && count("coming") > 0 && wrongLook.length === 0,
    JSON.stringify(wrongLook.slice(0, 2)),
  );
  // The demo's invoiced instalments are all before this month, the ones to come after it, the overdue one in it.
  const s = drawn.shade;
  const misplaced = s
    ? drawn.marks.filter((m) =>
        m.state === "invoiced" ? m.x >= s.right : m.state === "coming" ? m.x < s.left : m.x < s.left || m.x > s.right,
      )
    : drawn.marks;
  check(
    "this month is shaded: what is invoiced lies before it, what is to come after it, the overdue one in it",
    misplaced.length === 0,
    JSON.stringify(misplaced.slice(0, 2)),
  );
  // Each month's bar says the month's instalments added up by state, as the table's add up; the fullest is 40px.
  const expected = new Map();
  for (const r of listed) {
    const m = expected.get(r.month) ?? {};
    m[r.state] = (m[r.state] ?? 0) + kroner(r.amount);
    expected.set(r.month, m);
  }
  const said = new Map(
    drawn.months.map((m) => {
      const [month, rest] = m.said.split(": ");
      const parts = {};
      for (const [, state, amount] of rest.matchAll(/(Faktureret|Kommer|Forfalden) ([\d.,]+)/g)) parts[state] = kroner(amount);
      return [month, parts];
    }),
  );
  const off = [...expected].filter(
    ([month, parts]) => JSON.stringify(Object.entries(parts).sort()) !== JSON.stringify(Object.entries(said.get(month) ?? {}).sort()),
  );
  check(
    "each month's bar says that month's instalments added up, invoiced, overdue and to come, as the table's add up",
    off.length === 0 && said.size === expected.size && Math.max(...drawn.months.map((m) => m.tall)) >= 38,
    `${off.map(([m]) => m).join(", ")} | ${said.size}/${expected.size} months | tallest ${Math.max(...drawn.months.map((m) => m.tall))}px`,
  );
  // The pointer over a mark: what it is, in the line above the chart; off the chart, the answer again.
  await rates.locator(".rate-mark.rate-overdue").first().hover();
  const over = flat(await rates.locator(".plan-rates-readout p").first().innerText());
  await pg.mouse.move(2, 2);
  const back = flat(await rates.locator(".plan-rates-readout p").first().innerText());
  check(
    "pointed at, an instalment says its plan, name, date, amount and state above the chart; left, the answer is back",
    /^046 .+ · .+, 3\. december 2026, [\d.]+,00 kr\., Forfalden$/.test(over) && back === drawn.answer,
    `${over} | ${back}`,
  );
  const shot = await audit(pg, ".plan-rates");
  check("axe, Rater (light)", shot.length === 0, shot.join(" | "));
  await pg.getByRole("button", { name: "Mørk" }).click();
  const darkChart = await audit(pg, ".plan-rates");
  await rates.getByRole("button", { name: "Vis som tabel" }).click();
  const darkTable = await audit(pg, ".plan-rates");
  await rates.getByRole("button", { name: "Vis som diagram" }).click();
  await pg.getByRole("button", { name: "Lys" }).click();
  check("axe, Rater and its table (dark)", darkChart.length + darkTable.length === 0, [...darkChart, ...darkTable].join(" | "));
  // A row opens its plan, as the list's does.
  await rates.locator(".rates-row").filter({ hasText: "046" }).click();
  await pg.locator(".payment-plan-editor").waitFor({ timeout: 10_000 });
  check(
    "a plan's row in Rater opens its plan",
    (await pg.getByRole("heading", { level: 1 }).innerText()).startsWith("046"),
    await pg.getByRole("heading", { level: 1 }).innerText(),
  );
  await toList(pg);
  // On a phone the months scroll under the pinned names, and open with this month in sight; the page itself doesn't.
  await pg.setViewportSize({ width: 390, height: 844 });
  await rates.locator(".rates-body").waitFor();
  await pg.waitForTimeout(400);
  const phone = await rates.evaluate((panel) => {
    const scroller = panel.querySelector(".scroll-x");
    const box = scroller.getBoundingClientRect();
    const names = panel.querySelector(".rates-name-head").getBoundingClientRect();
    const now = panel.querySelector(".rates-head .current").getBoundingClientRect();
    return {
      scrolls: scroller.scrollWidth > scroller.clientWidth,
      inSight: now.left >= names.right - 1 && now.right <= box.right + 1,
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  check(
    "on a phone, Rater's months scroll under the names and open with this month in sight",
    phone.scrolls && phone.inSight && phone.page === 0,
    JSON.stringify(phone),
  );
  // A month is 28px there: the amounts over the bars are in millions, and none runs into the next.
  const labels = await rates.locator(".rate-month-amount").evaluateAll((l) =>
    l.map((e) => {
      const b = e.getBoundingClientRect();
      return { text: e.textContent, left: b.left, right: b.right };
    }),
  );
  check(
    "on a phone each month's amount is in millions, clear of the next month's",
    labels.length > 0 &&
      labels.length === (await rates.locator(".rate-month").count()) &&
      labels.every((o, i) => /^<?\d+,\d$/.test(o.text) && (i === 0 || o.left >= labels[i - 1].right)) &&
      flat(await rates.locator(".rates-total .rates-name").innerText()) === "Pr. måned (mio. kr.)",
    JSON.stringify(labels),
  );
  await pg.close();
}

{
  // The owner's decision 16 of 2026-12-21: on 036's page "Betalingsplan i Omnie" called 1.884.000 its Kontraktsum, the
  // contract with its tillæg, where the Faktureringsskema's panel calls 1.840.000 Kontraktsum and 1.884.000 "Aftalt i
  // alt". A sum stated is Aftalt i alt now, wherever the plan says it; a plan from a sold calculation keeps Kontraktsum.
  const pg = await page(1280, { plans: true });
  await pg.getByText("Strandvejen 12").first().click();
  await pg.locator(".project-payment-plan").getByRole("button", { name: "Åbn betalingsplan" }).waitFor({ timeout: 15_000 });
  const omnie = flat(await pg.locator(".project-payment-plan dl").first().innerText());
  const sheet = flat(await pg.locator(".payment-plan").first().innerText());
  const agreed = /^Aftalt i alt ([\d.,]+)/.exec(omnie)?.[1];
  const sheetAgreed = /Aftalt i alt \(kontrakt \+ tillæg\) ([\d.,]+)/.exec(sheet)?.[1];
  check(
    "a project's plan with a sum stated calls it Aftalt i alt, as the Faktureringsskema does the same figure; no Kontraktsum",
    agreed !== undefined &&
      kroner(agreed) === kroner(sheetAgreed ?? "") &&
      /kr\. Kontrakt \+ tillæg Planlagt [\d.,]+ kr\. Ekskl\. moms /.test(omnie) &&
      !omnie.includes("Kontraktsum"),
    `${omnie.slice(0, 90)} | sheet ${sheetAgreed}`,
  );
  await pg.locator(".project-payment-plan").getByRole("button", { name: "Åbn betalingsplan" }).click();
  await pg.locator(".payment-plan-editor").waitFor({ timeout: 10_000 });
  const figures = await kpis(pg);
  const shares = await pg.getByLabel(/^Andel af aftalt i alt, /).count();
  check(
    "its editor says Aftalt i alt for the sum, its field and each share",
    /^Ikke faktureret [\d.,]+ kr\..* Aftalt i alt [\d.,]+ kr\./.test(figures) &&
      !figures.includes("Kontraktsum") &&
      (await pg.getByLabel("Aftalt i alt", { exact: true }).count()) === 1 &&
      shares > 0 &&
      (await pg.getByLabel(/^Andel af kontraktsummen, /).count()) === 0,
    `${figures.slice(0, 60)} | ${shares} shares`,
  );
  await toList(pg);
  const head = flat(await pg.locator(".payment-plans-table thead").innerText());
  check(
    "the list's column is Aftalt, for the sum stated and the sold price alike",
    head.includes("Aftalt") && !head.includes("Kontraktsum"),
    head,
  );
  await pg.close();
}

// ── An instalment held and carried to another month ─────────────────────────────────────────────────────────────────
// The owner's references of 2026-12-21: a cause taken hold of, what it would mean said and drawn while it is held. Nothing
// is kept until it is let go; then it is, with Fortryd.
{
  const pg = await page(1440, { plans: true });
  await toPlans(pg);
  const chart = pg.locator(".plan-rates");
  await chart.waitFor();
  const readout = async () => flat(await chart.locator(".plan-rates-readout").innerText());
  const mark = (name) => chart.getByRole("slider", { name: new RegExp(`^Flyt ${name}, 038`) });
  const montage = mark("Betaling efter montage af altaner og døre");
  const value = (m) => m.getAttribute("aria-valuetext").then((v) => flat(v ?? ""));
  const settled = () => pg.waitForTimeout(600);
  const width = () =>
    chart
      .locator(".rates-months")
      .evaluate((h) => h.getBoundingClientRect().width / getComputedStyle(h).gridTemplateColumns.split(" ").length);
  const top = () => chart.locator(".rates-body").evaluate((e) => Math.round(e.getBoundingClientRect().top));
  check(
    "each instalment to come is a slider named for it and its project, saying its date, amount and state",
    (await value(montage)) === "24. januar 2027, 808.500,00 kr., Kommer",
    await value(montage),
  );
  check("one already invoiced can't be moved", (await chart.locator('.rate-invoiced[role="slider"]').count()) === 0);
  const [tall, px] = [await top(), await width()];
  const box = await montage.boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  /** Holds it `steps` months on, the pointer still down. */
  const drag = async (steps) => {
    await pg.mouse.move(x, y);
    await pg.mouse.down();
    await pg.mouse.move(x + px * steps, y, { steps: 6 });
    await settled();
  };
  await drag(2);
  const held = await readout();
  check(
    "held two months on, it says the new date, how far, and what both months come to, before and with it moved",
    held.includes("24. marts 2027") &&
      held.includes("+2 md.") &&
      held.includes("jan. 2027 992.500 184.000") &&
      held.includes("mar. 2027 0 808.500"),
    held,
  );
  check(
    "…drawn: where it was, the month held over, and how tall both months were",
    (await chart.locator(".rate-was").count()) === 1 &&
      flat(await chart.locator(".rates-held").innerText()) === "mar" &&
      (await chart.locator(".rate-month-was").count()) === 1,
    `${await chart.locator(".rate-was").count()} · ${await chart.locator(".rates-held").innerText()} · ${await chart.locator(".rate-month-was").count()}`,
  );
  check("…and the chart under the words doesn't move", (await top()) === tall, `${await top()} ${tall}`);
  await pg.keyboard.press("Escape");
  await pg.mouse.up();
  await settled();
  check(
    "Escape puts it back, nothing kept, and the plan isn't opened",
    (await value(montage)).startsWith("24. januar 2027") &&
      (await chart.locator(".rate-was, .rate-moved").count()) === 0 &&
      (await pg.locator(".payment-plan-editor").count()) === 0,
  );
  await drag(2);
  await pg.mouse.up();
  await chart.locator(".rate-moved").waitFor();
  await settled();
  check(
    "let go, it is kept in its new month and said, with Fortryd, the keyboard on it",
    flat(await chart.locator(".rate-moved").innerText()).startsWith("Flyttet til 24. marts 2027 · Betaling efter montage") &&
      (await value(montage)).startsWith("24. marts 2027") &&
      (await montage.evaluate((e) => e === document.activeElement)),
    await chart.locator(".rate-moved").innerText(),
  );
  await chart.getByRole("button", { name: "Vis som tabel" }).click();
  check("…the table has it too", flat(await chart.locator("table").innerText()).includes("24. marts 2027"));
  await chart.getByRole("button", { name: "Vis som diagram" }).click();
  await chart.locator(".rate-moved").getByRole("button", { name: "Fortryd" }).click();
  await chart.locator(".rate-moved").filter({ hasText: "Fortrudt" }).waitFor();
  check("Fortryd puts its date back", (await value(montage)).startsWith("24. januar 2027"), await value(montage));

  // The keyboard's way: the arrows try, Enter keeps, Escape and leaving it put it back.
  await montage.focus();
  await pg.keyboard.press("ArrowRight");
  const tried = await value(montage);
  await pg.keyboard.press("Escape");
  const escaped = await value(montage);
  await pg.keyboard.press("ArrowRight");
  await pg.keyboard.press("Tab");
  await settled();
  check(
    "an arrow tries a month; Escape, or leaving it, puts it back",
    tried.startsWith("24. februar 2027") && escaped.startsWith("24. januar 2027") && (await value(montage)).startsWith("24. januar 2027"),
    `${tried} | ${escaped} | ${await value(montage)}`,
  );
  await montage.focus();
  await pg.keyboard.press("ArrowLeft");
  check(
    "carried to this month, never a day that has passed",
    /^(1[5-9]|2\d|3[01])\. december 2026/.test(await value(montage)),
    await value(montage),
  );
  await pg.keyboard.press("ArrowLeft");
  check("…and never before this month", (await value(montage)).includes("december 2026"), await value(montage));
  await pg.keyboard.press("Escape");
  await pg.keyboard.press("ArrowRight");
  await pg.keyboard.press("Enter");
  await chart.locator(".rate-moved").waitFor();
  await settled();
  check("Enter keeps it", (await value(montage)).startsWith("24. februar 2027"), await value(montage));
  // An overdue instalment given a date to come is overdue no more.
  const late = chart.locator('.rate-overdue[role="slider"]').first();
  const id = await late.getAttribute("data-rate");
  await late.focus();
  await pg.keyboard.press("ArrowRight");
  const now = chart.locator(`[data-rate="${id}"]`);
  check("an overdue one carried on is to come", (await value(now)).endsWith("Kommer"), await value(now));
  const heldAxe = await audit(pg, ".plan-rates");
  check("axe, with an instalment held", heldAxe.length === 0, heldAxe.join(", "));
  await pg.keyboard.press("Escape");
  // A press that isn't a drag opens the plan, as the row does.
  await montage.click();
  await pg.locator(".payment-plan-editor").waitFor({ timeout: 10_000 });
  check("a press without a drag opens its plan", true);
  await pg.close();
}
{
  // Where the new place breaks the order of the phases, it is said while it is held.
  const pg = await page(1440);
  await makePlan(pg);
  const dates = pg.locator('.payment-plan-editor input[type="date"]');
  await dates.nth(0).fill("2027-03-01");
  await dates.nth(1).fill("2027-04-01");
  await dates.nth(1).blur();
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });
  await toList(pg);
  const second = pg.locator(".plan-rates [role=slider]").nth(1);
  await second.focus();
  await pg.keyboard.press("ArrowLeft");
  await pg.keyboard.press("ArrowLeft");
  const said = flat(await pg.locator(".rate-means").innerText());
  check("held before an earlier phase's date, it says so", /^\S.* \(.+\) ligger før Solgt \(.+\)/.test(said), said);
  await pg.close();
}
{
  // Under reduced motion figures don't roll; with it, the text is the new figure from the first frame.
  const pg = await page(1440, { plans: true });
  await pg.emulateMedia({ reducedMotion: "reduce" });
  await toPlans(pg);
  const first = pg.locator(".plan-rates [role=slider]").first();
  await first.focus();
  await pg.keyboard.press("ArrowRight");
  const still = await pg.locator(".plan-rates .roll").count();
  await pg.emulateMedia({ reducedMotion: "no-preference" });
  await pg.keyboard.press("ArrowRight");
  const rolls = await pg.evaluate(() => ({
    rolling: document.querySelectorAll(".plan-rates .roll").length,
    text: document.querySelector(".plan-rates-readout").innerText.replace(/\s+/g, " "),
  }));
  check(
    "figures roll, whole to read as they do; under reduced motion they are simply there",
    still === 0 && rolls.rolling > 0 && rolls.text.includes("2. marts 2027") && rolls.text.includes("+2 md."),
    `${still} ${JSON.stringify(rolls)}`,
  );
  await pg.close();
}

{
  // Kunderne skylder: the invoices e-conomic has as not paid, over all projects, under one figure that they add up to.
  const pg = await page(1440, { plans: true });
  await toPlans(pg);
  const coming = await pg.locator(".owed").evaluate((el) => [el.hasAttribute("aria-busy"), el.getBoundingClientRect().height]);
  await pg.locator(".owed-total").waitFor({ timeout: 15_000 });
  const come = await pg.locator(".owed").evaluate((el) => el.getBoundingClientRect().height);
  check("read or being read it is as tall, so nothing under it moves", coming[1] === come, `${coming} ${come}`);
  await pg.locator(".owed-show").click();
  const read = () =>
    pg.locator(".owed").evaluate((el) => {
      const kr = (text) => Number(text.replace(/\D*$/, "").replaceAll(".", "").replace(",", "."));
      return {
        total: kr(el.querySelector(".owed-total").title),
        ages: [...el.querySelectorAll("ul:not(.owed-list) > li")].map((li) => kr(li.title)),
        rows: [...el.querySelectorAll(".owed-list > li")].map((li) => {
          const text = li.querySelector("button").innerText.replace(/\s+/g, " ");
          return {
            text,
            days: Number(/(\d+) dage? over/.exec(text)?.[1] ?? 0),
            amount: kr(li.querySelector("button > span:last-child").textContent),
          };
        }),
      };
    });
  const owed = await read();
  const add = (all) => Math.round(all.reduce((a, n) => a + n, 0) * 100) / 100;
  check(
    "what the customers owe is its invoices added up, and its ages too",
    owed.total > 0 && add(owed.rows.map((x) => x.amount)) === owed.total && add(owed.ages) === owed.total,
    `${owed.total}: ${owed.rows.map((x) => x.amount).join(" + ")}; ${owed.ages.join(" + ")}`,
  );
  check(
    "the longest past its date first",
    owed.rows.length > 2 && owed.rows.every((x, i) => i === 0 || x.days <= owed.rows[i - 1].days),
    owed.rows.map((x) => x.days).join(", "),
  );
  // Left and come back to, it is not asked for again: no wait.
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor();
  await toPlans(pg);
  await pg.locator(".owed").waitFor();
  check("…its invoices shown, as they were left", (await pg.locator(".owed-list > li").count()) === owed.rows.length);
  check("back on the page it is there at once", (await pg.locator(".owed[aria-busy]").count()) === 0);
  const name = (await pg.locator(".owed-list button .font-medium").first().innerText()).trim();
  await pg.locator(".owed-list button").first().click();
  await pg
    .getByRole("heading", { name: new RegExp(name) })
    .first()
    .waitFor({ timeout: 15_000 });
  check("an invoice opens its project's payments", /#\/projekter\/\d+\/betaling$/.test(pg.url()), pg.url());
  await pg.goBack();
  await pg.locator(".owed").waitFor({ timeout: 15_000 });
  check("and Back comes back to Betalingsplaner", pg.url().endsWith("#/betalingsplaner"), pg.url());
  await pg.setViewportSize({ width: 390, height: 844 });
  const wide = await pg.evaluate(() => ({
    over: document.documentElement.scrollWidth - innerWidth,
    small: [...document.querySelectorAll(".owed-list button")].filter((b) => b.getBoundingClientRect().height < 44).length,
  }));
  check("on a phone it fits, each invoice a fingertip tall", wide.over <= 0 && wide.small === 0, JSON.stringify(wide));
  for (const scheme of ["light", "dark"]) {
    await pg.emulateMedia({ colorScheme: scheme });
    await pg.waitForTimeout(400);
    await pg.evaluate(axe);
    const found = await pg.evaluate(async () => {
      const got = await window.axe.run(".owed", { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] });
      return got.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
    });
    check(`axe finds nothing in it, ${scheme}`, found.length === 0, found.join(" | "));
  }
  await pg.close();
}

// 2026-12-29: names longer than their fields were cut: every instalment on a laptop.
for (const width of [320, 390, 1280]) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}#/betalingsplaner`);
  await pg.locator("main .row-link").first().click();
  await pg.locator("main tr[data-row] :is(input[type=text], textarea)").first().waitFor();
  const got = await pg.locator("main tr[data-row] :is(input[type=text], textarea)").evaluateAll((all) => ({
    named: all.filter((e) => e.value !== "" && !/^[\d.,]+$/.test(e.value)).length,
    cut: all.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => e.value),
  }));
  check(`every name and figure is read whole (${width})`, got.named >= 3 && got.cut.length === 0, JSON.stringify(got));
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
