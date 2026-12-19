// Betalingsplan's invoiced against e-conomic's on a project's page (DESK-075): the sheet's Faktureret beside what
// e-conomic says, from the project card or from a read of the invoices, with when it was read, and the difference. Each
// state (the same, the sheet higher, e-conomic higher, and not compared for each reason) in Danish and English, dark
// and light, with axe's WCAG 2.2 A/AA rules over the panel; and the project's export carrying it. Takes a folder for
// screenshots as its second argument. Invented data only: no client's names or figures.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";
import { p } from "./tl-data.mjs";
import { ai, hoursEmpty, paymentPlan, settings } from "./tl-data-sheets.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
// The rendered text, a line each joined by " | ", every kind of space a plain one and the non-breaking hyphen in
// "e-conomic" a hyphen, so a check reads as a person does.
const flat = (s) =>
  s
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" | ")
    .replace(/[  ]/g, " ")
    .replace(/‑/g, "-");

// The list was read four minutes before the page's "now" (browser.mjs NOW, 12:00 in Copenhagen); the invoices two.
const LIST_READ = "2026-12-15T10:56:00Z";
const INVOICES_READ = "2026-12-15T10:58:00Z";

/** The invented portfolio with project 036's workbook carrying its payment plan (the sheet says 1.046.000 invoiced) and
 * e-conomic's card saying `card`: an amount, a missing figure's reason, or null for a project that isn't paired. */
function data({ card = "1046000", plan = paymentPlan, paired = true, live = null } = {}) {
  const d = structuredClone(p);
  d.retrievedAt = LIST_READ;
  // A problem reading e-conomic at all: not set up, or set up but refused.
  d.liveProblem = live;
  const row = d.projects.find((r) => r.number === "036");
  row.plan.paymentPlan = plan;
  row.plan.hours = hoursEmpty;
  if (card === null) {
    row.invoiced = { state: "known", amount: "1046000", source: "budgetark" };
  } else if (card.startsWith("missing:")) {
    row.invoiced = { state: "missing", reason: card.slice("missing:".length) };
  } else {
    row.invoiced = { state: "known", amount: card, source: "economic" };
  }
  if (!paired) row.economic = null;
  return d;
}

/** A read of the project's invoices (Fra e-conomic), net excl. VAT. */
const invoicesRead = {
  from: "2000-01-01",
  to: "2026-12-15",
  currency: "DKK",
  lines: null,
  total: null,
  netInvoiced: "1200000",
  invoiceCount: 4,
  retrievedAt: INVOICES_READ,
};

async function open(d, { lang = "da", theme = "dark", width = 1280, read = invoicesRead } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 1000 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, l, th, read]) => {
      localStorage.setItem("omnie.lang", l);
      localStorage.setItem("omnie.theme.chosen", th);
      window.__saved = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        economic_project: () => read,
        save_export: (args) => {
          window.__saved.push(args);
          return args.name;
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [d, settings, ai, lang, theme, read],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".payment-plan .pp-reconcile").waitFor();
  return pg;
}
/** What is on screen, a line each: text only a screen reader hears (checked on its own) is left out, as the engines
 * set it in the rendered text differently (WebKit runs it onto the line before). */
const textOf = async (pg, selector) =>
  (await pg.locator(selector).count()) > 0
    ? flat(
        await pg
          .locator(selector)
          .first()
          .evaluate((el) => {
            const heard = [...el.querySelectorAll(".sr-only")];
            for (const h of heard) h.style.display = "none";
            const shown = el.innerText;
            for (const h of heard) h.style.display = "";
            return shown;
          }),
      )
    : "";

/** Reads the invoices in Fra e-conomic, as a person does, and waits for the read to be done. */
async function readInvoices(pg, lang) {
  const panel = pg.locator("section.economic-costs");
  await panel.getByRole("button", { name: lang === "da" ? "Hent fra e-conomic" : "Read from e-conomic" }).click();
  await panel.getByRole("button", { name: lang === "da" ? "Hent igen" : "Read again" }).waitFor();
}

/** axe's WCAG 2.2 A/AA rules over the payment plan's panel: each rule broken, and where. */
async function axeOver(pg) {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () => {
    const r = await window.axe.run(
      { include: [[".payment-plan"]] },
      { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } },
    );
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  });
}

/** The status line's look: its colour class, and whether it has a drawn icon. */
const statusLook = (pg) =>
  pg.locator(".pp-reconcile-says").evaluate((e) => {
    // The status, not the line before it saying the card is newer than a read.
    const line = e.querySelector(".pp-reconcile-status, .pp-reconcile-none");
    return {
      good: line?.classList.contains("text-good") ?? false,
      warn: line?.classList.contains("text-warn") ?? false,
      icon: line?.querySelector("svg") !== null && line?.querySelector("svg") !== undefined,
    };
  });

// Each state, with what the panel says in each language.
const STATES = [
  {
    name: "same",
    data: () => data({ card: "1046000" }),
    da: [
      "Faktureret: arket mod e-conomic",
      "Faktureret ifølge arket | 1.046.000,00 kr. | Faktureringsskema, ekskl. moms",
      "Faktureret i e-conomic | 1.046.000,00 kr. | Ekskl. moms, e-conomics projektkort | Hentet 4 min. siden",
      "Forskel | 0,00 kr. | Arket − e-conomic",
      "Stemmer med e-conomic",
    ],
    en: [
      "Invoiced: the sheet against e-conomic",
      "Invoiced according to the sheet | DKK 1,046,000.00 | Faktureringsskema, excl. VAT",
      "Invoiced in e-conomic | DKK 1,046,000.00 | Excl. VAT, e-conomic's project card | Read 4 min ago",
      "Difference | DKK 0.00 | Sheet − e-conomic",
      "Matches e-conomic",
    ],
    look: "good",
  },
  {
    name: "sheet-higher",
    data: () => data({ card: "921000" }),
    da: [
      "Faktureret i e-conomic | 921.000,00 kr. | Ekskl. moms, e-conomics projektkort | Hentet 4 min. siden",
      "Forskel | 125.000,00 kr. | Arket siger mere",
      "Arket siger 125.000,00 kr. mere faktureret end e-conomic. | Se efter, om en faktura mangler på projektet i e-conomic, eller om arkets kolonne Faktureret har en for meget. | Hent fra e-conomic under Tal fra e-conomic for det fakturerede netto (fakturaer − kreditnotaer).",
    ],
    en: [
      "Invoiced in e-conomic | DKK 921,000.00 | Excl. VAT, e-conomic's project card | Read 4 min ago",
      "Difference | DKK 125,000.00 | The sheet says more",
      "The sheet says DKK 125,000.00 more invoiced than e-conomic. | Check whether an invoice is missing from the project in e-conomic, or whether the sheet's Faktureret column has one too many. | Read from e-conomic under Figures from e-conomic for the net invoiced (invoices − credit notes).",
    ],
    look: "warn",
  },
  {
    name: "economic-higher",
    data: () => data({ card: "1046000" }),
    read: true,
    absent: {
      da: ["Hent fra e-conomic under", "Projektkortet er hentet efter"],
      en: ["Read from e-conomic under", "The project card was read after"],
    },
    da: [
      "Faktureret i e-conomic | 1.200.000,00 kr. | Netto ekskl. moms, fakturaer − kreditnotaer | Hentet 2 min. siden",
      "Forskel | 154.000,00 kr. | e-conomic siger mere",
      "e-conomic siger 154.000,00 kr. mere faktureret end arket. | Se efter, om arkets kolonne Faktureret er bagud, eller om en faktura i e-conomic står på det forkerte projekt.",
    ],
    en: [
      "Invoiced in e-conomic | DKK 1,200,000.00 | Net excl. VAT, invoices − credit notes | Read 2 min ago",
      "Difference | DKK 154,000.00 | e-conomic says more",
      "e-conomic says DKK 154,000.00 more invoiced than the sheet. | Check whether the sheet's Faktureret column is behind, or whether an invoice in e-conomic is on the wrong project.",
    ],
    look: "warn",
  },
  {
    name: "not-paired",
    data: () => data({ card: null, paired: false }),
    da: [
      "Faktureret ifølge arket | 1.046.000,00 kr. | Faktureringsskema, ekskl. moms",
      "Faktureret i e-conomic | – | Projektet er ikke parret med et projekt i e-conomic.",
      "Forskel | – | Arket − e-conomic",
      "Ikke sammenlignet med e-conomic.",
    ],
    en: [
      "Invoiced in e-conomic | – | The project isn't paired with a project in e-conomic.",
      "Difference | – | Sheet − e-conomic",
      "Not compared with e-conomic.",
    ],
    look: "none",
  },
  {
    name: "not-read",
    data: () => data({ card: "missing:not-read", paired: false }),
    da: ["Faktureret i e-conomic | – | e-conomic blev ikke læst denne gang.", "Ikke sammenlignet med e-conomic."],
    en: ["Invoiced in e-conomic | – | e-conomic wasn't read this time.", "Not compared with e-conomic."],
    look: "none",
  },
  {
    name: "not-provided",
    data: () => data({ card: "missing:not-provided" }),
    da: ["Faktureret i e-conomic | – | e-conomic oplyser intet faktureret beløb for projektet.", "Ikke sammenlignet med e-conomic."],
    en: ["Invoiced in e-conomic | – | e-conomic gives no invoiced figure for the project.", "Not compared with e-conomic."],
    look: "none",
  },
  {
    name: "sheet-unknown",
    data: () => data({ card: "1046000", plan: { ...paymentPlan, invoiced: { state: "error" } } }),
    da: [
      "Faktureret ifølge arket | – | Arkets fakturerede i alt kan ikke læses.",
      "Faktureret i e-conomic | 1.046.000,00 kr. | Ekskl. moms, e-conomics projektkort | Hentet 4 min. siden",
      "Forskel | – | Arket − e-conomic",
      "Ikke sammenlignet med e-conomic.",
    ],
    en: ["Invoiced according to the sheet | – | The sheet's invoiced total can't be read.", "Not compared with e-conomic."],
    look: "none",
  },
  {
    // Read at 09:00, as the sheet; the list read again at 10:56, the card saying 60.000 more: the card's, never green.
    name: "read-older-than-card",
    data: () => data({ card: "1106000" }),
    read: true,
    answer: { ...invoicesRead, netInvoiced: "1046000", retrievedAt: "2026-12-15T09:00:00Z" },
    da: [
      "Faktureret i e-conomic | 1.106.000,00 kr. | Ekskl. moms, e-conomics projektkort | Hentet 4 min. siden",
      "Projektkortet er hentet efter fakturaerne i Tal fra e-conomic (hentet 2 timer siden), så tallet her er projektkortets. Hent igen i Tal fra e-conomic for fakturaerne.",
      "e-conomic siger 60.000,00 kr. mere faktureret end arket.",
    ],
    en: [
      "Invoiced in e-conomic | DKK 1,106,000.00 | Excl. VAT, e-conomic's project card | Read 4 min ago",
      "The project card was read after the invoices in Figures from e-conomic (read 2 hr ago), so the figure here is the card's. Read again in Figures from e-conomic for the invoices.",
      "e-conomic says DKK 60,000.00 more invoiced than the sheet.",
    ],
    absent: {
      da: ["Stemmer med e-conomic", "Hent fra e-conomic under Tal fra e-conomic"],
      en: ["Matches e-conomic", "Read from e-conomic under Figures from e-conomic"],
    },
    look: "warn",
  },
  {
    name: "not-connected",
    data: () => data({ live: "not-configured" }),
    da: ["Faktureret i e-conomic | – | e-conomic er ikke forbundet.", "Ikke sammenlignet med e-conomic."],
    en: ["Invoiced in e-conomic | – | e-conomic isn't connected.", "Not compared with e-conomic."],
    look: "none",
  },
  {
    name: "unreadable",
    data: () => data({ live: "token-readable-by-others" }),
    da: ["Faktureret i e-conomic | – | e-conomic kan ikke læses. Datakilder siger hvorfor.", "Ikke sammenlignet med e-conomic."],
    en: ["Invoiced in e-conomic | – | e-conomic can't be read. Data sources says why.", "Not compared with e-conomic."],
    absent: { da: ["ikke forbundet"], en: ["isn't connected"] },
    look: "none",
  },
  {
    name: "currency",
    data: () => data({ card: "1046000" }),
    read: true,
    answer: { ...invoicesRead, currency: "EUR" },
    da: ["Faktureret i e-conomic | – | e-conomic svarede i en anden valuta end kroner.", "Ikke sammenlignet med e-conomic."],
    en: ["Invoiced in e-conomic | – | e-conomic answered in a currency other than kroner.", "Not compared with e-conomic."],
    look: "none",
  },
  {
    name: "sheet-incomplete",
    data: () => data({ card: "1046000", plan: { ...paymentPlan, invoicedWithoutAmount: 1 } }),
    da: ["Faktureret ifølge arket | – | Fakturerede rækker på arket har intet beløb.", "Ikke sammenlignet med e-conomic."],
    en: ["Invoiced according to the sheet | – | Invoiced rows on the sheet have no amount.", "Not compared with e-conomic."],
    look: "none",
  },
];

const dir = process.argv[3];
for (const state of STATES) {
  for (const lang of ["da", "en"]) {
    for (const theme of ["dark", "light"]) {
      const where = `${state.name}, ${lang}, ${theme}`;
      const pg = await open(state.data(), { lang, theme, ...(state.answer ? { read: state.answer } : {}) });
      if (state.read) await readInvoices(pg, lang);
      const text = await textOf(pg, ".pp-reconcile");
      const missing = state[lang].filter((s) => !text.includes(s));
      check(`${where}: says what it should`, missing.length === 0, `missing ${JSON.stringify(missing)} in ${text}`);
      const present = (state.absent?.[lang] ?? []).filter((s) => text.includes(s));
      check(`${where}: says nothing it shouldn't`, present.length === 0, `${JSON.stringify(present)} in ${text}`);
      if (state.look === "none") {
        // Forskel's dash is a value to a screen reader: "ikke kendt", not nothing.
        const said = pg.locator(".pp-reconcile-figure").nth(2).locator(".sr-only");
        // None at all is a failed check, not a stopped suite.
        const heard = (await said.count()) === 1 ? await said.innerText() : "";
        check(
          `${where}: the difference's dash says "not known" to a screen reader`,
          heard === (lang === "da" ? "ikke kendt" : "not known"),
          heard,
        );
      }
      // A figure not known is never a 0: only the same state shows one, as its difference.
      const zeros = (text.match(/(^|[^\d.,])0[,.]00/g) ?? []).length;
      check(`${where}: never a 0 for a figure not known`, state.name === "same" ? zeros === 1 : zeros === 0, text);
      const look = await statusLook(pg);
      const right =
        state.look === "good"
          ? look.good && !look.warn && look.icon
          : state.look === "warn"
            ? look.warn && !look.good && look.icon
            : !look.good && !look.warn;
      check(`${where}: the status's colour comes with its icon and words (${state.look})`, right, JSON.stringify(look));
      const violations = await axeOver(pg);
      check(`${where}: axe finds nothing in the panel`, violations.length === 0, violations.join(" / "));
      if (dir) {
        // The section bar stays at the window's top and would lie over the panel in its picture.
        await pg.evaluate(() => document.querySelector(".section-bar")?.setAttribute("hidden", ""));
        await pg.locator(".payment-plan .pp-reconcile").screenshot({ path: `${dir}/reconcile-${state.name}-${lang}-${theme}.png` });
      }
      await pg.close();
    }
  }
}

// The section is named for a screen reader, and its status line is a live region, so a read of the invoices that
// changes it is said.
{
  const pg = await open(data({ card: "921000" }));
  const named = await pg.getByRole("region", { name: "Faktureret: arket mod e‑conomic" }).count();
  check("the comparison is a region named by its heading", named === 1, String(named));
  check("its status line is a live region", (await pg.locator(".pp-reconcile-says[role=status]").count()) === 1);
  await readInvoices(pg, "da");
  const after = await textOf(pg, ".pp-reconcile-says");
  check(
    "a read of the invoices replaces the card's figure in the comparison",
    after.startsWith("e-conomic siger 154.000,00 kr. mere faktureret end arket."),
    after,
  );
  await pg.close();
}

// Narrow: the three figures stack, and nothing runs out of its box.
{
  const pg = await open(data({ card: "921000" }), { width: 900 });
  const over = await pg.$$eval(".pp-reconcile, .pp-reconcile *", (els) =>
    els.filter((e) => !e.classList.contains("sr-only") && e.scrollWidth > e.clientWidth + 1).map((e) => e.className || e.tagName),
  );
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  check("at 900px nothing runs out of its box", over.length === 0 && !wide, over.join(","));
  if (dir) {
    await pg.evaluate(() => document.querySelector(".section-bar")?.setAttribute("hidden", ""));
    await pg.locator(".payment-plan").screenshot({ path: `${dir}/reconcile-panel-900-dark.png` });
  }
  await pg.close();
}

// The project's export: e-conomic's figure, its source and read time, and the difference, under the payment plan.
for (const lang of ["da", "en"]) {
  const pg = await open(data({ card: "921000" }), { lang });
  await pg
    .locator(".finances-head")
    .getByRole("button", { name: lang === "da" ? "Eksportér" : "Export" })
    .click();
  await pg.getByRole("menuitem", { name: lang === "da" ? "CSV-fil (.csv)" : "CSV file (.csv)" }).click();
  await pg.waitForFunction(() => window.__saved.length > 0);
  const [saved] = await pg.evaluate(() => window.__saved);
  const csv = saved.content.replace(/[  ]/g, " ");
  const want =
    lang === "da"
      ? [
          '"Faktureret i e-conomic";;921000;;;;;;"Fra e-conomic: ekskl. moms, projektkortet, hentet 2026-12-15 11:56."',
          '"Forskel (arket − e-conomic)";;125000;;;;;;"Arket siger 125.000,00 kr. mere faktureret end e-conomic.',
        ]
      : [
          '"Invoiced in e-conomic",,921000,,,,,,"From e-conomic: excl. VAT, its project card, read 2026-12-15 11:56."',
          '"Difference (sheet − e-conomic)",,125000,,,,,,"The sheet says DKK 125,000.00 more invoiced than e-conomic.',
        ];
  const absent = want.filter((w) => !csv.includes(w));
  check(`the export carries e-conomic's figure, its source and the difference (${lang})`, absent.length === 0, absent.join(" / "));
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" / "));
await browser.close();
console.log(results.join("\n"));
// Not process.exit: piped to run.mjs, the output (over 64 KB) would be cut before it is all written.
process.exitCode = results.some((r) => r.startsWith("FAIL")) ? 1 : 0;
