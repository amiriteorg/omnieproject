// Månedsafslutning (closes.rs, lib/closes.ts, lib/close-make.ts): a month is closed from Projekter after a confirmation that says what is kept, closed
// again as a restatement asked in its own words, and later set against: a project's page shows its forecast then and now with what
// the change came from, the list marks a project whose expected contribution is worse than at the close, and e-conomic read again
// for the closed months says whether its figures have changed, by the fingerprint the close kept. Danish and English, by the
// keyboard, and axe. Invented data only (tl-data.mjs: every sheet ends at 1.657.477,75 kr.; 038 sells for 2.310.000 kr., a
// contribution of 652.522,25 kr.; 039 has booked 2.050.000 kr. in e-conomic, which sets its forecast). The backend in the page keeps
// the closes as closes.rs does, revision, restatements and all; nothing is sent anywhere.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch, pressButton, TAB } from "./browser.mjs";
import { ai, p as portfolio, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
// Lines and a table's cells (which innerText parts with tabs) joined by " | ".
const flat = (s) =>
  s
    .split(/[\n\t]/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" | ")
    .replace(/[\u00a0\u202f\u2060]/g, " ");

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
/** axe's WCAG 2.2 A/AA rules over a part of the page, but colour contrast, which axe can't judge on the glass (axe-audit.mjs
 * measures it with the glass made solid). */
async function axeOn(pg, selector) {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async (sel) => {
    const r = await window.axe.run(
      { include: [[sel]] },
      {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        rules: { "color-contrast": { enabled: false } },
      },
    );
    return r.violations.map((v) => `${v.id}: ${v.nodes.length}`);
  }, selector);
}

/** e-conomic's answer for a project, up to `to`: costs by type and invoicing, as economic.rs answers. */
const economicAnswer = (to, late = false) => ({
  from: "2000-01-01",
  to,
  currency: "DKK",
  lines: [
    { number: "10", name: "Materialer", amount: late ? "412900.5" : "412500.5" },
    { number: "20", name: "Underentreprise", amount: "98000" },
  ],
  total: late ? "510900.5" : "510500.5",
  netInvoiced: "650000",
  invoiceCount: 3,
  retrievedAt: "2026-12-15T10:59:00Z",
});

/** The list, with a backend that keeps the closes as closes.rs does: a save names the revision it was made from and is refused
 * where the file has moved on, a close of a month that has one must restate its newest, and nothing kept is changed. */
async function open(lang = "da", start = { revision: 0, closes: [] }, key = null, edits = "read") {
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, l, kept, normal, late, fingerprintKey, editsAre]) => {
      localStorage.setItem("omnie.lang", l);
      localStorage.setItem("omnie.place", "projects");
      localStorage.removeItem("omnie.filter");
      window.__kept = kept;
      window.__saves = [];
      window.__asks = [];
      window.__late = false;
      // The fingerprints' key, as closes.rs keeps it apart from the closes and from the page: none until a close makes one (here,
      // from this test's random bytes, as Rust makes it from the OS's), never replaced. The page is told its id alone, and asks
      // for fingerprints (#62).
      window.__key = fingerprintKey;
      const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
      const answers = {
        closes_key_id: (args) => {
          if (!window.__key && args.create) {
            const take = (n) => crypto.getRandomValues(new Uint8Array(n));
            window.__key = { id: hex(take(8)), key: hex(take(32)) };
          }
          if (!window.__key) throw "closes-key-missing";
          return window.__key.id;
        },
        // As closes.rs makes one: an HMAC-SHA256 under the key kept, over the webview's fingerprint text.
        closes_fingerprint: async (args) => {
          if (!window.__key) throw "closes-key-missing";
          const bytes = Uint8Array.from(window.__key.key.match(/../g), (b) => Number.parseInt(b, 16));
          const k = await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
          const text = JSON.stringify([`omnie-close-fingerprint/${args.version}`, args.period, args.currency, ...args.values]);
          const mac = hex(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(text))));
          return { scheme: "hmac-sha256/1", keyId: window.__key.id, mac, count: args.values.length };
        },
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        commitments: () => ({ revision: 0, projects: {} }),
        // The budget edits: none, a file that can't be read, or a read that never answers.
        budget_edits: () =>
          editsAre === "unreadable"
            ? Promise.reject("budget-edits-unreadable")
            : editsAre === "pending"
              ? new Promise(() => {})
              : { edits: [] },
        // One month's file: that month's close and its restatements, and its own revision, one per save (as closes.rs keeps it).
        closes: (args) => {
          const month = window.__kept.closes.filter((c) => c.period === args.period);
          return { revision: month.length, closes: structuredClone(month) };
        },
        closes_save: (args) => {
          window.__saves.push(structuredClone(args));
          const closes = window.__kept.closes;
          if (args.base !== closes.filter((c) => c.period === args.close.period).length) throw "closes-changed";
          if (closes.some((c) => c.id === args.close.id)) throw "closes-immutable";
          const newest = closes.findLast((c) => c.period === args.close.period)?.id ?? null;
          if (args.close.restates !== newest) throw "close-not-newest";
          const madeAt = `${new Date().toISOString().slice(0, 19)}Z`;
          window.__kept = { revision: window.__kept.revision + 1, closes: [...closes, { ...args.close, madeAt }] };
          const month = window.__kept.closes.filter((c) => c.period === args.close.period);
          return { revision: month.length, closes: structuredClone(month) };
        },
        economic_project: (args) => {
          window.__asks.push(args);
          return { ...(window.__late ? late : normal), to: args.to };
        },
      };
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null),
        transformCallback: () => 0,
      };
    },
    [portfolio, settings, ai, lang, start, economicAnswer("2000-01-01"), economicAnswer("2000-01-01", true), key, edits],
  );
  await pg.goto(process.argv[2]);
  await pg.locator("table.list-table tbody tr").first().waitFor();
  await listsOwn(pg);
  return pg;
}

/** What is read with the list itself: the booked cost, up to today, of the three projects whose Budgetark and e-conomic don't agree
 * on it (the owner's decision of 2026-12-26). Off the record from here on, which is of what the closes ask for. */
async function listsOwn(pg) {
  await pg.waitForFunction(() => window.__asks.length >= 3, null, { timeout: 15_000 });
  const own = await pg.evaluate(() => window.__asks.splice(0));
  const said = own.map((a) => `${a.key} ${a.to}`).join(", ");
  if (said !== "plan:038 2026-12-15, plan:039 2026-12-15, plan:041 2026-12-15") {
    check("read with the list: only the projects the two don't agree on, up to today", false, said);
  }
}

const dialog = (pg) => pg.getByRole("alertdialog");
const status = async (pg) => flat(await pg.locator(".close-status").innerText());
const waitForStatus = (pg, text) =>
  pg
    .waitForFunction((t) => document.querySelector(".close-status")?.textContent?.includes(t), text, { timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
const toProject = async (pg, number) => {
  await pg.locator("table.list-table tbody tr", { hasText: number }).getByRole("button").first().click();
  await pg.locator(".crumbs").waitFor();
};
const toList = async (pg, name = "Projekter") => {
  await pg.locator("nav.crumbs").getByRole("button", { name }).click();
  await pg.locator("table.list-table tbody tr").first().waitFor();
};
const noteOn = async (pg, number) =>
  flat(
    (await pg.locator("table.list-table tbody tr", { hasText: number }).locator(".status-close-worse").allInnerTexts()).join(" "),
  ).replace(/^: \| /, "");

let firstClose = null;
let fingerprintKey = null;
{
  const pg = await open();
  const button = pg.getByRole("button", { name: "Afslut måned", exact: true });
  check("Projekter offers Afslut måned", (await button.count()) === 1);
  check("before any close, no project has a close note on the list", (await pg.locator(".status-close-worse").count()) === 0);

  // Opened from the keyboard.
  await button.focus();
  await pg.keyboard.press("Enter");
  await dialog(pg).waitFor();
  const said = flat(await dialog(pg).innerText());
  check("the dialog asks to close a month", said.startsWith("Afslut en måned"), said.slice(0, 80));
  const select = dialog(pg).getByLabel("Måned");
  check("the month just ended is chosen", (await select.inputValue()) === "2026-11", await select.inputValue());
  const options = await select.locator("option").allInnerTexts();
  check(
    "only the month just ended and this one may be chosen",
    options.length === 2 && options[0] === "december 2026 (denne måned)" && options[1] === "november 2026",
    options.slice(0, 3).join(", "),
  );
  // The audit of 2026-12-21 (money 11): the dialog was about 150 words. It says it in a line each now, the whole of it
  // one press away under Hvad gemmes?.
  check(
    "it says in a line each what is kept, from e-conomic only a fingerprint, on this computer only",
    // The day of the figures in the line, the month they go under on the button (28 December 2026: fewer words).
    said.includes("Tallene, som de står 15. december 2026") &&
      said.endsWith("Afslut november 2026") &&
      said.includes("Prognose, budget, omsætning og disponeringer for 7 projekter") &&
      said.includes("Fra e-conomic kun et fingeraftryk, aldrig beløbene") &&
      said.includes("Kun på denne computer, sendes ingen steder"),
    said,
  );
  check("and that a close can't be changed afterwards", said.includes("Kan ikke ændres i Omnie bagefter"));
  const before = flat(await dialog(pg).locator(".close-what").innerText());
  // Words only: flat() marks each line's end with a "|".
  const words = before.split(" ").filter((w) => /[\p{L}\d]/u.test(w)).length;
  check("what it says before Hvad gemmes? is 50 words or fewer", words <= 50, `${words} words: ${before}`);
  await dialog(pg)
    .getByText("Hvad gemmes?", { exact: true })
    .click({ timeout: 2000 })
    .catch(() => {});
  const whole = flat(await dialog(pg).innerText());
  check(
    "Hvad gemmes? says the whole of it: each figure kept, and what the fingerprint is",
    whole.includes("For hvert af de 7 projekter på listen gemmer afslutningen prognosens (Hvor ender vi?) forventede omkostning") &&
      whole.includes("Budgetarkets budget og godkendte omsætning") &&
      whole.includes("åbne disponeringer") &&
      whole.includes("kun et fingeraftryk af tallene til og med november 2026") &&
      whole.includes("aldrig beløbene"),
    whole,
  );
  const axeDialog = await axeOn(pg, ".close-dialog");
  check("axe finds nothing in the dialog", axeDialog.length === 0, axeDialog.join(", "));
  check(
    "the focus is in the dialog",
    await pg.evaluate(() => document.querySelector(".close-dialog")?.contains(document.activeElement) ?? false),
  );

  // Escape: nothing is read or kept, and the focus is back on the button.
  await pg.keyboard.press("Escape");
  await dialog(pg).waitFor({ state: "detached" });
  check("Escape closes nothing: nothing read, nothing kept", (await pg.evaluate(() => window.__saves.length + window.__asks.length)) === 0);
  check(
    "and the focus is back on Afslut måned",
    await pg
      .waitForFunction(() => document.activeElement?.textContent?.trim() === "Afslut måned", null, { timeout: 5000 })
      .then(() => true)
      .catch(() => false),
  );

  // Closed by the keyboard: the month's select, then Tab to the action.
  await pg.keyboard.press("Enter");
  await dialog(pg).waitFor();
  await dialog(pg).getByLabel("Måned").focus();
  await pg.keyboard.press(TAB);
  await pg.keyboard.press(TAB);
  const onAction = await pg.evaluate(() => document.activeElement?.textContent?.trim());
  check("Tab from the month reaches Afslut november 2026", onAction === "Afslut november 2026", onAction);
  await pg.keyboard.press("Enter");
  check("it says the close is kept", await waitForStatus(pg, "Afslutningen af november 2026 er gemt."), await status(pg));
  // The audit of 2026-12-21 (money 4): Afslut måned was disabled while the close was made, so the focus fell to the page,
  // and stayed there. Radix gives the focus back a task after the dialog is gone (FocusScope's unmount runs in a timeout),
  // and by then the status can already say the close is kept: read at once, the focus was still on the page for a few
  // milliseconds (a timeline: the dialog gone and "gemt" said at 102ms with the focus on BODY, on Afslut måned at 106ms),
  // which failed CI's webview job twice (#167, #175). So it waits for the focus, as Escape's check above does; a button
  // disabled again would still never get it back.
  check(
    "closed, the focus is back on Afslut måned",
    await pg
      .waitForFunction(() => document.activeElement?.textContent?.trim() === "Afslut måned", null, { timeout: 5000 })
      .then(() => true)
      .catch(() => false),
    await pg.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.textContent?.trim().slice(0, 40)}`),
  );
  const asks = await pg.evaluate(() => window.__asks);
  check(
    "e-conomic is read for each paired project, up to the month's last day",
    asks.length === 5 && asks.every((a) => a.to === "2026-11-30") && asks.map((a) => a.key).includes("plan:036"),
    JSON.stringify(asks),
  );
  const saves = await pg.evaluate(() => window.__saves);
  firstClose = saves[0]?.close;
  const p038 = firstClose?.projects.find((p) => p.key === "plan:038");
  const p039 = firstClose?.projects.find((p) => p.key === "plan:039");
  const p044 = firstClose?.projects.find((p) => p.key === "plan:044");
  check(
    "the close is November's first, of every project on the list, from the revision read",
    saves.length === 1 &&
      saves[0].base === 0 &&
      firstClose.period === "2026-11" &&
      firstClose.restates === null &&
      firstClose.projects.length === 7,
    JSON.stringify(saves.map((s) => [s.base, s.close.period, s.close.restates])),
  );
  check(
    "it keeps Omnie's own figures: the forecast, the budget, the revenue, and no status",
    p038?.expectedCost.known === "1657477.75" &&
      p038.expectedResult.known === "652522.25" &&
      p038.revenue.known === "2310000" &&
      p038.budget.known === "1520000" &&
      !("status" in p038),
    JSON.stringify(p038)?.slice(0, 300),
  );
  check(
    "a forecast e-conomic's booked cost set is kept as missing with why, never as an amount",
    p039?.expectedCost.missing === "economic-figure" && p039.expectedResult.missing === "economic-figure",
    JSON.stringify(p039?.expectedCost),
  );
  fingerprintKey = await pg.evaluate(() => window.__key);
  check(
    "from e-conomic, a keyed fingerprint: its scheme, the key's id, a MAC and a count, and nothing for a project that isn't paired",
    p038?.economic?.fingerprint?.scheme === "hmac-sha256/1" &&
      p038.economic.fingerprint.keyId === fingerprintKey?.id &&
      !("key" in p038.economic.fingerprint) &&
      /^[0-9a-f]{64}$/.test(p038.economic.fingerprint.mac ?? "") &&
      p038.economic.fingerprint.count === 5 &&
      p044?.economic === null,
    JSON.stringify(p038?.economic),
  );
  check(
    "the key was made once, on this computer, and is never in the close",
    /^[0-9a-f]{64}$/.test(fingerprintKey?.key ?? "") && !JSON.stringify(firstClose).includes(fingerprintKey.key),
  );
  const text = JSON.stringify(firstClose);
  check(
    "no amount of e-conomic's is in the close: not its cost types, invoicing or booked cost",
    !["412500.5", "510500.5", "650000", "2050000", "1120000", "1290000"].some((a) => text.includes(a)),
  );
  check("nor a name", !text.includes("Østerbrogade") && !text.includes("Eksempel"));

  // Closing November again: asked as a restatement, in its own words.
  await button.click();
  await dialog(pg).waitFor();
  const again = flat(await dialog(pg).innerText());
  check(
    "closing the month again is asked as a restatement that replaces it and keeps the earlier unchanged",
    again.startsWith("Afslut november 2026 igen?") &&
      again.includes("Måneden blev afsluttet 15. december 2026") &&
      again.includes("erstatter den som den, der sammenlignes med") &&
      again.includes("Den tidligere afslutning gemmes uændret"),
    again.slice(0, 300),
  );
  await dialog(pg).getByRole("button", { name: "Afslut november 2026 igen" }).click();
  check(
    "it says the new close is kept, and the earlier unchanged",
    await waitForStatus(pg, "Den nye afslutning af november 2026 er gemt. Den tidligere er gemt uændret."),
    await status(pg),
  );
  const kept = await pg.evaluate(() => window.__kept);
  check(
    "the restatement names the close it replaces, and that close is kept as it was",
    kept.closes.length === 2 &&
      kept.closes[1].restates === kept.closes[0].id &&
      JSON.stringify(kept.closes[0].projects) === JSON.stringify(firstClose.projects),
    JSON.stringify(kept.closes.map((c) => [c.id, c.restates])),
  );
  // Choosing December, this month, which has no close: the plain wording again.
  await button.click();
  await dialog(pg).waitFor();
  await dialog(pg).getByLabel("Måned").selectOption("2026-12");
  const december = flat(await dialog(pg).innerText());
  check(
    "a month without a close is asked plainly",
    december.startsWith("Afslut en måned") && (await dialog(pg).getByRole("button", { name: "Afslut december 2026" }).count()) === 1,
  );
  await pg.keyboard.press("Escape");
  await pg.close();
}

// The last close, as if made when 038's line Bonus had a budget of 9.081 kr. (10.000 kr. less) and 041 wasn't on the list: 038's
// forecast was 10.000 kr. lower then, and its contribution 10.000 kr. better.
const earlier = structuredClone(firstClose);
const was038 = earlier.projects.find((p) => p.key === "plan:038");
// Bonus is the sheet's last line; a close names lines by a hash of their number and name.
was038.lines = was038.lines.map((l, i, all) => (i === all.length - 1 ? [l[0], "9081"] : l));
was038.budget = { known: "1510000" };
was038.expectedCost = { known: "1647477.75" };
was038.expectedResult = { known: "662522.25" };
was038.ratio = { known: "28.7" };
earlier.projects = earlier.projects.filter((p) => p.key !== "plan:041");
const start = { revision: 1, closes: [{ ...earlier, madeAt: "2026-12-01T08:00:00Z" }] };

{
  const pg = await open("da", start, fingerprintKey);
  const note = await noteOn(pg, "038");
  check(
    "the list marks a project worse than at the last close, by how much and since which close",
    note === "10.000,00 kr. ringere end ved afslutningen af november 2026",
    note,
  );
  check(
    "and only that one",
    (await pg.locator(".status-close-worse").count()) === 1,
    String(await pg.locator(".status-close-worse").count()),
  );

  await toProject(pg, "038");
  const section = pg.locator(".since-close");
  const shown = flat(await section.innerText());
  check(
    "038's page shows the change since the last close: the close, and its forecast then and now",
    shown.startsWith("Siden sidste månedsafslutning") &&
      shown.includes("Afslutningen af november 2026, lavet 1. december 2026") &&
      shown.includes("Forventet omkostning | 1.647.477,75 kr. | 1.657.477,75 kr. | +10.000,00 kr.") &&
      shown.includes("Forventet dækningsbidrag | 662.522,25 kr. | 652.522,25 kr. | −10.000,00 kr.") &&
      shown.includes("Dækningsgrad | 28,7 % | 28,2 % | −0,5 point"),
    shown,
  );
  check(
    "split into what Omnie can say: the budget revised, the commitments, and e-conomic and the rest",
    shown.includes("Budget revideret | +10.000,00 kr.") &&
      shown.includes("Disponeret ændret | 0,00 kr.") &&
      shown.includes("e-conomic og andet (bogført siden m.m.) | 0,00 kr."),
    shown,
  );
  const axeSection = await axeOn(pg, ".since-close");
  check("axe finds nothing in the section", axeSection.length === 0, axeSection.join(", "));

  // e-conomic read again for the closed months: the same figures, then a late posting in November.
  const compareButton = section.getByRole("button", { name: "Sammenlign med e-conomic" });
  check("it offers to compare with e-conomic, not reading it until asked", (await pg.evaluate(() => window.__asks.length)) === 0);
  await compareButton.focus();
  await pg.keyboard.press("Enter");
  await section.locator(".fingerprint-same").waitFor({ timeout: 15_000 });
  // The audit of 2026-12-21 (money 4): the button was disabled while reading, so the focus fell to the page.
  check(
    "compared, the focus is still on Sammenlign med e-conomic",
    await compareButton.evaluate((e) => e === document.activeElement),
    await pg.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.textContent?.trim().slice(0, 40)}`),
  );
  check(
    "the same figures for the period: unchanged",
    flat(await section.locator(".since-close-said").innerText()) === "e-conomics tal for perioden er uændrede siden afslutningen.",
  );
  const asked = await pg.evaluate(() => window.__asks);
  check(
    "read for the closed months only, up to November's last day, never today's running totals",
    asked.length === 1 && asked[0].key === "plan:038" && asked[0].to === "2026-11-30",
    JSON.stringify(asked),
  );
  await pg.evaluate(() => {
    window.__late = true;
  });
  await pressButton(compareButton);
  await section.locator(".fingerprint-changed").waitFor({ timeout: 15_000 });
  const flagged = flat(await section.locator(".since-close-said").innerText());
  check(
    "a late posting in the closed months is flagged",
    flagged ===
      "e-conomics tal for perioden er ændret siden afslutningen. | En ny afslutning af november 2026 ville gemme tallene, som de står i dag; den tidligere gemmes uændret.",
    flagged,
  );

  // 039: its forecast was e-conomic's booked cost, so the close didn't keep it.
  await toList(pg);
  await toProject(pg, "039");
  const s039 = flat(await pg.locator(".since-close").innerText());
  check(
    "a forecast not kept says why, and the change isn't guessed",
    s039.includes("Forventet omkostning | Ikke gemt: e-conomics bogførte omkostning satte den") &&
      s039.includes("e-conomic og andet (bogført siden m.m.) | kan ikke regnes"),
    s039,
  );
  // 041 wasn't in the close.
  await toList(pg);
  await toProject(pg, "041");
  check(
    "a project that wasn't in the close says so",
    flat(await pg.locator(".since-close").innerText()).includes("Projektet var ikke med i afslutningen af november 2026."),
  );
  // 044 isn't paired: nothing to compare with in e-conomic.
  await toList(pg);
  await toProject(pg, "044");
  check(
    "a project not paired with e-conomic has nothing to compare there",
    (await pg.locator(".since-close").getByRole("button", { name: "Sammenlign med e-conomic" }).count()) === 0,
  );
  await pg.close();
}

// What a close reads besides the list (the review of #50): not offered while the budget edits are still being read, and with them
// unreadable, the figures they go into are kept as missing with why, never with the edits as 0.
{
  const pg = await open("da", undefined, null, "pending");
  await pg.waitForTimeout(500);
  check(
    "while the budget edits are still being read, no close is offered",
    (await pg.getByRole("button", { name: "Afslut måned", exact: true }).count()) === 0,
  );
  await pg.close();
}
{
  const pg = await open("da", undefined, null, "unreadable");
  await pg.getByRole("button", { name: "Afslut måned", exact: true }).click();
  await dialog(pg).getByRole("button", { name: "Afslut november 2026" }).click();
  await waitForStatus(pg, "Afslutningen af november 2026 er gemt.");
  const kept038 = (await pg.evaluate(() => window.__saves))[0]?.close.projects.find((p) => p.key === "plan:038");
  check(
    "with the budget edits unreadable, the close keeps the edits, the budget and the forecast as missing with why",
    kept038?.edited?.missing === "budget-edits-unreadable" &&
      kept038.budget.missing === "budget-edits-unreadable" &&
      kept038.expectedCost.missing === "budget-edits-unreadable" &&
      kept038.revenue.known === "2310000",
    JSON.stringify(kept038)?.slice(0, 300),
  );
  await pg.close();
}

// Without the key the close's fingerprints were made with (a new computer, a cleared keychain): it can't be compared, said so, and
// never "changed".
{
  const pg = await open("da", start, null);
  await toProject(pg, "038");
  const section = pg.locator(".since-close");
  await section.getByRole("button", { name: "Sammenlign med e-conomic" }).click();
  await section.locator(".fingerprint-no-key").waitFor({ timeout: 15_000 });
  const said = flat(await section.locator(".since-close-said").innerText());
  check(
    "with no key on this computer: kan ikke sammenlignes, nøglen findes ikke, never ændret",
    said === "Fingeraftrykket kan ikke sammenlignes: nøglen til fingeraftrykket findes ikke på denne computer." && !said.includes("ændret"),
    said,
  );
  check("and e-conomic isn't read for nothing", (await pg.evaluate(() => window.__asks.length)) === 0);
  check("nor is a key made by looking", (await pg.evaluate(() => window.__key)) === null);
  await pg.close();
}
{
  const other = { id: "0f1e2d3c4b5a6978", key: "22".repeat(32) };
  const pg = await open("en", start, other);
  await toProject(pg, "038");
  const section = pg.locator(".since-close");
  await section.getByRole("button", { name: "Compare with e-conomic" }).click();
  await section.locator(".fingerprint-no-key").waitFor({ timeout: 15_000 });
  check(
    "with another key, in English: can't be compared",
    flat(await section.locator(".since-close-said").innerText()) ===
      "The fingerprint can't be compared: the key to the fingerprint isn't on this computer.",
  );
  await pg.close();
}
// A close made by a newer Omnie than this one (the third review of #50): its figures and its fingerprint are by a rule this version
// doesn't have, so the comparison says so, and e-conomic isn't read to recheck it.
{
  const newer = structuredClone(start);
  // This version's own is 2 (lib/closes.ts, CALCULATION).
  newer.closes[0].calculation = 3;
  const pg = await open("da", newer, fingerprintKey);
  await toProject(pg, "038");
  const section = pg.locator(".since-close");
  check(
    "a close from a newer version says its figures may be worked out in a way this one doesn't know",
    flat(await section.locator(".since-close-newer").innerText()).startsWith("Afslutningen er lavet med en nyere version af Omnie"),
  );
  await section.getByRole("button", { name: "Sammenlign med e-conomic" }).click();
  await section.locator(".fingerprint-newer").waitFor({ timeout: 15_000 });
  check(
    "and its fingerprint isn't rechecked, said so, with nothing read from e-conomic",
    flat(await section.locator(".fingerprint-newer").innerText()) ===
      "Afslutningen er lavet med en nyere version af Omnie, så e-conomics tal kan ikke tjekkes mod den her. Opdatér Omnie." &&
      (await pg.evaluate(() => window.__asks.length)) === 0,
  );
  await pg.close();
}

// English.
{
  const pg = await open("en", start, fingerprintKey);
  check(
    "in English the list says it too",
    (await noteOn(pg, "038")) === "DKK 10,000.00 worse than at the November 2026 close",
    await noteOn(pg, "038"),
  );
  await pg.getByRole("button", { name: "Close month", exact: true }).click();
  await dialog(pg).waitFor();
  const said = flat(await dialog(pg).innerText());
  check(
    "the dialog, asked as a restatement of November",
    said.startsWith("Close November 2026 again?") &&
      said.includes("never the amounts") &&
      said.includes("Can't be changed in Omnie afterwards") &&
      (await dialog(pg).getByRole("button", { name: "Close November 2026 again" }).count()) === 1,
    said.slice(0, 200),
  );
  await pg.keyboard.press("Escape");
  await toProject(pg, "038");
  const section = pg.locator(".since-close");
  const shown = flat(await section.innerText());
  check(
    "and the page's section",
    shown.startsWith("Since the last monthly close") &&
      shown.includes("Expected cost | DKK 1,647,477.75 | DKK 1,657,477.75 | +DKK 10,000.00") &&
      shown.includes("Budget revised | +DKK 10,000.00"),
    shown,
  );
  await pg.evaluate(() => {
    window.__late = true;
  });
  await section.getByRole("button", { name: "Compare with e-conomic" }).click();
  await section.locator(".fingerprint-changed").waitFor({ timeout: 15_000 });
  check(
    "and the flag",
    flat(await section.locator(".fingerprint-changed").innerText()) === "e-conomic's figures for the period have changed since the close.",
  );
  const axeEn = await axeOn(pg, ".since-close");
  check("axe finds nothing in the English section", axeEn.length === 0, axeEn.join(", "));
  await pg.close();
}

// A month's file that can't be read (the third review of #50): named in a banner, left as it is, and the other months still used: the
// last close, November's, is still set against on the list.
{
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, kept]) => {
      localStorage.setItem("omnie.lang", "da");
      localStorage.setItem("omnie.place", "projects");
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        commitments: () => ({ revision: 0, projects: {} }),
        closes: (args) => {
          if (args.period === "2026-10") throw "closes-unreadable";
          const month = kept.closes.filter((c) => c.period === args.period);
          return { revision: month.length, closes: month };
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [portfolio, settings, ai, start],
  );
  await pg.goto(process.argv[2]);
  await pg.locator("table.list-table tbody tr").first().waitFor();
  await pg.locator(".closes-unreadable").waitFor();
  check(
    "a month's file that can't be read is named in a banner, the other months used",
    flat(await pg.locator(".closes-unreadable").innerText()).startsWith("Filen closes-2026-10.json med månedsafslutninger kan ikke læses"),
    flat(await pg.locator(".closes-unreadable").innerText()),
  );
  check(
    "and November's close is still set against on the list",
    (await noteOn(pg, "038")) === "10.000,00 kr. ringere end ved afslutningen af november 2026",
    await noteOn(pg, "038"),
  );
  await pg.close();
}

// November's file can't be read and October's close can (the fourth review of #50): what is compared against is said, beside the
// comparison and on the list's note, never October passed off as the last close.
{
  const october = structuredClone(start);
  october.closes[0].period = "2026-10";
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, kept]) => {
      localStorage.setItem("omnie.lang", "da");
      localStorage.setItem("omnie.place", "projects");
      // From the start: the check looks for it before the first is asked.
      window.__asks = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        commitments: () => ({ revision: 0, projects: {} }),
        closes: (args) => {
          if (args.period === "2026-11") throw "closes-unreadable";
          const month = kept.closes.filter((c) => c.period === args.period);
          return { revision: month.length, closes: month };
        },
        economic_project: (args) => {
          window.__asks.push(args);
          throw "economic-unavailable";
        },
        closes_key_id: () => {
          throw "closes-key-missing";
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [portfolio, settings, ai, october],
  );
  await pg.goto(process.argv[2]);
  await pg.locator("table.list-table tbody tr").first().waitFor();
  await listsOwn(pg);
  const note = await noteOn(pg, "038");
  check(
    "with November unreadable, the list's note says it is set against October",
    note ===
      "10.000,00 kr. ringere end ved afslutningen af oktober 2026 | Afslutningen af november 2026 kan ikke læses, så der sammenlignes med oktober 2026.",
    note,
  );
  // Closing November, whose file can't be read: refused at once, the file named, nothing read from e-conomic.
  await pg.getByRole("button", { name: "Afslut måned", exact: true }).click();
  await dialog(pg).waitFor();
  const refusal = flat(await dialog(pg).innerText());
  check(
    "closing a month whose file can't be read is refused at once, naming the file",
    refusal.includes("Filen closes-2026-11.json med afslutningerne af november 2026 kan ikke læses") &&
      (await dialog(pg).getByRole("button", { name: "Afslut november 2026" }).isDisabled()),
    refusal.slice(0, 300),
  );
  await dialog(pg).getByRole("button", { name: "Afslut november 2026" }).click({ force: true });
  await pg.waitForTimeout(300);
  check("and nothing is read from e-conomic for it", (await pg.evaluate(() => window.__asks.length)) === 0);
  await pg.keyboard.press("Escape");
  await toProject(pg, "038");
  const said = flat(await pg.locator(".since-close-later-unreadable").innerText());
  check(
    "and the project's comparison says so beside it",
    said === "Afslutningen af november 2026 kan ikke læses, så der sammenlignes med oktober 2026.",
    said,
  );
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
