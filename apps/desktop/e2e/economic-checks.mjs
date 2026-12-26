// Fra e-conomic on a project's page, against invented figures: read when asked, its cost types, total and invoicing,
// what a failed read says, a connection that gives only its invoicing, and no panel for a project that isn't paired. The fake backend records each ask. Invented
// data only.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const text = (l) => l.innerText().then((s) => s.replace(/\s+/g, " ").trim());

const answer = {
  from: "2000-01-01",
  to: "2026-12-15",
  currency: "DKK",
  lines: [
    { number: "10", name: "Materialer", amount: "412500.5" },
    { number: "20", name: "Underentreprise", amount: "98000" },
    { number: null, name: null, amount: "1250" },
  ],
  total: "511750.5",
  netInvoiced: "650000",
  invoiceCount: 3,
  retrievedAt: "2026-12-15T10:59:00Z",
};

async function page({ lang = "da", fail = null, data = p, ans = answer } = {}) {
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, ans, language, failing]) => {
      localStorage.setItem("omnie.lang", language);
      window.__asks = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        economic_project: (args) => {
          window.__asks.push(args);
          if (failing) throw failing;
          if (window.__failNext) throw window.__failNext;
          return ans;
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [data, settings, ai, ans, lang, fail],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: lang === "da" ? "Projekter" : "Projects", level: 1 }).waitFor();
  return pg;
}
const asks = (pg) => pg.evaluate(() => window.__asks);

{
  // A project only e-conomic knows (no Budgetark): its costs by type as e-conomic gives them, on their own.
  const pg = await page();
  await pg.getByRole("button", { name: "Valby Langgade 60" }).click();
  await pg.locator(".crumbs").waitFor();
  const panel = pg.locator("section.economic-costs");
  // With the list, the booked cost of the projects whose Budgetark says otherwise is read (2026-12-26); this one has no Budgetark.
  await pg.waitForFunction(() => window.__asks.length >= 3, null, { timeout: 15_000 });
  const listed = (await pg.evaluate(() => window.__asks.splice(0))).map((a) => `${a.key} ${a.to}`);
  check(
    "read with the list: the projects the two don't agree on, up to today",
    listed.join() === "plan:038 2026-12-15,plan:039 2026-12-15,plan:041 2026-12-15",
    listed.join(", "),
  );
  check("a paired project's page has Fra e-conomic, read only when asked", (await panel.count()) === 1 && (await asks(pg)).length === 0);
  check(
    "it says it isn't kept or sent to an AI, in sight beside its title",
    (await panel.locator(".kept").isVisible()) && (await panel.locator(".kept").innerText()) === "Gemmes ikke · aldrig til AI",
  );
  // The QC of 2026-12-20: unread, it was a card with nothing in it. Now a quiet outline saying what reading it brings.
  const unread = await panel.evaluate((el) => getComputedStyle(el).borderTopStyle);
  const ask = await panel
    .locator(".economic-ask")
    .innerText({ timeout: 2000 })
    .catch(() => "");
  check(
    "unread, a quiet dashed outline saying what reading it brings",
    unread === "dashed" && ask === "Bogført pr. omkostningstype og faktureret, til i dag",
    `${unread} | ${ask}`,
  );
  await panel.getByRole("button", { name: "Hent fra e-conomic" }).click();
  await panel.locator("table").first().waitFor();
  const done = await panel.evaluate((el) => getComputedStyle(el).borderTopStyle);
  check("read, a card again, and the line is gone", done === "solid" && (await panel.locator(".economic-ask").count()) === 0, done);
  const asked = await asks(pg);
  check(
    "it asks for this project, up to today",
    asked.length === 1 && asked[0].key === "economic:e-conomic-1/47" && asked[0].to === "2026-12-15",
    JSON.stringify(asked),
  );
  const rows = await panel.locator("tbody tr").evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.trim())));
  check(
    "each cost type with its number, name and amount; one without a type says so",
    rows.length === 3 &&
      rows[0][0] === "10" &&
      rows[0][1] === "Materialer" &&
      rows[0][2].startsWith("412.500,50") &&
      rows[2][1] === "Uden omkostningstype",
    JSON.stringify(rows),
  );
  check(
    "the total under them",
    (await text(panel.locator("tfoot"))).startsWith("Bogført i alt 511.750,50"),
    await text(panel.locator("tfoot")),
  );
  check(
    "what is invoiced, and in how many invoices",
    (await text(panel.locator(".economic-invoiced"))) === "Faktureret netto: 650.000,00 kr. på 3 fakturaer.",
    await text(panel.locator(".economic-invoiced")),
  );
  check("when it was read, and to which day", (await text(panel)).includes("til 15. december 2026."));
  check("the button reads again", (await panel.getByRole("button", { name: "Hent igen" }).count()) === 1);
  await pg.locator(".crumbs .crumb").click();
  await pg.getByRole("button", { name: "Nørre Allé 7" }).click();
  await pg.locator(".crumbs").waitFor();
  check("a project not paired with e-conomic has no such panel", (await pg.locator("section.economic-costs").count()) === 0);
  await pg.close();
}

{
  const pg = await page({ fail: "economic-rate-limited" });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  const panel = pg.locator("section.economic-costs");
  await panel.getByRole("button", { name: "Hent fra e-conomic" }).click();
  await panel.locator(".banner.critical").waitFor();
  check(
    "a read that fails says why, and shows no figures",
    (await text(panel.locator(".banner.critical"))) === "e-conomic beder os vente et øjeblik. Prøv igen om lidt." &&
      (await panel.locator("table").count()) === 0,
  );
  await pg.close();
}

{
  const pg = await page({ lang: "en" });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  const panel = pg.locator("section.economic-costs");
  await panel.getByRole("button", { name: "Read from e-conomic" }).click();
  await panel.locator("table").first().waitFor();
  check(
    "in English",
    (await text(panel.locator(".economic-invoiced"))).startsWith("Invoiced net:"),
    await text(panel.locator(".economic-invoiced")),
  );
  await pg.close();
}

{
  // A connection that doesn't let these reads through (as the pilot's today): no panel, rather than a button that
  // can only fail.
  const without = structuredClone(p);
  for (const c of without.connections) Object.assign(c, { canReadCosts: false, canReadInvoiced: false });
  const pg = await page({ data: without });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  await pg.waitForTimeout(200);
  check("where the connection gives neither read, no panel is offered", (await pg.locator("section.economic-costs").count()) === 0);
  await pg.close();
}

{
  // A connection that gives a project's invoicing but not its costs by type (as Omnie Connect does today).
  const invoicedOnly = structuredClone(p);
  for (const c of invoicedOnly.connections) c.canReadCosts = false;
  const pg = await page({ data: invoicedOnly, ans: { ...answer, lines: null, total: null } });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  const panel = pg.locator("section.economic-costs");
  check(
    "where the connection gives only invoicing, the panel says so before anything is read",
    (await text(panel.locator(".economic-note").first())).startsWith("Hvad projektet har faktureret") &&
      (await text(panel.locator(".economic-note").first())).includes("giver endnu ikke det bogførte"),
    await text(panel.locator(".economic-note").first()),
  );
  await panel.getByRole("button", { name: "Hent fra e-conomic" }).click();
  await panel.locator(".economic-invoiced").waitFor();
  check(
    "read, it shows the invoicing and no table of costs",
    (await panel.locator("table").count()) === 0 &&
      (await text(panel.locator(".economic-invoiced"))) === "Faktureret netto: 650.000,00 kr. på 3 fakturaer.",
    await text(panel.locator(".economic-invoiced")),
  );
  check("nor a note about costs the intro already said aren't given", !(await text(panel)).includes("gav ikke"));
  check(
    "a screen reader hears the invoicing when the read is done",
    (await text(panel.getByRole("status"))) ===
      "Hentet fra e-conomic: 650.000,00 kr. faktureret netto. Det bogførte efter omkostningstype gives ikke endnu.",
    await text(panel.getByRole("status")),
  );
  await pg.close();
}

{
  // A connection said to give both, whose answer leaves the costs out: the intro follows what came back, so it never
  // promises a table that isn't there.
  const pg = await page({ ans: { ...answer, lines: null, total: null } });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  const panel = pg.locator("section.economic-costs");
  check(
    "before reading, the intro offers both",
    (await text(panel.locator(".economic-note").first())).startsWith(
      "Det bogførte på projektet efter omkostningstype og hvad der er faktureret",
    ),
  );
  await panel.getByRole("button", { name: "Hent fra e-conomic" }).click();
  await panel.locator(".economic-invoiced").waitFor();
  check(
    "read without costs, the intro says they aren't given, and no table shows",
    (await text(panel.locator(".economic-note").first())).includes("giver endnu ikke det bogførte") &&
      (await panel.locator("table").count()) === 0,
    await text(panel.locator(".economic-note").first()),
  );
  await pg.close();
}

{
  // A connection that gives the costs by type but not the invoicing.
  const costsOnly = structuredClone(p);
  for (const c of costsOnly.connections) c.canReadInvoiced = false;
  const pg = await page({ data: costsOnly, lang: "en", ans: { ...answer, netInvoiced: null, invoiceCount: null } });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  const panel = pg.locator("section.economic-costs");
  check(
    "where the connection gives only costs, the intro says invoicing isn't given",
    (await text(panel.locator(".economic-note").first())).endsWith("Omnie Connect doesn't give what the project has invoiced yet."),
    await text(panel.locator(".economic-note").first()),
  );
  await panel.getByRole("button", { name: "Read from e-conomic" }).click();
  await panel.locator("table").first().waitFor();
  check(
    "read, the costs show and no invoicing line: none of the three has a number of the Budgetark's, so all are kept apart",
    (await panel.locator("table.economic-only tbody tr").count()) === 3 && (await panel.locator(".economic-invoiced").count()) === 0,
  );
  await pg.close();
}

{
  // A read again that fails takes the earlier figures away, rather than leaving them under the error.
  const pg = await page();
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  const panel = pg.locator("section.economic-costs");
  await panel.getByRole("button", { name: "Hent fra e-conomic" }).click();
  await panel.locator("table").first().waitFor();
  check(
    "a screen reader hears one short line when the read is done",
    (await text(panel.getByRole("status"))) === "Hentet fra e-conomic: 511.750,50 kr. bogført i alt.",
    await text(panel.getByRole("status")),
  );
  await pg.evaluate(() => {
    window.__failNext = "economic-not-found";
  });
  await panel.getByRole("button", { name: "Hent igen" }).click();
  await panel.locator(".banner.critical").waitFor();
  check(
    "a read again that fails shows no figures from before",
    (await panel.locator("table").count()) === 0 && (await panel.locator(".economic-invoiced").count()) === 0,
  );
  check(
    "and says why in words",
    (await text(panel.locator(".banner.critical"))).startsWith("Omnie Connect kunne ikke finde e-conomic-projektet"),
    await text(panel.locator(".banner.critical")),
  );
  await pg.close();
}

{
  // Paired with another e-conomic project on the same page: what was read for the first isn't shown for the second.
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, ans]) => {
      localStorage.setItem("omnie.lang", "da");
      const state = structuredClone(pf);
      const row = state.projects.find((r) => r.name === "Strandvejen 12");
      const answers = {
        portfolio: () => state,
        settings: () => s,
        ai_settings: () => a,
        economic_project: () => ans,
        unpair: () => {
          row.economic = null;
          return null;
        },
        pair: (args) => {
          const u = state.unpaired.find((x) => x.sourceProjectId === args.sourceProjectId);
          row.economic = { ...structuredClone(pf.projects.find((r) => r.name === "Strandvejen 12").economic), ...u };
          return { outcome: "paired" };
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [p, settings, ai, answer],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  const panel = pg.locator("section.economic-costs");
  await panel.getByRole("button", { name: "Hent fra e-conomic" }).click();
  await panel.locator("table").first().waitFor();
  // Removing a pairing is asked once more (QA, 2026-12-08): one click only asks, and nothing is removed until the
  // dialog's own button is pressed.
  await pg.getByRole("button", { name: "Fjern parring", exact: true }).click();
  const ask = pg.getByRole("alertdialog", { name: "Fjern parringen?" });
  await ask.waitFor();
  check(
    "removing a pairing asks first, saying which, and removes nothing yet",
    (await ask.innerText()).includes("036 Strandvejen 12") &&
      (await ask.innerText()).includes("36 Strandvejen 12") &&
      (await panel.count()) === 1,
    await ask.innerText(),
  );
  // What unpairing does to the list's totals is said before it is done (the QA run of 2026-12-18).
  check(
    "…and that the e-conomic project is then listed on its own, Faktureret counting both",
    (await ask.innerText()).includes("Indtil da står 36 Strandvejen 12 som sit eget projekt på listen, og Faktureret tæller begge med."),
    await ask.innerText(),
  );
  await ask.getByRole("button", { name: "Annullér" }).click();
  await ask.waitFor({ state: "detached" });
  // Radix gives the focus back a moment after the dialog is gone: wait for it (a second at most), then check where it is.
  await pg.waitForFunction(() => document.activeElement?.textContent?.trim() === "Fjern parring", null, { timeout: 1000 }).catch(() => {});
  check(
    "cancelled, the pairing stays and the focus is back on its button",
    (await panel.count()) === 1 && (await pg.evaluate(() => document.activeElement?.textContent?.trim())) === "Fjern parring",
  );
  await pg.getByRole("button", { name: "Fjern parring", exact: true }).click();
  await ask.getByRole("button", { name: "Fjern parring", exact: true }).click();
  await panel.waitFor({ state: "detached" });
  await pg.locator(".pair-form select").selectOption({ label: "47 · Valby Langgade 60" });
  // Paired by hand, numbers that differ are said before the pairing, not refused (the QA run of 2026-12-18).
  // The note's id is React's own (useId, as the file list shows several pairings on one page): followed from the button.
  const described = await pg.getByRole("button", { name: "Par", exact: true }).getAttribute("aria-describedby");
  const differ = pg.locator(`[id="${described}"]`);
  check(
    "a chosen e-conomic project whose number differs says so before it is paired, and the Par button is described by it",
    described !== null &&
      (await differ.count()) === 1 &&
      (await text(differ)) === "Numrene er forskellige: projekt 036 og e-conomic 47. Par kun, hvis det er samme projekt.",
    described === null ? "no aria-describedby" : await text(differ),
  );
  await pg.getByRole("button", { name: "Par", exact: true }).click();
  await panel.waitFor();
  check(
    "after pairing with another e-conomic project, the figures read for the first are gone",
    (await panel.locator("table").count()) === 0 && (await panel.getByRole("button", { name: "Hent fra e-conomic" }).count()) === 1,
  );
  await pg.close();
}

{
  // The booked cost beside e-conomic's project card: the table says what it is, and the card's figure is beside it.
  const card = async (data, ans, lang = "da") => {
    const pg = await page({ data, ans, lang });
    await pg.getByRole("button", { name: "Strandvejen 12" }).click();
    await pg.locator(".crumbs").waitFor();
    const panel = pg.locator("section.economic-costs");
    await panel.getByRole("button", { name: lang === "da" ? "Hent fra e-conomic" : "Read from e-conomic" }).click();
    await panel.locator("table").first().waitFor();
    const said = {
      caption: await text(panel.locator("table caption").first()),
      card: (await panel.locator(".economic-card:not(.economic-card-invoiced)").count())
        ? await text(panel.locator(".economic-card:not(.economic-card-invoiced)"))
        : null,
      why: (await panel.locator(".economic-card + .economic-note").count()) > 0,
      invoiced: (await panel.locator(".economic-card-invoiced").count()) ? await text(panel.locator(".economic-card-invoiced")) : null,
      // The key figures above, as they read after the read.
      costNote: await text(pg.locator(".kpis .kpi").nth(2)),
      invoicedNote: await text(pg.locator(".kpis .kpi").nth(3)),
    };
    await pg.close();
    return said;
  };
  {
    // The key figures from e-conomic's project card say where the read below came to something else.
    const read = await card(p, answer);
    check(
      "the cost to date says the bookings differ, and where to look",
      read.costNote.includes("Bogføringen siger 511.750,50 kr.: se Tal fra e-conomic"),
      read.costNote,
    );
    check(
      "the invoiced figure says the invoices differ, and the panel sets them side by side",
      read.invoicedNote.includes("Fakturaerne siger 650.000,00 kr.: se Tal fra e-conomic") &&
        /^e-conomics projektkort \(hentet [^)]+\) siger faktureret 1\.200\.000,00 kr\., 550\.000,00 kr\. mere end fakturaerne\.$/.test(
          read.invoiced ?? "",
        ),
      JSON.stringify([read.invoicedNote, read.invoiced]),
    );
    const agree = structuredClone(p);
    const row = agree.projects.find((r) => r.name === "Strandvejen 12");
    row.costToDate.amount = "511750.5";
    row.invoiced.amount = "650000";
    const same = await card(agree, answer);
    check(
      "where they agree, no key-figure note and no invoicing line",
      !same.costNote.includes("Bogføringen siger") && !same.invoicedNote.includes("Fakturaerne siger") && same.invoiced === null,
      JSON.stringify(same),
    );
  }
  // Strandvejen 12's card (e-conomic's cost to date) is 1.610.450,50; booked is 511.750,50. The card was read with the
  // project list, some minutes before: the line says when.
  const readAgo = /^e-conomics projektkort \(hentet [^)]+\) siger /;
  const differs = await card(p, answer);
  check(
    "beside a Budgetark, the table says it sets the two side by side",
    differs.caption === "Omkostninger efter type: Budgetark og e-conomic",
    differs.caption,
  );
  check(
    "the card's figure beside it, when it was read, and how much more it says",
    readAgo.test(differs.card ?? "") &&
      differs.card.endsWith(" siger 1.610.450,50 kr., 1.098.700,00 kr. mere end det bogførte.") &&
      differs.why,
    JSON.stringify(differs),
  );
  const less = structuredClone(p);
  less.projects.find((r) => r.name === "Strandvejen 12").costToDate.amount = "500000";
  const under = await card(less, answer, "en");
  check(
    "a card under the booked cost, in English",
    /^e-conomic's project card \(read [^)]+\) says DKK 500,000\.00, DKK 11,750\.50 less than booked\.$/.test(under.card ?? ""),
    under.card,
  );
  // Each figure is compared as it is shown, to the øre.
  const same = structuredClone(p);
  same.projects.find((r) => r.name === "Strandvejen 12").costToDate.amount = "511750.504";
  const agrees = await card(same, answer);
  check(
    "the same to the øre as shown: said so, with no why",
    /^Det samme som e-conomics projektkort \(hentet /.test(agrees.card ?? "") && !agrees.why,
    JSON.stringify(agrees),
  );
  const halfOre = structuredClone(p);
  halfOre.projects.find((r) => r.name === "Strandvejen 12").costToDate.amount = "511750.505";
  const shownApart = await card(halfOre, answer);
  check(
    "half an øre up is shown as an øre more, and said so",
    (shownApart.card ?? "").endsWith("siger 511.750,51 kr., 0,01 kr. mere end det bogførte."),
    shownApart.card,
  );
  // Shown as 511.750,51 and 511.750,50, though only 0,002 apart: each figure as shown, so an øre more.
  const apart = structuredClone(p);
  apart.projects.find((r) => r.name === "Strandvejen 12").costToDate.amount = "511750.506";
  const asShown = await card(apart, { ...answer, total: "511750.504" });
  check(
    "figures shown an øre apart are said to be, though less apart unrounded",
    (asShown.card ?? "").endsWith("siger 511.750,51 kr., 0,01 kr. mere end det bogførte."),
    asShown.card,
  );
  const sheet = structuredClone(p);
  sheet.projects.find((r) => r.name === "Strandvejen 12").costToDate = { state: "known", amount: "1610450.5", source: "budgetark" };
  check("a cost to date that isn't e-conomic's card isn't compared", (await card(sheet, answer)).card === null);
  const unknownTime = structuredClone(p);
  unknownTime.retrievedAt = null;
  check("nor one whose read time isn't known", (await card(unknownTime, answer)).card === null);
}

{
  // Invoicing only: nothing booked is shown, so nothing is set beside the card.
  const invoicedOnly = structuredClone(p);
  for (const c of invoicedOnly.connections) c.canReadCosts = false;
  const pg = await page({ data: invoicedOnly, ans: { ...answer, lines: null, total: null } });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  const panel = pg.locator("section.economic-costs");
  await panel.getByRole("button", { name: "Hent fra e-conomic" }).click();
  await panel.locator(".economic-invoiced").waitFor();
  check(
    "with invoicing only, no booked cost is set beside the card",
    (await panel.locator(".economic-card:not(.economic-card-invoiced)").count()) === 0,
  );
  check("…but the invoices are, as they differ from the card's", (await panel.locator(".economic-card-invoiced").count()) === 1);
  await pg.close();
}

{
  // Costs by type beside the Budgetark (Strandvejen 12): each of its lines with its budget, what it says is spent, and
  // what e-conomic booked under the same number; what matches no line apart; and the invoicing against the contract.
  const matching = {
    ...answer,
    lines: [
      { number: "2", name: "Stål", amount: "310000" },
      { number: "14", name: "Glas og beslag", amount: "200000" },
      { number: "1090", name: "Øvrige omkostninger", amount: "4500" },
      { number: null, name: null, amount: "1250" },
    ],
    total: "515750",
    netInvoiced: "920000",
  };
  const open = async (ans, viewport) => {
    const pg = await page({ ans });
    if (viewport) await pg.setViewportSize(viewport);
    await pg.getByRole("button", { name: "Strandvejen 12" }).click();
    await pg.locator(".crumbs").waitFor();
    const panel = pg.locator("section.economic-costs");
    await panel.getByRole("button", { name: "Hent fra e-conomic" }).click();
    await panel.locator("table.economic-compare").waitFor();
    return { pg, panel };
  };
  const { pg, panel } = await open(matching);
  const rowOf = async (name) =>
    panel
      .locator("table.economic-compare tbody tr")
      // The row's header is its number and its name: found by the name at its end.
      .filter({ has: pg.getByRole("rowheader", { name: new RegExp(`^(\\d+ )?${name}$`) }) })
      .evaluate((tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, " ").trim()));
  const steel = await rowOf("Stål");
  check(
    "a line with its budget, what the Budgetark says is spent, and what e-conomic booked under its number",
    steel[0] === "2 Stål" && steel[1] === "274.803" && steel[2] === "305.523" && steel[3].startsWith("310.000"),
    JSON.stringify(steel),
  );
  check(
    "booked past the line's budget is marked, in words too",
    (await panel.locator("table.economic-compare tbody tr").first().locator("td.text-bad").count()) === 0 &&
      (await rowOf("Stål")).at(-1).includes("over budget") &&
      (await panel.locator("td.text-bad").count()) === 1,
  );
  const glass = await rowOf("Glas");
  check("matched by number, whatever e-conomic calls it", glass[0] === "14 Glas" && glass[3] === "200.000", JSON.stringify(glass));
  const ibond = await rowOf("iBond");
  check("a line nothing is booked under says so", ibond[3].includes("Intet bogført under nummeret"), JSON.stringify(ibond));
  check(
    "the Budgetark's totals and the booked total under them",
    (await text(panel.locator("table.economic-compare tfoot"))).replace(/\u00a0/g, " ").startsWith("I alt 1.520.000 1.610.451 515.750"),
    await text(panel.locator("table.economic-compare tfoot")),
  );
  const only = await text(panel.locator("table.economic-only"));
  check(
    "what matches no line is kept apart, so nothing booked is left out",
    only.startsWith("Kun i e-conomic.") &&
      only.includes("1090 Øvrige omkostninger 4.500,00") &&
      only.includes("Uden omkostningstype 1.250,00"),
    only,
  );
  check(
    "the invoicing as a share of the contract, and what is left to invoice",
    /^Det er 50,0\s?% af kontraktsummen på 1\.840\.000,00 kr\., og 920\.000,00 kr\. mangler at blive faktureret\.$/.test(
      await text(panel.locator(".economic-contract")),
    ),
    await text(panel.locator(".economic-contract")),
  );
  await pg.close();

  const none = await open(answer);
  check(
    "where no number matches, it says so, and how to make them compare",
    (await text(none.panel.locator(".economic-note").nth(1))).startsWith("Ingen af e-conomics omkostningstyper har samme nummer"),
    await text(none.panel.locator(".economic-note").nth(1)),
  );
  await none.pg.close();

  const phone = await open(matching, { width: 390, height: 844 });
  const page_ = await phone.pg.evaluate(() => document.documentElement.scrollWidth);
  check("on a phone the table scrolls in its own place, and the page doesn't", page_ <= 390, String(page_));
  await phone.pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
