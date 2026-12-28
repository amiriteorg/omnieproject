// Budgetter (module 3) in the demo build (`vite --mode demo`): the demo's invented records, kept in the page's memory with
// the portal's rules (lib/demo/records.ts). The sold calculation made into its project's budget in a press, changed,
// undone, saved and approved; revised with a reason, set beside the budget it revises, approved; what is to be looked at
// said in place with its fix; unsaved changes kept across places; a calculation approved in Kalkulationer found in
// Budgetter; the project's page with its budget, made from there in a press and opened in Budgetter; the budget as an
// Excel workbook with live formulas, an original and a revision; English; a narrow window; and axe-core's WCAG 2.2 A and
// AA rules on the list and the editor, light and dark. Invented data only. Not part of run.mjs (the desktop's dev server
// has no records):
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/budget-checks.mjs http://127.0.0.1:4797/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { inflateRawSync } from "node:zlib";
import { launch } from "./browser.mjs";
import { fromMenu } from "./menu.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const pictures = process.argv[3] ?? null;
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page(width = 1280) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  // From no payment plan, as a firm starts (the demo otherwise has one per project under way).
  await pg.addInitScript(() => localStorage.setItem("omnie.demo.plans", "none"));
  pg.on("pageerror", (e) => errors.push(String(e)));
  pg.on("dialog", (d) => void d.accept());
  await pg.goto(url);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor({ timeout: 30_000 });
  return pg;
}
const toPlace = async (pg, name) => {
  await pg.getByRole("navigation").getByRole("button", { name }).click();
};
const toBudgets = async (pg) => {
  await toPlace(pg, /^Budgetter|^Budgets/);
  await pg.locator(".budgets-ready, table.budgets, .budget-editor, .empty").first().waitFor();
};
const kpis = (pg) =>
  pg
    .locator("dl.kpis")
    .innerText()
    .then((s) => s.replace(/\s+/g, " "));
const message = (pg) =>
  pg
    .locator(".budget-message")
    .innerText()
    .catch(() => "");
const flaws = (pg) => pg.locator("[data-flaw]").evaluateAll((els) => els.map((e) => e.getAttribute("data-flaw")));
const cost = (pg, number) => pg.getByLabel(`Omkostning, ${number}`, { exact: true });
const approve = async (pg, why) => {
  await pg.getByRole("button", { name: "Godkend", exact: true }).click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.getByRole("textbox", { name: "Hvorfor den godkendes" }).fill(why);
  await dialog.getByRole("button", { name: "Godkend" }).click();
  await pg.locator(".budget-approved").waitFor();
};
const save = async (pg) => {
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });
};
const toList = async (pg) => {
  await pg.getByRole("button", { name: "Alle budgetter" }).click();
  await pg.locator("table.budgets, .budgets-ready").first().waitFor();
};

{
  const pg = await page();
  await toBudgets(pg);
  const ready = await pg.locator(".budgets-ready").innerText();
  check(
    "the sold calculation waits for a budget, with its project; the page says so first, and never that there is nothing",
    /Lyngby Hovedgade 22, solgt\s*048\s/.test(ready) &&
      (await pg.getByText("Ingen budgetter endnu").count()) === 0 &&
      /^\d+ solgte? kalkulation(er)? mangler et budget$/.test(await pg.locator(".budgets-says").innerText()) &&
      !ready.includes("Eksempelvej 7"),
    ready,
  );

  // Drawn before it is made (the look of 2026-12-22): each sold job a column of its cost and what is left on top, on one scale, its
  // price and DG over it, the dearest first.
  await pg.locator(".budgets-ready .budget-bar").first().waitFor();
  const drawn = await pg.locator(".budgets-ready li").evaluateAll((ls) =>
    ls.map((l) => {
      const box = (s) => l.querySelector(s)?.getBoundingClientRect() ?? { height: 0, top: 0, bottom: 0 };
      const tall = (s) => box(s).height;
      return {
        said: l.querySelector(".budget-comes")?.innerText.replace(/\s+/g, " ").trim() ?? "",
        hidden: l.querySelector(".budget-bar")?.getAttribute("aria-hidden"),
        track: tall(".budget-bar"),
        cost: tall(".bar-cost"),
        left: tall(".bar-left"),
        foot: Math.round(box(".bar-cost").bottom),
        onTop: box(".bar-left").bottom <= box(".bar-cost").top && box(".budget-comes > span:last-child").bottom <= box(".bar-left").top,
        button: Math.round(l.querySelector("button")?.getBoundingClientRect().top ?? 0),
      };
    }),
  );
  const lyngby = drawn.find((d) => d.said.startsWith("2,5 mio. kr."));
  check(
    "each sold job is drawn: its cost and what is left as they are to each other, the largest the whole height, the dearest first",
    drawn.length > 1 &&
      drawn[0] === lyngby &&
      drawn.every(
        (d, i) => d.onTop && (i === 0 || d.foot !== drawn[i - 1].foot || d.cost + d.left <= drawn[i - 1].cost + drawn[i - 1].left),
      ) &&
      new Set(drawn.map((d) => `${d.foot} ${d.button}`)).size === new Set(drawn.map((d) => d.foot)).size &&
      drawn.every((d) => d.hidden === "true" && d.cost > 0 && d.left > 0) &&
      lyngby?.said === "2,5 mio. kr. DG 17,9 %" &&
      Math.abs(lyngby.cost + lyngby.left - lyngby.track) <= 3 &&
      Math.abs(lyngby.left / (lyngby.cost + lyngby.left) - 0.179) < 0.01 &&
      drawn.every((d) => d === lyngby || d.cost + d.left < lyngby.cost + lyngby.left),
    JSON.stringify(drawn),
  );

  // At every width the columns are drawn in, the job left over never has a row to itself, and what they come to is in sight.
  for (const width of [1440, 1280, 1180]) {
    await pg.setViewportSize({ width, height: 900 });
    const rows = await pg.locator(".budgets-ready li").evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().top)));
    const total = await pg.locator(".budgets-lead > .tile > span:last-child").boundingBox();
    check(
      `the seven sold jobs are one row at ${width}px, their sum in sight`,
      new Set(rows).size === 1 && total.y + total.height < 900,
      `${rows}`,
    );
  }
  await pg.setViewportSize({ width: 1440, height: 900 });

  // What they come to together is what is drawn of each of them.
  const lead = (await pg.locator(".budgets-lead > .tile").innerText()).replace(/\s+/g, " ");
  const sum = drawn.reduce((n, d) => ({ all: n.all + d.cost + d.left, left: n.left + d.left }), { all: 0, left: 0 });
  const dg = Number(/DG (\d+,\d) %/.exec(lead)?.[1].replace(",", "."));
  check(
    "and what they come to together, with the DG of all of it",
    /mio\. kr\. \d+ job/.test(lead) && Math.abs(dg - (sum.left / sum.all) * 100) < 1,
    `${lead}, drawn ${((sum.left / sum.all) * 100).toFixed(1)}`,
  );

  // Made in a press: the calculation's price and its cost on each budget line, to the øre.
  await pg.locator(".budgets-ready li", { hasText: "Lyngby Hovedgade 22" }).getByRole("button", { name: "Lav budget" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: Oprindeligt budget", level: 1 }).waitFor();
  const made = await kpis(pg);
  const total = await pg.locator(".budget-total").innerText();
  check(
    "the budget is the calculation's price and cost: revenue, cost, DB and DG",
    made.includes("2.547.200,00 kr.") &&
      made.includes("2.090.209,80 kr.") &&
      made.includes("456.990,20 kr.") &&
      made.includes("17,9 %") &&
      total.includes("2.090.209,80"),
    `${made} | ${total}`,
  );
  check(
    "it says what it is made from, and has nothing to look at",
    (await pg.locator(".budget-basis").innerText()) === "Fra “Lyngby Hovedgade 22, solgt”, version 1" &&
      (await pg.getByText("Intet at se på.").count()) === 1,
  );

  // A change, worked out at once, and Undo; a line removed, and brought back from what is said.
  await cost(pg, "4").fill("30000");
  check("a line's cost changes the figures at once", (await kpis(pg)).includes("2.096.209,80 kr."), await kpis(pg));
  await pg.getByRole("button", { name: "Fortryd" }).click();
  check("Undo takes it back", (await kpis(pg)).includes("2.090.209,80 kr.") && (await cost(pg, "4").inputValue()) === "24.000");
  await pg.getByRole("button", { name: "Fjern budgetlinje 8" }).click();
  const removed = await message(pg);
  await pg.locator(".budget-message").getByRole("button", { name: "Fortryd" }).click();
  check(
    "a line removed is said, and Undo beside it brings it back",
    removed.startsWith("8 Container") && (await cost(pg, "8").count()) === 1,
    removed,
  );

  await save(pg);
  check(
    "saved as version 1, a draft",
    (await message(pg)).includes("version 1") && (await pg.locator(".budget-state").innerText()) === "Kladde",
  );
  await toList(pg);
  const listed = await pg.locator("table.budgets tbody").innerText();
  check(
    "in the list: the project, none approved yet, the original a draft; the calculation no longer waits",
    /048 Lyngby Hovedgade 22\s+Intet godkendt endnu[\s\S]*Oprindeligt budget, kladde/.test(listed) &&
      (await pg.locator(".budgets-ready li", { hasText: "Lyngby Hovedgade 22" }).count()) === 0,
    listed,
  );

  // On a phone the amounts broke in two ("2.547.20 / 0"): the budget and what is in progress go under the name.
  await pg.setViewportSize({ width: 390, height: 844 });
  await pg.waitForTimeout(200);
  const phone = await pg.locator("table.budgets tbody tr").evaluateAll((rows) =>
    rows.map((r) => ({
      said: r.innerText.replace(/\s+/g, " ").trim(),
      whole: [...r.querySelectorAll("td.tabular-nums")]
        .filter((c) => c.getClientRects().length > 0)
        .every((c) => c.getBoundingClientRect().height <= r.getBoundingClientRect().height && getComputedStyle(c).whiteSpace === "nowrap"),
    })),
  );
  check(
    "on a phone, the table has no amount in two lines, says the budget under the name, and the page doesn't scroll sideways",
    phone.length > 0 &&
      phone.every((r) => r.whole && r.said.includes("Intet godkendt endnu · Oprindeligt budget, kladde")) &&
      (await pg.evaluate(() => document.documentElement.scrollWidth)) <= 390,
    JSON.stringify(phone),
  );
  await pg.setViewportSize({ width: 1280, height: 900 });

  // Approved: in force, read only, revised from here.
  await pg.getByRole("button", { name: "048 Lyngby Hovedgade 22" }).click();
  await pg.locator(".budget-editor").waitFor();
  await approve(pg, "Overdraget til produktion");
  // In force once the list is read again with it approved.
  await pg.locator(".budget-state", { hasText: "Gældende" }).waitFor();
  check(
    "approved: in force, nothing can be changed, and it is revised from here",
    (await pg.locator(".budget-state").innerText()) === "Gældende" &&
      (await cost(pg, "1").isDisabled()) &&
      (await pg.getByRole("button", { name: "Revidér" }).count()) === 1 &&
      (await pg.getByRole("button", { name: "Godkend", exact: true }).count()) === 0 &&
      (await pg.locator("table.budget-chain").innerText()).includes("Oprindeligt budget · Gældende"),
    (
      await pg
        .locator("table.budget-chain")
        .innerText()
        .catch(() => "no chain")
    ).replace(/\s+/g, " "),
  );

  // A revision: says why, set beside the budget it revises.
  await pg.getByRole("button", { name: "Revidér" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: Revision 1", level: 1 }).waitFor();
  check(
    "a revision starts as the budget in force, and asks why it is made",
    JSON.stringify(await flaws(pg)) === JSON.stringify(["no-reason", "unchanged"]) &&
      (await pg.locator(".budget-basis").innerText()).startsWith("En revision af Oprindeligt budget"),
    JSON.stringify(await flaws(pg)),
  );
  await pg.getByRole("button", { name: "Skriv hvorfor" }).click();
  const inReason = await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  check("Skriv hvorfor puts the person in the reason", inReason === "Hvorfor den revideres", String(inReason));
  await pg.keyboard.type("Tillæg 1: ekstra altan");
  await pg.getByLabel("Omsætning", { exact: true }).fill("2647200");
  await cost(pg, "1").fill("369400");
  const line1 = await pg.locator('tr[data-line="1"]').innerText();
  const beside = await kpis(pg);
  check(
    "beside the budget it revises: each line before, now and the change; DG's change in points",
    line1.includes("309.400") && line1.includes("+60.000") && /point fra Oprindeligt budget/.test(beside) && (await flaws(pg)).length === 0,
    `${line1.replace(/\s+/g, " ")} | ${beside}`,
  );
  // The audit of 2026-12-20: the change was in colour alone. It has an arrow, and says which way in words.
  const changed = pg.locator('tr[data-line="1"] .budget-change');
  const changeWords = await changed.textContent().catch(() => "");
  check(
    "the change says which way with an arrow and in words, not by colour alone",
    (await changed.locator("svg").count()) === 1 && /^\+60\.000\s*mere$/.test((changeWords ?? "").replace(/\u00a0/g, " ").trim()),
    changeWords ?? "",
  );
  // The audit of 2026-12-21 (sales 12): the cost up was red while the revenue rose by more and the DG with it. A line's
  // change is in plain ink; the DG's change says what it did.
  const inks = await changed.evaluate((el) => {
    const token = (name) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${name})`;
      el.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    return { change: getComputedStyle(el).color, ink2: token("--ink-2"), bad: token("--bad") };
  });
  check(
    "a line's cost up is in plain ink, not the bad colour",
    inks.change === inks.ink2 && inks.change !== inks.bad,
    JSON.stringify(inks),
  );
  await save(pg);
  await approve(pg, "Tillæg 1 godkendt");
  await toList(pg);
  const now = await pg.locator("table.budgets tbody").innerText();
  check(
    "the list shows the revision in force, with its revenue and DG",
    /Revision 1\s+2\.647\.200\s+2\.150\.209,80\s+18,8 %/.test(now.replace(/\u00a0/g, " ")),
    now,
  );

  // Changes not saved are kept across places, and said in the list.
  await pg.getByRole("button", { name: "048 Lyngby Hovedgade 22" }).click();
  await pg.getByRole("button", { name: "Revidér" }).click();
  await pg.getByLabel("Omsætning", { exact: true }).fill("2700000");
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await toBudgets(pg);
  check(
    "another place and back: the revision open as it was left, not saved",
    (await pg.getByLabel("Omsætning", { exact: true }).inputValue()) === "2.700.000" &&
      (await pg.getByText("Dine ændringer, der ikke er gemt, er her stadig.").count()) === 1,
  );
  await toList(pg);
  check(
    "the list says the revision isn't saved",
    (await pg.locator("table.budgets tbody").innerText()).includes("Revision 2, ikke gemt"),
    await pg.locator("table.budgets tbody").innerText(),
  );

  // A calculation approved in Kalkulationer is in Budgetter: the demo's store is one for the page.
  await toPlace(pg, /^Kalkulationer/);
  await pg.getByRole("button", { name: "Eksempelvej 7, tilbud" }).click();
  await pg.getByRole("heading", { name: "Eksempelvej 7, tilbud", level: 1 }).waitFor();
  await pg.getByRole("button", { name: "Godkend", exact: true }).click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.getByRole("textbox", { name: "Hvorfor den godkendes" }).fill("Solgt");
  await dialog.getByRole("button", { name: "Godkend" }).click();
  await pg.locator(".calc-approved").waitFor();
  await toBudgets(pg);
  await toList(pg).catch(() => {});
  const waiting = await pg.locator(".budgets-ready").innerText();
  check(
    "approved in Kalkulationer, it waits in Budgetter; its project is chosen in the budget",
    /Eksempelvej 7, tilbud\s*Intet projekt endnu/.test(waiting),
    waiting,
  );
  await pg.locator(".budgets-ready li", { hasText: "Eksempelvej 7" }).getByRole("button", { name: "Lav budget" }).click();
  await pg.locator(".budget-editor").waitFor();
  check("without a project: said, with its fix", (await flaws(pg)).includes("no-project"), JSON.stringify(await flaws(pg)));
  // The audit of 2026-12-21 (sales 8): the strip of figures was named "Budgetlinjer", as the lines under it.
  check("the editor's figures are named for what they are", (await pg.locator('dl.kpis[aria-label="Budgettets tal"]').count()) === 1);
  await pg.getByRole("button", { name: "Vælg projekt" }).click();
  const inProject = await pg.evaluate(() => document.activeElement?.tagName);
  check("Vælg projekt puts the person in the project", inProject === "SELECT", String(inProject));
  // A project that has a budget in force: this one can't be approved; the fix opens the one in force.
  await pg.locator('select[data-fix="project"]').selectOption("048");
  check(
    "a project with a budget in force: said, and offered to open that one",
    (await flaws(pg)).includes("exists") && (await pg.getByRole("button", { name: "Åbn Revision 1" }).count()) === 1,
    JSON.stringify(await flaws(pg)),
  );
  await pg.getByRole("button", { name: "Åbn Revision 1" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: Revision 1", level: 1 }).waitFor();
  check("the fix opens the budget in force", (await pg.locator(".budget-state").innerText()) === "Gældende");
  await pg.close();
}

// A workbook's parts, with no library: only the zip the writer makes is read (as calculation-checks.mjs reads it).
function unzip(file) {
  const parts = new Map();
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = file.readUInt32LE(end + 16);
  for (let n = file.readUInt16LE(end + 10); n > 0; n--) {
    const method = file.readUInt16LE(at + 10);
    const size = file.readUInt32LE(at + 20);
    const nameLength = file.readUInt16LE(at + 28);
    const name = file.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const local = file.readUInt32LE(at + 42);
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    const data = file.subarray(start, start + size);
    parts.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    at += 46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
  }
  return parts;
}

{
  // The project's page (module 3c): the sold calculation waiting, made into the budget in a press; the budget in force
  // with its figures, and where the project's own figures don't agree with it; Åbn i Budgetter; a revision in progress.
  // And Eksportér til Excel, of an original and of a revision: named by the project's number and its step, never its name.
  const pg = await page();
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
  const toProject = async () => {
    await toPlace(pg, /^Projekter/);
    await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
    await pg.getByText("Lyngby Hovedgade 22").first().click();
    await pg.locator(".project-budget-none, .project-budget-current").first().waitFor({ timeout: 15_000 });
  };
  const panel = () =>
    pg
      .locator(".project-budget")
      .innerText()
      .then((s) => s.replace(/\s+/g, " "));
  /** The workbook saved by the nth press: its name, its sheet's XML and the workbook's. */
  const exported = async (count) => {
    await fromMenu(pg, "Eksportér til Excel");
    await pg.waitForFunction((n) => window.__saved.length === n, count, { timeout: 15_000 });
    const saved = (await pg.evaluate(() => window.__saved)).at(-1);
    const parts = unzip(Buffer.from(saved.bytes));
    return {
      name: saved.name,
      sheet: parts.get("xl/worksheets/sheet1.xml")?.toString("utf8") ?? "",
      book: parts.get("xl/workbook.xml")?.toString("utf8") ?? "",
    };
  };

  await toProject();
  const none = await panel();
  check(
    "the project's page: no budget yet, the cost budget above the Budgetark's, and the sold calculation waiting to become it",
    none.includes("Projektet har intet budget i Omnie endnu. Omkostningsbudgettet ovenfor er Budgetarkets.") &&
      none.includes("Kalkulationen “Lyngby Hovedgade 22, solgt” er solgt og venter på at blive projektets budget."),
    none,
  );
  await pg.locator(".project-budget").getByRole("button", { name: "Lav budget" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: Oprindeligt budget", level: 1 }).waitFor();
  const madeHead = await pg.locator(".view-head").innerText();
  check(
    "Lav budget there makes it in Budgetter, a draft, said once not to be saved yet",
    (await pg.locator(".budget-state").innerText()) === "Kladde" &&
      madeHead.split("Ikke gemt").length === 2 &&
      /Ikke gemt endnu/.test(madeHead),
    madeHead,
  );

  // Exported before it is saved: the budget as the page shows it.
  const original = await exported(1);
  check(
    "Eksportér til Excel: named by the project's number and step; cost, DB and DG live formulas with Omnie's figures",
    /^Budget-048-Oprindeligt-budget-\d{4}-\d{2}-\d{2}\.xlsx$/.test(original.name) &&
      /<c r="D7"[^>]*><f>D\d+<\/f><v>2090209\.8<\/v><\/c>/.test(original.sheet) &&
      /<c r="D8"[^>]*><f>D6-D7<\/f><v>456990\.2<\/v><\/c>/.test(original.sheet) &&
      /<c r="D9"[^>]*><f>IF\(D6(&gt;|>)0,D8\/D6\*100,(&quot;|")(&quot;|")\)<\/f><v>17\.94/.test(original.sheet) &&
      /<f>SUM\(D12:D\d+\)<\/f><v>2090209\.8<\/v>/.test(original.sheet) &&
      original.sheet.includes('hidden="1"') &&
      original.book.includes('name="Budget"'),
    original.name,
  );
  check("…and nothing of the project's name or address in the file's name", !/Lyngby|Hovedgade/.test(original.name), original.name);

  await save(pg);
  await approve(pg, "Overdraget til produktion");
  await toProject();
  const current = await panel();
  check(
    "approved, on the project's page: in force, its figures, and where the Budgetark doesn't agree, said",
    current.includes("Oprindeligt budget gælder, godkendt") &&
      current.includes("2.547.200,00 kr.") &&
      current.includes("17,9 %") &&
      current.includes("Projektets tal siger ikke det samme som Oprindeligt budget:") &&
      current.includes("Solgt 2.540.000,00 kr. (Budgetark), budgettet 2.547.200,00 kr.") &&
      current.includes("Omnie ændrer ikke Budgetarket."),
    current,
  );
  // Of the two the Budgetark's counts, until the office says it is done with it (the owner's decision of 2026-12-26).
  const counts = pg.locator(".project-budget-counts");
  const says = async (name) => (await counts.getByRole("button", { name, exact: true }).getAttribute("aria-pressed")) === "true";
  check("the Budgetark's budget counts, though one is approved in Omnie", await says("Budgetarket"), await counts.innerText());
  if (pictures) await pg.locator(".project-budget").screenshot({ path: `${pictures}/counts-sheet.png` });
  await counts.getByRole("button", { name: "Omnies", exact: true }).click();
  await pg.locator(".project-budget-differs").waitFor({ state: "detached", timeout: 15_000 });
  const left = await panel();
  check(
    "a press, and Omnie's counts: nothing disagrees any more, and the sheet is said to be left as it is",
    (await says("Omnies")) &&
      /Intet på siden er fra .+\.xlsx mere\. Filen er ikke ændret\./.test(left) &&
      !left.includes("siger ikke det samme"),
    left,
  );
  const page048 = async () => (await pg.locator("section.view").innerText()).replace(/\s+/g, " ");
  const own = await page048();
  if (pictures) await pg.screenshot({ path: `${pictures}/counts-omnie.png`, fullPage: true });
  check(
    "the page has its price, 2.547.200, and none of the sheet's 2.540.000",
    own.includes("2.547.200") && !own.includes("2.540.000"),
    own.slice(0, 400),
  );
  await toBudgets(pg);
  await toProject();
  check("it still does when the project is opened again", (await says("Omnies")) && !(await page048()).includes("2.540.000"));
  await counts.getByRole("button", { name: "Budgetarket", exact: true }).click();
  await pg.locator(".project-budget-differs").waitFor({ timeout: 15_000 });
  check("and the Budgetark's is back in a press", (await says("Budgetarket")) && (await page048()).includes("2.540.000"));

  await pg.locator(".project-budget").getByRole("button", { name: "Åbn i Budgetter" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: Oprindeligt budget", level: 1 }).waitFor();
  check("Åbn i Budgetter opens the budget in force", (await pg.locator(".budget-state").innerText()) === "Gældende");

  // A revision exported beside the budget it revises: before, now, and the change.
  await pg.getByRole("button", { name: "Revidér" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: Revision 1", level: 1 }).waitFor();
  await pg.getByRole("button", { name: "Skriv hvorfor" }).click();
  await pg.keyboard.type("Tillæg 1: ekstra altan");
  await pg.getByLabel("Omsætning", { exact: true }).fill("2647200");
  await cost(pg, "1").fill("369400");
  const revision = await exported(2);
  check(
    "a revision's workbook: the budget it revises, the revision and the change, each line's too",
    /^Budget-048-Revision-1-\d{4}-\d{2}-\d{2}\.xlsx$/.test(revision.name) &&
      /<c r="F6"[^>]*><f>E6-D6<\/f><v>100000<\/v><\/c>/.test(revision.sheet) &&
      /<f>E(\d+)-D\1<\/f><v>60000<\/v>/.test(revision.sheet) &&
      /<c r="F9"[^>]*><f>IF\(D9=/.test(revision.sheet),
    revision.name,
  );

  // Saved, not approved: in progress on the project's page, opened from there.
  await save(pg);
  await toProject();
  const progress = await panel();
  check(
    "a revision saved is in progress on the project's page; the original still in force",
    progress.includes("Oprindeligt budget gælder") && progress.includes("I gang Revision 1, kladde"),
    progress,
  );
  await pg.locator(".project-budget-drafts").getByRole("button", { name: "Åbn Revision 1" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: Revision 1", level: 1 }).waitFor();
  check("…and Åbn opens it in Budgetter", (await pg.locator(".budget-state").innerText()) === "Kladde");
  await pg.close();
}

{
  // English, a narrow window: the tables scroll inside their panels, the page doesn't.
  const pg = await page(700);
  await pg
    .getByRole("button", { name: "Open menu" })
    .or(pg.getByRole("button", { name: "Åbn menu" }))
    .first()
    .click();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await toBudgets(pg);
  await pg.getByRole("heading", { name: "Budgets", level: 1 }).waitFor();
  await pg.locator(".budgets-ready li", { hasText: "Lyngby Hovedgade 22" }).getByRole("button", { name: "Make budget" }).click();
  await pg.locator(".budget-editor").waitFor();
  const text = await kpis(pg);
  check("in English", text.includes("Contribution ratio (DG)") && (await pg.getByText("Nothing to look at.").count()) === 1, text);
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("700px wide: nothing runs off the page", wide <= 0, `${wide}px`);
  await pg.close();
}

// axe-core's WCAG 2.2 A and AA rules on the list and the editor, light and dark.
for (const theme of ["light", "dark"]) {
  const pg = await page();
  if (theme === "dark") await pg.getByRole("button", { name: "Mørk" }).click();
  await toBudgets(pg);
  await pg.addScriptTag({ content: axe });
  const audit = (within = null) =>
    pg.evaluate(async (selector) => {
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
  const list = await audit();
  check(`axe, the list (${theme})`, list.length === 0, list.join(", "));
  await pg.locator(".budgets-ready li", { hasText: "Lyngby Hovedgade 22" }).getByRole("button", { name: "Lav budget" }).click();
  await pg.locator(".budget-editor").waitFor();
  const editor = await audit();
  check(`axe, the editor (${theme})`, editor.length === 0, editor.join(", "));
  // The project's page with its budget in force and what doesn't agree with it: the panel, as the page has it.
  await save(pg);
  await approve(pg, "Overdraget til produktion");
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.getByText("Lyngby Hovedgade 22").first().click();
  await pg.locator(".project-budget-differs").waitFor({ timeout: 15_000 });
  await pg.addScriptTag({ content: axe });
  const project = await audit(".project-budget");
  check(`axe, the project's budget (${theme})`, project.length === 0, project.join(", "));
  await pg.close();
}

// ── A project's page opens on its money (the audit of 2026-12-20, Sales 10) ─────────────────────────────────────────
{
  const pg = await page();
  await pg.getByText("Lyngby Hovedgade 22", { exact: true }).first().click();
  await pg.getByRole("heading", { name: "Lyngby Hovedgade 22", level: 1 }).waitFor();
  await pg.locator("#sources-title").waitFor({ timeout: 15_000 });
  await pg.waitForTimeout(800);
  const order = await pg.evaluate(() =>
    [...document.querySelectorAll(".view h2[id]")].map((h) => ({ id: h.id, top: Math.round(h.getBoundingClientRect().top + scrollY) })),
  );
  const at = (id) => order.findIndex((h) => h.id === id);
  check(
    "the page opens on its money: Hvor ender vi?, then Økonomi's lines, then Budget, all before Fase",
    at("ending-title") >= 0 &&
      at("finances-title") > at("ending-title") &&
      at("project-budget-title") > at("finances-title") &&
      at("phase-title") > at("project-budget-title") &&
      at("phase-title") > at("project-subcontracts"),
    order.map((h) => h.id).join(" "),
  );
  // With no plan in Omnie, the workbook's is the payment plan, alone (the QC of 2026-12-20: a second card said there was
  // none). Where Omnie has one, the two are read together: payment-plan-checks.mjs.
  check(
    "no plan in Omnie: the workbook's payment plan alone, straight after e-conomic's figures",
    at("project-payment-plan") === -1 && at("payments-title") === at("economic-costs") + 1,
    order.map((h) => h.id).join(" "),
  );
  // The phase beside the title and status, leading to the panel.
  const chip = pg.locator(".view-head .phase-chip");
  const words = (await chip.count()) === 1 ? (await chip.innerText()).trim() : "";
  check(
    "the phase sits beside the title, named for what pressing it does",
    words === "Byggetilladelse" && (await chip.getAttribute("aria-label")) === "Byggetilladelse: skift fase",
    `${words} // ${await chip.getAttribute("aria-label").catch(() => null)}`,
  );
  if (words) {
    await chip.click();
    await pg.waitForTimeout(400);
    const there = await pg.evaluate(() => ({
      focused: document.activeElement?.classList.contains("phase-choice") ?? false,
      top: Math.round(document.getElementById("phase-title")?.getBoundingClientRect().top ?? -1),
    }));
    check(
      "pressed, it goes to the Fase panel with the next phase to choose focused",
      there.focused && there.top >= 0 && there.top < 300,
      JSON.stringify(there),
    );
  }
  // The section bar names every section, in the page's order (the audit of 2026-12-21, shell 9: it left four out and said
  // "Kilder"), and each leads to its own.
  const bar = await pg.locator("nav.section-bar button").allInnerTexts();
  check(
    "the section bar names every section, Budget, Stade, UE and Fase among them, in the page's order",
    bar.join("|") ===
      "Hvor ender vi?|Økonomi|Måned for måned|Tal|Budget|e-conomic|Betalingsplan|Stade|UE|Disponeret|Fase|Bemanding|Montører|Datakilder",
    bar.join("|"),
  );
  const targets = [
    ["Budget", "project-budget-title"],
    // No plan in Omnie here: the workbook's.
    ["Betalingsplan", "payments-title"],
    ["Stade", "project-stade"],
    ["UE", "project-subcontracts"],
    ["Fase", "phase-title"],
    ["Montører", "fitters-title"],
    ["Bemanding", "crew-on"],
  ];
  const lands = [];
  for (const [name] of targets) {
    // Without the button, a failed check rather than a stopped suite.
    const link = pg.locator("nav.section-bar").getByRole("button", { name, exact: true });
    if ((await link.count()) === 0) {
      lands.push(`${name}→none`);
      continue;
    }
    await link.click();
    await pg.waitForTimeout(150);
    lands.push(`${name}→${await pg.evaluate(() => document.activeElement?.id ?? "")}`);
  }
  check("each leads to its section's heading", lands.join(" ") === targets.map(([name, id]) => `${name}→${id}`).join(" "), lands.join(" "));
  // A phone: the bar is one row that scrolls sideways, not rows held over the page.
  await pg.setViewportSize({ width: 390, height: 844 });
  await pg.evaluate(() => scrollTo(0, 0));
  await pg.waitForTimeout(300);
  const phone = await pg.evaluate(() => {
    const nav = document.querySelector("nav.section-bar");
    return {
      h: Math.round(nav?.getBoundingClientRect().height ?? -1),
      scrolls: (nav?.scrollWidth ?? 0) > (nav?.clientWidth ?? 0),
      page: document.documentElement.scrollWidth,
    };
  });
  check(
    "on a phone the bar is one row that scrolls, and the page is no wider than the window",
    phone.h <= 46 && phone.scrolls && phone.page <= 390,
    JSON.stringify(phone),
  );
  // Hvor ender vi?'s two figures, each within its own box on a phone (the QC of 2026-12-20: "1.633.783,46 kr." needed
  // 196px of a 154px column and ran into the line between them).
  const ending = await pg.locator(".ending-figures .kpi").evaluateAll((kpis) =>
    kpis.map((kpi) => {
      const box = kpi.getBoundingClientRect();
      const value = kpi.querySelector(".kpi-value");
      const pad = Number.parseFloat(getComputedStyle(kpi).paddingRight) || 0;
      const range = document.createRange();
      range.selectNodeContents(value);
      return { value: value.textContent, over: Math.round(range.getBoundingClientRect().right - (box.right - pad)) };
    }),
  );
  check(
    "on a phone Hvor ender vi?'s figures each fit their box",
    ending.length === 2 && ending.every((e) => e.over <= 0),
    JSON.stringify(ending),
  );
  await pg.close();
}

// The audit of 2026-12-21 (sales 5): two sold calculations for one project waited for a budget side by side, unsaid.
{
  const pg = await page();
  await toPlace(pg, /^Kalkulationer/);
  await pg.getByRole("button", { name: "Eksempelvej 7, tilbud" }).click();
  await pg.getByRole("heading", { name: "Eksempelvej 7, tilbud", level: 1 }).waitFor();
  await pg.getByLabel("Projekt", { exact: true }).selectOption("048");
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });
  await pg.getByRole("button", { name: "Godkend", exact: true }).click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.getByRole("textbox", { name: "Hvorfor den godkendes" }).fill("Solgt");
  await dialog.getByRole("button", { name: "Godkend" }).click();
  await pg.locator(".calc-approved").waitFor();
  await toBudgets(pg);
  const lines = await pg
    .locator(".budgets-ready li")
    .evaluateAll((els) =>
      els.map((li) => ({ text: li.innerText.replace(/\s+/g, " "), said: li.querySelector('[data-flaw="sold-twice"] svg') !== null })),
    );
  // The demo has other sold ones, one for each of their projects: those say nothing.
  const twice = lines.filter((l) => l.text.includes("048"));
  check(
    "two sold calculations for one project: each says so, with the icon, and no other does",
    twice.length === 2 &&
      twice.every((l) => l.said && l.text.includes("Projektet har 2 solgte kalkulationer. Et budget laves af én.")) &&
      lines.every((l) => l.said === twice.includes(l)),
    JSON.stringify(lines),
  );
  await pg.close();
}

// The audit of 2026-12-22: a job sold and budgeted in Omnie under a new number was in Budgetter alone: not among the projects,
// and no one could be put on it.
{
  const pg = await page();
  await toBudgets(pg);
  await pg.locator(".budgets-ready li", { hasText: "Nørre Alle 23" }).getByRole("button", { name: "Lav budget" }).click();
  await pg.getByRole("combobox", { name: "Projekt" }).selectOption({ label: "Nyt projektnummer…" });
  await pg.keyboard.insertText("060");
  // One press, straight from the number: the page may not move under it as the number is taken.
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  const saved = await pg
    .locator(".save-bar")
    .waitFor({ state: "detached", timeout: 5_000 })
    .then(
      () => true,
      () => false,
    );
  check("a new project number written, one press on Gem saves the budget", saved);
  if (!saved) await save(pg);
  await approve(pg, "Overdraget");
  await toPlace(pg, /^Projekter/);
  const listed = pg.locator("main tbody tr", { hasText: "Nørre Alle 23" });
  await listed.waitFor({ timeout: 10_000 }).catch(() => {});
  check("a job budgeted in Omnie alone is among the projects, by name", (await listed.count()) === 1);
  await listed.getByRole("button").first().click();
  await pg.getByRole("heading", { name: "Nørre Alle 23", level: 1 }).waitFor();
  const says = (await pg.locator("main").innerText()).replace(/\s+/g, " ");
  if (pictures) await pg.screenshot({ path: `${pictures}/eget-projekt.png`, fullPage: true });
  check(
    "…its page has the budget's figures, and says where they are from",
    says.includes("Budget i Omnie") &&
      says.includes("Intet Budgetark. Tallene er fra budgettet godkendt i Omnie.") &&
      !says.includes("NaN"),
    says.slice(0, 700),
  );
  await pg
    .getByRole("navigation")
    .getByRole("button", { name: /^Bemanding/ })
    .first()
    .click();
  await pg.getByRole("button", { name: "Sæt på projekt" }).first().click();
  const offered = await pg.locator("option", { hasText: "060 Nørre Alle 23" }).count();
  check("…and someone can be put on it", offered > 0);
  await pg.close();
}

// The audit of 2026-12-22: revised without saying why, the portal's own words came back ("reason (mangler)"); and on a phone the
// page was 583px wide once a figure had moved, the save button below the screen and the costs past the edge.
{
  const pg = await page(390);
  await pg.evaluate(() => {
    location.hash = "#/budgetter";
  });
  await pg.locator(".budgets-ready li", { hasText: "Lyngby Hovedgade 22" }).getByRole("button", { name: "Lav budget" }).click();
  // V20 of the audit of 2026-12-26: names were cut at 13 letters here. Each takes the lines it needs, and Enter adds none.
  const long = pg.getByLabel("Budgetlinje, 9", { exact: true });
  await long.waitFor();
  const cut = await pg.evaluate(() =>
    [...document.querySelectorAll('.budget-lines [aria-label^="Budgetlinje, "]')]
      .filter((f) => f.scrollWidth > f.clientWidth + 1 || f.scrollHeight > f.clientHeight + 1)
      .map((f) => f.value),
  );
  const was = await long.inputValue();
  await long.press("End");
  await long.press("Enter");
  check(
    "on a phone no line's name is cut, and Enter puts no new line in one",
    cut.length === 0 && was.length > 20 && (await long.inputValue()) === was,
    `${cut.join(", ")} | ${was}`,
  );
  await save(pg);
  await approve(pg, "Overdraget");
  await pg.getByRole("button", { name: "Revidér" }).click();
  await cost(pg, "2").fill("960000");
  await cost(pg, "2").press("Tab");
  const phone = await pg.evaluate(() => {
    const inside = (e) => e !== null && e.getBoundingClientRect().left >= 0 && e.getBoundingClientRect().right <= innerWidth;
    return {
      page: document.documentElement.scrollWidth,
      name: inside(document.querySelector('.budget-lines [aria-label="Budgetlinje, 2"]')),
      cost: inside(document.querySelector('.budget-lines [aria-label="Omkostning, 2"]')),
      moved: inside(document.querySelector(".budget-lines .budget-change")),
    };
  });
  if (pictures) await pg.screenshot({ path: `${pictures}/revision-telefon.png` });
  check(
    "on a phone a revision is no wider than the screen, each line's name, cost and change on it",
    phone.page === 390 && phone.name && phone.cost && phone.moved,
    JSON.stringify(phone),
  );
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.waitForFunction(() => document.querySelector(".budget-message")?.textContent.trim());
  const at = await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  check(
    "saved without a reason, it asks for one, in the field for it",
    (await message(pg)).includes("En revision siger, hvorfor den laves.") && at === "Hvorfor den revideres",
    `${await message(pg)} | ${at}`,
  );
  await pg.keyboard.insertText("Stål billigere");
  await save(pg);
  check("…and is saved once it has it", (await message(pg)).includes("version 1"), await message(pg));
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
