// Every window width the app allows, 10px apart: no cell's content leaves the cell's content box (padding
// excluded), the table fits its panel, and the name keeps room wherever Solgt and Faktureret show. Ask AI open and
// closed; Danish and English; tagged and untagged amounts of 6, 9 and 12 digits. Invented data.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const k = (amount, source) => ({ state: "known", amount, source });
const tagged = (digits) => ({
  ...p,
  projects: p.projects.map((r, i) => ({
    ...r,
    name: i % 2 ? `${r.name} ${"meget lang projektbetegnelse ".repeat(3)}` : r.name,
    // A Budgetark column with an e-conomic figure, and an e-conomic column with a Budgetark figure: both tagged.
    revenue: k("9".repeat(digits), i % 2 ? "economic" : "budgetark"),
    invoiced: k("8".repeat(digits), i % 2 ? "budgetark" : "economic"),
    costBudget: k("7".repeat(digits), "budgetark"),
    costToDate: k(`${"6".repeat(digits)}.5`, i % 3 ? "economic" : "budgetark"),
    budgetLeft: k(`-${"1".repeat(digits - 1)}.5`, "calculated"),
  })),
});
const datasets = { plain: p, d6: tagged(6), d9: tagged(9), d12: tagged(12) };
const browser = await launch();
let bad = 0;
let checked = 0;
let narrowestName = Infinity;
for (const [name, data] of Object.entries(datasets)) {
  for (const lang of ["da", "en"]) {
    for (const ask of [false, true]) {
      const pg = await browser.newPage({ viewport: { width: 900, height: 900 } });
      await pg.addInitScript(
        ([pf, s, a, l]) => {
          localStorage.setItem("omnie.lang", l);
          const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
          window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
        },
        [data, settings, ai, lang],
      );
      await pg.goto(process.argv[2]);
      await pg.locator("table.list-table").waitFor();
      if (ask) await pg.getByRole("button", { name: lang === "da" ? "Spørg AI" : "Ask AI" }).click();
      for (let width = 900; width <= 1600; width += 10) {
        await pg.setViewportSize({ width, height: 900 });
        const r = await pg.evaluate(() => {
          const panel = document.querySelector(".list").getBoundingClientRect();
          const table = document.querySelector("table.list-table").getBoundingClientRect();
          const out = [];
          for (const cell of document.querySelectorAll("table.list-table td, table.list-table th")) {
            if (getComputedStyle(cell).display === "none" || cell.classList.contains("name")) continue;
            const box = cell.getBoundingClientRect();
            const style = getComputedStyle(cell);
            const left = box.left + Number.parseFloat(style.paddingLeft) - 1;
            const right = box.right - Number.parseFloat(style.paddingRight) + 1;
            for (const el of cell.querySelectorAll("*")) {
              const b = el.getBoundingClientRect();
              if (b.width === 0) continue;
              // A row's tick stands in the cell's left padding, before the number: inside the cell, and clear of the words.
              if (el.matches(".pick-box")) {
                if (b.left < box.left || b.right > left + 1) out.push(`the tick:${Math.round(b.left - box.left)}`);
                continue;
              }
              if (b.right > right || b.left < left)
                out.push(`${cell.className || cell.tagName}:${Math.round(Math.max(b.right - right, left - b.left))}`);
            }
          }
          const optionalShown = [...document.querySelectorAll("table.list-table th.optional")].some(
            (th) => getComputedStyle(th).display !== "none",
          );
          const nameTh = [...document.querySelectorAll("table.list-table thead th")][1].getBoundingClientRect().width;
          return {
            over: Math.round(table.right - panel.right),
            doc: document.documentElement.scrollWidth - innerWidth,
            out: [...new Set(out)].slice(0, 3),
            optionalShown,
            nameTh: Math.round(nameTh),
          };
        });
        checked += 1;
        if (r.optionalShown) narrowestName = Math.min(narrowestName, r.nameTh);
        if (r.over > 1 || r.doc > 0 || r.out.length > 0) {
          bad += 1;
          console.log("BAD", name, lang, ask ? "ask" : "-", width, JSON.stringify(r));
        }
      }
      await pg.close();
    }
  }
}
console.log(`checked ${checked} layouts, ${bad} bad; narrowest name column with Solgt and Faktureret showing: ${narrowestName}px`);
await browser.close();
process.exit(bad ? 1 : 0);
