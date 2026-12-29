// Underentreprenører (module 8) in the demo build (`vite --mode demo`), on the fixed clock (Tuesday 15 December 2026):
// the place from the sidebar, its key figures, the invoices to decide in order with what Omnie finds on each; approving
// one for what the work justifies (an amount over the invoice refused); holding one with Enter (no reason refused),
// Fortryd, and Escape back on its button; lifting a hold; judging the progress where nothing measures it; registering an
// invoice (its number taken, 0, the due date following the date) and a subcontract (its stade part offered); a firm opened
// on its invoices and changed; the export as CSV and a workbook; English in a narrow window; and axe-core's WCAG 2.2 A and
// AA rules, light and dark. Invented data only. Not part of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/subcontracts-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";
import { headlineDa } from "./headline.mjs";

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
const toPlace = async (pg, name = "Underentreprenører") => {
  await pg.getByRole("button", { name }).first().click();
  await pg.locator(".ue-decisions").waitFor({ timeout: 15_000 });
};
// A dialog fading in measures as faded text (1.66:1 at 15ms, the run of 2026-12-21): axe waits for every animation
// that ends, as axe-audit's settle does. One still running after 2s is a finding of its own.
const audit = async (pg) => {
  const late = await pg.evaluate(async () => {
    const ending = document.getAnimations().filter(
      // The line that runs out under Fortryd is a clock, not a way in: nothing waits for it.
      (a) => Number.isFinite(a.effect?.getComputedTiming().endTime) && a.animationName !== "run-out",
    );
    const done = Promise.all(ending.map((a) => a.finished.catch(() => null))).then(() => "done");
    return (await Promise.race([done, new Promise((r) => setTimeout(r, 2000, "late"))])) === "late";
  });
  if (late) return ["an animation still running 2s on"];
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
const lines = async (pg) => (await pg.locator(".ue-decisions li.decision").allInnerTexts()).map(flat);
/** An invoice's line. It says the number alone; that it is an invoice, and its date, are in the number's tooltip. */
const line = (pg, number) => pg.locator(".ue-decisions li.decision").filter({ has: pg.locator(`[title^="Faktura ${number} · "]`) });
/** The invoices' numbers in the list to decide, in its order. */
const numbers = (pg) =>
  pg
    .locator(".ue-decisions li.decision")
    .evaluateAll((lis) => lis.map((li) => li.querySelector('[title^="Faktura "]')?.title.match(/^Faktura (\S+) · /)?.[1] ?? "?"));
/** The sentence that leads the page, its no-break spaces made plain. */
const answer = async (pg) => flat(await pg.locator(".ue-says-text").innerText());
/** How many firms the page lists, and how many invoices wait to be decided, those held apart. */
const firms = (pg) => pg.locator(".ue-firms tbody button[aria-expanded]").count();
const toDecide = (pg) => pg.locator(".ue-waiting > li.decision").count();
const said = async (pg) =>
  flat(await pg.locator(".subcontracts .banner[role=status], .subcontracts .banner[role=alert]").first().innerText());
const kpi = async (pg) =>
  flat(await pg.locator(".subcontracts [aria-label='Nøgletal for underentreprenører'], .subcontracts dl").first().innerText());
const focused = (pg) => pg.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "");
const firmRow = (pg, name) => pg.locator(".ue-firms tbody tr").filter({ hasText: name }).first();
/** The invoice whose line holds the focus, on one of its buttons, or what has the focus where that isn't so. */
const focusedLine = (pg) =>
  pg.evaluate(() => {
    const at = document.activeElement;
    const li = at?.tagName === "BUTTON" ? at.closest(".ue-decisions li.decision") : null;
    return li
      ? (li.querySelector('[title^="Faktura "]')?.title.match(/^Faktura (\S+) · /)?.[1] ?? "?")
      : `${at?.tagName ?? "none"} ${at?.textContent?.slice(0, 40) ?? ""}`;
  });
/** The invoice after `number` in the list to decide, or the one before where it is the last. */
const nextAfter = async (pg, number) => {
  const all = await numbers(pg);
  const at = all.indexOf(number);
  return all[at + 1] ?? all[at - 1] ?? null;
};

// ── The place: its figures and what is to decide, in order ─────────────────────────────────────────────────────────
{
  const pg = await page();
  await toPlace(pg);
  check(
    "Underentreprenører opens from the sidebar, its heading and its answer, over six firms and five invoices to decide",
    (await pg.getByRole("heading", { level: 1, name: "Underentreprenører" }).count()) === 1 &&
      (await answer(pg)) === "336 t kr. til beslutning · 1 forfalden" &&
      (await firms(pg)) === 6 &&
      (await toDecide(pg)) === 5,
    `${await answer(pg)} | ${await firms(pg)} | ${await toDecide(pg)}`,
  );
  const figures = await kpi(pg);
  check(
    "its key figures: to decide, beyond the work, held, held back",
    figures === "Til beslutning 336.000,00 kr. Over stade 25.510,00 kr. Holdt 90.000,00 kr. Tilbageholdt 51.555,56 kr.",
    figures,
  );
  const all = await lines(pg);
  const order = await numbers(pg);
  check(
    "to decide: the overdue first, then by due date, the held last",
    order.join(" ") === "KF-131 S-5602 NA-2077 EP-9080 GA-77 KF-118",
    order.join(" "),
  );
  check("one overdue says so", (all[0] ?? "").includes("KF-131 · 3 dage over"), all[0]);
  // A due date's colour comes with an icon, never alone: overdue in the bad colour, soon in the warning one.
  const icons = await pg
    .locator(".ue-decisions li.decision")
    .evaluateAll((lis) =>
      lis.map((li) =>
        [...li.querySelectorAll(".text-bad, .text-warn, .state-chip")]
          .filter((e) => /forfal|dage over|om \d+ dage/.test(e.textContent ?? ""))
          .map((e) => e.querySelectorAll("svg").length),
      ),
    );
  // KF-131 overdue, and the three due within the week: S-5602, NA-2077 and KF-118, held.
  check(
    "each due date in colour has its icon",
    icons.map((n) => n.length).join("") === "111001" && icons.flat().every((n) => n === 1),
    JSON.stringify(icons),
  );
  const na = flat(await line(pg, "NA-2077").innerText());
  check(
    "one beyond the work says by how much, what the firm claims against the stade, and what may be approved",
    na.includes("Stade 95 % for Opgang A ved udgangen af november 2026") &&
      na.includes("25.510 kr. over stade") &&
      na.includes("Firmaet 100 %, stade 95 %") &&
      na.includes("Kan godkendes: 169.490") &&
      na.includes("Godkend 169.490"),
    na,
  );
  const s = flat(await line(pg, "S-5602").innerText());
  check(
    "one judged by the office says so, and what was approved before",
    s.includes("Kontorets vurdering: 75 %") && s.includes("72.000 kr. i alt, 48.000 kr. godkendt før"),
    s,
  );
  // Drawn as well as said: the invoice against its firm's contract in one bar: what was invoiced before it, this one, the
  // part of it beyond the work in the warning colour, as the words that say it (the audit of 2026-12-21, charts 7: it was
  // red, the words amber), and a mark where what the work justifies ends. How it was judged, and the amounts behind the
  // bar, are under the pointer, and a screen reader's (sr-only); the drawing is hidden from it.
  const drawn = async (number) =>
    line(pg, number).evaluate((li) => {
      const plain = (s) => s.replace(/[\s\u00a0\u202f]+/g, " ").trim();
      const bar = li.querySelector(".invoice-bar");
      if (!bar || !bar.checkVisibility()) return { bar: null };
      const parts = [...bar.querySelectorAll("[data-part]")].map((s) => ({
        part: s.getAttribute("data-part"),
        // The mark's place along the contract; the others' length of it.
        at: Number.parseFloat(s.style.width || s.style.left),
        warn: s.classList.contains("bg-warn"),
        red: s.classList.contains("bg-bad"),
      }));
      const words = [...bar.children].at(-1);
      return {
        bar: parts,
        of: Object.fromEntries(parts.map((p) => [p.part, p.at])),
        hidden: bar.getAttribute("aria-hidden"),
        asked: bar.title.split("\n").map(plain),
        says: words?.classList.contains("text-warn") ? plain(words.textContent ?? "") : "",
      };
    });
  /** `x` of a contract of `whole`, as the bar draws it: within a tenth of a percent. */
  const share = (at, x, whole) => Math.abs(at - (x / whole) * 100) < 0.1;
  const sDrawn = await drawn("S-5602");
  check(
    "drawn: 48.000 before and 24.000 now of a contract of 96.000, up to the mark at the 72.000 justified, nothing beyond it",
    sDrawn.bar?.map((p) => p.part).join(" ") === "before now done" &&
      sDrawn.hidden === "true" &&
      share(sDrawn.of.before, 48_000, 96_000) &&
      share(sDrawn.of.now, 24_000, 96_000) &&
      share(sDrawn.of.done, 72_000, 96_000) &&
      sDrawn.says === "" &&
      !sDrawn.bar.some((x) => x.red || x.warn) &&
      sDrawn.asked.join(" | ") === "Kontorets vurdering: 75 % | Arbejdet berettiger 72.000 kr. i alt, 48.000 kr. godkendt før",
    JSON.stringify(sDrawn),
  );
  const naDrawn = await drawn("NA-2077");
  check(
    "drawn: 205.000 before, 169.490 up to the mark, and the 25.510 beyond the work in the warning colour, never red, and said",
    naDrawn.bar?.map((p) => p.part).join(" ") === "before now beyond done" &&
      share(naDrawn.of.before, 205_000, 438_000) &&
      share(naDrawn.of.now, 169_490, 438_000) &&
      share(naDrawn.of.beyond, 25_510, 438_000) &&
      share(naDrawn.of.done, 374_490, 438_000) &&
      naDrawn.bar
        .filter((x) => x.warn)
        .map((x) => x.part)
        .join() === "beyond" &&
      !naDrawn.bar.some((x) => x.red) &&
      naDrawn.says === "25.510 kr. over stade" &&
      naDrawn.asked[0] === "Stade 95 % for Opgang A ved udgangen af november 2026",
    JSON.stringify(naDrawn),
  );
  check("one with nothing to judge it by draws no bar", (await drawn("GA-77")).bar === null);
  const ga = flat(await line(pg, "GA-77").innerText());
  check(
    "one with nothing to judge it by offers to judge it, not to approve it",
    ga.includes("Intet stade") && ga.includes("Vurdér stade") && !ga.includes("Godkend"),
    ga,
  );
  const kf = flat(await line(pg, "KF-118").innerText());
  check("one held says why and offers to lift it", kf.includes("Holdt: Mangler dokumentation") && kf.includes("Ophæv hold"), kf);
  const words = flat((await pg.locator(".ue-chart li .sr-only").first().textContent()) ?? "");
  check(
    "the chart says each firm's work done and invoicing in words",
    words === "Højt & Sikkert Stillads ApS: udført 72.000 kr., faktureret 72.000 kr.",
    words,
  );
  // The audit of 2026-12-20: Nordlys invoices 25.510 beyond the work, yet its violet bar was shorter than its orange (the
  // work before the share held back until handover). The orange now shows what may be paid, the held-back share lighter
  // after it, and the row says how far the invoicing goes beyond the work, with its icon; the amounts say which is which.
  const nordlys = pg.locator(".ue-chart li").filter({ hasText: "Nordlys" });
  const widthOf = (part) =>
    nordlys
      .locator(`[data-part="${part}"]`)
      .evaluate((e) => e.getBoundingClientRect().width)
      .catch(() => 0);
  const payable = await widthOf("payable");
  const held = await widthOf("held");
  check(
    "the work done shows what may be paid, and the share held back until handover after it",
    payable > 0 && Math.abs(payable / (payable + held) - 0.9) < 0.01,
    `${payable} + ${held}`,
  );
  // The audit of 2026-12-22: the filled bar said the whole of the work, 416.100, and was drawn at what may be paid.
  const kr = (text) => Number(text.replace(/[^\d,]/g, "").replace(",", "."));
  const lengths = (await nordlys.locator(".firm-amounts > span").allInnerTexts()).map(kr);
  check(
    "each amount is the length of its own bar",
    lengths.length === 3 && Math.abs(lengths[0] / (lengths[0] + lengths[1]) - payable / (payable + held)) < 0.01,
    `${lengths.join(", ")} · ${payable} + ${held}`,
  );
  // The audit of 2026-12-21 (charts 5): "Holdes tilbage til aflevering" here and the tile's Tilbageholdt were two amounts
  // called the same, and nothing said the bars are shares of each firm's own contract.
  const chartKey = flat(await pg.locator(".ue-chart .firm-bars").first().innerText());
  const nordlysSaid = flat((await nordlys.locator(".sr-only").textContent()) ?? "");
  check(
    "the chart's open part is what is held back of the work done, with its amount, and the bars are shares of a contract",
    chartKey.includes("Tilbageholdes af udført") &&
      chartKey.includes("Andel af firmaets kontrakt") &&
      // Exact: øre where an amount has them, never ",00".
      /^Nordlys .+: udført [\d.]+(?:,(?!00)\d\d)? kr\., heraf [\d.]+(?:,(?!00)\d\d)? kr\. tilbageholdt, faktureret [\d.]+(?:,(?!00)\d\d)? kr\.$/.test(
        nordlysSaid,
      ) &&
      flat(await nordlys.locator(".firm-held").innerText()) === (nordlysSaid.match(/heraf ([\d.]+(?:,\d\d)? kr\.)/)?.[1] ?? "–"),
    `${nordlysSaid} | ${chartKey.slice(0, 120)}`,
  );
  // The QC of 2026-12-20: the held-back share, and an invoice's part approved before, were the same colour at 40 %, 1.74:1
  // on the card. Both are drawn open now, their edge in the colour itself at full strength.
  const open = async (where) =>
    where.evaluate((e) => {
      const s = getComputedStyle(e);
      return { opacity: s.opacity, edge: s.boxShadow.includes("inset") };
    });
  const heldLook = await open(nordlys.locator('[data-part="held"]'));
  const beforeLook = await open(line(pg, "S-5602").locator('.invoice-bar [data-part="before"]'));
  check(
    "what is held back, and what was approved before, are drawn open, their edge at full strength",
    heldLook.opacity === "1" && heldLook.edge && beforeLook.opacity === "1" && beforeLook.edge,
    JSON.stringify({ heldLook, beforeLook }),
  );
  const flag = nordlys.locator(".firm-beyond");
  check(
    "a firm invoicing beyond the work says so in its row, with the icon",
    flat((await flag.textContent().catch(() => "")) ?? "") === "25.510 kr. over stade" && (await flag.locator("svg").count()) === 1,
    flat((await flag.textContent().catch(() => "")) ?? ""),
  );
  const amounts = flat(
    await nordlys
      .locator(".firm-amounts")
      .innerText()
      .catch(() => ""),
  );
  // What may be paid of the work done, held back of it (charts 5), and invoiced: the first two are the work, 416.100.
  check("its amounts are said in kroner", amounts === "374.490 kr. 41.610 kr. 400.000 kr.", amounts);
  check(
    "a firm within the work has no such line",
    (await pg.locator(".ue-chart li").filter({ hasText: "Højt & Sikkert" }).locator(".firm-beyond").count()) === 0,
  );
  await pg.close();
}

// ── Approving in one press ───────────────────────────────────────────────────────────────────────────────────────────
// The owner's decision 12 of 2026-12-21: "Godkend 60.000" approves what the stade allows, with Fortryd for a few seconds
// before it is frozen. Several can be on their way, each with its own seconds, and nothing moves under the next press.
{
  const pg = await page();
  await toPlace(pg);
  const waiting = pg.locator(".ue-waiting > li");
  const tops = () => waiting.evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().top)));
  const going = pg.locator(".ue-decisions li.going");
  const were = await tops();
  await line(pg, "KF-131")
    .getByRole("button", { name: /^Godkend 60\.000/ })
    .click();
  await going.waitFor();
  const first = flat(await line(pg, "KF-131").innerText());
  check(
    "one press approves for what the work justifies: said in its line, with Fortryd, and no dialog",
    first.includes("Godkendt 60.000 Fortryd") && (await pg.getByRole("alertdialog").count()) === 0,
    first,
  );
  check(
    "the keyboard is on the next invoice's Godkend",
    (await focusedLine(pg)) === "S-5602" && (await focused(pg)).startsWith("Godkend 24.000"),
    `${await focusedLine(pg)} | ${await focused(pg)}`,
  );
  await pg.keyboard.press("Enter");
  await line(pg, "S-5602").getByText("Godkendt 24.000").waitFor();
  check("Enter approves that one too, the first still with its Fortryd", (await going.count()) === 2, String(await going.count()));
  check("…and no line has moved under the next press", JSON.stringify(await tops()) === JSON.stringify(were), `${were} | ${await tops()}`);
  const heard = flat(await pg.locator(".ue-heard").innerText());
  check(
    "a screen reader hears what was approved, and how long until it is frozen",
    heard === "Faktura S-5602 fra Højt & Sikkert Stillads ApS er godkendt for 24.000 kr. Den fryses om 7 sekunder.",
    heard,
  );
  const goingAxe = await audit(pg);
  check("axe, with approvals on their way", goingAxe.length === 0, goingAxe.join(", "));
  const asks = await pg.evaluate(() => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
  check("leaving the page before they are frozen asks first", asks);
  await line(pg, "S-5602")
    .getByRole("button", { name: /^Fortryd/ })
    .click();
  await line(pg, "S-5602")
    .getByRole("button", { name: /^Godkend 24\.000/ })
    .waitFor();
  check(
    "Fortryd takes one back, the keyboard on its Godkend, the other still approved",
    (await focusedLine(pg)) === "S-5602" && (await going.count()) === 1,
    `${await focusedLine(pg)}, ${await going.count()}`,
  );
  await line(pg, "KF-131")
    .getByRole("button", { name: /^Fortryd/ })
    .waitFor({ state: "detached", timeout: 15_000 });
  // 336.000 less the 60.000 frozen, the one overdue.
  await pg.getByText("276 t kr. til beslutning", { exact: true }).waitFor();
  check(
    "after its seconds the other is frozen, and keeps its place so nothing moves; the one taken back still waits",
    flat(await line(pg, "KF-131").innerText()).includes("Godkendt 60.000") &&
      JSON.stringify(await tops()) === JSON.stringify(were) &&
      (await line(pg, "S-5602")
        .getByRole("button", { name: /^Godkend 24/ })
        .count()) === 1,
    await said(pg).catch(() => ""),
  );
  // On a phone the buttons take two lines and what was done one: still nothing moves.
  await pg.setViewportSize({ width: 390, height: 900 });
  await pg.waitForTimeout(300);
  // Each waiting invoice's amount at the right of its first line, also the one of which less can be approved. Measured
  // from under the rule between two invoices, which the first has none of.
  const amounts = await pg.locator(".decision").evaluateAll((rows) =>
    rows.map((row) => {
      const [r, a] = [row.getBoundingClientRect(), row.querySelector(".text-lead").getBoundingClientRect()];
      return [Math.round(a.top - r.top - row.clientTop), Math.round(r.right - a.right)].join("/");
    }),
  );
  check("on a phone every invoice's amount is in the same place", amounts.length > 3 && new Set(amounts).size === 1, amounts.join(" "));
  await line(pg, "S-5602")
    .getByRole("button", { name: /^Godkend 24\.000/ })
    .scrollIntoViewIfNeeded();
  const narrow = await tops();
  await line(pg, "S-5602")
    .getByRole("button", { name: /^Godkend 24\.000/ })
    .click();
  await going.waitFor();
  check(
    "on a phone no line moves either, nor does the page jump to the next one",
    JSON.stringify(await tops()) === JSON.stringify(narrow),
    `${narrow} | ${await tops()}`,
  );
  await line(pg, "S-5602")
    .getByRole("button", { name: /^Fortryd/ })
    .click();
  await pg.setViewportSize({ width: 1280, height: 900 });
  // Another place chosen while its Fortryd stands: it was approved, so it is.
  await line(pg, "S-5602")
    .getByRole("button", { name: /^Godkend 24\.000/ })
    .click();
  await going.waitFor();
  await pg
    .getByRole("navigation")
    .getByRole("button", { name: /^Projekter/ })
    .first()
    .click();
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await toPlace(pg);
  await waiting.first().waitFor();
  check("another place chosen at once, the approval is kept", (await line(pg, "S-5602").count()) === 0);
  await pg.close();
}

// ── Approving one for another amount, or with a note ──────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await toPlace(pg);
  await line(pg, "NA-2077")
    .getByRole("button", { name: "Et andet beløb eller en note, faktura NA-2077 fra Nordlys Altanmontage ApS" })
    .click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.waitFor();
  const amount = dialog.getByLabel("Godkendt beløb");
  const note = dialog.getByLabel("Note til godkendelsen");
  check(
    "the approval starts from what the work justifies, its note saying why",
    // Grouped, as the page writes it: it read "169490" (the audit of 2026-12-21, money 14).
    (await amount.inputValue()) === "169.490" &&
      flat(await note.inputValue()) === "Godkendt 169.490 kr. af 195.000 kr. efter stade 95 %; 25.510 kr. ud over arbejdet",
    `${await amount.inputValue()} | ${await note.inputValue()}`,
  );
  check("the dialog opens with the focus in the amount", await amount.evaluate((e) => e === document.activeElement));
  // The audit of 2026-12-21 (money 11): the firm and amount in a line, and what approving does in a line with a padlock.
  const describes = flat(
    await dialog.evaluate((d) => document.getElementById(d.getAttribute("aria-describedby") ?? "")?.innerText ?? ""),
  ).replaceAll("\u2011", "-");
  // The invoice's date was only in a tip, which a finger has none of (2026-12-29).
  check(
    "it says the firm, the invoice's date and the amount in a line, and that approving freezes it in another",
    describes ===
      "Nordlys Altanmontage ApS · 10. december 2026 · 195.000 kr. ekskl. moms Fryses som bogføringsgrundlag · betales i e-conomic" &&
      (await dialog.locator(".approve-frozen svg").count()) === 1,
    describes,
  );
  // The audit of 2026-12-21 (money 17): the note was one line that cut its text off.
  const shown = await note.evaluate((e) => ({
    tag: e.tagName,
    cut: e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1,
  }));
  check("the note shows all of itself, over two lines", shown.tag === "TEXTAREA" && !shown.cut, JSON.stringify(shown));
  await amount.fill("195.000");
  check(
    "approving more than the work justifies: the note says so with the amount, and so does the field",
    flat(await note.inputValue()) === "Godkendt 195.000 kr. af 195.000 kr., 25.510 kr. mere end stade 95 % berettiger" &&
      (await dialog.getByText(/^25\.510\skr\. mere end arbejdet berettiger$/).count()) === 1,
    `${await note.inputValue()}`,
  );
  await amount.fill("200.000");
  await dialog.getByRole("button", { name: "Godkend", exact: true }).click();
  const over = flat(await dialog.getByRole("alert").innerText());
  check("more than the invoice is refused", over === "Højst fakturaens beløb, 195.000 kr.", over);
  await amount.fill("169.490");
  const afterApproved = await nextAfter(pg, "NA-2077");
  check(
    "back to what the work justifies, the note says that again",
    flat(await note.inputValue()) === "Godkendt 169.490 kr. af 195.000 kr. efter stade 95 %; 25.510 kr. ud over arbejdet" &&
      (await dialog.getByText(/mere end arbejdet berettiger$/).count()) === 0,
    `${await note.inputValue()}`,
  );
  // Enter in the note approves, as it did when the note was one line.
  await note.press("Enter");
  await dialog.waitFor({ state: "detached" });
  // The review of 2026-12-22: another amount, or a note, was frozen at once, with no way back.
  const saidThere = flat(await line(pg, "NA-2077").innerText());
  check(
    "approved with Enter in the note: said in its line, with Fortryd as one press has",
    saidThere.includes("Godkendt 169.490 Fortryd"),
    saidThere.slice(-60),
  );
  await line(pg, "NA-2077")
    .getByRole("button", { name: /^Fortryd/ })
    .waitFor({ state: "detached", timeout: 15_000 });
  // 336.000 less the 195.000 of it.
  await pg.getByText("141 t kr. til beslutning · 1 forfalden", { exact: true }).waitFor();
  check(
    "frozen, it no longer counts as waiting, and the firm's approved figure takes it",
    flat(await firmRow(pg, "Nordlys").innerText()).includes("374.490"),
    flat(await firmRow(pg, "Nordlys").innerText()),
  );
  // The audit of 2026-12-21 (money 4, as of the audit before): the keyboard went to the page's heading, the next Godkend
  // 7 Tabs away.
  await pg.waitForFunction(
    (n) => !!document.activeElement?.closest(".ue-decisions li.decision")?.querySelector(`[title^="Faktura ${n} · "]`),
    afterApproved,
  );
  check(
    "approved, the keyboard is on the next invoice's actions",
    (await focusedLine(pg)) === afterApproved,
    `${await focusedLine(pg)}, ${afterApproved}`,
  );
  await pg.close();
}

// ── Holding one, Fortryd, Escape; lifting a hold; judging the progress ─────────────────────────────────────────────
{
  const pg = await page();
  await toPlace(pg);
  const hold = line(pg, "S-5602").getByRole("button", { name: "Hold faktura S-5602 fra Højt & Sikkert Stillads ApS" });
  await hold.click();
  const reason = line(pg, "S-5602").getByLabel("Hvorfor holdes den?");
  check("Hold opens its reason in the line, the keyboard in it", (await reason.evaluate((e) => e === document.activeElement)) === true);
  await reason.press("Escape");
  check(
    "Escape leaves it, back on its button",
    (await reason.count()) === 0 && (await focused(pg)) === "Hold faktura S-5602 fra Højt & Sikkert Stillads ApS",
    await focused(pg),
  );
  await hold.click();
  await reason.press("Enter");
  check("no reason is refused", flat(await line(pg, "S-5602").getByRole("alert").innerText()) === "Skriv, hvorfor den holdes.");
  await reason.fill("Mangler stilladsrapport");
  const afterHeld = await nextAfter(pg, "S-5602");
  await reason.press("Enter");
  await pg.getByText("Faktura S-5602 fra Højt & Sikkert Stillads ApS er holdt.").waitFor();
  // The audit of 2026-12-21 (money 4): held, the keyboard was on the page itself.
  await pg.waitForTimeout(150);
  check(
    "held, the keyboard is on the next invoice's actions",
    (await focusedLine(pg)) === afterHeld,
    `${await focusedLine(pg)}, ${afterHeld}`,
  );
  const held = flat(await line(pg, "S-5602").innerText());
  check(
    "held with Enter: said, its reason shown, approval no longer offered, and last in the list",
    held.includes("Holdt: Mangler stilladsrapport") &&
      !held.includes("Godkend") &&
      (await numbers(pg)).at(-1) === "S-5602" &&
      (await kpi(pg)).includes("114.000,00 kr."),
    held,
  );
  await pg.getByRole("button", { name: "Fortryd" }).click();
  await pg.getByText("Fortrudt.").waitFor();
  check("Fortryd takes the hold back", flat(await line(pg, "S-5602").innerText()).includes("Godkend 24.000"));
  await pg.waitForTimeout(150);
  check("after Fortryd the keyboard is on the invoice put back", (await focusedLine(pg)) === "S-5602", await focusedLine(pg));

  await line(pg, "KF-118")
    .getByRole("button", { name: /^Ophæv hold på faktura KF-118/ })
    .click();
  await pg.getByText("Holdet på faktura KF-118 fra Fugemester Nord ApS er ophævet.").waitFor();
  check(
    "a hold lifted, it may be approved for what the work justifies",
    flat(await line(pg, "KF-118").innerText()).includes("Godkend 90.000"),
  );
  await pg.waitForTimeout(150);
  check(
    "a hold lifted, the keyboard is on its Godkend",
    (await focusedLine(pg)) === "KF-118" && (await focused(pg)).startsWith("Godkend 90.000"),
    await focused(pg),
  );

  await line(pg, "GA-77")
    .getByRole("button", { name: /^Vurdér stade for faktura GA-77/ })
    .click();
  const percent = line(pg, "GA-77").getByLabel("Stade i procent af kontrakten");
  await percent.fill("150");
  await percent.press("Enter");
  check(
    "a judgement above 100 % is refused",
    flat(await line(pg, "GA-77").getByRole("alert").innerText()) === "Skriv et tal fra 0 til 100.",
  );
  await percent.fill("60");
  await percent.press("Enter");
  await pg.getByText("Faktura GA-77 fra Glasværket Amager ApS er vurderet til 60 %.").waitFor();
  const ga = flat(await line(pg, "GA-77").innerText());
  // 64,000 × 60 % × 90 % = 34,560: all of the 32,000 asked.
  check(
    "judged, it is measured by the office and may be approved",
    ga.includes("Kontorets vurdering: 60 %") && ga.includes("Arbejdet berettiger 34.560 kr.") && ga.includes("Godkend 32.000"),
    ga,
  );
  await pg.close();
}

// ── Registering an invoice and a subcontract ───────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await toPlace(pg);
  const add = pg.getByRole("button", { name: "Ny faktura" }).first();
  await add.click();
  const form = pg.locator(".ue-invoice-form");
  await form.waitFor();
  check(
    "a new invoice starts on the firm, dated today and due 30 days on",
    (await form.getByLabel("Firma", { exact: true }).evaluate((e) => e === document.activeElement)) &&
      (await form.getByLabel("Dato", { exact: true }).inputValue()) === "2026-12-15" &&
      (await form.getByLabel("Forfalder").inputValue()) === "2027-01-14",
  );
  await form.getByLabel("Dato", { exact: true }).fill("2026-12-01");
  check("the due date follows the date", (await form.getByLabel("Forfalder").inputValue()) === "2026-12-31");
  await form.getByLabel("Dato", { exact: true }).fill("2026-12-15");
  await form.getByLabel("Firma", { exact: true }).selectOption({ label: "Lysbuen El ApS · 046 Valby Langgade 60" });
  await form.getByLabel("Fakturanummer").fill("ep-9080");
  // The audit of 2026-12-22: looking something up on another page threw what was typed away.
  await pg
    .getByRole("navigation")
    .getByRole("button", { name: /^Kalkulationer/ })
    .click();
  await pg.locator("table.calculations").waitFor();
  await pg.getByRole("navigation").getByRole("button", { name: "Underentreprenører" }).click();
  await form.waitFor();
  const back = await form.locator("input").evaluateAll((all) => all.map((e) => e.value));
  check(
    "an invoice being written is there again after a look at another page",
    back.includes("ep-9080") && back.includes("2026-12-15") && back.includes("2027-01-14"),
    back.join(", "),
  );
  // The audit of 2026-12-21 (money 13): a due date before the invoice's date was refused by the browser, in English.
  await form.getByLabel("Forfalder").fill("2026-12-01");
  await form.getByRole("button", { name: "Registrér" }).click();
  const before = flat(
    await form
      .getByRole("alert")
      .innerText({ timeout: 5_000 })
      .catch(() => ""),
  );
  check(
    "a due date before the invoice's date is refused in Danish, the focus on it",
    before === "Forfaldsdatoen ligger før fakturadatoen, 15. december 2026." &&
      (await form.getByLabel("Forfalder").evaluate((e) => e === document.activeElement)),
    `${before} | ${await focused(pg)}`,
  );
  await form.getByLabel("Forfalder").fill("2027-01-14");
  await form.getByLabel("Beløb ekskl. moms").fill("0");
  await form.getByRole("button", { name: "Registrér" }).click();
  check("0 is refused", flat(await form.getByRole("alert").innerText()) === "Beløbet kan ikke være 0.");
  // The audit of 2026-12-21 (money 18): a problem said, the focus stayed on Registrér.
  check(
    "…with the focus on the amount, where the problem is",
    await form.getByLabel("Beløb ekskl. moms").evaluate((e) => e === document.activeElement),
    await focused(pg),
  );
  await form.getByLabel("Beløb ekskl. moms").fill("12.500");
  await form.getByRole("button", { name: "Registrér" }).click();
  await form.getByRole("alert").filter({ hasText: "allerede" }).waitFor();
  check(
    "a number the firm has already is refused, whatever its case",
    flat(await form.getByRole("alert").innerText()) === "Underentreprisen har allerede en faktura med det nummer.",
  );
  await form.getByLabel("Fakturanummer").fill("EP-9101");
  await form.getByLabel("Fakturanummer").press("Enter");
  await pg.getByText("Faktura EP-9101 fra Lysbuen El ApS er registreret.").waitFor();
  const ep = flat(await line(pg, "EP-9101").innerText());
  check(
    // 152,500 × 74 % × 90 % = 101,565, less 70,000 approved and the 25,000 of EP-9080 still to decide before it: 6,565 of
    // the 12,500 asked. It was all of it, the work counted twice (the audit of 2026-12-21, money 2).
    "registered with Enter: it is to decide, due 14 January, and may be approved for what the work has left",
    ep.includes("forfalder 14. januar 2027") && ep.includes("Godkend 6.565") && (await pg.locator(".ue-invoice-form").count()) === 0,
    ep,
  );

  // The audit of 2026-12-20 (M17): an invoice dated 1 June 2027 was taken without a word, and one the work has nothing
  // left for offered "Godkend 0". Dated after today, it says so; with nothing left, approving asks for the amount.
  await pg.getByRole("button", { name: "Ny faktura" }).first().click();
  await form.waitFor();
  // Tagværket Øst's work has nothing left to approve: all it justifies is approved.
  const tag = (await form.getByLabel("Firma", { exact: true }).locator("option").allTextContents()).find((o) => o.startsWith("Tagværket"));
  await form.getByLabel("Firma", { exact: true }).selectOption({ label: tag ?? "" });
  await form.getByLabel("Dato", { exact: true }).fill("2027-06-01");
  await form.getByLabel("Fakturanummer").fill("T-1");
  await form.getByLabel("Beløb ekskl. moms").fill("1.000");
  await form.getByLabel("Fakturanummer").press("Enter");
  await pg
    .getByText(/Faktura T-1 fra .* er registreret\./)
    .waitFor({ timeout: 10_000 })
    .catch(() => {});
  const ahead = line(pg, "T-1");
  const aheadText = flat(await ahead.innerText().catch(() => ""));
  check(
    "an invoice dated after today says so, with the date, as something to look at",
    aheadText.includes("Fakturaen er dateret 1. juni 2027, efter i dag. Er datoen rigtig?") &&
      (await ahead.locator(".found", { hasText: "efter i dag" }).locator("svg").count()) === 1,
    aheadText,
  );
  check(
    "where the work has nothing left for it, no Godkend 0: approving asks for the amount",
    !/Godkend 0(\D|$)/.test(aheadText) && (await ahead.getByRole("button", { name: /^Godkend et beløb af faktura T-1/ }).count()) === 1,
    aheadText,
  );

  await pg.getByRole("button", { name: "Ny underentreprise" }).click();
  const firm = pg.locator(".ue-firm-form");
  await firm.waitFor();
  await firm.getByLabel("Projekt").press("Escape");
  check(
    "Escape leaves a form, back on the button that opened it",
    (await firm.count()) === 0 && (await focused(pg)).includes("Ny underentreprise"),
    await focused(pg),
  );
  await pg.getByRole("button", { name: "Ny underentreprise" }).click();
  await firm.getByLabel("Projekt").selectOption({ label: "036 Strandvejen 12" });
  const parts = await firm.getByLabel("Måles med").locator("option").allInnerTexts();
  check(
    "a project's stade parts are offered to measure the work by",
    parts[0] === "Kontoret vurderer stade" && parts.includes("Opgang A") && (await firm.getByLabel("Måles med").isEnabled()),
    parts.join(", "),
  );
  check("10 % is held back unless changed", (await firm.getByLabel("Tilbageholdes til aflevering (%)").inputValue()) === "10");
  await firm.getByRole("button", { name: "Opret" }).click();
  check("a firm needs its name", flat(await firm.getByRole("alert").innerText()) === "Skriv firmaets navn.");
  check(
    "…with the focus on the name, where the problem is",
    await firm.getByLabel("Firma", { exact: true }).evaluate((e) => e === document.activeElement),
    await focused(pg),
  );
  await firm.getByLabel("Firma", { exact: true }).fill("Testfirma Rækværk ApS");
  await firm.getByLabel("Fag").fill("Rækværk");
  await firm.getByLabel("Kontraktsum ekskl. moms").fill("80.000");
  await firm.getByLabel("Måles med").selectOption({ label: "Opgang A" });
  await firm.getByRole("button", { name: "Tilføj tillæg" }).click();
  await firm.getByLabel("Tillæg", { exact: true }).fill("Ekstra håndliste");
  await firm.getByLabel("Beløb", { exact: true }).fill("4.000");
  await firm.getByRole("button", { name: "Opret" }).click();
  await pg.getByText("Testfirma Rækværk ApS er oprettet på 036 Strandvejen 12.").waitFor();
  const row = flat(await firmRow(pg, "Testfirma Rækværk ApS").innerText());
  check(
    "created: listed with its contract and addition, measured by its part",
    row.includes("84.000") && row.includes("inkl. 1 tillæg") && row.includes("Stade: Opgang A") && (await firms(pg)) === 7,
    row,
  );
  await pg.close();
}

// ── A firm opened on its invoices, and changed ─────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await toPlace(pg);
  const open = pg.locator(".ue-firms").getByRole("button", { name: /^Nordlys Altanmontage ApS/ });
  await open.click();
  const invoices = pg.getByRole("table", { name: "Fakturaer fra Nordlys Altanmontage ApS" });
  const rows = (await invoices.locator("tbody tr").allInnerTexts()).map(flat);
  check(
    "a firm opens on its invoices, oldest first, each with how it was decided",
    (await open.getAttribute("aria-expanded")) === "true" &&
      rows.length === 3 &&
      rows[0]?.startsWith("NA-2041") === true &&
      rows[0]?.includes("Godkendt 95.000 kr.") === true &&
      rows[2]?.includes("Venter") === true,
    rows.join(" | "),
  );
  await pg.getByRole("button", { name: "Ret underentreprise med Nordlys Altanmontage ApS" }).click();
  const form = pg.locator(".ue-firm-form");
  await form.waitFor();
  check(
    "changing a firm starts on its name, as kept",
    (await form.getByLabel("Firma", { exact: true }).inputValue()) === "Nordlys Altanmontage ApS",
  );
  const sum = await form.getByLabel("Kontraktsum ekskl. moms").inputValue();
  check("…its contract sum grouped, as the page writes it", /^\d{1,3}(\.\d{3})+(,\d\d)?$/.test(sum), sum);
  // Another firm opened while one is: it kept the first one's terms, and would have saved them on the second.
  const other = pg.locator(".ue-firms").getByRole("button", { name: /^Lysbuen El ApS/ });
  await other.click();
  await pg.getByRole("button", { name: "Ret underentreprise med Lysbuen El ApS" }).click();
  const second = await form.getByLabel("Firma", { exact: true }).inputValue();
  check("another firm opened while the form is open shows its own terms", second === "Lysbuen El ApS", second);
  await open.click();
  await pg.getByRole("button", { name: "Ret underentreprise med Nordlys Altanmontage ApS" }).click();
  await form.getByLabel("Tilbageholdes til aflevering (%)").fill("5");
  await form.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.getByText("Nordlys Altanmontage ApS er gemt.").waitFor();
  // 205,000 approved is 95 % of the work behind it: 10,789.47 held back.
  check(
    "changed: what is held back follows",
    flat(await firmRow(pg, "Nordlys").innerText()).includes("10.789,47"),
    flat(await firmRow(pg, "Nordlys").innerText()),
  );
  await pg.close();
}

// ── The way back: a waiting invoice corrected, an approved one credited ─────────────────────────────────────────────
// The usability test of 2026-12-22: once Fortryd had run out, nothing on the page undid an approval.
{
  const pg = await page();
  await toPlace(pg);
  const open = pg.locator(".ue-firms").getByRole("button", { name: /^Nordlys Altanmontage ApS/ });
  await open.click();
  const invoices = pg.getByRole("table", { name: "Fakturaer fra Nordlys Altanmontage ApS" });
  const form = pg.locator(".ue-invoice-form");
  const row = (number) => invoices.locator("tbody tr").filter({ hasText: number });
  const opened = async () => {
    if ((await open.getAttribute("aria-expanded")) !== "true") await open.click();
    await invoices.waitFor();
  };
  await invoices.getByRole("button", { name: "Ret faktura NA-2077" }).click();
  await form.waitFor();
  const asked = await form.getByLabel("Beløb ekskl. moms").inputValue();
  check(
    "a waiting invoice opens to correct, as kept",
    (await form.getByLabel("Fakturanummer").inputValue()) === "NA-2077" && /^\d{1,3}(\.\d{3})+(,\d\d)?$/.test(asked),
    asked,
  );
  // Another opened while one is: it kept the first one's values, and would have saved them on the second.
  await invoices.getByRole("button", { name: "Krediter faktura NA-2041" }).click();
  const turned = await form.getByLabel("Fakturanummer").inputValue();
  await invoices.getByRole("button", { name: "Ret faktura NA-2077" }).click();
  const back = await form.getByLabel("Fakturanummer").inputValue();
  check(
    "another invoice opened while the form is open shows its own values",
    `${turned} ${back}` === "NA-2041-K NA-2077",
    `${turned} ${back}`,
  );
  await form.getByLabel("Beløb ekskl. moms").fill("40.000");
  await form.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.getByText("Faktura NA-2077 fra Nordlys Altanmontage ApS er rettet.").waitFor();
  await opened();
  const corrected = flat(await row("NA-2077").innerText());
  check(
    "…and is kept as the same invoice with its new amount",
    corrected.includes(" 40.000 ") && (await invoices.locator("tbody tr").count()) === 3,
    corrected,
  );

  await invoices.getByRole("button", { name: "Krediter faktura NA-2041" }).click();
  await form.waitFor();
  const filled = [
    await form.getByLabel("Fakturanummer").inputValue(),
    await form.getByLabel("Beløb ekskl. moms").inputValue(),
    await form.getByLabel("Dato", { exact: true }).inputValue(),
  ].join(" ");
  check("an approved invoice is credited with a note filled in", /^NA-2041-K [-−]95\.000(,00)? 2026-12-15$/.test(filled), filled);
  const found = await audit(pg);
  check("axe, a credit note open", found.length === 0, found.join(", "));
  await form.getByRole("button", { name: "Registrér" }).click();
  await pg.getByText("Faktura NA-2041-K fra Nordlys Altanmontage ApS er registreret.").waitFor();
  const waiting = flat(await line(pg, "NA-2041-K").innerText());
  await opened();
  check(
    "the note is to decide as any invoice, and its invoice isn't offered to credit twice",
    waiting.includes("95.000") && (await invoices.getByRole("button", { name: "Krediter faktura NA-2041", exact: true }).count()) === 0,
    waiting,
  );
  const before = flat(await firmRow(pg, "Nordlys").innerText());
  await line(pg, "NA-2041-K")
    .getByRole("button", { name: /^Godkend/ })
    .first()
    .click();
  const sure = pg.getByRole("alertdialog");
  if (await sure.isVisible().catch(() => false)) await sure.getByRole("button", { name: /^Godkend/ }).click();
  // The line stays while Fortryd is offered, so the figure is what says it was approved.
  await firmRow(pg, "Nordlys")
    .getByText("110.000", { exact: true })
    .first()
    .waitFor({ timeout: 10_000 })
    .catch(() => {});
  const after = flat(await firmRow(pg, "Nordlys").innerText());
  check(
    "approved, the credit takes its invoice out of what the firm has been approved",
    before.includes(" 205.000 ") && after.includes(" 110.000 "),
    `${before} → ${after}`,
  );
  await pg.close();
}

// ── Approved for less than it asked, and the rest credited ──────────────────────────────────────────────────────────
// The credit note for what was turned down came off what is approved a second time: 348.980 where 374.490 is.
{
  const pg = await page();
  await toPlace(pg);
  const nordlys = () => firmRow(pg, "Nordlys").innerText().then(flat);
  const bars = pg.locator(".ue-chart li").filter({ hasText: "Nordlys" });
  await line(pg, "NA-2077")
    .getByRole("button", { name: /^Godkend 169\.490/ })
    .click();
  await bars.locator(".firm-turned-down").waitFor({ timeout: 20_000 });
  const turned = flat(await bars.locator(".firm-turned-down").innerText());
  check(
    "part approved: the chart says what was turned down, not that the work is passed",
    turned.startsWith("25.510 kr. ikke godkendt") && (await bars.locator(".firm-beyond").count()) === 0,
    turned,
  );
  await pg
    .locator(".ue-firms")
    .getByRole("button", { name: /^Nordlys Altanmontage ApS/ })
    .click();
  const row = flat(
    await pg
      .getByRole("table", { name: "Fakturaer fra Nordlys Altanmontage ApS" })
      .locator("tbody tr")
      .filter({ hasText: "NA-2077" })
      .innerText(),
  );
  check("…and the invoice says of how much", row.includes("Godkendt 169.490 kr. af 195.000 kr."), row);
  await pg.getByRole("button", { name: "Ny faktura" }).first().click();
  const form = pg.locator(".ue-invoice-form");
  await form.getByLabel("Firma", { exact: true }).selectOption({ label: "Nordlys Altanmontage ApS · 036 Strandvejen 12" });
  await form.getByLabel("Fakturanummer").fill("NA-2077-R");
  await form.getByLabel("Beløb ekskl. moms").fill("-25.510");
  await form.getByRole("button", { name: "Registrér" }).click();
  await line(pg, "NA-2077-R").waitFor();
  const before = await nordlys();
  await line(pg, "NA-2077-R")
    .getByRole("button", { name: /^Godkend/ })
    .first()
    .click();
  await bars.locator(".firm-turned-down").waitFor({ state: "detached", timeout: 20_000 });
  const after = await nordlys();
  check(
    "credited, the invoiced falls to what is approved, and the approved stays",
    / 374\.490 374\.490 /.test(before) && / 374\.490 374\.490 /.test(after),
    `${before} → ${after}`,
  );
  await pg.close();
}

// ── The export ─────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await toPlace(pg);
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
    "exported as CSV: the firms and the invoices, figures as amounts",
    csv.includes('"Projekt";"Projektnavn";"Firma";"Fag";"Kontrakt med tillæg"') &&
      csv.includes('"Nordlys Altanmontage ApS";"Montage af altaner";438000') &&
      csv.includes('"NA-2077"') &&
      /^underentreprenører.*\.csv$/.test(saved[0]?.name ?? ""),
    `${saved[0]?.name} ${csv.slice(0, 200)}`,
  );
  const book = Buffer.from(saved[1]?.bytes ?? []);
  check(
    "exported as a workbook, the firms and the invoices each a sheet",
    book.subarray(0, 4).join(",") === "80,75,3,4" &&
      book.includes("xl/worksheets/sheet2.xml") &&
      !book.includes("xl/worksheets/sheet3.xml") &&
      /^underentreprenører.*\.xlsx$/.test(saved[1]?.name ?? ""),
    `${saved[1]?.name} ${book.length} bytes`,
  );
  await pg.close();
}

// ── On a project's page, and the place shown for its project ──────────────────────────────────────────────────────
{
  const pg = await page();
  await pg.getByText("Strandvejen 12", { exact: true }).first().click();
  const panel = pg.locator(".project-subcontracts");
  await panel.locator(".firm-bars").waitFor({ timeout: 15_000 });
  const text = flat(await panel.innerText());
  check(
    "a project's page: its firms' contracts, work done, invoiced and approved, what waits, and the firms as bars",
    text.includes("2 firmaer · ekskl. moms") &&
      text.includes("Kontrakter 534.000,00 kr.") &&
      text.includes("Udført efter stade 488.100,00 kr. Alle firmaer målt") &&
      text.includes("Faktureret 472.000,00 kr. 253.000,00 kr. godkendt") &&
      text.includes("Til beslutning 219.000,00 kr. 2 fakturaer") &&
      (await panel.locator(".firm-bars li").count()) === 2,
    text,
  );
  check("what Omnie finds there is said, with the way to it", text.includes("1 faktura har noget at se på"));
  await panel.getByRole("button", { name: "Åbn i Underentreprenører" }).click();
  await pg.locator(".ue-decisions").waitFor();
  check(
    "its way to Underentreprenører shows the place for the project",
    (await pg.locator("#ue-project").inputValue()) === "036" && (await firms(pg)) === 2 && (await toDecide(pg)) === 2,
    `${await firms(pg)} firms, ${await toDecide(pg)} to decide`,
  );
  await pg.locator("#ue-project").selectOption({ label: "Alle projekter" });
  check(
    "all projects again, from the same choice",
    (await firms(pg)) === 6 && (await toDecide(pg)) === 5,
    `${await firms(pg)} firms, ${await toDecide(pg)} to decide`,
  );

  await pg.getByRole("button", { name: "Projekter" }).first().click();
  await pg.getByRole("heading", { name: "Projekter" }).waitFor();
  await pg.getByText("Nørre Allé 7", { exact: true }).filter({ visible: true }).first().click();
  const none = pg.locator(".project-subcontracts");
  await none.getByText("Ingen underentreprenører på projektet endnu.").waitFor({ timeout: 15_000 });
  await none.getByRole("button", { name: "Ny underentreprise" }).click();
  const form = pg.locator(".ue-firm-form");
  await form.waitFor({ timeout: 15_000 });
  check(
    "a project with none: its first subcontract's form opens on the project",
    (await pg.locator("#ue-project").inputValue()) === "044" && (await form.getByLabel("Projekt").inputValue()) === "044",
  );
  await form.getByLabel("Firma", { exact: true }).fill("Testfirma Stillads ApS");
  await form.getByLabel("Kontraktsum ekskl. moms").fill("50.000");
  await form.getByLabel("Kontraktsum ekskl. moms").press("Enter");
  await pg.getByText("Testfirma Stillads ApS er oprettet på 044 Nørre Allé 7.").waitFor();
  check("created there, and listed for the project", (await firms(pg)) === 1 && (await answer(pg)) === "Intet venter", await answer(pg));
  await pg.close();
}

// ── The answer first, and one firm taken from all (place 6 of docs/plans/thinking-out-loud.md) ─────────────────────────
{
  /** Text with the no-break spaces Intl puts in money made plain. */
  const spaced = (text) => text.replace(/[  ]/g, " ");
  /** A Danish amount ("1.234.567,50 kr.") read back, in øre so the sum is exact. */
  // "60.000" and "60.000,50" alike, in øre.
  const ore = (text) => {
    const [whole, part = ""] = text.replace(/[^\d,]/g, "").split(",");
    return Number(whole + part.padEnd(2, "0"));
  };
  const says = async (pg) => spaced(await pg.locator(".ue-says-text").innerText());
  const show = (pg) => pg.locator("select.ue-show");
  const bar = (pg, name) => pg.locator(".ue-chart").getByRole("button", { name: new RegExp(`^${name}`) });
  const pressed = (pg) => pg.locator(".ue-chart button[aria-pressed=true]").allInnerTexts();
  const marked = (pg) => pg.locator(".ue-firms tbody tr[aria-current=true]").allInnerTexts();
  const glides = (pg) => pg.evaluate(() => document.getAnimations().filter((a) => a.id === "glide").length);
  const settled = (pg) => pg.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const frames = (pg) => pg.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const pg = await page();
  await toPlace(pg);
  // The sum short (the owner's decision 17 of 2026-12-21); the key figure under it is exact.
  const all = "336 t kr. til beslutning · 1 forfalden";
  /** The firm in the choice beside the sentence: whose it is. */
  const whose = () => show(pg).evaluate((el) => el.selectedOptions[0]?.textContent?.trim() ?? "");
  check(
    "Underentreprenører leads with its answer: the invoices waiting, their sum short, how many overdue",
    (await says(pg)) === all,
    await says(pg),
  );
  const figures = spaced(await kpi(pg));
  check("…the same sum, to the øre, as the key figure gives", figures.startsWith("Til beslutning 336.000,00 kr. "), figures);
  const waiting = await pg.locator(".ue-decisions li.decision").evaluateAll((lis) =>
    lis
      .filter((li) => !li.innerText.includes("Holdt:"))
      .map((li) => ({
        amount: li.querySelector("span.font-semibold.text-lead")?.textContent ?? "",
        late: /\d dage over/.test(li.innerText),
      })),
  );
  const sum = waiting.reduce((a, w) => a + ore(w.amount), 0);
  check(
    "…and the waiting invoices' own amounts add up to it, to the øre, one of them overdue",
    waiting.length === 5 && sum === 33600000 && waiting.filter((w) => w.late).length === 1,
    `${waiting.length} · ${sum} øre · ${waiting.filter((w) => w.late).length} overdue`,
  );
  check(
    "…which the sentence says short, rounded half away from zero",
    (await says(pg)).startsWith(`${headlineDa(BigInt(sum))} til beslutning `),
    headlineDa(BigInt(sum)),
  );
  const look = await pg.locator(".ue-says-text").evaluate((el) => {
    const s = getComputedStyle(el);
    const h1 = getComputedStyle(document.querySelector("h1"));
    return { size: s.fontSize, weight: s.fontWeight, color: s.color, ink: h1.color, live: el.getAttribute("aria-live") };
  });
  check(
    "…at 20px, semibold, in the titles' solid ink, said to a screen reader as it changes",
    look.size === "20px" && look.weight === "590" && look.color === look.ink && look.live === "polite",
    JSON.stringify(look),
  );

  // ── Take hold: a firm, from the choice by the answer ──
  await show(pg).selectOption({ label: "Nordlys Altanmontage ApS" });
  const moving = await glides(pg);
  check(
    "choosing a firm, the sentence says its own, its name in the choice beside it",
    (await says(pg)) === "195 t kr. til beslutning" && (await whose()) === "Nordlys Altanmontage ApS",
    `${await whose()}: ${await says(pg)}`,
  );
  const its = spaced(await kpi(pg));
  check("…the key figures are its", its.startsWith("Til beslutning 195.000,00 kr. Over stade 25.510,00 kr. "), its);
  const left = await lines(pg);
  check(
    "…the invoices to decide are its, the one that stays gliding to its place",
    left.length === 1 && left[0].startsWith("Nordlys Altanmontage ApS") && moving > 0,
    `${left.length} left, ${moving} gliding`,
  );
  check(
    "…its bar pressed and its row marked, and only its; the other firms' bars faint",
    (await pressed(pg)).length === 1 &&
      (await marked(pg)).length === 1 &&
      (await marked(pg))[0].startsWith("Nordlys") &&
      (await pg
        .locator(".ue-chart button[aria-pressed=false] span[aria-hidden=true].grid")
        .evaluateAll((els) => els.every((el) => getComputedStyle(el).opacity === "0.3"))),
    (await marked(pg)).join(" | "),
  );
  check(
    "…every firm still in the chart and in the list below it",
    (await pg.locator(".ue-chart button[aria-pressed]").count()) === 6 && (await firms(pg)) === 6,
    `${await pg.locator(".ue-chart button[aria-pressed]").count()} | ${await firms(pg)}`,
  );
  await settled(pg);

  // ── Same marks: Escape, Læg tilbage ──
  await show(pg).focus();
  await pg.keyboard.press("Escape");
  check(
    "Escape on the choice puts every firm back, the keyboard still on the choice",
    (await says(pg)) === all &&
      (await lines(pg)).length === 6 &&
      (await pressed(pg)).length === 0 &&
      (await marked(pg)).length === 0 &&
      (await show(pg).evaluate((el) => el === document.activeElement)),
    await says(pg),
  );
  await show(pg).selectOption({ label: "Tagværket Øst ApS" });
  check(
    "a firm with nothing waiting says so",
    (await says(pg)) === "Intet venter" && (await whose()) === "Tagværket Øst ApS" && (await lines(pg)).length === 0,
    await says(pg),
  );
  // The audit of 2026-12-21 (money 15): the list said "Alt er besluttet." while others waited. It counts what waits as the
  // sentence does: 5, KF-118 held apart (money 10).
  const decide = flat(await pg.locator(".ue-decisions").innerText());
  check(
    "…and its list says what waits from the others, never that all is decided",
    decide.includes("Intet venter fra Tagværket Øst ApS · 5 fra andre firmaer") && !decide.includes("Alt er besluttet"),
    decide,
  );
  const putBack = pg.getByRole("button", { name: "Læg tilbage" });
  await putBack.click();
  // The audit of 2026-12-21 (money 10): the list's 6 lines were the key figure's 5 to decide and KF-118 held, as one.
  {
    const panel = pg.locator(".ue-decisions");
    const heldTitle = panel.locator(".ue-held-title");
    const waitingLines = panel.locator("ul.ue-waiting > li.decision");
    const heldLines = panel.locator("ul.ue-held > li.decision");
    // Their amounts are the key figure's, KF-118's 90.000 under Holdt beside it.
    const tile = flat(await kpi(pg));
    const listed = (await waitingLines.locator("span.font-semibold.text-lead").allInnerTexts()).reduce((a, x) => a + ore(x), 0);
    check(
      "Til beslutning lists what waits as its key figure counts it, those held under Holdt",
      (await waitingLines.count()) === 5 &&
        listed > 0 &&
        ore(/^Til beslutning ([\d.]+,\d\d) kr\./.exec(tile)?.[1] ?? "") === listed &&
        / Holdt 90\.000,00 kr\. /.test(tile) &&
        flat(await heldTitle.innerText().catch(() => "")) === "Holdt · 1" &&
        (await heldLines.count()) === 1 &&
        (await numbers(pg)).at(-1) === "KF-118" &&
        flat(await heldLines.first().innerText()).includes("KF-118 ·"),
      `${await waitingLines.count()} waiting, ${listed} øre · ${flat(await heldTitle.innerText().catch(() => ""))} · ${tile}`,
    );
  }
  check(
    "Læg tilbage puts them back, goes, and hands the keyboard to the choice",
    (await says(pg)) === all && (await putBack.count()) === 0 && (await show(pg).evaluate((el) => el === document.activeElement)),
    await says(pg),
  );
  await settled(pg);

  // ── Take hold in the chart: a firm pressed stays under the pointer ──
  const fuge = bar(pg, "Fugemester Nord ApS");
  await fuge.scrollIntoViewIfNeeded();
  // Chromium's scroll anchoring would hold the bar in place by itself; turned off, as WebKit has none, the page's own
  // keeping it there is what is checked. Pressed again below, with anchoring on, the two don't add up.
  const noAnchoring = await pg.addStyleTag({ content: "* { overflow-anchor: none !important; }" });
  const before = (await fuge.boundingBox())?.y ?? 0;
  await fuge.click();
  await frames(pg);
  const after = (await fuge.boundingBox())?.y ?? 0;
  check(
    "pressing a firm in the chart shows its own: the sentence, its invoices, the choice above",
    (await says(pg)) === "60 t kr. til beslutning · forfalden" &&
      (await lines(pg)).length === 2 &&
      (await show(pg).evaluate((el) => el.selectedOptions[0]?.textContent)) === "Fugemester Nord ApS" &&
      (await fuge.getAttribute("aria-pressed")) === "true",
    await says(pg),
  );
  check(
    "…and the firm pressed stays where it was on the screen, the list above it narrowed",
    Math.abs(after - before) < 1,
    `${before} → ${after}`,
  );
  await settled(pg);
  await noAnchoring.evaluate((el) => el.remove());
  const again = (await fuge.boundingBox())?.y ?? 0;
  await fuge.click();
  await frames(pg);
  check(
    "pressed again, every firm is back, and it still stays put",
    (await says(pg)) === all && Math.abs(((await fuge.boundingBox())?.y ?? 0) - again) < 1,
    `${again} → ${(await fuge.boundingBox())?.y}`,
  );
  await fuge.click();
  await pg.keyboard.press("Escape");
  check(
    "Escape on a pressed firm puts every firm back",
    (await says(pg)) === all && (await fuge.getAttribute("aria-pressed")) === "false",
    await says(pg),
  );

  // ── A firm on another project is put back with it ──
  await show(pg).selectOption({ label: "Nordlys Altanmontage ApS" });
  await pg.locator("#ue-project").selectOption({ label: "038 Østerbrogade 88" });
  check(
    "a project chosen that the firm isn't on: the firm is put back, and what waits on the project said",
    // One firm on the project: there is none to choose, so no choice.
    (await says(pg)) === "60 t kr. til beslutning · forfalden" && (await show(pg).count()) === 0 && (await firms(pg)) === 1,
    `${await firms(pg)} firms: ${await says(pg)}`,
  );
  await pg.locator("#ue-project").selectOption({ label: "Alle projekter" });
  check(
    "…and with every project again, every firm",
    (await says(pg)) === all && (await whose()) === "Alle firmaer",
    `${await whose()}: ${await says(pg)}`,
  );

  // ── Speed: a choice answered within 100 ms ──
  const times = [];
  for (const name of ["Nordlys Altanmontage ApS", "Alle firmaer", "Fugemester Nord ApS", "Lysbuen El ApS", "Alle firmaer"]) {
    times.push(
      await pg.evaluate((label) => {
        const el = document.querySelector(".ue-says-text");
        const select = document.querySelector("select.ue-show");
        const was = el.textContent;
        const option = [...select.options].find((o) => o.textContent.trim() === label);
        const t0 = performance.now();
        return new Promise((done) => {
          const seen = new MutationObserver(() => {
            if (el.textContent === was) return;
            seen.disconnect();
            done(Math.round(performance.now() - t0));
          });
          seen.observe(el, { childList: true, characterData: true, subtree: true });
          setTimeout(() => {
            seen.disconnect();
            done(Number.POSITIVE_INFINITY);
          }, 2000);
          select.value = option.value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        });
      }, name),
    );
  }
  check("every choice is answered within 100 ms", Math.max(...times) < 100, `${times.join(", ")} ms`);

  // ── axe, a firm chosen, both themes ──
  await show(pg).selectOption({ label: "Nordlys Altanmontage ApS" });
  await settled(pg);
  const light = await audit(pg);
  check("axe: a firm taken from all, light", light.length === 0, light.join(" | "));
  await pg.getByRole("button", { name: "Mørk" }).click();
  await settled(pg);
  const dark = await audit(pg);
  check("axe: a firm taken from all, dark", dark.length === 0, dark.join(" | "));
  await pg.close();
}
{
  // Under reduced motion the invoices are simply there.
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(url);
  await pg.getByRole("heading", { name: /^(Projekter|Projects)$/ }).waitFor({ timeout: 30_000 });
  await toPlace(pg);
  await pg.locator("select.ue-show").selectOption({ label: "Nordlys Altanmontage ApS" });
  const moving = await pg.evaluate(() => document.getAnimations().filter((a) => a.id === "glide").length);
  check("under reduced motion a firm's invoices are there at once, nothing gliding", moving === 0, `${moving} gliding`);
  await pg.close();
}

// ── English, in a narrow window ────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page(420);
  await pg.locator('.tabbar button[aria-controls="places-drawer"]').click();
  await pg.getByRole("button", { name: "EN", exact: true }).first().click();
  await toPlace(pg, "Subcontractors");
  const na = flat(
    await pg
      .locator(".ue-decisions li.decision")
      .filter({ has: pg.locator('[title^="Invoice NA-2077 · "]') })
      .innerText(),
  );
  check(
    "in English: its heading, its answer and what Omnie finds",
    (await pg.getByRole("heading", { level: 1, name: "Subcontractors" }).count()) === 1 &&
      (await answer(pg)) === "DKK 336k to decide · 1 overdue" &&
      na.includes("DKK 25,510 beyond progress") &&
      na.includes("Approve 169,490"),
    `${await answer(pg)} | ${na}`,
  );
  check("in English: the work drawn as Progress, not Stade", /Progress 95\s?%/.test(na) && !na.includes("Stade"), na);
  const fits = await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const table = await pg.locator(".ue-firms").evaluate((e) => e.scrollWidth <= e.clientWidth + 1);
  check("a narrow window: nothing wider than it, the firms' table within its panel", fits && table, `${fits} ${table}`);
  // A button's spoken name begins as it reads, in English too: "Approve DKK 169,490 …" didn't hold "Approve 169,490".
  const found = await audit(pg);
  check("axe, in English", found.length === 0, found.join(" | "));
  await pg.close();
}

// ── axe-core's WCAG 2.2 A and AA rules, light and dark ───────────────────────────────────────────────────────────────
for (const theme of ["light", "dark"]) {
  const pg = await page();
  if (theme === "dark") await pg.getByRole("button", { name: "Mørk" }).click();
  await toPlace(pg);
  await pg
    .locator(".ue-firms")
    .getByRole("button", { name: /^Nordlys/ })
    .click();
  const list = await audit(pg);
  check(`axe, the place with a firm open (${theme})`, list.length === 0, list.join(", "));
  await line(pg, "S-5602")
    .getByRole("button", { name: /^Hold faktura/ })
    .click();
  await pg.getByRole("button", { name: "Ny faktura" }).first().click();
  await pg.locator(".ue-invoice-form").waitFor();
  const forms = await audit(pg);
  check(`axe, a form and a hold's reason open (${theme})`, forms.length === 0, forms.join(", "));
  await line(pg, "EP-9080")
    .getByRole("button", { name: /^Et andet beløb/ })
    .click();
  await pg.getByRole("alertdialog").waitFor();
  const dialog = await audit(pg);
  check(`axe, the approval (${theme})`, dialog.length === 0, dialog.join(", "));
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
