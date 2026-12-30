// The sheet view against invented workbooks: opened from a project's page and from Datakilder, its sheets, values in
// the language's way, the formula bar, the cells a formula uses marked, a reference followed to another sheet, the
// arrow keys, formulas shown in the sheet, a file that can't be opened, English, and a phone's width. Takes a folder for
// screenshots as its second argument. Invented data only: no client's names or figures.
import { launch, opened } from "./browser.mjs";
import { p } from "./tl-data.mjs";
import { ai, settings } from "./tl-data-sheets.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const dir = process.argv[3];
const flat = (s) => s.replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();

/** An invented workbook of three sheets; sheet 1 is Satser, which Budget's D3 uses. */
const sheets = [
  { name: "Budget", hidden: false },
  { name: "Satser", hidden: false },
  { name: "Gemt", hidden: true },
];
const views = {
  0: {
    format: "xlsx",
    sheets,
    sheet: {
      index: 0,
      date1904: false,
      rows: [
        ["Post", "Antal", "Pris", "Beløb"],
        ["Altan type A", { n: "14" }, { n: "1234.5" }, { n: "17283" }],
        ["Montage", { n: "3" }, { n: "-0.125" }, { e: "#REF!" }],
        ["I alt", null, null, { n: "17283" }],
        ["Godkendt", true, null, null],
      ],
      formulas: [
        [1, 3, "B2*C2"],
        [2, 3, "B3*Satser!B2"],
        [3, 3, "SUM(D2:D3)"],
      ],
      formulasLeftOut: false,
      totalRows: 5,
      totalColumns: 4,
    },
    problem: null,
  },
  1: {
    format: "xlsx",
    sheets,
    sheet: {
      index: 1,
      date1904: false,
      rows: [
        ["Sats", "Kr."],
        ["Montage", { n: "650" }],
        ["Kran", { n: "4200" }],
      ],
      formulas: [],
      formulasLeftOut: false,
      totalRows: 3,
      totalColumns: 2,
    },
    problem: null,
  },
};

async function open({ lang = "da", width = 1280, fail = null, where = "project" } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, l, v, f, w]) => {
      localStorage.setItem("omnie.lang", l);
      if (w === "sources") localStorage.setItem("omnie.place", "sources");
      window.__views = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        view_workbook: (args) => {
          window.__views.push(args);
          if (f) throw f;
          return v[args.sheet ?? 0];
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [p, settings, ai, lang, views, fail, where],
  );
  await pg.goto(process.argv[2]);
  await opened(pg);
  if (where === "project") {
    await pg.getByRole("button", { name: "Strandvejen 12" }).click();
    await pg.locator(".stands").waitFor();
  } else {
    await pg.getByRole("heading", { name: lang === "da" ? "Datakilder" : "Data sources", level: 1 }).waitFor();
  }
  return pg;
}
const bar = (pg) => pg.locator(".formula-bar");
const ref = async (pg) => flat(await pg.locator(".formula-bar output").innerText());
const cell = (pg, r, c) => pg.locator(`.sheet-grid td[data-r="${r}"][data-c="${c}"]`);

{
  const pg = await open();
  const button = pg.getByRole("button", { name: "Åbn regneark 036 - Strandvejen 12.xlsx" });
  check("a project's page offers its workbook, named for its file", (await button.count()) === 1);
  await button.click();
  const dialog = pg.getByRole("dialog", { name: "036 - Strandvejen 12.xlsx" });
  await dialog.waitFor();
  await cell(pg, 0, 0).waitFor();
  const asked = await pg.evaluate(() => window.__views);
  // React's development mode opens it twice: every ask is the same, and only the last answer is used.
  check(
    "it asks for the file by name, the first shown sheet",
    asked.length > 0 && asked.every((a) => JSON.stringify(a) === '{"file":"036 - Strandvejen 12.xlsx","sheet":null}'),
    JSON.stringify(asked),
  );
  const tabs = flat(await pg.locator(".sheet-tabs").innerText());
  check("every sheet is listed, a hidden one said to be", tabs === "Budget Satser Gemt (skjult)", tabs);
  check("the sheet shown is marked", (await pg.locator('.sheet-tabs [aria-current="page"]').innerText()) === "Budget");
  const head = flat(await pg.locator(".sheet-grid thead").innerText());
  check("columns are lettered as in Excel, the corner named for the row numbers", head === "Række A B C D", head);
  check(
    "numbers in Danish, every digit kept, an error and a TRUE as Excel says them",
    flat(await cell(pg, 1, 2).innerText()) === "1.234,5" &&
      flat(await cell(pg, 2, 2).innerText()) === "−0,125" &&
      flat(await cell(pg, 2, 3).innerText()) === "#REF!" &&
      flat(await cell(pg, 4, 1).innerText()) === "SAND",
  );
  const align = await cell(pg, 1, 2).evaluate((e) => getComputedStyle(e).textAlign);
  check("numbers line up on the right", align === "right", align);
  check("before a cell is chosen, the bar says what to do", flat(await bar(pg).innerText()).includes("Vælg en celle"));
  // The audit of 2026-12-21 (sales 9): the lead was 36 words. A few now, the whole of it behind the ⓘ.
  const lead = flat(await dialog.locator("header p").first().innerText());
  check("the lead says it in a few words: as last saved, read only", lead.split(" ").length <= 10 && lead.includes("kun læst"), lead);
  await dialog
    .locator("header button.about")
    .click({ timeout: 2000 })
    .catch(() => {});
  const whole = flat(await dialog.locator("header").innerText());
  check(
    "the ⓘ says the whole of it: never run, no formatting, dates as day numbers, nothing sent",
    whole.includes("læst men aldrig kørt") && whole.includes("dagnumre") && whole.includes("intet ændres eller sendes videre"),
    whole,
  );

  await cell(pg, 3, 3).click();
  check(
    "a chosen cell's name and formula show in the bar",
    (await ref(pg)) === "D4" && flat(await bar(pg).innerText()).includes("=SUM(D2:D3)"),
  );
  const used = await pg.locator(".sheet-grid td.bg-primary\\/10").evaluateAll((els) => els.map((e) => `${e.dataset.r}:${e.dataset.c}`));
  check("the cells its formula uses are marked", JSON.stringify(used) === '["1:3","2:3"]', JSON.stringify(used));

  await cell(pg, 1, 0).click();
  check(
    "a typed cell says it has no formula",
    flat(await bar(pg).innerText()).includes("Altan type A Skrevet ind: ingen formel"),
    flat(await bar(pg).innerText()),
  );
  await pg.keyboard.press("ArrowRight");
  await pg.keyboard.press("ArrowRight");
  await pg.keyboard.press("ArrowRight");
  check("the arrow keys move the chosen cell", (await ref(pg)) === "D2" && flat(await bar(pg).innerText()).includes("=B2*C2"));
  await pg.keyboard.press("ArrowDown");
  check("down a row, to a formula that uses another sheet", flat(await bar(pg).innerText()).includes("=B3*Satser!B2"));

  await pg.getByRole("button", { name: "Gå til B2 i Satser" }).click();
  await pg.locator('.sheet-tabs [aria-current="page"]', { hasText: "Satser" }).waitFor();
  const second = await pg.evaluate(() => window.__views.at(-1));
  check("following it opens that sheet with the cell chosen", second.sheet === 1 && (await ref(pg)) === "B2", JSON.stringify(second));
  check(
    "the value there is the one the formula uses",
    flat(await bar(pg).innerText()).includes("650 Skrevet ind"),
    flat(await bar(pg).innerText()),
  );

  await pg.locator(".sheet-tabs button", { hasText: "Budget" }).click();
  await cell(pg, 3, 3).waitFor();
  await pg.getByText("Vis formler").click();
  check("the switch says it is on", (await pg.getByRole("switch", { name: "Vis formler" }).getAttribute("aria-checked")) === "true");
  check(
    "Vis formler shows each formula in its cell",
    flat(await cell(pg, 3, 3).innerText()) === "=SUM(D2:D3)" && flat(await cell(pg, 1, 2).innerText()) === "1.234,5",
  );
  const legend = flat(await pg.locator(".sheet-viewer footer").innerText());
  check("the key says which cells are worked out", legend.includes("Regnet ud af en formel") && legend.includes("Skrevet ind"), legend);
  if (dir) await pg.screenshot({ path: `${dir}/sheet-da.png` });

  await pg.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await pg.waitForFunction(() => document.activeElement?.tagName === "BUTTON", null, { timeout: 2000 }).catch(() => {});
  const focused = await pg.evaluate(() => document.activeElement?.textContent);
  check("Escape closes it, and the focus goes back to the button", focused === "Åbn regneark036 - Strandvejen 12.xlsx", String(focused));
  await pg.close();
}

{
  const pg = await open({ where: "sources" });
  const row = pg.locator("li", { hasText: "Gammel kalkule.xlsx" });
  const button = row.getByRole("button", { name: "Vis ark Gammel kalkule.xlsx" });
  check("Datakilder offers to show a file that isn't a Budgetark", (await button.count()) === 1);
  await button.click();
  await cell(pg, 0, 0).waitFor();
  check("and opens it", (await pg.evaluate(() => window.__views[0].file)) === "Gammel kalkule.xlsx");
  await pg.close();
}

{
  const pg = await open({ fail: "not-in-folder" });
  await pg.getByRole("button", { name: "Åbn regneark 036 - Strandvejen 12.xlsx" }).click();
  const alert = pg.getByRole("dialog").getByRole("alert");
  await alert.waitFor();
  check("a file no longer there says so", flat(await alert.innerText()).startsWith("Filen ligger ikke længere i Budgetark-mappen."));
  await pg.close();
}

{
  const pg = await open({ lang: "en" });
  await pg.getByRole("button", { name: "Open workbook 036 - Strandvejen 12.xlsx" }).click();
  await cell(pg, 1, 2).waitFor();
  await cell(pg, 2, 3).click();
  check(
    "in English: numbers, and the bar's words",
    flat(await cell(pg, 1, 2).innerText()) === "1,234.5" && (await pg.getByRole("button", { name: "Go to B2 on Satser" }).count()) === 1,
  );
  check(
    "in English: the hidden sheet and the switch",
    flat(await pg.locator(".sheet-tabs").innerText()).includes("Gemt (hidden)") && (await pg.getByText("Show formulas").count()) === 1,
  );
  await pg.close();
}

{
  const pg = await open({ width: 390 });
  await pg.getByRole("button", { name: "Åbn regneark 036 - Strandvejen 12.xlsx" }).click();
  await cell(pg, 0, 0).waitFor();
  const box = await pg.locator(".sheet-viewer").boundingBox();
  check("on a phone it fills the screen", box !== null && box.x === 0 && Math.round(box.width) === 390, JSON.stringify(box));
  const overflow = await pg.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  check("on a phone the page doesn't scroll sideways: the sheet scrolls in its own place", !overflow);
  // A sheet wider than the screen fades at its right edge (narrow-checks, on the demo's workbook); this one fits, and
  // shows no fade.
  const edge = await pg.locator(".sheet-grid").evaluate((g) => {
    const mask = getComputedStyle(g).maskImage || getComputedStyle(g).webkitMaskImage;
    return { more: g.scrollWidth - g.clientWidth > 1, faded: Boolean(mask) && mask !== "none" };
  });
  check("on a phone a sheet that fits shows no fade at its edge", !edge.more && !edge.faded, JSON.stringify(edge));
  await cell(pg, 3, 3).click();
  check("on a phone a cell can still be chosen", (await ref(pg)) === "D4");
  if (dir) await pg.screenshot({ path: `${dir}/sheet-390.png` });
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" / "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
