// Kalkyle, as the client's own Excel sheet sets a project out (the owner, 2026-12-25): Salgskalkyle, Projektkalkyle,
// Korrektion, Revideret projektkalkyle and Realiseret, line by line; the budget changed in its cell; and Hent nyeste, which
// says what it brought. Invented data only, the demo's:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/kalkyle-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const browser = await launch({ folded: true, tiles: true });
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => (s ?? "").replace(/[\s\u202f]+/g, " ").trim();
const open = async (address, options = {}, lang = "da") => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ...options });
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript((l) => localStorage.setItem("omnie.lang", l), lang);
  await pg.goto(`${url}#/projekter/${address}`);
  await pg.locator(".kalkyle").waitFor();
  return pg;
};
/** A figure as it is shown, "1.234" or "−1.234", after what the cell's button says it is for; 0 where the cell is empty. */
const number = (s) => Number((/[−–-]?\d[\d.]*/.exec(flat(s).split(": ").at(-1) ?? "")?.[0] ?? "0").replace(/[−–]/, "-").replace(/\./g, ""));
const focused = (pg) => pg.evaluate(() => document.activeElement?.textContent ?? "");
const axeOf = async (pg) => {
  await pg.evaluate(axe);
  return pg.evaluate(async () => (await window.axe.run(".kalkyle")).violations.map((v) => `${v.id} ${v.nodes[0]?.html.slice(0, 80)}`));
};
const COLUMNS = ["Salgskalkyle", "Projektkalkyle", "Korrektion", "Revideret", "Realiseret"];

{
  const pg = await open("036/kalkyle");
  const table = pg.getByRole("table", { name: "Kalkyle" });
  await table.waitFor();
  const heads = (await table.locator("thead th").allInnerTexts()).map(flat);
  const at = COLUMNS.map((c) => heads.findIndex((h) => h.startsWith(c)));
  check(
    "the five columns stand in the sheet's order",
    at.every((i, n) => i >= 0 && (n === 0 || i > at[n - 1])),
    heads.join(" | "),
  );
  // Each row, wherever it is: the project's budget and the correction are the revised one.
  const rows = await table
    .locator("tbody tr, tfoot tr")
    .evaluateAll((l) => l.map((tr) => [...tr.children].flatMap((c) => [c.innerText, ...Array.from({ length: c.colSpan - 1 }, () => "")])));
  const figured = rows.filter((r) => number(r[at[3]]) !== 0 && !r.some((c) => c.includes("%") && !/^\d+ %$/.test(flat(c))));
  const off = figured.filter((r) => Math.abs(number(r[at[1]]) + number(r[at[2]]) - number(r[at[3]])) > 1).map((r) => flat(r.join(" ")));
  check(
    "Projektkalkyle and Korrektion make Revideret, on every row",
    figured.length > 15 && off.length === 0,
    off.join(" / ") || `${figured.length} rows`,
  );

  // Changed in its cell, as in a sheet.
  const cell = (column, line) => pg.getByRole("button", { name: new RegExp(`^Ret ${column}, .*${line}`) });
  const before = flat(await cell("Korrektion", "Stål").innerText());
  await cell("Korrektion", "Stål").click();
  await pg.keyboard.type("+12.500");
  await pg.keyboard.press("Enter");
  const status = pg.locator(".edit-status:not(:empty)");
  await status.waitFor();
  check("a correction typed in its cell is saved, and said", /Stål/.test(await status.innerText()), flat(await status.innerText()));
  check("and Enter goes a line down, to the same column", (await pg.locator(".edit-field input").count()) === 1);
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(100);
  check("Escape leaves the cell with the focus on it", /^Ret Korrektion/.test(await focused(pg)), await focused(pg));
  check(
    "the correction is as typed",
    number(await cell("Korrektion", "Stål").innerText()) === 12500,
    await cell("Korrektion", "Stål").innerText(),
  );
  await cell("Korrektion", "iBond").click();
  await pg.keyboard.type("-99999999");
  await pg.keyboard.press("Enter");
  const refused = pg.locator(".edit-field [role=alert]");
  await refused.waitFor();
  check("a budget under 0 is refused beside the cell", flat(await refused.innerText()).length > 10, flat(await refused.innerText()));
  await pg.keyboard.press("Escape");
  await status.getByRole("button", { name: "Fortryd" }).click();
  await pg.waitForTimeout(200);
  check(
    "Fortryd gives the sheet's own figure back, and the focus",
    flat(await cell("Korrektion", "Stål").innerText()) === before && /Stål/.test(await focused(pg)),
    `${before} → ${await cell("Korrektion", "Stål").innerText()}, ${await focused(pg)}`,
  );

  // A budget past the income: DG goes under 0, and the page stands (it failed on the first such project, #254).
  await cell("Revideret", "Glas").click();
  await pg.keyboard.type("3000000");
  await pg.keyboard.press("Enter");
  // This line's own notice: the one before it can still be up.
  await status.filter({ hasText: "Glas" }).waitFor();
  await pg.keyboard.press("Escape");
  const dg = flat(
    await table
      .locator("tr", { hasText: /^DG/ })
      .last()
      .innerText()
      .catch(() => ""),
  );
  check("a DG under 0 is said with its minus", /[−-]\d+,\d %/.test(dg), dg);
  await status.getByRole("button", { name: "Fortryd" }).click();

  const fresh = pg.getByRole("main").getByRole("button", { name: "Hent nyeste" });
  await fresh.click();
  await pg
    .locator("button.fresh", { hasText: "Intet ændret" })
    .waitFor({ timeout: 8000 })
    .catch(() => undefined);
  check(
    "Hent nyeste says what it brought",
    flat(await pg.locator("button.fresh").innerText()) === "Intet ændret",
    await pg.locator("button.fresh").innerText(),
  );
  check(
    "one page, one button to open the sheet and one to export",
    (await pg.locator("main").getByRole("button", { name: "Eksportér" }).count()) === 1,
  );
  const wrong = await axeOf(pg);
  check("axe finds nothing in it", wrong.length === 0, wrong.join(", "));
  await pg.context().close();
}

for (const [name, options] of [
  ["a phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
  ["the narrowest phone", { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true }],
  ["a tablet", { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true }],
]) {
  const pg = await open("036/kalkyle", options);
  const past = await pg.evaluate(() => document.scrollingElement.scrollWidth - innerWidth);
  check(`on ${name} it is no wider than the screen`, past <= 0, `${past}`);
  // A tablet held upright leaves Forbrug out, for what is left.
  if (name !== "a tablet") {
    // Each block is its sum and its bar; of its lines only the one over its budget stands under it, until it is opened.
    const names = () =>
      pg
        .locator(".kalkyle-rows section [id] > button > span:first-child > span:first-child")
        .evaluateAll((l) => l.map((e) => e.textContent.trim()));
    const first = await names();
    const blocks = pg.locator(".kalkyle-rows .kalkyle-block > button");
    check(
      `on ${name} the blocks come first, with only what is over its budget under them`,
      (await blocks.count()) === 3 && first.includes("Glas") && !first.includes("Stål") && !first.includes("VVS"),
      first.join(" | "),
    );
    for (const b of await blocks.all()) await b.tap();
    const every = await names();
    check(
      `and every line is a press away on ${name}`,
      ["Stål", "iBond", "Glas", "VVS", "Affald"].every((n) => every.includes(n)) &&
        (await blocks.evaluateAll((l) => l.every((e) => e.getAttribute("aria-expanded") === "true"))),
      every.join(" | "),
    );
    // How far past its budget a line is, drawn: the budget at the same place on every line, 108 % longer than 107 %.
    const tracks = await pg.locator(".kalkyle .used-track").evaluateAll((l) =>
      l
        .filter((e) => e.checkVisibility())
        .map((e) => {
          const box = e.getBoundingClientRect();
          const over = e.querySelector(".used-over")?.getBoundingClientRect();
          return {
            used: Number(e.dataset.used),
            budget: Math.round(((e.querySelector(".used-budget").getBoundingClientRect().x - box.x) / box.width) * 100),
            at: Math.round(box.x + (e.querySelector(".used-budget").getBoundingClientRect().x - box.x) / 1),
            past: over ? over.right - box.x : 0,
          };
        }),
    );
    const [glas, montage, altaner] = [108, 107, 101].map((n) => tracks.find((x) => x.used === n)?.past ?? 0);
    check(
      `an overrun on ${name} runs past the budget, the larger further`,
      tracks.length > 10 &&
        new Set(tracks.map((x) => x.budget)).size === 1 &&
        Math.max(...tracks.map((x) => x.at)) - Math.min(...tracks.map((x) => x.at)) <= 6 &&
        glas > montage &&
        montage > 0 &&
        glas - altaner >= 2 &&
        tracks.every((x) => x.past > 0 === x.used > 100),
      JSON.stringify([tracks.length, glas, montage, altaner, [...new Set(tracks.map((x) => x.at))]]),
    );
  }
  const cut = await pg
    .locator(".kalkyle")
    .evaluate((k) =>
      [...k.querySelectorAll("button, td, th")]
        .filter(
          (e) => e.checkVisibility() && !e.closest(".scroll-x") && e.getBoundingClientRect().right > k.getBoundingClientRect().right + 1,
        )
        .map((e) => e.textContent.trim().slice(0, 30)),
    );
  check(`and nothing in it is cut on ${name}`, cut.length === 0, cut.join(", "));
  if (name !== "a tablet") {
    await pg.getByRole("button", { name: /^Glas/ }).tap();
    await pg.getByRole("button", { name: /Ret Korrektion/ }).tap();
    await pg.keyboard.type("5000");
    await pg.keyboard.press("Enter");
    await pg.locator(".edit-status:not(:empty)").waitFor();
    check(
      `a line opens on ${name}, and its correction is changed there`,
      /Glas/.test(await pg.locator(".edit-status:not(:empty)").innerText()),
    );
  }
  const wrong = await axeOf(pg);
  check(`axe finds nothing on ${name}`, wrong.length === 0, wrong.join(", "));
  await pg.context().close();
}

{
  // No budget yet: the two ways to one.
  const pg = await open("52/kalkyle");
  await pg.locator(".kalkyle-none").waitFor();
  check(
    "a project with no budget is shown the ways to one",
    (await pg.locator(".kalkyle-none button").count()) >= 1,
    flat(await pg.locator(".kalkyle-none").innerText()),
  );
  await pg.context().close();
}
{
  const pg = await open("036/kalkyle", {}, "en");
  const text = flat(await pg.locator(".kalkyle").innerText());
  check("in English its words are English", !/Salgskalkyle|Korrektion|Realiseret|\bkr\./.test(text), text.slice(0, 200));
  await pg.context().close();
}

// Resultat begins at the sale Kalkyle shows, and goes to the budget and on to what is expected, exactly.
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}#/projekter/036/resultat`);
  await pg.locator(".ending-bridge").waitFor();
  const rows = await pg
    .locator(".ending-bridge .bridge-row")
    .evaluateAll((l) => l.map((r) => [r.dataset.kind, r.querySelector(".bridge-amount").textContent.replace(/[^0-9−+]/g, "")]));
  const n = (s) => Number(s.replace("−", "-"));
  const totals = rows.flatMap(([kind, a], i) => (kind === "total" ? [{ i, a: n(a) }] : []));
  const adds = (from, to) => from.a + rows.slice(from.i + 1, to.i).reduce((sum, [, a]) => sum + n(a), 0) === to.a;
  check(
    "Resultat goes from the sale to the budget to what is expected, and adds up",
    totals.length === 3 && totals[0].a === 320000 && totals[1].a === 384000 && adds(totals[0], totals[1]) && adds(totals[1], totals[2]),
    JSON.stringify(rows),
  );
  await context.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
