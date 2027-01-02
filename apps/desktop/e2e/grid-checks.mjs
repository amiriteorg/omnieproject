// What a computer opens a place's records in (the owner, 2026-12-23: "a more advanced interface and with a near native excel /
// and linear/notion inspired approach on the desktop/laptop web version"; components/grid.tsx): moved in with the arrows,
// added up at its foot, changed by typing, pasted into and taken back, sorted, filtered and grouped from its head, and seen the
// way it was left. A phone never gets one. Needs the demo build, for its records:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/grid-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const browser = await launch({ folded: true, grid: true });
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => (s ?? "").replace(/\s+/g, " ").trim();
const DESK = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const PLACES = ["projekter", "tilbud", "betalingsplaner", "stade", "kalkulationer", "tillaeg", "underentreprenoerer"];

const open = async (place, options = DESK, { theme = "light", lang } = {}) => {
  const context = await browser.newContext(options);
  await context.addInitScript(
    ([t, l]) => {
      try {
        localStorage.setItem("omnie.theme.chosen", t);
        if (l) localStorage.setItem("omnie.lang", l);
      } catch {}
    },
    [theme, lang],
  );
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(`${place}: ${e}`));
  await go(pg, place);
  return pg;
};
const go = async (pg, place) => {
  await pg.goto("about:blank");
  await pg.goto(`${url}#/${place}`);
  await pg.locator("main h1").waitFor();
  await pg.waitForTimeout(700);
};
const grid = (pg) => pg.locator("[role=grid]");
const names = (pg) => pg.locator(".grid-row").evaluateAll((l) => l.map((r) => r.dataset.row));
const foot = async (pg) => flat(await pg.locator(".grid-foot").innerText());
/** The cell the arrows are on: its column, and what it says. */
const here = (pg) =>
  pg.evaluate(() => {
    const cell = document.getElementById(document.querySelector("[role=grid]").getAttribute("aria-activedescendant"));
    return {
      field: cell?.dataset.field ?? null,
      row: cell?.closest("[data-row]")?.dataset.row ?? null,
      text: (cell?.innerText ?? "").replace(/\s+/g, " ").trim(),
    };
  });
const cell = (pg, row, field) => pg.locator(`.grid-row[data-row="${row}"] [data-field="${field}"]`);
const said = async (pg, row, field) => flat(await cell(pg, row, field).innerText());
const head = (pg, key) => pg.locator(`.grid-head[data-key="${key}"] button`).first();
const audit = async (pg) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] });
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`);
  });
};

// ── Where it is, and where it isn't ─────────────────────────────────────────────────────────────────────────────────
{
  const pg = await open("projekter");
  const without = [];
  const wide = [];
  for (const place of PLACES) {
    await go(pg, place);
    if ((await grid(pg).count()) !== 1 || (await pg.locator(".grid-row").count()) < 4) without.push(place);
    const over = await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (over > 0) wide.push(`${place} ${over}`);
  }
  check("a computer opens each place's records as a sheet", without.length === 0, without.join(", "));
  await go(pg, "timer");
  check(
    "and Timer on its table of days, a column each",
    (await pg.locator("#hours-grid th, .team-table th").count()) >= 28,
    `${await pg.locator("#hours-grid th, .team-table th").count()}`,
  );
  check("what is wider than the window scrolls in the sheet, never the page", wide.length === 0, wide.join(", "));
  await pg.context().close();

  const phone = await open("projekter", PHONE);
  const got = [];
  for (const place of PLACES) {
    await go(phone, place);
    if ((await grid(phone).count()) > 0 || (await phone.locator("[data-look=grid]").count()) > 0) got.push(place);
  }
  check("a phone opens on its tiles and is offered no sheet", got.length === 0, got.join(", "));
  await phone.context().close();
}

// ── Moved in as a sheet is ──────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await open("projekter");
  await grid(pg).focus();
  const first = await here(pg);
  await pg.keyboard.press("ArrowDown");
  await pg.keyboard.press("ArrowRight");
  const moved = await here(pg);
  check(
    "the arrows move one cell at a time, and a screen reader is told which",
    first.row !== null && moved.row !== first.row && moved.field === "name" && moved.text === moved.row,
    JSON.stringify([first, moved]),
  );
  await pg.keyboard.press("Meta+ArrowDown");
  await pg.keyboard.press("Meta+ArrowRight");
  const end = await here(pg);
  const rows = await names(pg);
  check("⌘ and an arrow go to the edge, as in Excel", end.row === rows.at(-1) && end.row !== null, JSON.stringify(end));
  await pg.keyboard.press("Meta+Home");
  await pg.keyboard.press("Enter");
  await pg.waitForTimeout(400);
  check("Enter on a cell that can't be changed opens its project", /#\/projekter\/\d+/.test(await pg.evaluate(() => location.hash)));
  await pg.goBack();
  await grid(pg).waitFor();

  // What is chosen is added up at the foot, exactly.
  const field = "spent";
  const shown = await names(pg);
  // Three in whole kroner: the third row's is 168.450,75, and cells rounded one by one don't add up to their sum rounded.
  await cell(pg, shown[3], field).click();
  await cell(pg, shown[5], field).click({ modifiers: ["Shift"] });
  const three = await Promise.all(shown.slice(3, 6).map((r) => said(pg, r, field)));
  const sum = three.reduce((a, x) => a + Number(x.replace(/\./g, "")), 0);
  const line = await foot(pg);
  check(
    "three cells chosen say their average, count and sum at the foot",
    line.includes("Antal 3") && line.includes("Gns.") && line.includes(`Sum ${sum.toLocaleString("da-DK")}`),
    `${three.join(" + ")} → ${line}`,
  );
  await pg.keyboard.press("Escape");
  check("and Escape lets go of them", !(await foot(pg)).includes("Sum"), await foot(pg));

  // A percentage has no sum, and an average of them would weigh a small project as much as a large one: the count alone.
  await cell(pg, shown[0], "marginMoved").click();
  await cell(pg, shown[2], "marginMoved").click({ modifiers: ["Shift"] });
  const points = await foot(pg);
  check("cells of points are counted, never added up or averaged", /Antal \d/.test(points) && !/Gns\.|Sum/.test(points), points);
  // Nor is a percentage put together with the kroner beside it.
  await cell(pg, shown[2], "resultMoved").click({ modifiers: ["Shift"] });
  const mixed = await foot(pg);
  check("nor put together with the kroner beside them", /Antal \d/.test(mixed) && !/Gns\.|Sum/.test(mixed), mixed);
  await pg.context().close();
}

// ── Sorted, filtered and grouped from its head ──────────────────────────────────────────────────────────────────────
{
  const pg = await open("projekter");
  const before = await names(pg);
  await head(pg, "name").click();
  await pg.getByRole("button", { name: "A til Å" }).click();
  await pg.waitForTimeout(200);
  const sorted = await names(pg);
  check(
    "a column's head sorts by it",
    sorted.join() === [...before].sort(new Intl.Collator("da", { numeric: true }).compare).join() && sorted.join() !== before.join(),
    sorted.join(", "),
  );
  check("and says so to a screen reader", (await pg.locator('.grid-head[data-key="name"]').getAttribute("aria-sort")) === "ascending");

  // By how far each is from its budget: the worst first, and a project without a figure last.
  await head(pg, "marginMoved").click();
  await pg.getByRole("button", { name: "Mindste først" }).click();
  await pg.waitForTimeout(200);
  const moves = (await Promise.all((await names(pg)).map((r) => said(pg, r, "marginMoved")))).map((x) =>
    /\d/.test(x) ? Number(x.replace("−", "-").replace("+", "").replace(",", ".")) : null,
  );
  const known = moves.filter((x) => x !== null);
  check(
    "the projects go in order of how far their margin is from their budget",
    known.length > 3 &&
      known[0] < 0 &&
      known.every((x, i) => i === 0 || known[i - 1] <= x) &&
      moves.slice(known.length).every((x) => x === null),
    moves.join(", "),
  );
  await pg.locator('.grid-head[data-key="marginMoved"]').scrollIntoViewIfNeeded();
  if (process.env.SHOT) await pg.screenshot({ path: `${process.env.SHOT}/moved.png` });

  await head(pg, "status").click();
  const over = pg.getByRole("button", { name: "Kun Over budget" });
  await over.locator("xpath=..").hover();
  await over.click();
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(200);
  const left = await names(pg);
  check(
    "a filter leaves the rows that say it, and is said as a chip with how many are left",
    // 041 went past its budget too, and is closed: a result, and no longer over budget.
    left.length === 1 && /1 af 8 rækker/.test(await foot(pg)) && (await pg.locator(".grid-filters li").count()) === 1,
    `${left.join(", ")}; ${await foot(pg)}`,
  );
  await pg.locator(".grid-filters button").click();
  check("the chip takes it off again", (await names(pg)).length === 8);

  await pg.locator(".grid-tool").first().click();
  await pg.getByRole("button", { name: "Fase", exact: true }).click();
  await pg.waitForTimeout(200);
  const groups = await pg.locator(".grid-group").count();
  const all = (await names(pg)).length;
  await pg.locator(".grid-group").first().click();
  const fewer = (await names(pg)).length;
  check("grouped, each group has its own line, and folds", groups > 1 && all === 8 && fewer < 8, `${groups}, ${all}, ${fewer}`);

  // Kept as it was left, and as a view with a name.
  await pg.locator(".grid-tool").last().click();
  await pg.getByRole("textbox", { name: "Navn på visningen" }).fill("Efter fase");
  await pg.keyboard.press("Enter");
  await pg.reload();
  // The phases it is grouped by are read after the projects.
  await pg.locator(".grid-group").first().waitFor();
  const kept = await pg.locator(".grid-group").count();
  await pg.locator(".grid-tool").last().click();
  await pg.getByRole("button", { name: "Standard", exact: true }).click();
  const plain = await pg.locator(".grid-group").count();
  await pg.locator(".grid-tool").last().click();
  await pg.getByRole("button", { name: "Efter fase", exact: true }).click();
  check(
    "it opens the way it was left, and a view with a name is a press away",
    kept === groups && plain === 0 && (await pg.locator(".grid-group").count()) === groups,
    `${kept}, ${plain}`,
  );

  // A name is never kept on the computer.
  await pg.locator(".grid-tool").last().click();
  await pg.getByRole("button", { name: "Standard", exact: true }).click();
  await head(pg, "name").click();
  await pg.getByRole("searchbox", { name: "Søg", exact: true }).fill("Strandvejen");
  await pg.keyboard.press("Enter");
  await pg.waitForTimeout(200);
  const one = await names(pg);
  const stored = await pg.evaluate(() => JSON.stringify({ ...localStorage }));
  check(
    "a word and Enter narrows to it, and the name is kept nowhere",
    one.join() === "Strandvejen 12" && !stored.includes("Strandvejen"),
    `${one.join()}; ${stored}`,
  );
  await pg.context().close();
}

// ── Its columns ─────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await open("projekter");
  const keys = () => pg.locator(".grid-head").evaluateAll((l) => l.map((h) => h.dataset.key));
  const first = await keys();
  await head(pg, first[3]).click();
  await pg.getByRole("button", { name: "Skjul kolonne" }).click();
  const hidden = await keys();
  await head(pg, hidden[3]).click();
  await pg.getByRole("button", { name: "Flyt til højre" }).click();
  const moved = await keys();
  check(
    "a column is hidden, and moved, from its head",
    !hidden.includes(first[3]) && moved[4] === hidden[3] && moved[3] === hidden[4],
    `${first} → ${hidden} → ${moved}`,
  );
  await pg.keyboard.press("Escape");
  await pg.locator(".grid-tool").nth(1).click();
  await pg.getByRole("button", { name: "Vis alle" }).click();
  check("and brought back", (await keys()).length === first.length);
  await pg.context().close();
}

// ── Who runs a project, and who sold it ─────────────────────────────────────────────────────────────────────────────
{
  const pg = await open("projekter");
  const row = "Valby Langgade 60";
  await cell(pg, row, "manager").waitFor();
  const none = await said(pg, row, "manager");
  await cell(pg, row, "manager").click();
  await pg.keyboard.press("l");
  await pg.keyboard.press("Enter");
  await pg.waitForTimeout(400);
  const chosen = await said(pg, row, "manager");
  check("a project's manager is chosen by the first letter of their name", none === "" && chosen === "Line Brandt", `${none} → ${chosen}`);
  check(
    "and said with a way back",
    flat(await pg.locator(".quote-done").innerText()).startsWith("Valby Langgade 60: Projektleder Line Brandt"),
  );
  await head(pg, "manager").click();
  const only = pg.getByRole("button", { name: "Kun Line Brandt" });
  await only.locator("xpath=..").hover();
  await only.click();
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(200);
  const theirs = await names(pg);
  const stored = await pg.evaluate(() => JSON.stringify({ ...localStorage }));
  check(
    "one manager's projects are a press away, and their name is kept nowhere",
    theirs.length === 4 && !stored.includes("Line"),
    theirs.join(),
  );
  await pg.locator(".grid-filters button").click();
  await pg.locator(".quote-done button").first().click();
  await pg.waitForTimeout(400);
  check("Fortryd leaves it without one again", (await said(pg, row, "manager")) === "", await said(pg, row, "manager"));

  // On the project's own page too, and the sheet has it after.
  await go(pg, "projekter/046");
  await pg.locator(".responsible-chip:visible").first().click();
  await pg.getByRole("option", { name: "Jakob Storm" }).click();
  await pg.waitForTimeout(400);
  const chips = await pg.locator(".responsible-chip:visible").allInnerTexts();
  check("chosen on the project's page", chips.map(flat).join() === "Jakob Storm,Mette Krogh", chips.join());
  const broken = await audit(pg);
  check("a project's page with them passes WCAG AA", broken.length === 0, broken.join(" | "));
  await pg.context().close();

  const quotes = await open("tilbud");
  await cell(quotes, "Ahornvej 12", "seller").waitFor();
  const was = await said(quotes, "Ahornvej 12", "seller");
  await cell(quotes, "Ahornvej 12", "seller").click();
  await quotes.keyboard.press("j");
  await quotes.keyboard.press("Enter");
  await quotes.waitForTimeout(400);
  const now = await said(quotes, "Ahornvej 12", "seller");
  await quotes.keyboard.press("Meta+z");
  await quotes.waitForTimeout(400);
  const back = await said(quotes, "Ahornvej 12", "seller");
  check(
    "a quote is given to another, and ⌘Z gives it back",
    now === "Jakob Storm" && back === was && was !== "",
    `${was} → ${now} → ${back}`,
  );
  await quotes.context().close();

  // On a phone, with who else is on it: the first screen is pictures.
  const phone = await open("projekter/046/hold", PHONE);
  const chip = phone.locator(".responsible-chip:visible").first();
  await chip.waitFor();
  const tall = await phone.locator(".responsible-chip:visible").evaluateAll((l) => l.map((e) => e.getBoundingClientRect().height));
  await chip.tap();
  // Once the list has opened: it grows as it does.
  await phone.waitForTimeout(500);
  const options = await phone.getByRole("option").evaluateAll((l) => l.map((e) => e.getBoundingClientRect().height));
  check(
    "on a phone each is large enough to press",
    [...tall, ...options].every((h) => h >= 44) && options.length > 3,
    `${tall}; ${options}`,
  );
  await phone.context().close();
}

// ── Changed as a sheet is ───────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await open("tilbud");
  await pg.evaluate(() => {
    // The page's own copy and paste, without the computer's clipboard.
    window.pasted = (text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      const at = document.querySelector("[role=grid]");
      at.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    };
    window.copied = () => {
      const data = new DataTransfer();
      const at = document.querySelector("[role=grid]");
      at.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }));
      return data.getData("text/plain");
    };
  });
  const [row, next] = ["Ahornvej 12", "Bakkevej 33"];

  // A day written.
  const day = await said(pg, row, "followUp");
  await cell(pg, row, "followUp").click();
  await pg.keyboard.press("F2");
  await pg.locator("[role=grid] input[type=date]").fill("2027-01-08");
  await pg.keyboard.press("Enter");
  await pg.waitForTimeout(300);
  const changed = await said(pg, row, "followUp");
  check("a day is written in its cell, and the arrows are the grid's again", changed === "08.01.2027", `${day} → ${changed}`);
  await pg.keyboard.press("Meta+z");
  await pg.waitForTimeout(300);
  check("⌘Z takes it back", (await said(pg, row, "followUp")) === day, await said(pg, row, "followUp"));

  // A choice, by its first letter.
  const from = await said(pg, row, "source");
  await cell(pg, row, "source").click();
  await pg.keyboard.press("u");
  await pg.keyboard.press("Enter");
  await pg.waitForTimeout(300);
  check(
    "a choice is taken by its first letter and Enter",
    (await said(pg, row, "source")) === "Udbud" && from !== "Udbud",
    `${from} → ${await said(pg, row, "source")}`,
  );
  await pg.keyboard.press("Meta+z");
  await pg.waitForTimeout(300);

  // A block copied, and pasted over the row under it; one ⌘Z for all of it.
  await cell(pg, row, "followUp").click();
  const text = await pg.evaluate(() => window.copied());
  check("a day is copied as Excel reads one in any language", /^\d{4}-\d\d-\d\d$/.test(text), text);
  const were = [await said(pg, row, "followUp"), await said(pg, next, "followUp")];
  await pg.evaluate(() => window.pasted("08-02-2027\n09-02-2027"));
  await pg.waitForTimeout(500);
  const block = [await said(pg, row, "followUp"), await said(pg, next, "followUp")];
  check(
    "two cells from Excel are pasted down, and said",
    block.join() === "08.02.2027,09.02.2027" && (await foot(pg)).includes("2 celler ændret"),
    `${were} → ${block}; ${await foot(pg)}`,
  );
  await pg.keyboard.press("Meta+z");
  await pg.waitForTimeout(500);
  const back = [await said(pg, row, "followUp"), await said(pg, next, "followUp")];
  check("one ⌘Z takes both back", back.join() === were.join(), back.join());

  await cell(pg, row, "followUp").click();
  await pg.evaluate(() => window.pasted("i morgen"));
  await pg.waitForTimeout(200);
  check(
    "what can't be read is said, and changes nothing",
    (await said(pg, row, "followUp")) === were[0] && (await foot(pg)).includes("»i morgen«"),
    await foot(pg),
  );
  await cell(pg, row, "price").click();
  await pg.keyboard.press("7");
  check("and a figure from elsewhere isn't typed over", (await foot(pg)).includes("kan ikke ændres her"), await foot(pg));
  await pg.context().close();
}

// ── Seen, and heard ─────────────────────────────────────────────────────────────────────────────────────────────────
for (const [name, options, how] of [
  ["light", DESK, { theme: "light" }],
  ["dark", DESK, { theme: "dark" }],
  ["English, on a small laptop", { viewport: { width: 1024, height: 700 } }, { lang: "en" }],
]) {
  const pg = await open("projekter", options, how);
  const wrong = [];
  const danish = [];
  for (const place of PLACES) {
    await go(pg, place);
    wrong.push(...(await audit(pg)).map((v) => `${place} ${v}`));
    if (how.lang === "en") {
      const words = await pg.locator(".grid-head, .grid-tools, .grid-foot").allInnerTexts();
      // The foot says the chosen cell too, and a firm's own name is Danish in any language.
      const chosen = (await here(pg)).text;
      if (/[æøå]|\bkr\./i.test(words.join(" ").replace(chosen, ""))) danish.push(`${place}: ${words.join(" ")}`);
    }
  }
  check(`no accessibility violations on the sheets, ${name}`, wrong.length === 0, wrong.join(" | "));
  if (how.lang === "en") check("and an English sheet says nothing in Danish", danish.length === 0, danish.join(" | "));
  await pg.context().close();
}

// ── With a finger, on a tablet ──────────────────────────────────────────────────────────────────────────────────────
// Safari calls the press "touch" and the click that follows it "mouse" (iPadOS 27, seen in the simulator); Chrome calls both
// "touch". What a tap does can't turn on the click's word for it.
for (const [name, says] of [
  ["Chrome", "touch"],
  ["Safari", "mouse"],
]) {
  const pg = await open("tilbud", { viewport: { width: 1180, height: 734 }, hasTouch: true, isMobile: true });
  // A tablet opens on the tiles, the sheet one press away.
  await pg.getByRole("button", { name: "Ark", exact: true }).click();
  const spot = pg.locator('.grid-row [data-field="followUp"]').filter({ hasText: /\d/ }).first();
  const tap = () =>
    spot.evaluate((e, type) => {
      const how = { bubbles: true, cancelable: true, composed: true, pointerId: 7, isPrimary: true };
      e.dispatchEvent(new PointerEvent("pointerdown", { ...how, pointerType: "touch", buttons: 1 }));
      e.dispatchEvent(new PointerEvent("pointerup", { ...how, pointerType: "touch" }));
      e.dispatchEvent(new PointerEvent("click", { ...how, pointerType: type, detail: 1 }));
    }, says);
  await tap();
  await pg.waitForTimeout(150);
  check(`a tap chooses a cell, as ${name} tells of it`, (await here(pg)).field === "followUp", JSON.stringify(await here(pg)));
  await tap();
  await pg.waitForTimeout(150);
  check("…and a second changes it", (await pg.locator('.grid-row [data-field="followUp"] input').count()) === 1);
  await pg.context().close();
}

// ── A word, or what the rows have in common, over the sheet: only those are left, and none of it is the next person's ───────
{
  const pg = await open("betalingsplaner");
  const all = (await names(pg)).length;
  await pg.locator('[data-facet="state"]').click();
  await pg.getByRole("checkbox", { name: /^Forfalden/ }).check();
  await pg.keyboard.press("Escape");
  check("Betalingsplaner shows only what is overdue, and says how many", all === 4 && (await names(pg)).length === 1);
  check("…with 1 af 4 beside it", flat(await pg.locator(".find-bar [role=status]").innerText()) === "1 af 4");
  await pg.evaluate(() => {
    location.hash = "#/stade";
  });
  await pg.locator("[data-grid=stade]").waitFor();
  await pg.locator(".find-words").fill(">200 t");
  await pg.waitForTimeout(150);
  check(
    "Stade finds an amount: over 200.000 kr. apart",
    (await names(pg)).length === 1 && (await foot(pg)).startsWith("1 "),
    await foot(pg),
  );
  await pg.evaluate(() => {
    location.hash = "#/betalingsplaner";
  });
  await pg.locator("[data-grid=payment-plans]").waitFor();
  check("come back to, it is still found", (await names(pg)).length === 1);
  await pg.locator(".demo-as").selectOption({ index: 1 });
  await pg.waitForTimeout(500);
  await pg.evaluate(() => {
    location.hash = "#/betalingsplaner";
  });
  await pg.locator("[data-grid=payment-plans]").waitFor();
  check("…and seen as someone else, every plan is there", (await names(pg)).length === 4);
  await pg.context().close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
