// What the audit of 2026-12-26 found lost or out of reach, in the demo build (`vite --mode demo`): what is typed at a sheet's
// last column or row, Gem under a phone's menu, the first press on Tilføj linje, rows pasted from Excel, a filter's second
// limit, forms begun and left, and a new sheet on a phone. Invented data only. Not part of run.mjs:
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/nothing-lost-checks.mjs http://127.0.0.1:4797/
import { launch } from "./browser.mjs";
import { fromMenu } from "./menu.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const PHONE = { viewport: { width: 393, height: 760 }, hasTouch: true, isMobile: true };
const DESK = { viewport: { width: 1440, height: 900 } };

/** A page of the demo at a place; `go` moves on without a reload, which would lose the demo's records. */
async function open(place, options = DESK) {
  const context = await browser.newContext(options);
  const pg = await context.newPage();
  pg.setDefaultTimeout(8_000);
  pg.on("pageerror", (e) => errors.push(`${place}: ${e}`));
  await pg.goto(`${url}#/${place}`);
  await pg.locator("main h1").first().waitFor({ timeout: 30_000 });
  return pg;
}
const go = async (pg, place) => {
  await pg.evaluate((p) => {
    location.hash = `#/${p}`;
  }, place);
  await pg.locator("main h1").first().waitFor();
  await pg.waitForTimeout(300);
};
/** Each part on its own: one that can't be done is a failure, not the end of the rest. */
async function part(name, work) {
  try {
    await work();
  } catch (error) {
    check(name, false, String(error).split("\n")[0]);
  }
}

await part("a sheet goes on", async () => {
  const pg = await open("regneark");
  await pg.getByRole("button", { name: "Nyt regneark" }).first().click();
  const grid = pg.getByRole("grid");
  await grid.waitFor();
  const wide = await grid.evaluate((e) => {
    const box = e.getBoundingClientRect();
    const heads = [...e.querySelectorAll("[data-column]")].map((h) => h.getBoundingClientRect().right);
    return Math.round(box.right - Math.max(...heads));
  });
  check("a new sheet fills the window", wide <= 12, `${wide}px left over`);
  const address = pg.getByLabel(/^Celle, eller/);
  const to = async (cell) => {
    await address.fill(cell);
    await address.press("Enter");
  };
  await to("L1");
  await pg.keyboard.type("500");
  await pg.keyboard.press("Tab");
  await pg.keyboard.type("600");
  await pg.keyboard.press("Tab");
  await to("Z100");
  const at = await address.inputValue();
  check("the address field goes where it is told", at === "Z100", at);
  await pg.keyboard.type("7");
  await pg.keyboard.press("Enter");
  const content = pg.getByLabel("Cellens indhold");
  const says = async (cell) => {
    await to(cell);
    return content.inputValue();
  };
  const [l1, m1] = [await says("L1"), await says("M1")];
  check("what is typed past the last column has a column of its own", l1 === "500" && m1 === "600", `L1 ${l1}, M1 ${m1}`);
  check("and is there again far down", (await says("Z100")) === "7");
  await grid.focus();
  const on = [];
  for (const key of ["F6", "Shift+F6"]) {
    await grid.focus();
    await pg.keyboard.press(key);
    on.push(await pg.evaluate(() => document.activeElement?.getAttribute("role") ?? document.activeElement?.tagName));
  }
  check("the keyboard gets out of the sheet, on and back", on.join() === "tab,INPUT", on.join());
});

await part("the save bar on a phone", async () => {
  const pg = await open("kalkulationer", PHONE);
  await pg
    .getByRole("button", { name: /Ny kalkulation/ })
    .first()
    .click();
  await pg.getByLabel("Titel").fill("Prøvevej 1");
  const save = pg.locator(".save-bar").getByRole("button", { name: "Gem", exact: true });
  await save.waitFor();
  const hit = await save.evaluate((b) => {
    const r = b.getBoundingClientRect();
    return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  check("Gem is what a press on Gem hits, on a phone", hit);
  const group = pg.locator(".calc-group").first();
  await group.locator(".line-text input").first().tap();
  await pg.keyboard.type("Glas");
  await group.getByRole("button", { name: "Tilføj linje" }).tap();
  const lines = await group.locator("tr[data-line]").count();
  check("one press adds a line", lines === 2, `${lines} lines`);
  // One row, the note behind its pencil (103px at 390 and 159px at 320 with the field always there, 2026-12-29).
  const bar = pg.locator(".save-bar");
  const tall = () => bar.evaluate((e) => Math.round(e.getBoundingClientRect().height));
  const rows = [await tall()];
  await pg.setViewportSize({ width: 320, height: 640 });
  rows.push(await tall());
  await pg.setViewportSize(PHONE.viewport);
  check("the save bar is one row, at 393 and at 320px", Math.max(...rows) <= 60, `${rows.join(" and ")}px`);
  const note = bar.getByRole("textbox", { name: "Hvad er ændret (valgfrit)" });
  const away = await note.count();
  await bar.getByRole("button", { name: "Skriv en note" }).tap();
  check("its note opens on a press, ready to write in", away === 0 && (await note.evaluate((e) => e === document.activeElement)));
  await pg.keyboard.type("Glas lagt til");
  await bar.getByRole("button", { name: "Skriv en note" }).tap();
  check("a note that is written stays in sight", (await note.count()) === 1 && (await note.inputValue()) === "Glas lagt til");
  await save.tap();
  await pg.locator(".calc-message").waitFor();
  check("and it is saved", (await pg.locator(".save-bar").count()) === 0);
  await fromMenu(pg, "Versioner");
  const kept = pg.locator('[aria-labelledby="calc-history"]').getByText("Glas lagt til");
  await kept.waitFor().catch(() => {});
  check("with its note", (await kept.count()) === 1);
});

await part("rows from Excel", async () => {
  const pg = await open("kalkulationer");
  await pg
    .getByRole("button", { name: /Ny kalkulation/ })
    .first()
    .click();
  const text = pg.locator(".calc-group .line-text input").first();
  await text.focus();
  await text.evaluate((e) => {
    const data = new DataTransfer();
    data.setData("text/plain", "Glas 12 mm\t12\tm2\t1.450\nHåndliste\t24\tm\t320\n");
    e.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await pg.locator(".calc-message").waitFor();
  const got = await pg.evaluate(() =>
    [...document.querySelectorAll(".calc-group tr[data-line]")].map((r) => [...r.querySelectorAll("input")].map((i) => i.value).join("|")),
  );
  check("rows pasted from Excel are a line each", got.length === 2 && got[1]?.startsWith("Håndliste|24|m|320"), got.join(" / "));
});

await part("a filter's two limits", async () => {
  const pg = await open("projekter");
  await pg.getByRole("button", { name: "Vis som ark" }).click();
  await pg.getByRole("grid").waitFor();
  await pg.locator('.grid-head button[title="Solgt"]').click();
  await pg.locator('input[name="from"]').fill("1.000.000");
  await pg.locator('input[name="to"]').click();
  await pg.keyboard.type("2.000.000");
  await pg.keyboard.press("Enter");
  await pg.waitForTimeout(300);
  const [from, to] = [await pg.locator('input[name="from"]').inputValue(), await pg.locator('input[name="to"]').inputValue()];
  const rows = /(\d+) af \d+ rækker/.exec(await pg.locator("main").innerText())?.[1];
  check("both limits stand", from !== "" && to === "2.000.000" && rows === "3", `${from} to ${to}, ${rows} rows`);
});

await part("a form begun and left", async () => {
  const pg = await open("underentreprenoerer");
  await pg
    .getByRole("button", { name: /Ny underentreprise/ })
    .first()
    .click();
  const form = pg.locator(".ue-firm-form");
  await form.getByLabel(/Firma/).first().fill("Prøve Murer ApS");
  await go(pg, "i-dag");
  await go(pg, "underentreprenoerer");
  const kept = await form
    .getByLabel(/Firma/)
    .first()
    .inputValue()
    .catch(() => "gone");
  check("a subcontract begun is there when one comes back", kept === "Prøve Murer ApS", kept);
});

await part("a new sheet on a phone", async () => {
  const pg = await open("regneark", PHONE);
  await pg.getByRole("button", { name: "Nyt regneark" }).first().tap();
  await pg.getByRole("button", { name: "Ny linje" }).tap();
  const line = pg.locator("[data-new]");
  await line.locator("input").first().fill("Glas");
  await line.locator("input").nth(1).fill("1450");
  await pg.getByRole("button", { name: "Ny linje" }).tap();
  await pg.waitForTimeout(200);
  const said = await pg.locator("#workbook-sheet").innerText();
  check("a new sheet can be written in on a phone", /Glas\s+1\.?450/.test(said), said.replace(/\s+/g, " ").slice(0, 80));
});

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
