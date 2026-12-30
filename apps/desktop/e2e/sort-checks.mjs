// Sorting the list and its sticky header, against invented data.
import { launch, OUT, opened } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const ctx = await browser.newContext({ viewport: { width: 1280, height: 520 } });
await ctx.addInitScript(
  ([pf, s, a]) => {
    window.__saved = [];
    const answers = {
      portfolio: () => pf,
      settings: () => s,
      ai_settings: () => a,
      save_export: (args) => {
        window.__saved.push(args);
        return args.name;
      },
      save_workbook: (args) => {
        window.__saved.push(args);
        return args.name;
      },
    };
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
  },
  [p, settings, ai],
);
const pg = await ctx.newPage();
const errors = [];
pg.on("pageerror", (e) => errors.push(String(e)));
await pg.goto(process.argv[2]);
await opened(pg);
await pg.getByRole("heading", { name: "Projekter" }).waitFor();
const order = () => pg.locator("table.list-table tbody .number").allInnerTexts();
// The list opens by status, the worst first and by number within each (the owner's decision of 2026-12-13): over budget (036, 041),
// then what needs fixing (039), e-conomic not read (045), no Budgetark (47), not in e-conomic (044), on track (038).
check("by status at first, the worst first", (await order()).join(",") === "036,041,039,045,47,044,038", (await order()).join(","));
await pg.getByRole("button", { name: "Nr.", exact: true }).click();
check("and by number when that is chosen", (await order()).join(",") === "036,038,039,041,044,045,47", (await order()).join(","));
const used = pg.getByRole("button", { name: /^Budget brugt/ });
await used.click();
const desc = await order();
// 041: 1.290.000 of 1.210.000 (106,6 %); 036: 1.610.450,50 of 1.520.000 (105,95 %).
check("budget used, the most used first", desc[0] === "041" && desc[1] === "036", desc.join(","));
check("the column says it sorts descending", (await pg.locator('th[aria-sort="descending"]').count()) === 1);
await used.click();
check(
  "clicked again, the other way, missing still last",
  (await order()).slice(-2).join(",") === "045,47" && (await pg.locator('th[aria-sort="ascending"]').count()) === 1,
  (await order()).join(","),
);
await pg.getByRole("button", { name: /^Status/ }).click();
check("by status, the worst first", (await order())[0] === "036", (await order()).join(","));
// Kept on this computer: an order other than the one the list opens with (by status), so the check can tell.
await pg.getByRole("button", { name: "Nr.", exact: true }).click();
await pg.reload();
await opened(pg);
await pg.getByRole("heading", { name: "Projekter" }).waitFor();
check("the order is kept after a reload", (await pg.locator('th[aria-sort="ascending"]').innerText()).startsWith("Nr."));
// The export follows it.
await pg.getByRole("button", { name: "Eksportér" }).click();
await pg.getByRole("menuitem", { name: "CSV-fil (.csv)" }).click();
await pg.getByText(/^Gemt som/).waitFor();
const saved = await pg.evaluate(() => window.__saved[0].content);
const exported = saved
  .split("\r\n")
  .slice(1)
  .filter(Boolean)
  .map((l) => l.split(";")[0].replaceAll('"', ""));
check("the export follows the order on screen", exported.join(",") === (await order()).join(","), exported.join(","));
await pg.getByRole("button", { name: "Eksportér" }).click();
await pg.getByRole("menuitem", { name: "Excel-projektmappe (.xlsx)" }).click();
await pg.waitForFunction(() => window.__saved.length === 2);
const book = await pg.evaluate(() => window.__saved[1].book);
// The list's name, a row of air, its column heads, a row per project, then the total.
const inBook = book.sheets[0].rows.slice(3, -1).map((r) => r.cells[0]?.text);
check(
  "the Excel export follows it too, its total last",
  inBook.join(",") === (await order()).join(",") && book.sheets[0].rows.at(-1).look === "strong",
  inBook.join(","),
);
// Keyboard: the heads are buttons.
await pg.getByRole("button", { name: "Projekt", exact: true }).focus();
await pg.keyboard.press("Enter");
check("a head sorts from the keyboard", (await pg.locator('th[aria-sort="ascending"]').innerText()).startsWith("Projekt"));
check("no page errors", errors.length === 0, errors.join(" | "));
// Sticky: with 30 projects scrolled well down, the head stays at the top of the window as rows pass under it.
const many = structuredClone(p);
many.projects = Array.from({ length: 30 }, (_, i) => ({
  ...structuredClone(p.projects[i % p.projects.length]),
  key: `plan:${100 + i}`,
  number: String(100 + i),
}));
const pg2 = await browser.newPage({ viewport: { width: 1280, height: 520 } });
await pg2.addInitScript(
  ([pf, s, a]) => {
    const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
  },
  [many, settings, ai],
);
await pg2.goto(process.argv[2]);
await opened(pg2);
await pg2.getByRole("heading", { name: "Projekter" }).waitFor();
// The heading stands while the projects are read: nothing to scroll until they are there.
await pg2.locator("table.list-table tbody tr").nth(29).waitFor();
await pg2.evaluate(() => scrollTo(0, 1200));
await pg2.waitForTimeout(300);
const r = await pg2.evaluate(() => ({
  scrolled: scrollY,
  top: Math.round(document.querySelector("table.list-table thead th").getBoundingClientRect().top),
  first: Math.round(document.querySelector("table.list-table tbody tr").getBoundingClientRect().top),
  bar: Math.round(document.querySelector(".page-bar").getBoundingClientRect().bottom),
}));
check(
  "scrolled, the header stays right under the page's bar",
  r.scrolled > 1000 && Math.abs(r.top - r.bar) <= 1 && r.first < 0,
  JSON.stringify(r),
);
await pg2.mouse.move(5, 5);
await pg2.screenshot({
  path: `${OUT}/sticky.png`,
});
// Only the sorted column carries aria-sort.
check("only the sorted column says how it sorts", (await pg2.locator("th[aria-sort]").count()) === 1);
// Focus moved up by the keyboard stays below the stuck header (WCAG 2.2 SC 2.4.11).
await pg2.evaluate(() => scrollTo(0, document.body.scrollHeight));
const links = pg2.locator(".row-link");
let hidden = 0;
for (let i = 29; i >= 0; i--) {
  await links.nth(i).focus();
  const covered = await pg2.evaluate((n) => {
    const link = document.querySelectorAll(".row-link")[n].getBoundingClientRect();
    const head = document.querySelector("table.list-table thead th").getBoundingClientRect();
    return link.top < head.bottom;
  }, i);
  if (covered) hidden += 1;
}
check("a row focused from the keyboard is never under the stuck header", hidden === 0, `${hidden} covered`);
// The line under the head stays while it sticks.
await pg2.evaluate(() => scrollTo(0, 900));
const shadow = await pg2.evaluate(() => getComputedStyle(document.querySelectorAll("table.list-table thead th")[1]).boxShadow);
check("the line under the head sticks with it", shadow.includes("0px -1px 0px 0px inset"), shadow);
await pg2.close();
// Sorted by a column a narrow window hides: the toolbar says so, and offers the way back. Faktureret gives way first
// (a 1280px window still shows it, 1240px doesn't), then Solgt (a 1024px window still shows it, 900px doesn't).
for (const [key, column, width, shows] of [
  ["invoiced", "Faktureret", 1100, true],
  ["invoiced", "Faktureret", 1240, true],
  ["invoiced", "Faktureret", 1280, false],
  ["invoiced", "Faktureret", 1600, false],
  ["revenue", "Solgt", 900, true],
  ["revenue", "Solgt", 1024, false],
  ["revenue", "Solgt", 1280, false],
]) {
  const pg3 = await browser.newPage({ viewport: { width, height: 700 } });
  await pg3.addInitScript(
    ([pf, s, a, k]) => {
      localStorage.setItem("omnie.listSort", JSON.stringify({ key: k, descending: true }));
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [p, settings, ai, key],
  );
  await pg3.goto(process.argv[2]);
  await opened(pg3);
  await pg3.locator("table.list-table").waitFor();
  const visible = await pg3.getByText(`Sorteret efter ${column}, største først.`).isVisible();
  // The column itself shows exactly where the note doesn't.
  const head = await pg3.locator("table.list-table thead th", { hasText: column }).isVisible();
  check(
    `at ${width}px the hidden sort by ${column} is ${shows ? "said" : "not repeated, its column showing"}`,
    visible === shows && head === !shows,
    `note ${visible}, column ${head}`,
  );
  if (shows) {
    await pg3.getByRole("button", { name: "Sortér efter nummer" }).click();
    check("and the way back sorts by number", (await pg3.locator('th[aria-sort="ascending"]').innerText()).startsWith("Nr."));
  }
  await pg3.close();
}
// In the grid: whose books a project is in, where there is more than one company, and only its id kept of the choice.
const inGrid = await launch({ grid: true });
const two = structuredClone(p);
for (const row of two.projects.filter((x) => x.economic).slice(0, 2)) {
  row.economic.connectionId = "e-conomic-2";
  row.economic.connectionName = "Eksempel Service ApS";
}
for (const [portfolio, more] of [
  [p, false],
  [two, true],
]) {
  const pg4 = await inGrid.newPage({ viewport: { width: 1440, height: 800 } });
  await pg4.addInitScript(
    ([pf, s, a]) => {
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [portfolio, settings, ai],
  );
  await pg4.goto(process.argv[2]);
  await opened(pg4);
  await pg4.locator("[role=grid]").waitFor();
  const company = pg4.locator('.grid-head[data-key="company"] button').first();
  check(
    `the grid has ${more ? "a column for the company where there are two" : "none where there is one"}`,
    (await company.count()) === (more ? 1 : 0),
  );
  if (more) {
    await company.click();
    const only = pg4.getByRole("button", { name: "Kun Eksempel Service ApS" });
    await only.locator("xpath=..").hover();
    await only.click();
    await pg4.keyboard.press("Escape");
    await pg4.waitForTimeout(200);
    const left = await pg4.locator(".grid-row").count();
    const held = await pg4.evaluate(() => JSON.stringify({ ...localStorage }));
    check(
      "one company's projects alone, and its name is kept nowhere",
      left === 2 && held.includes("e-conomic-2") && !held.includes("Eksempel Service"),
      `${left} rows; ${held}`,
    );
  }
  await pg4.close();
}
await inGrid.close();
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((x) => x.startsWith("FAIL")) ? 1 : 0);
