// A phone's narrowest width (320px, WCAG 1.4.10's reflow) in the demo build (`vite --mode demo`), on the fixed clock
// (Tuesday 15 December): what the audit of 2026-12-21 found cut or out of reach there stays in reach. Projekter's
// Afslut måned beside the phase filter, Timer's arrows back and forth through the periods, a project's page, which
// doesn't scroll sideways, Ordrebogen's figures and rows, a Budgetark wider than the screen, which says so, and a
// payment plan's instalments (at 390px and 640px too). Invented data only. Not part of run.mjs (the desktop's dev
// server has no records):
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/narrow-checks.mjs http://127.0.0.1:4810/
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page(width = 320, height = 640) {
  const pg = await browser.newPage({ viewport: { width, height } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(url);
  await pg.getByRole("heading", { name: /^(Projekter|Projects)$/ }).waitFor({ timeout: 30_000 });
  return pg;
}
/** How much of a control can be seen, in per cent of its width: cut by the window, and by every box around it that
 * clips (a box that scrolls sideways counts as cutting too, so a control parked in one shows less than 100). */
const shown = (control) =>
  control.evaluate((el) => {
    const r = el.getBoundingClientRect();
    let left = 0;
    let right = innerWidth;
    for (let box = el.parentElement; box; box = box.parentElement) {
      if (getComputedStyle(box).overflowX === "visible") continue;
      const edge = box.getBoundingClientRect();
      left = Math.max(left, edge.left);
      right = Math.min(right, edge.right);
    }
    const seen = Math.max(0, Math.min(r.right, right) - Math.max(r.left, left));
    return { at: `${Math.round(r.left)}..${Math.round(r.right)}`, shown: Math.round((seen / r.width) * 100) };
  });
const toPlace = async (pg, name) => {
  await pg.getByRole("button", { name: "Åbn menuen" }).first().click();
  await pg.getByRole("navigation").getByRole("button", { name }).first().click();
};

// Projekter: once the phases are read, the phase filter and Afslut måned share a line under the tabs. At 320px they
// didn't fit, the line didn't wrap, and Afslut måned ran past the panel's edge, 77 % of it in sight.
{
  const pg = await page();
  const close = pg.locator(".close-month");
  await close.waitFor({ timeout: 20_000 });
  await pg.locator(".toolbar-under").getByText("Fase", { exact: true }).waitFor({ timeout: 20_000 });
  const it = await shown(close);
  check("Projekter at 320px: Afslut måned is whole, beside the phase filter or under it", it.shown === 100, JSON.stringify(it));
  await pg.close();
}

// Projekter's search stood alone on the right, Eksportér under it (the audit of 2026-12-21, shell 11): one line, the search
// growing into it.
{
  const pg = await page();
  const search = pg.locator('input[type="search"]');
  const exporting = pg.getByRole("button", { name: /^Eksportér/ }).first();
  await exporting.waitFor({ timeout: 20_000 });
  const boxes = await pg.evaluate(() => {
    const s = document.querySelector('input[type="search"]')?.getBoundingClientRect();
    const e = document.querySelector(".view-actions button")?.getBoundingClientRect();
    const actions = document.querySelector(".view-actions")?.getBoundingClientRect();
    return s && e && actions
      ? {
          search: Math.round(s.width),
          sameLine: Math.abs(s.top - e.top) < 4,
          // The last of the row's controls (from the list to the tiles) ends where the row does.
          filled: Math.round(
            actions.right -
              Math.max(...[...document.querySelectorAll(".view-actions :is(input, button)")].map((x) => x.getBoundingClientRect().right)),
          ),
        }
      : null;
  });
  const marks = [await shown(search), await shown(exporting)];
  check(
    "Projekter at 320px: the search and Eksportér share a line, the search at least 160px, both whole",
    boxes?.sameLine === true && boxes.search >= 160 && boxes.filled <= 1 && marks.every((m) => m.shown === 100),
    JSON.stringify({ boxes, marks }),
  );
  await pg.close();
}

// Timer: its period and Eksportér, on one line set right, took 330px; Forrige måned ran out past the window's left edge.
{
  const pg = await page();
  await toPlace(pg, /^Timer/);
  const back = pg.getByRole("button", { name: /^Forrige (måned|periode)$/ });
  const ahead = pg.getByRole("button", { name: /^Næste (måned|periode)$/ });
  await back.waitFor({ timeout: 15_000 });
  const marks = [await shown(back), await shown(ahead)];
  check(
    "Timer at 320px: the arrows to the period before and after are whole",
    marks.every((m) => m.shown === 100),
    JSON.stringify(marks),
  );
  await pg.close();
}

// A project's page: its source cards were laid out at least 320px wide, and its offer's price table ran past the panel;
// the page scrolled sideways by 11px.
{
  const pg = await page();
  await pg
    .getByRole("button", { name: /Strandvejen 12/ })
    .first()
    .click();
  await pg.getByRole("heading", { name: /Strandvejen 12/, level: 1 }).waitFor();
  await pg.locator("#sources-title").waitFor({ timeout: 15_000 });
  await pg.locator(".offer-lines table").waitFor({ timeout: 15_000 });
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check("a project's page at 320px doesn't scroll sideways", wide <= 0, `${wide}px`);
  const table = await pg.locator(".offer-lines .scroll-x").count();
  check("…its offer's price table scrolls in its place instead", table === 1, `${table} scroller`);
  await pg.close();
}

// Nøgletal's Ordrebogen on a phone: its four figures sat two across and cut the sum ("14.155.80…"), and a slice laid out
// by project cut every row's name ("Strandv…") in a label column it shared with the DG. Nothing there is cut now.
for (const width of [390, 320]) {
  const pg = await page(width, 844);
  await toPlace(pg, /^Nøgletal$/);
  const panel = pg.locator(".kf-order-book");
  await panel.waitFor({ timeout: 15_000 });
  const to = panel.getByRole("slider", { name: "DG til" });
  await to.focus();
  for (let i = 0; i < 10; i++) await pg.keyboard.press("ArrowLeft");
  await pg.keyboard.press("Enter");
  await panel.locator(".order-plot button").first().waitFor({ timeout: 5000 });
  await pg.waitForTimeout(700);
  const cut = await panel.evaluate((p) => {
    const over = (el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
    return {
      figures: [...p.querySelectorAll("dl dd")].filter(over).map((d) => d.textContent),
      names: [...p.querySelectorAll(".order-plot button > span:first-child")].filter(over).map((n) => n.textContent),
      rows: p.querySelectorAll(".order-plot button").length,
    };
  });
  check(`Ordrebogen at ${width}px: no figure is cut`, cut.figures.length === 0, cut.figures.join(", "));
  check(
    `…and a slice laid out by project names each project in full`,
    cut.rows > 1 && cut.names.length === 0,
    `${cut.rows} rows; cut: ${cut.names.join(", ")}`,
  );
  await pg.close();
}

// A project's Budgetark on a phone: the sheet's money columns lay past the screen's edge with no hint. While there is
// more to the right, its edge fades; scrolled to its end, it doesn't.
{
  const pg = await page(390, 844);
  await pg
    .getByRole("button", { name: /Strandvejen 12/ })
    .first()
    .click();
  await pg.getByRole("heading", { name: /Strandvejen 12/, level: 1 }).waitFor();
  await pg
    .getByRole("button", { name: /^Åbn regneark / })
    .first()
    .click();
  const grid = pg.locator(".sheet-grid");
  await grid.locator("td").first().waitFor({ timeout: 15_000 });
  const edge = () =>
    grid.evaluate((g) => {
      const mask = getComputedStyle(g).maskImage || getComputedStyle(g).webkitMaskImage;
      return { more: g.scrollWidth - g.scrollLeft - g.clientWidth > 1, faded: Boolean(mask) && mask !== "none" };
    });
  const wide = await edge();
  check("a Budgetark at 390px is wider than the screen, and its right edge fades", wide.more && wide.faded, JSON.stringify(wide));
  await grid.evaluate((g) => {
    g.scrollLeft = g.scrollWidth;
  });
  await pg.waitForFunction(() => !document.querySelector(".sheet-grid.more"), null, { timeout: 2000 }).catch(() => {});
  const end = await edge();
  check("…and scrolled to its end, it doesn't", !end.more && !end.faded, JSON.stringify(end));
  await pg.close();
}

// A payment plan's instalments, a 900px table: on a phone Andel, Beløb and Faktura lay out of sight with no hint, and
// under a 960px work area the rate's name had 68px ("Opst"). Each instalment is a card there now.
for (const width of [390, 640]) {
  const pg = await page(width, 900);
  if (width < 700) await pg.getByRole("button", { name: "Åbn menuen" }).first().click();
  await pg
    .getByRole("navigation")
    .getByRole("button", { name: /^Betalingsplaner$/ })
    .first()
    .click();
  await pg
    .getByRole("button", { name: /^Lav betalingsplan/ })
    .first()
    .click();
  await pg.locator("table.payment-plan-rows").waitFor({ timeout: 15_000 });
  const fields = ["Rate, rate 1", "Andel af kontraktsummen, Solgt", "Beløb, Solgt", "Faktura, Solgt"];
  const marks = [];
  for (const name of fields) marks.push({ name, ...(await shown(pg.getByRole("textbox", { name }).first())) });
  check(
    `a payment plan at ${width}px: the first instalment's name, share, amount and invoice are in sight`,
    marks.every((m) => m.shown === 100),
    JSON.stringify(marks.filter((m) => m.shown !== 100)),
  );
  const room = await pg.getByRole("textbox", { name: "Rate, rate 1" }).evaluate((el) => Math.round(el.getBoundingClientRect().width));
  check("…and its name has room to be read", room >= 160, `${room}px`);
  await pg.close();
}

// Underentreprenører's firms: the open row spans all seven columns, so the ones a narrow window hides kept a share of
// the width. Godkendt had 17px at 320px and split "205.000" in two; at 640px the shown columns filled 2/3 of the row.
// Narrow, the figures the row leaves out are in its open view, and the firm's invoices fit beside them.
for (const width of [320, 640]) {
  const pg = await page(width, 900);
  if (width < 700) await pg.getByRole("button", { name: "Åbn menuen" }).first().click();
  await pg
    .getByRole("navigation")
    .getByRole("button", { name: /^Underentreprenører/ })
    .first()
    .click();
  const firms = pg.locator(".ue-firms");
  await firms.waitFor({ timeout: 20_000 });
  const nordlys = firms.locator("tbody > tr").filter({ hasText: "Nordlys" }).first();
  await nordlys.getByRole("button").first().click();
  await pg.locator(".ue-firm-open").waitFor({ timeout: 10_000 });
  const layout = await firms.evaluate((panel) => {
    const seen = (el) => getComputedStyle(el).display !== "none";
    const lines = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
    };
    const heads = [...panel.querySelectorAll(":scope > table > thead > tr > th")].filter(seen);
    const table = panel.querySelector(":scope > table").getBoundingClientRect();
    const cells = [...panel.querySelectorAll(":scope > table > tbody > tr:not(.ue-firm-open) > td")].filter(seen);
    const amounts = cells.filter((td) => /^[\d.,−-]+$/.test(td.textContent.trim()));
    return {
      filled: Math.round(table.right - heads[heads.length - 1].getBoundingClientRect().right),
      spilled: cells.filter((td) => td.scrollWidth > td.clientWidth + 1).map((td) => td.textContent),
      split: amounts.filter((td) => lines(td) > 1).map((td) => td.textContent),
    };
  });
  check(
    `the firms at ${width}px: the shown columns fill the row, no amount split or spilling out of its cell`,
    layout.filled <= 1 && layout.spilled.length === 0 && layout.split.length === 0,
    JSON.stringify(layout),
  );
  const figures = pg.locator(".ue-firm-figures");
  const listed = (await figures.count()) > 0 ? (await figures.innerText()).replace(/\s+/g, " ").trim() : "";
  const want =
    width < 560
      ? "Kontrakt 438.000 Faktureret 400.000 Tilbageholdt 22.777,78 Tilbage 38.000"
      : "Faktureret 400.000 Tilbageholdt 22.777,78 Tilbage 38.000";
  check("…Nordlys open lists what the row leaves out", listed === want, listed);
  const invoices = pg.locator(".ue-firm-open table");
  const status = [];
  for (const cell of await invoices.locator("tbody td:last-child").all()) status.push(await shown(cell));
  check(
    "…and its invoices are whole, Status in sight",
    status.length === 3 && status.every((m) => m.shown === 100),
    JSON.stringify(status),
  );
  await pg.close();
}

// The sweep of 2026-12-29: names cut short with room beside them. A project's in Alt on a laptop, the menu's on a phone, an
// offer's and its customer's, a person's in Timer, and how an estimate is priced.
{
  /** Every name `all` finds is whole, once at least `least` of them are drawn. */
  const whole = async (name, all, least) => {
    await all.first().waitFor();
    await all.nth(least - 1).waitFor({ state: "attached" });
    const got = await all.evaluateAll((els) => ({
      seen: els.length,
      cut: els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim()),
    }));
    check(name, got.seen >= least && got.cut.length === 0, JSON.stringify(got));
  };
  const open = async (width, hash, title) => {
    const pg = await page(width, 860);
    await pg.evaluate((to) => {
      location.hash = to;
    }, hash);
    // Until it is there, the place before it is what would be measured.
    await pg.locator("main h1", { hasText: title }).waitFor();
    return pg;
  };
  for (const width of [1200, 1280, 1366, 1440]) {
    const pg = await open(width, "#/projekter", "Projekter");
    await pg.locator("main").getByText("Frederiksberg Allé 3, bagbygning").first().click();
    await pg.locator("main").getByText("Alt", { exact: true }).first().click();
    await pg.locator(".folds-all").waitFor();
    await whole(`a project's name is whole in Alt (${width})`, pg.locator("main h1"), 1);
    await pg.close();
  }
  for (const width of [320, 390]) {
    const pg = await open(width, "#/tilbud", "Tilbud");
    await pg.locator(".quote-name").first().waitFor();
    await whole(`offers and their customers are whole (${width})`, pg.locator(".quote-name, .quote-name + span"), 10);
    await pg.getByRole("button", { name: "Åbn menuen" }).first().click();
    await pg.locator(".drawer .places").first().waitFor();
    await whole(`the menu's places are whole (${width})`, pg.locator('.drawer .places > [data-slot="button"] > span'), 15);
    await pg.close();
  }
  for (const width of [390, 1280]) {
    const pg = await open(width, "#/timer", "Timer");
    await pg.locator("main th .row-link").first().waitFor();
    await whole(`people are whole in Timer (${width})`, pg.locator("main th .row-link"), 5);
    await pg.close();
  }
  const pg = await open(1280, "#/kalkulationer", "Kalkulationer");
  await pg.locator("main").getByText("Bakkevej 33").first().click();
  const rule = pg.getByLabel("Pris ud fra");
  await rule.waitFor();
  const room = await rule.evaluate((el) => {
    const s = getComputedStyle(el);
    const pen = document.createElement("canvas").getContext("2d");
    pen.font = s.font;
    const words = [...el.options].map((o) => o.text);
    const has = el.getBoundingClientRect().width - Number.parseFloat(s.paddingLeft) - Number.parseFloat(s.paddingRight);
    return { has, words, widest: Math.max(...words.map((w) => pen.measureText(w).width)) };
  });
  check("how an estimate is priced is whole", room.widest <= room.has, JSON.stringify(room));
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
