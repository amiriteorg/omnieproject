// Regneark (ADR-0012 step 2) in the demo build: a workbook opened, worked in with Excel's keys, taken back, saved and opened
// again; a formula written by pressing the cells; copied, filled; a file that isn't Excel refused; the phone's list; and
// axe-core's WCAG 2.2 A and AA rules, light and dark. The workbook is the demo's own, made in code. Not part of run.mjs:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/workbook-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";
import { fromMenu } from "./menu.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page({ width = 1440, height = 900, theme = "light", ...more } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, permissions: ["clipboard-read", "clipboard-write"], ...more });
  await context.addInitScript((t) => {
    localStorage.setItem("omnie.theme.chosen", t);
    window.__saved = [];
    window.showSaveFilePicker = async (o) => ({
      name: o.suggestedName,
      createWritable: async () => ({
        write: async (blob) => void window.__saved.push([...new Uint8Array(await blob.arrayBuffer())]),
        close: async () => {},
      }),
    });
  }, theme);
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}#/regneark`);
  await pg.getByRole("heading", { level: 1, name: "Regneark" }).waitFor({ timeout: 30_000 });
  return pg;
}
const example = async (pg) => {
  await pg.getByRole("button", { name: "Åbn et eksempel" }).click();
  await pg.locator("#workbook-sheet").waitFor();
};
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const sheet = (pg, name) => pg.getByRole("tab", { name, exact: true }).click();
const address = (pg) => pg.getByLabel("Celle, eller et ord at finde");
const bar = (pg) => pg.getByLabel("Cellens indhold", { exact: true });
const go = async (pg, to) => {
  await address(pg).fill(to);
  await address(pg).press("Enter");
};
const cell = (pg, name) => {
  const [, letter, row] = /^([A-Z])(\d+)$/.exec(name);
  return pg.locator(`#wb-${Number(row) - 1}-${letter.charCodeAt(0) - 65}`).first();
};
const says = async (pg, name) => ((await cell(pg, name).count()) === 0 ? "" : (await cell(pg, name).innerText()).trim());
const audit = async (pg) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () =>
    (
      await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })
    ).violations.map(
      (v) =>
        `${v.id}: ${v.nodes
          .map((n) => n.target.join(" "))
          .slice(0, 3)
          .join("; ")}`,
    ),
  );
};

// ── Opened, and worked in with the keys ─────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await example(pg);
  check(
    "a workbook opens with every formula held against the file",
    (await pg.locator(".view-head").innerText()).includes("157/157 formler stemmer"),
  );
  await sheet(pg, "Satser");
  await go(pg, "B4");
  check("an address goes to its cell", (await bar(pg).inputValue()) === "385" && (await address(pg).inputValue()) === "B4");
  const before = await (async () => {
    await sheet(pg, "Forside");
    const was = await says(pg, "B13");
    await sheet(pg, "Satser");
    return was;
  })();
  await pg.keyboard.type("450");
  await pg.keyboard.press("Enter");
  check(
    "typing replaces what is there, and Enter goes down",
    (await says(pg, "B4")) === "450,00" && (await address(pg).inputValue()) === "B5",
    await says(pg, "B4"),
  );
  await sheet(pg, "Forside");
  const after = await says(pg, "B13");
  check("the change runs through the other sheets", before === "893.900" && after !== before, `${before} → ${after}`);
  await pg.locator("#workbook-sheet").focus();
  await pg.keyboard.press("Meta+z");
  await pg.waitForTimeout(150);
  check(
    "⌘Z takes it back, and shows where it was",
    (await address(pg).inputValue()) === "B4" &&
      (await bar(pg).inputValue()) === "385" &&
      (await pg.getByRole("tab", { selected: true }).innerText()) === "Satser",
    `${await address(pg).inputValue()} ${await bar(pg).inputValue()}`,
  );
  await pg.keyboard.press("Meta+Shift+z");
  await pg.waitForTimeout(100);
  check("⇧⌘Z does it again", (await bar(pg).inputValue()) === "450", await bar(pg).inputValue());
  await pg.keyboard.press("Meta+z");

  // A formula written by pressing the cells, on another sheet too.
  await go(pg, "D4");
  await pg.keyboard.type("=B4*");
  await sheet(pg, "Materialer");
  await cell(pg, "B4").click();
  check(
    "a cell pressed on another sheet goes into the formula",
    (await bar(pg).inputValue()) === "=B4*Materialer!B4",
    await bar(pg).inputValue(),
  );
  await pg.keyboard.press("Enter");
  await pg.waitForTimeout(150);
  check(
    "…and Enter keeps it where it was begun",
    (await pg.getByRole("tab", { selected: true }).innerText()) === "Satser" && Number((await says(pg, "D4")).replace(/\D/g, "")) > 0,
    await says(pg, "D4"),
  );
  await go(pg, "F6");
  await pg.keyboard.type("=HVIS(B4>1,5;1;");
  await pg.keyboard.press("Enter");
  check(
    "a formula that can't be read is said, and what was typed stays",
    (await pg.getByRole("alert").innerText()).includes("Formlen kan ikke læses") && (await bar(pg).inputValue()) === "=HVIS(B4>1,5;1;",
  );
  await pg.keyboard.type("2)");
  await pg.keyboard.press("Enter");
  await go(pg, "F6");
  check(
    "…and is kept once it is right, in Danish",
    (await says(pg, "F6")) === "1" && (await bar(pg).inputValue()) === "=HVIS(B4>1,5;1;2)",
    await bar(pg).inputValue(),
  );

  // Σ, a block and its sum, fill, copy.
  await sheet(pg, "Timer");
  await go(pg, "B12");
  await pg.keyboard.press("Alt+Equal");
  check("⌥= sums the numbers above", (await bar(pg).inputValue()) === "=SUM(B4:B11)", await bar(pg).inputValue());
  await pg.keyboard.press("Escape");
  await go(pg, "B4");
  await pg.keyboard.press("Meta+Shift+ArrowDown");
  check(
    "⇧⌘↓ takes the whole run, and its sum is said",
    (await address(pg).inputValue()) === "B4:B11" &&
      (await pg.locator(".workbook-sum").innerText()).replace(/\s+/g, " ").startsWith("Sum 660"),
    `${await address(pg).inputValue()} ${await pg.locator(".workbook-sum").innerText()}`,
  );
  await go(pg, "D11");
  await pg.keyboard.press("Meta+c");
  await go(pg, "D12");
  await pg.keyboard.press("Meta+v");
  await pg.waitForTimeout(200);
  check("a formula pasted follows along", (await bar(pg).inputValue()) === "=B12*Satser!$B$4+C12*Satser!$B$5", await bar(pg).inputValue());
  const words = await pg.evaluate(() => navigator.clipboard.readText());
  check("…and another program gets the number", words === "15760", words);

  // Cut and put in elsewhere: what read the cell reads it where it is now, in every sheet (the audit of 2026-12-22, where the
  // price fell from 893.900 to 559.600 and nothing said so).
  await sheet(pg, "Forside");
  const price = await says(pg, "B13");
  await sheet(pg, "Satser");
  const rate = await says(pg, "B4");
  await go(pg, "B4");
  await pg.keyboard.press("Meta+x");
  check(
    "a cell cut stays until it is put in, with a frame round it",
    (await says(pg, "B4")) === rate && (await pg.locator('[data-frame="cut"]').count()) === 1,
  );
  await go(pg, "E4");
  await pg.keyboard.press("Meta+v");
  await pg.waitForTimeout(200);
  check(
    "…and is moved",
    (await says(pg, "E4")) === rate && (await says(pg, "B4")) === "",
    `${await says(pg, "B4")} ${await says(pg, "E4")}`,
  );
  await sheet(pg, "Forside");
  check("…with every price as it was", (await says(pg, "B13")) === price && price !== "", `${price} ${await says(pg, "B13")}`);
  await sheet(pg, "Satser");
  await go(pg, "A1");
  await pg.keyboard.press("Meta+z");
  await pg.waitForTimeout(200);
  check(
    "…and one ⌘Z takes it back",
    (await says(pg, "B4")) === rate && (await says(pg, "E4")) === "",
    `${await says(pg, "B4")} ${await says(pg, "E4")}`,
  );
  await sheet(pg, "Timer");
  await go(pg, "E11");
  const box = await cell(pg, "E11").boundingBox();
  await pg.mouse.move(box.x + box.width, box.y + box.height);
  await pg.mouse.down();
  await pg.mouse.move(box.x + box.width - 4, box.y + box.height + 30, { steps: 4 });
  await pg.mouse.up();
  await go(pg, "E13");
  check("the corner dragged down fills", (await bar(pg).inputValue()) === "=B13+C13", await bar(pg).inputValue());

  // Beside the sheet: where a number comes from.
  await sheet(pg, "Tilbud");
  await go(pg, "D12");
  const beside = pg.locator(".workbook-beside");
  check(
    "beside the sheet: what the number is and what uses it",
    /I alt ekskl\. moms · Salgspris/.test(await beside.innerText()) && (await beside.innerText()).includes("Rater D4"),
  );
  await beside.getByRole("button", { name: /Forside B13/ }).click();
  await pg.waitForTimeout(150);
  check(
    "…each a press away",
    (await address(pg).inputValue()) === "B13" && (await pg.getByRole("tab", { selected: true }).innerText()) === "Forside",
  );
  await beside.getByRole("button", { name: "Tilbage" }).click();
  await pg.waitForTimeout(150);
  check("…and back", (await address(pg).inputValue()) === "D12", await address(pg).inputValue());
  await address(pg).fill("skotrender");
  await address(pg).press("Enter");
  await pg.waitForTimeout(150);
  check("a word is found on another sheet", (await bar(pg).inputValue()) === "Skotrender", await bar(pg).inputValue());

  // Saved, and the file opened again.
  await pg.getByRole("button", { name: "Gem som Excel" }).click();
  await pg.waitForFunction(() => window.__saved.length === 1);
  const bytes = await pg.evaluate(() => window.__saved[0]);
  await pg.getByRole("button", { name: "Alle regneark" }).click();
  check(
    "the list says it is changed",
    /7 ark · ændret/.test(await pg.locator(".workbooks").innerText()),
    await pg.locator(".workbooks").innerText(),
  );
  await pg
    .locator('input[type="file"]')
    .setInputFiles({ name: "Igen.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  await pg.getByRole("heading", { level: 1, name: "Igen.xlsx" }).waitFor();
  const proof = await pg.locator(".view-head").innerText();
  check(
    "saved and opened again, every formula agrees",
    /(?<!\d)(\d+)\/\1 formler stemmer/.test(proof) && !proof.includes("157/"),
    proof.replace(/\s+/g, " "),
  );
  await sheet(pg, "Satser");
  await go(pg, "F6");
  check("…with what was written in it", (await bar(pg).inputValue()) === "=HVIS(B4>1,5;1;2)", await bar(pg).inputValue());

  // Another place and back: as it was left.
  await pg
    .getByRole("button", { name: /^Stade/ })
    .first()
    .click();
  await pg.getByRole("heading", { level: 1, name: "Stade" }).waitFor();
  await pg
    .getByRole("button", { name: /^Regneark/ })
    .first()
    .click();
  check(
    "another place and back, it is still open",
    (await pg.getByRole("heading", { level: 1, name: "Igen.xlsx" }).count()) === 1 ||
      (await pg
        .getByRole("heading", { level: 1, name: "Igen.xlsx" })
        .waitFor({ timeout: 5_000 })
        .then(
          () => true,
          () => false,
        )),
  );
  await pg.getByRole("button", { name: "Alle regneark" }).click();
  await pg.getByRole("button", { name: "Fjern Igen.xlsx" }).click();
  await pg.getByRole("alertdialog").getByRole("button", { name: "Fjern", exact: true }).click();
  await pg.getByRole("button", { name: "Igen.xlsx", exact: true }).waitFor({ state: "detached" });
  check("removed, after being asked", (await pg.locator(".workbooks li").count()) === 1);
  await pg.locator('input[type="file"]').setInputFiles({ name: "brev.xlsx", mimeType: "text/plain", buffer: Buffer.from("Kære kunde") });
  await pg.getByRole("alert").waitFor();
  check(
    "a file that isn't Excel is refused in words",
    (await pg.getByRole("alert").innerText()) === "brev.xlsx: det er ikke en Excel-fil (.xlsx eller .xlsm).",
    await pg.getByRole("alert").innerText(),
  );
  await pg.close();
}

// ── How cells look: Excel's keys and its toolbar ───────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await example(pg);
  await sheet(pg, "Tilbud");
  const looks = (name) =>
    cell(pg, name).evaluate((e) => {
      const s = getComputedStyle(e);
      return {
        bold: Number(s.fontWeight) >= 600,
        fill: s.backgroundColor,
        color: s.color,
        edges: e.parentElement.querySelectorAll("[data-edge]").length,
      };
    });
  const head = await looks("C3");
  check(
    "the heads are bold and grey on a line, not a dark band",
    head.bold && head.color === "rgb(85, 85, 79)" && head.edges > 0,
    JSON.stringify(head),
  );
  await go(pg, "A4");
  await pg.keyboard.press("Shift+ArrowDown");
  await pg.keyboard.press("Meta+b");
  check("⌘B makes the block bold", (await looks("A4")).bold && (await looks("A5")).bold && !(await looks("A6")).bold);
  await pg.getByRole("button", { name: "Fyldfarve" }).click();
  await pg.getByRole("menuitem", { name: "#dce6f1" }).click();
  await pg.waitForTimeout(150);
  check(
    "a colour is put behind it, and the keys are the sheet's again",
    (await looks("A5")).fill === "rgb(220, 230, 241)" && (await pg.evaluate(() => document.activeElement?.id)) === "workbook-sheet",
    JSON.stringify(await looks("A5")),
  );
  await pg.getByRole("button", { name: "Kanter" }).click();
  await pg.getByRole("menuitem", { name: "Rundt om" }).click();
  check("lines are drawn round it", (await looks("A4")).edges === 3, `${(await looks("A4")).edges}`);
  await go(pg, "D4");
  await pg.getByRole("button", { name: "Flere decimaler" }).click();
  check("one more decimal", (await says(pg, "D4")) === "416.200,0", await says(pg, "D4"));
  await pg.getByRole("button", { name: /^Talformat/ }).click();
  await pg.getByRole("menuitem", { name: /^Kroner/ }).click();
  check("as kroner", (await says(pg, "D4")) === "416.200,00 kr.", await says(pg, "D4"));
  for (let i = 0; i < 5; i += 1) await pg.keyboard.press("Meta+z");
  check(
    "each is a step ⌘Z takes back",
    (await says(pg, "D4")) === "416.200" && !(await looks("A4")).bold && (await looks("A4")).edges === 0,
  );
  for (let i = 0; i < 5; i += 1) await pg.keyboard.press("Meta+Shift+z");
  await pg.getByRole("button", { name: "Gem som Excel" }).click();
  await pg.waitForFunction(() => window.__saved.length === 1);
  const bytes = await pg.evaluate(() => window.__saved[0]);
  await pg.getByRole("button", { name: "Alle regneark" }).click();
  await pg
    .locator('input[type="file"]')
    .setInputFiles({ name: "Farver.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  await pg.getByRole("heading", { level: 1, name: "Farver.xlsx" }).waitFor();
  await sheet(pg, "Tilbud");
  const kept = await looks("A4");
  check(
    "saved in the file and read back",
    kept.bold && kept.fill === "rgb(220, 230, 241)" && kept.edges === 3 && (await says(pg, "D4")) === "416.200,00 kr.",
    JSON.stringify(kept),
  );
  await pg.close();
}

// ── Read at a glance: a sheet dressed in one press, widths, and bars ────────────────────────────────────────────────
{
  const pg = await page();
  await pg.getByRole("button", { name: "Nyt regneark" }).click();
  await pg.locator("#workbook-sheet").waitFor();
  // The audit of 2026-12-22: what was typed in a sheet just opened went nowhere until it was pressed.
  await pg.waitForTimeout(150);
  await pg.keyboard.type("Vare");
  await pg.keyboard.press("Enter");
  check("a sheet just opened has the keyboard: what is typed is in A1", (await cell(pg, "A1").innerText()) === "Vare");
  const rows = [
    ["Vare", "Antal", "Pris"],
    ["Rækværk i galvaniseret stål", "12", "4250"],
    ["Bundplade", "12", "1890,5"],
    ["I alt", "=SUM(B1:B3)", "=SUM(C1:C3)"],
  ];
  await go(pg, "A1");
  for (const [i, row] of rows.entries()) {
    await go(pg, `A${i + 1}`);
    for (const value of row) {
      await pg.keyboard.type(value);
      await pg.keyboard.press("Tab");
    }
  }
  const look = (name) =>
    cell(pg, name).evaluate((e) => ({
      bold: Number(getComputedStyle(e).fontWeight) >= 600,
      edges: e.parentElement.querySelectorAll("[data-edge]").length,
      cut: e.scrollWidth > e.clientWidth + 1,
    }));
  const plain = [await look("A1"), await look("A4"), await says(pg, "C2")];
  const wide = (await cell(pg, "A2").boundingBox()).width;
  await pg.getByRole("button", { name: "Gør pæn" }).click();
  await pg.waitForTimeout(200);
  const done = [await look("A1"), await look("A4"), await says(pg, "C2")];
  const wider = (await cell(pg, "A2").boundingBox()).width;
  check(
    "Gør pæn: heads and the total stand out, figures alike, and no name is cut off",
    !plain[0].bold && done[0].bold && done[1].bold && done[2] === "4.250,00" && wider > wide && !(await look("A2")).cut,
    `${JSON.stringify(done)} ${wide} → ${wider}`,
  );
  await pg.keyboard.press("Meta+z");
  await pg.waitForTimeout(200);
  check(
    "…one step, taken back whole",
    JSON.stringify([await look("A1"), await look("A4"), await says(pg, "C2")]) === JSON.stringify(plain) &&
      (await cell(pg, "A2").boundingBox()).width === wide,
  );
  await pg.keyboard.press("Meta+Shift+z");

  const width = async () => Math.round((await cell(pg, "B2").boundingBox()).width);
  const edge = async () => {
    const b = await pg.locator('[data-width="1"]').boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const was = await width();
  const at = await edge();
  await pg.mouse.move(at.x, at.y);
  await pg.mouse.down();
  await pg.mouse.move(at.x + 80, at.y, { steps: 5 });
  await pg.mouse.up();
  await pg.waitForTimeout(150);
  const dragged = await width();
  check("a column's edge dragged makes it wider", Math.abs(dragged - was - 80) <= 6, `${was} → ${dragged}`);
  const again = await edge();
  await pg.mouse.dblclick(again.x, again.y);
  await pg.waitForTimeout(150);
  check("…pressed twice, as wide as what is in it", (await width()) < dragged, `${dragged} → ${await width()}`);

  // Kept in the file.
  const kept = await width();
  await pg.getByRole("button", { name: "Gem som Excel" }).click();
  await pg.waitForFunction(() => window.__saved.length === 1);
  const bytes = await pg.evaluate(() => window.__saved[0]);
  await pg.getByRole("button", { name: "Alle regneark" }).click();
  await pg
    .locator('input[type="file"]')
    .setInputFiles({ name: "Pænt.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  await pg.getByRole("heading", { level: 1, name: "Pænt.xlsx" }).waitFor();
  check(
    "widths and looks are in the saved file",
    Math.abs((await width()) - kept) <= 1 && (await look("A1")).bold,
    `${kept} ${await width()}`,
  );
  check("…and nothing breaks AA", (await audit(pg)).length === 0, (await audit(pg)).join(" | "));

  await pg.goto(`${url}#/stade`);
  await pg.getByRole("button", { name: "Eksportér" }).first().click();
  await pg.getByRole("menuitem", { name: "Åbn som regneark" }).click();
  await pg.locator("#workbook-sheet").waitFor();
  check("a share has a bar behind it", (await pg.locator("[data-bar]").count()) > 0, `${await pg.locator("[data-bar]").count()}`);
  await pg.close();
}

// ── Any view as a spreadsheet ───────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  const place = (name) =>
    pg
      .locator("#places")
      .getByRole("button", { name: new RegExp(`^${name}`) })
      .click();
  const title = (name) => pg.getByRole("heading", { level: 1, name }).waitFor({ timeout: 15_000 });
  for (const [name, some] of [
    ["Underentreprenører", "Nordlys Altanmontage ApS"],
    ["Projekter", "Strandvejen 12"],
    ["Betalingsplaner", "Østerbrogade 88"],
    ["Stade", "Strandvejen 12"],
    ["Timer", "Nora Bech"],
    ["Nøgletal", "Solgt"],
    ["Tidslinje", "Strandvejen 12"],
    ["Bemanding", "Emil Brandt"],
    ["Tillæg", "Strandvejen 12"],
    ["Fejl i Budgetark", "Amagerbrogade 140"],
  ]) {
    await place(name);
    await title(name);
    await pg.getByRole("button", { name: "Eksportér" }).first().click();
    await pg.getByRole("menuitem", { name: "Åbn som regneark" }).click();
    const open = await pg
      .locator("#workbook-sheet")
      .waitFor({ timeout: 15_000 })
      .then(
        () => true,
        () => false,
      );
    const text = open ? await pg.locator("#workbook-sheet").textContent() : "";
    const said = open ? await pg.locator(".view-head").innerText() : "";
    check(
      `${name} opens as a spreadsheet, said to be a copy`,
      text.includes(some) && said.includes(`En kopi af ${name}`),
      said.replace(/\s+/g, " ").slice(0, 120),
    );
    await pg.getByRole("button", { name: `Tilbage til ${name}` }).click();
    await title(name);
  }

  // A calculation goes both ways.
  await place("Kalkulationer");
  await pg.getByRole("button", { name: "Eksempelvej 7, tilbud" }).click();
  await title("Eksempelvej 7, tilbud");
  const price = async () => (await pg.locator("dl.kpis").innerText()).replace(/\s+/g, " ");
  const before = await price();
  await fromMenu(pg, "Åbn som regneark");
  await pg.locator("#workbook-sheet").waitFor();
  check(
    "a calculation opens to be worked in, nothing to give back yet",
    await pg.getByRole("button", { name: "Gem i Omnie" }).isDisabled(),
  );
  await address(pg).fill("18500");
  const found = await pg.evaluate(
    () => [...document.querySelectorAll("#workbook-sheet [role=gridcell]")].find((e) => /^18\.500(,00)?$/.test(e.textContent))?.id,
  );
  await pg.locator(`#${found}`).click();
  await pg.keyboard.type("20000");
  await pg.keyboard.press("Enter");
  await pg.getByRole("button", { name: "Gem i Omnie" }).click();
  await title("Eksempelvej 7, tilbud");
  await pg.getByText("Ændret efter regnearket, og gemt.").waitFor({ timeout: 10_000 });
  const after = await price();
  check(
    "given back, it is in the calculation, and saved with the one press",
    after !== before && (await pg.locator(".save-bar").count()) === 0,
    `${before} → ${after}`,
  );
  await pg.getByRole("button", { name: "Fortryd" }).first().click();
  check("…in one step Undo takes back", (await price()) === before);
  await pg.close();
}

// ── Rows, columns and sheets ────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await example(pg);
  const grid = pg.locator("#workbook-sheet");
  const total = async (name) => (await says(pg, name)).replace(/\s+/g, " ");
  await sheet(pg, "Tilbud");
  await go(pg, "B12");
  const formula = await bar(pg).inputValue();
  const was = await total("D12");
  const hours = await total("B12");
  // From the button above the sheet: a line right above the sum.
  await pg.getByRole("button", { name: "Rækker og kolonner" }).click();
  await pg.getByRole("menuitem", { name: "Række over" }).click();
  await pg.waitForFunction(() => document.querySelector('[aria-label="Celle, eller et ord at finde"]').value === "B12");
  check("a row put in above the sum, and the sum is the same", (await total("D13")) === was, `${was} → ${await total("D13")}`);
  await go(pg, "B13");
  check(
    "…and takes the new row in",
    formula === "=SUM(B4:B11)" && (await bar(pg).inputValue()) === "=SUM(B4:B12)",
    await bar(pg).inputValue(),
  );
  await go(pg, "A12");
  await grid.focus();
  await pg.keyboard.type("Tagflade");
  await pg.keyboard.press("Enter");
  check(
    "a name written on it gives it its formulas",
    (await says(pg, "B12")) === "430" && (await total("B13")) !== hours,
    `${await says(pg, "B12")} | ${hours} → ${await total("B13")}`,
  );
  await grid.focus();
  await pg.keyboard.press(`${MOD}+z`);
  await pg.keyboard.press(`${MOD}+z`);
  check(
    "two steps back it is as it was",
    (await total("D12")) === was && (await says(pg, "A12")) === "I alt ekskl. moms",
    `${await says(pg, "A12")} ${await total("D12")}`,
  );

  // Whole rows, chosen with the keys, put in and taken out.
  await go(pg, "C5");
  await grid.focus();
  await pg.keyboard.press("Shift+Space");
  await pg.keyboard.press(`${MOD}+-`);
  await pg.waitForFunction((w) => document.querySelector("#wb-10-3")?.textContent.replace(/\s+/g, " ").trim() !== w, was);
  check("⇧Space and ⌘− take a row out", (await says(pg, "A11")) === "I alt ekskl. moms", await says(pg, "A11"));
  await pg.keyboard.press(`${MOD}+z`);

  // With the other button, on a column's letter.
  await sheet(pg, "Timer");
  await pg.locator('[data-column="1"]').first().click({ button: "right" });
  await pg.getByRole("menuitem", { name: "Kolonne til venstre" }).click();
  await pg.locator('.banner[role="status"]').waitFor();
  const said = await pg.locator('.banner[role="status"]').innerText();
  check(
    "what gives something else for it is told (a look-up told to take column 5)",
    said.includes("Tilbud!B4") && said.includes("noget andet"),
    said,
  );
  await pg.getByRole("button", { name: "Fortryd" }).click();
  await sheet(pg, "Tilbud");
  check("…and Fortryd puts it right", (await total("D12")) === was, await total("D12"));

  // The sheets.
  await pg.getByRole("button", { name: "Om arket" }).click();
  await pg.getByRole("menuitem", { name: "Kopiér arket" }).click();
  await pg.getByRole("tab", { name: "Tilbud (2)" }).waitFor();
  check(
    "a sheet copied, with its answers",
    (await total("D12")) === was && (await pg.getByRole("tab", { name: "Tilbud (2)" }).getAttribute("aria-selected")) === "true",
    await total("D12"),
  );
  await pg.getByRole("tab", { name: "Tilbud (2)" }).dblclick();
  await pg.getByLabel("Arkets navn").fill("Tilbud med tag");
  await pg.keyboard.press("Enter");
  await pg.getByRole("tab", { name: "Tilbud med tag" }).waitFor();
  await pg.getByRole("tab", { name: "Tilbud med tag" }).dblclick();
  await pg.getByLabel("Arkets navn").fill("Timer");
  await pg.keyboard.press("Enter");
  await pg.locator('.banner[role="status"]').waitFor();
  check(
    "a name another sheet has is refused, and says so",
    (await pg.locator('.banner[role="status"]').innerText()).includes("Timer") &&
      (await pg.getByRole("tab", { name: "Tilbud med tag" }).count()) === 1,
  );
  await pg.getByRole("button", { name: "Nyt ark" }).click();
  await pg.getByRole("tab", { name: "Ark9" }).waitFor();
  await pg.getByRole("button", { name: "Om arket" }).click();
  await pg.getByRole("menuitem", { name: "Flyt til venstre" }).click();
  const names = () => pg.getByRole("tab").allInnerTexts();
  await pg.waitForFunction(() => [...document.querySelectorAll('[role="tab"]')].findIndex((t) => t.textContent === "Ark9") === 5);
  check("a new sheet, moved", (await names()).join().includes("Tilbud,Ark9,Tilbud med tag"), (await names()).join());

  // Kept, saved and opened again.
  await pg.waitForTimeout(400);
  await pg.getByRole("button", { name: "Alle regneark" }).click();
  await pg.locator(".workbooks li button").first().click();
  await grid.waitFor();
  check("opened again it has its shape", (await names()).join().includes("Tilbud,Ark9,Tilbud med tag"), (await names()).join());
  await sheet(pg, "Tilbud med tag");
  check("…and its answers", (await total("D12")) === was, await total("D12"));
  await pg.getByRole("button", { name: "Om arket" }).click();
  const menu = await audit(pg);
  check("axe, a menu open", menu.length === 0, menu.join(", "));
  await pg.close();
}

// ── Rows put in order ───────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await example(pg);
  const down = async (letter, from, to) => {
    const said = [];
    for (let r = from; r <= to; r += 1) said.push(await says(pg, `${letter}${r}`));
    return said;
  };
  const number = (s) => Number(s.replaceAll(".", "").replace(",", ".").replace("−", "-"));
  await sheet(pg, "Materialer");
  await go(pg, "F6");
  const [was, sum] = [await down("A", 4, 13), await says(pg, "F14")];
  await pg.getByRole("button", { name: "Sortér og filtrér" }).click();
  await pg.getByRole("menuitem", { name: "Største først" }).click();
  const amounts = (await down("F", 4, 13)).map(number);
  check(
    "a list sorted by the column one stands in, the total where it was",
    amounts.every((n, i) => i === 0 || n <= amounts[i - 1]) && (await says(pg, "F14")) === sum && (await says(pg, "A14")) === "I alt",
    amounts.join(" "),
  );
  await go(pg, "F4");
  check("…each row with its own formula", (await bar(pg).inputValue()) === "=B4*E4", await bar(pg).inputValue());
  check("…and nothing to tell of", (await pg.locator('.banner[role="status"]').count()) === 0);
  await pg.getByRole("button", { name: "Fortryd" }).click();
  check("Fortryd puts them back", (await down("A", 4, 13)).join() === was.join(), (await down("A", 4, 13)).join());

  // With the other button, on words.
  await cell(pg, "A7").click({ button: "right" });
  await pg.getByRole("menuitem", { name: "A til Å" }).click();
  const names = await down("A", 4, 13);
  check("words from A to Å", names.join() === [...names].sort(new Intl.Collator("da").compare).join(), names.join());

  // Where other sheets read the place, they say something else now: told.
  await sheet(pg, "Timer");
  await go(pg, "B5");
  await pg.getByRole("button", { name: "Sortér og filtrér" }).click();
  await pg.getByRole("menuitem", { name: "Mindste først" }).click();
  const said = await pg.locator('.banner[role="status"]').innerText();
  check("what gives something else for it is told", /^\S+![A-Z]\d+, .* mere giver noget andet nu\.$/.test(said), said);
  await go(pg, "H40");
  await pg.getByRole("button", { name: "Sortér og filtrér" }).click();
  check(
    "with no list there, the menu says what to do",
    (await pg.getByRole("menuitem", { name: "Vælg en celle i en liste" }).count()) === 1,
  );
  await pg.keyboard.press("Escape");
  await pg.close();
}

// ── Only some of the rows in sight ──────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await example(pg);
  await sheet(pg, "Materialer");
  const shown = () => pg.locator("[data-row]").evaluateAll((l) => l.map((e) => Number(e.textContent)).filter((n) => n > 3 && n < 15));
  const seen = pg.locator(".workbook-seen");
  await cell(pg, "G9").click({ button: "right" });
  await pg.getByRole("menuitem", { name: "Vis kun »Inddækning«" }).click();
  check(
    "one press shows only what is like the cell",
    (await shown()).join() === "9,10,14" && (await seen.innerText()).includes("2 af 10 rækker"),
    `${await shown()} | ${await seen.innerText()}`,
  );
  // The head's own button opens what its column shows.
  await pg.locator('[data-filter="6"]').first().click();
  const panel = pg.getByRole("dialog", { name: "Filtrér Post" });
  await panel.waitFor();
  check(
    "a head's button opens the choice, with a count of each",
    (await panel.innerText()).replace(/\s+/g, " ").includes("Tagflade 3"),
    (await panel.innerText()).replace(/\s+/g, " "),
  );
  const found = await audit(pg);
  check("axe, the choice open", found.length === 0, found.join(", "));
  await panel.getByLabel("Søg").fill("afv");
  await pg.keyboard.press("Enter");
  check("a word and Enter is all it takes", (await shown()).join() === "11,12,14", (await shown()).join());
  await pg.locator('[data-filter="6"]').first().click();
  await panel.getByLabel("Alle", { exact: true }).click();
  await panel.getByLabel("Alle", { exact: true }).click();
  await panel.getByLabel("Vinduer").click();
  await panel.getByRole("button", { name: "Vis 1 række" }).click();
  check("ticked, and shown", (await shown()).join() === "13,14", (await shown()).join());
  // What isn't seen isn't touched.
  await go(pg, "C4");
  await pg.locator("#workbook-sheet").focus();
  await pg.keyboard.press(`${MOD}+Shift+l`);
  check("Excel's own key shows them all again", (await shown()).length === 11 && (await seen.count()) === 0, (await shown()).join());
  await go(pg, "G11");
  await pg.locator("#workbook-sheet").focus();
  await pg.keyboard.press(`${MOD}+Shift+l`);
  await panel.waitFor();
  await panel.getByLabel("Søg").fill("afvanding");
  await pg.keyboard.press("Enter");
  await panel.waitFor({ state: "hidden" });
  await pg.locator('[data-row="10"]').first().click();
  await pg
    .locator('[data-row="13"]')
    .first()
    .click({ modifiers: ["Shift"] });
  await pg.keyboard.press("Escape");
  await pg.getByRole("button", { name: "Alle regneark" }).click();
  await pg.locator(".workbooks li button").first().click();
  await pg.locator("#workbook-sheet").waitFor();
  await sheet(pg, "Materialer");
  check("opened again it is filtered as it was", (await seen.innerText()).includes("2 af 10"), await seen.innerText().catch(() => ""));
  await seen.getByRole("button", { name: "Vis alle rækker" }).click();
  check("the foot's cross shows them all", (await shown()).length === 11, (await shown()).join());
  await pg.close();
}

// ── A new one, from nothing ─────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page();
  await pg.getByRole("button", { name: "Nyt regneark" }).click();
  await pg.locator("#workbook-sheet").waitFor();
  await pg.locator("#workbook-sheet").focus();
  for (const text of [
    "Vare",
    "Tab",
    "Pris",
    "Enter",
    "ArrowLeft",
    "Skruer",
    "Tab",
    "1.250,50",
    "Enter",
    "12 %",
    "Enter",
    "=B2*B3",
    "Enter",
  ])
    await (["Tab", "Enter", "ArrowLeft"].includes(text) ? pg.keyboard.press(text) : pg.keyboard.type(text));
  check(
    "a new workbook is written like any sheet: words, a number, a share, a formula",
    (await says(pg, "A2")) === "Skruer" && (await says(pg, "B3")) === "12,0%" && (await says(pg, "B4")) === "150,06",
    [await says(pg, "A2"), await says(pg, "B2"), await says(pg, "B3"), await says(pg, "B4")].join(" | "),
  );
  await pg.close();
}

// ── A phone: the same sheet as a list ───────────────────────────────────────────────────────────────────────────────
{
  const pg = await page({ width: 390, height: 844, hasTouch: true, isMobile: true });
  // Once the kept workbooks are read: before that the page says only that it is reading them.
  await pg.getByText("Åbn en Excel-fil").first().waitFor({ timeout: 15_000 });
  const empty = await pg.locator("main").innerText();
  check(
    "a phone isn't told to drag a file",
    /Åbn en Excel-fil/.test(empty) && !/Træk/.test(empty),
    empty.replace(/\s+/g, " ").slice(0, 160),
  );
  await example(pg);
  await sheet(pg, "Tilbud");
  const list = pg.locator("#workbook-sheet");
  const line = (name) => list.getByRole("button", { name: new RegExp(`^${name}`) });
  const total = (await line("I alt ekskl").innerText()).replace(/\s+/g, " ");
  check("a phone shows no grid, but a line per row", (await pg.getByRole("grid").count()) === 0 && total.includes("893.900"), total);
  await list.getByRole("button", { name: "DG", exact: true }).click();
  check("the column chosen is the one shown", (await line("Tagflade").innerText()).includes("24,0%"), await line("Tagflade").innerText());
  await sheet(pg, "Satser");
  await line("Avance").click();
  await list.getByLabel("Værdi").fill("30");
  await list.getByLabel("Værdi").press("Enter");
  check("a line opened is typed over", (await line("Avance").innerText()).includes("30,0%"), await line("Avance").innerText());
  await sheet(pg, "Tilbud");
  const now = (await line("I alt ekskl").innerText()).replace(/\s+/g, " ");
  check("…and the offer follows", now !== total, `${total} → ${now}`);
  await pg.getByRole("button", { name: "Fortryd" }).click();
  await sheet(pg, "Tilbud");
  check("Fortryd puts it back", (await line("I alt ekskl").innerText()).replace(/\s+/g, " ") === total);
  check("nothing is wider than the phone", await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await list.getByRole("button", { name: "Timer", exact: true }).click();
  const hours = await line("I alt ekskl").innerText();
  await line("Tagflade").click();
  await list.getByRole("button", { name: "Linje under" }).click();
  const fresh = list.getByRole("region", { name: "Ny linje" });
  await fresh.waitFor();
  await fresh.getByLabel("Navn").or(fresh.getByLabel("Post")).first().fill("Tagflade");
  await fresh.getByLabel("Navn").or(fresh.getByLabel("Post")).first().press("Enter");
  await pg.waitForTimeout(100);
  check(
    "a line put in on a phone, named, is in the sum",
    (await line("I alt ekskl").innerText()) !== hours,
    `${hours} → ${await line("I alt ekskl").innerText()}`,
  );
  await sheet(pg, "Materialer");
  await list.getByRole("button", { name: "I alt", exact: true }).click();
  await pg.getByRole("button", { name: "Sortér og filtrér" }).click();
  await pg.getByRole("menuitem", { name: "Største først" }).click();
  const rows = (await list.locator("button[aria-expanded]:not([aria-haspopup])").allInnerTexts()).map((x) => x.replace(/\s+/g, " "));
  const [first, second] = rows.map((x) => Number(/([\d.]+)$/.exec(x)?.[1]?.replaceAll(".", "")));
  check("a phone's list is sorted by the column it shows", first >= second && rows.at(-1).startsWith("I alt"), rows.join(" | "));
  await pg.getByRole("button", { name: "Sortér og filtrér" }).click();
  await pg.getByRole("menuitem", { name: "Filtrér…" }).click();
  const choice = pg.getByRole("dialog", { name: "Filtrér Post" });
  await choice.waitFor();
  const box = await choice.boundingBox();
  await choice.getByLabel("Alle", { exact: true }).click();
  await choice.getByLabel("Rygning").click();
  await choice.getByRole("button", { name: "Vis 2 rækker" }).click();
  const left = await list.locator("button[aria-expanded]:not([aria-haspopup])").count();
  check(
    "…and filtered, by what its rows have in common",
    left === 3 &&
      box.x >= 0 &&
      box.x + box.width <= 390 &&
      (await pg.locator(".workbook-seen").innerText()).replace(/\s+/g, " ").includes("2 af 10 rækker Σ 10.169"),
    `${left} ${JSON.stringify(box)} ${await pg.locator(".workbook-seen").innerText()}`,
  );
  const found = await audit(pg);
  check("axe, the phone's list", found.length === 0, found.join(", "));
  await pg.close();
}

// ── Charts: the file's own are drawn, and a list is one with one press ──────────────────────────────────────────────
{
  const pg = await page();
  await example(pg);
  await sheet(pg, "Tilbud");
  const charts = pg.locator("[data-chart]");
  const names = () => charts.evaluateAll((l) => l.map((e) => e.getAttribute("aria-label")));
  const bars = (nth) => charts.nth(nth).locator("[data-mark]").count();
  check(
    "a chart in the file is drawn where it stands",
    (await names()).join() === "Diagram: Salgspris" && (await bars(0)) === 8,
    String(await names()),
  );
  // The audit of 2026-12-22: it stood past the edge, under an empty column "A1" beside the sheet.
  const seen = [];
  const size = pg.viewportSize();
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [820, 1180],
  ]) {
    await pg.setViewportSize({ width, height });
    await pg.waitForTimeout(250);
    const chart = await charts.first().boundingBox();
    const grid = await pg.locator("#workbook-sheet").boundingBox();
    seen.push({ width, side: Math.round(grid.x + grid.width - chart.x - chart.width), top: Math.round(grid.y + grid.height - chart.y) });
  }
  await pg.setViewportSize(size);
  check(
    "…whole from side to side at any width, its title in sight",
    seen.every((x) => x.side >= 0 && x.top > 60),
    JSON.stringify(seen),
  );
  check("nothing stands beside the sheet until a cell has something to tell", (await pg.locator(".workbook-beside").count()) === 0);
  await go(pg, "D12");
  await pg.locator(".workbook-beside").waitFor();
  await pg.getByRole("button", { name: "Om cellen" }).click();
  check("…and it is closed with a press", (await pg.locator(".workbook-beside").count()) === 0);
  await go(pg, "D11");
  check("…and stays so", (await pg.locator(".workbook-beside").count()) === 0);
  await pg.getByRole("button", { name: "Om cellen" }).click();
  const long = () =>
    charts
      .first()
      .locator("[data-mark='1']")
      .evaluate((e) => e.getBoundingClientRect().width);
  const before = await long();
  await sheet(pg, "Timer");
  await go(pg, "B5");
  await pg.keyboard.type("900");
  await pg.keyboard.press("Enter");
  await sheet(pg, "Tilbud");
  check("…and follows its cells", (await long()) > before * 2, `${before} ${await long()}`);
  await charts.first().focus();
  await pg.keyboard.press("ArrowDown");
  check("the keys read it, a line at a time", (await charts.first().locator("text.font-semibold").allInnerTexts()).length >= 1);
  await pg.keyboard.press("Escape");
  check("Escape gives the sheet its keys back", await pg.locator("#workbook-sheet").evaluate((e) => e === document.activeElement));

  await sheet(pg, "Rater");
  await go(pg, "D5");
  await pg.getByRole("button", { name: "Diagram", exact: true }).click();
  await charts.first().waitFor();
  check(
    "one press makes one of the column one stands in",
    (await names()).join() === "Diagram: Beløb" && (await bars(0)) === 5,
    String(await names()),
  );
  check("…and it is chosen", (await charts.first().getAttribute("data-picked")) === "true");
  const kind = (name) => charts.first().getByRole("button", { name, exact: true });
  await kind("Ring").click();
  await pg.locator("[data-chart] li").first().waitFor();
  const parts = (await pg.locator("[data-chart] li").allInnerTexts()).map((x) => x.replace(/\s+/g, " "));
  check("…a ring, each part named with its share", parts.length === 5 && parts[0] === "Ved aftale 20 %", parts.join("; "));
  await charts.first().locator(".chart-title").dblclick();
  await pg.getByLabel("Diagrammets navn").fill("Hvornår pengene kommer");
  await pg.keyboard.press("Enter");
  await pg.locator('[aria-label="Diagram: Hvornår pengene kommer"]').waitFor();
  check("…called something else", true);

  const place = () => charts.first().boundingBox();
  const was = await place();
  await pg.mouse.move(was.x + 60, was.y + 14);
  await pg.mouse.down();
  await pg.mouse.move(was.x + 110, was.y + 64, { steps: 4 });
  await pg.mouse.up();
  await pg.waitForTimeout(500);
  const now = await place();
  check(
    "dragged, it stays where it is let go of",
    Math.abs(now.x - was.x - 50) < 2 && Math.abs(now.y - was.y - 50) < 2,
    JSON.stringify([was, now]),
  );
  const corner = await pg.locator("[data-chart-size]").boundingBox();
  await pg.mouse.move(corner.x + 8, corner.y + 8);
  await pg.mouse.down();
  await pg.mouse.move(corner.x + 68, corner.y + 48, { steps: 4 });
  await pg.mouse.up();
  await pg.waitForTimeout(500);
  const large = await place();
  check(
    "…its corner makes it larger",
    Math.abs(large.width - now.width - 60) < 2 && Math.abs(large.height - now.height - 40) < 2,
    JSON.stringify(large),
  );
  const found = await audit(pg);
  check("axe, a chart chosen", found.length === 0, found.join(", "));

  await pg.getByRole("button", { name: "Gem som Excel" }).click();
  await pg.waitForFunction(() => window.__saved.length > 0);
  const saved = Buffer.from(await pg.evaluate(() => window.__saved.at(-1)));
  await pg.getByRole("button", { name: "Alle regneark" }).click();
  await pg.locator('input[type="file"]').first().setInputFiles({ name: "Gemt.xlsx", mimeType: "application/octet-stream", buffer: saved });
  await pg.locator("#workbook-sheet").waitFor();
  await sheet(pg, "Rater");
  check("saved and opened again, it is there", (await names()).join() === "Diagram: Hvornår pengene kommer", String(await names()));
  await charts.first().click({ position: { x: 60, y: 14 } });
  await pg.keyboard.press("Delete");
  await pg.waitForFunction(() => document.querySelectorAll("[data-chart]").length === 0);
  await pg.keyboard.press(`${MOD}+z`);
  await charts.first().waitFor();
  check("Delete takes it off, and it can be taken back", (await names()).length === 1);

  await sheet(pg, "Forside");
  await go(pg, "B3");
  await pg.getByRole("button", { name: "Diagram", exact: true }).click();
  check(
    "where there are no numbers it says so",
    (await pg.getByRole("status").allInnerTexts()).some((x) => x.includes("Vælg en celle i en liste med tal")),
  );
  await pg.close();
}
{
  const pg = await page({ width: 390, height: 844, hasTouch: true, isMobile: true });
  await example(pg);
  await sheet(pg, "Rater");
  await pg.getByRole("button", { name: "Beløb", exact: true }).tap();
  await pg.getByRole("button", { name: "Diagram", exact: true }).tap();
  const card = pg.locator("[data-chart]");
  await card.waitFor();
  const box = await card.boundingBox();
  check(
    "on a phone it stands over the list, as wide as it",
    box.x >= 0 && box.x + box.width <= 390 && box.width > 330,
    JSON.stringify(box),
  );
  const sizes = await card.locator("button").evaluateAll((l) => l.map((e) => e.getBoundingClientRect().height));
  check("…its buttons large enough for a finger", sizes.length > 3 && Math.min(...sizes) >= 40, sizes.join());
  const found = await audit(pg);
  check("axe, a chart on a phone", found.length === 0, found.join(", "));
  await pg.close();
}

// ── A tablet: a finger chooses, and types with a second tap ─────────────────────────────────────────────────────────
{
  const pg = await page({ width: 820, height: 1100, hasTouch: true, isMobile: true });
  await example(pg);
  await sheet(pg, "Satser");
  await cell(pg, "B5").tap();
  check("a tap chooses a cell", (await address(pg).inputValue()) === "B5", await address(pg).inputValue());
  await cell(pg, "B5").tap();
  check("a second types in it", (await pg.getByLabel("Indhold af B5").count()) === 1);
  await pg.getByLabel("Indhold af B5").fill("260");
  await pg.keyboard.press("Enter");
  check("…and it is kept", (await says(pg, "B5")) === "260,00", await says(pg, "B5"));
  await sheet(pg, "Timer");
  await cell(pg, "B4").tap();
  await pg.getByRole("button", { name: "Sortér og filtrér" }).tap();
  await pg.getByRole("menuitem", { name: "Filtrér…" }).tap();
  await pg.getByRole("dialog").getByLabel("310").tap();
  await pg.getByRole("dialog").getByRole("button", { name: "Vis 7 rækker" }).tap();
  await pg.locator('[data-filter="1"][data-on]').first().tap();
  const onHead = pg.getByRole("dialog", { name: "Filtrér Svend, t" });
  await onHead.waitFor({ timeout: 10_000 }).catch(() => undefined);
  check("a finger opens it on the head", (await onHead.count()) === 1);
  await pg.close();
}

// ── A tablet held upright: the places' bar floats over the foot, and the sheets' names stand clear of it ───────────
{
  const pg = await page({ width: 820, height: 1094, hasTouch: true, isMobile: true });
  await example(pg);
  const at = await pg.evaluate(() => ({
    names: document.querySelector(".workbook-tabs").getBoundingClientRect().bottom,
    bar: document.querySelector(".tabbar").getBoundingClientRect().top,
    over: document.documentElement.scrollHeight - innerHeight,
  }));
  check("upright, the sheets' names are clear of the places' bar", at.names <= at.bar, JSON.stringify(at));
  check("…and the page stands still under it", at.over <= 0, `${at.over}px`);
  const back = pg.getByRole("button", { name: "Alle regneark" });
  const link = await back.evaluate((e) => ({ wide: e.scrollWidth - e.clientWidth, tall: e.scrollHeight - e.clientHeight }));
  check("…the way back fits its place", link.wide <= 0 && link.tall <= 0, JSON.stringify(link));
  await back.tap();
  const list = pg.getByRole("heading", { level: 1, name: "Regneark" });
  await list.waitFor({ timeout: 10_000 }).catch(() => undefined);
  check("…and leads back", (await list.count()) === 1);
  await pg.getByRole("button", { name: "Åbn menuen" }).tap();
  await pg.waitForTimeout(500);
  const last = await pg.locator("#places").evaluate((e) => {
    const list = e.parentElement;
    return list.scrollHeight - list.clientHeight;
  });
  check("…and its menu shows every place at once", last <= 0, `${last}px out of sight`);
  await pg.close();
}

// ── A tablet on its side: the keyboard takes half the screen, and what is typed in stays over it ──────────────────
{
  const pg = await page({ width: 1180, height: 734, hasTouch: true, isMobile: true });
  await example(pg);
  // Low on the screen, where the keyboard comes: under the last row in sight, so scrolled to first, as a finger does.
  await pg.locator("#workbook-sheet").evaluate((e) => e.scrollTo({ top: 120 }));
  await cell(pg, "B12").tap();
  await cell(pg, "B12").tap();
  const field = pg.getByLabel("Indhold af B12");
  await field.waitFor();
  const before = await field.evaluate((e) => e.getBoundingClientRect().bottom);
  // Chromium has no keyboard of its own to show: the part of the window in sight is what a keyboard leaves.
  const foot = await pg.evaluate(async () => {
    Object.defineProperty(visualViewport, "height", { configurable: true, value: 420 });
    visualViewport.dispatchEvent(new Event("resize"));
    await new Promise((r) => setTimeout(r, 600));
    return visualViewport.offsetTop + visualViewport.height;
  });
  const after = await field.evaluate((e) => e.getBoundingClientRect());
  check(
    "on its side, the cell typed in is over the keyboard",
    before > foot && after.bottom <= foot && after.top >= 0,
    `${before} → ${after.bottom} of ${foot}`,
  );
  await pg.close();
}

// ── Every Excel file in one place: the Budgetarks over the other workbooks ─────────────────────────────────────────
for (const [name, options] of [
  ["a computer", {}],
  ["a phone", { width: 390, height: 844, hasTouch: true, isMobile: true }],
]) {
  const pg = await page(options);
  const files = pg.locator(".budget-files .file-row");
  const line = (number) => files.filter({ hasText: `${number} - ` });
  await files.first().waitFor();
  const flat = (text) => text.replace(/\s+/g, " ").trim();
  const past = () => pg.evaluate(() => document.scrollingElement.scrollWidth - innerWidth);
  check(
    `${name}: every Budgetark is listed with how it stands, none past the edge`,
    (await files.count()) === 7 &&
      /Klar/.test(await line("036").innerText()) &&
      /1 at rette/.test(await line("039").innerText()) &&
      /Ikke parret/.test(await line("044").innerText()) &&
      (await past()) <= 0,
    flat((await files.allInnerTexts()).join(" | ")),
  );
  await pg.getByRole("button", { name: /^Se på/ }).click();
  check(`${name}: Se på leaves those with something to do`, (await files.count()) === 2, String(await files.count()));
  await pg.getByRole("button", { name: /^Alle/ }).click();

  // Paired where it is listed.
  await line("044")
    .getByRole("button", { name: /^Ikke parret/ })
    .click();
  await line("044").getByRole("combobox").selectOption({ index: 1 });
  await line("044").getByRole("button", { name: "Par", exact: true }).click();
  await line("044").getByText("Klar").waitFor();
  check(`${name}: a sheet not paired is paired in its own line`, true);
  await line("044").getByRole("button", { name: "Færdig" }).click();

  // Opened as it is, and the focus back.
  await line("036").getByRole("button", { name: "036 - Strandvejen 12.xlsx", exact: true }).click();
  await pg.getByRole("dialog").getByRole("grid").or(pg.getByRole("dialog").getByRole("table")).first().waitFor();
  await pg.keyboard.press("Escape");
  await pg.getByRole("dialog").waitFor({ state: "detached" });
  await pg.waitForTimeout(100);
  check(
    `${name}: a sheet opens as it is, and closed, the focus is back on it`,
    (await pg.evaluate(() => document.activeElement?.textContent)) === "036 - Strandvejen 12.xlsx",
  );

  // Another workbook, said to belong to a project, found by the project's name.
  await example(pg);
  await pg.getByRole("button", { name: "Alle regneark" }).click();
  const book = pg.locator(".workbooks .file-row");
  await book.getByLabel(/^Projekt for /).selectOption("038");
  check(
    `${name}: a workbook is given a project`,
    (await book.getByLabel(/^Projekt for /).inputValue()) === "038" && (await past()) <= 0,
    await book.getByLabel(/^Projekt for /).inputValue(),
  );
  await book.getByRole("button", { name: /^Nyt tag/ }).click();
  await pg.locator("#workbook-sheet").waitFor();
  await pg.getByRole("button", { name: "Alle regneark" }).click();
  check(`${name}: and still has it once opened and closed`, (await book.getByLabel(/^Projekt for /).inputValue()) === "038");
  await pg
    .locator('input[type="file"]')
    .setInputFiles([1, 2].map((n) => ({ name: `brev ${n}.xlsx`, mimeType: "text/plain", buffer: Buffer.from("Kære kunde") })));
  await pg.getByRole("alert").waitFor();
  check(
    `${name}: several files that aren't Excel are each said, and none is said to be added`,
    /brev 1\.xlsx: .*brev 2\.xlsx: /.test(flat(await pg.getByRole("alert").innerText())) &&
      (await pg.getByText("er tilføjet").count()) === 0,
    flat(await pg.getByRole("alert").innerText()),
  );
  // With a second workbook there are files enough to look for one.
  await pg.getByRole("button", { name: /^Nyt regneark/ }).click();
  await pg.locator("#workbook-sheet").waitFor();
  await pg.getByRole("button", { name: "Alle regneark" }).click();
  const find = pg.getByLabel("Find en fil");
  await find.fill("østerbro");
  check(
    `${name}: a search finds a project's files, whichever they are`,
    (await files.count()) === 1 && (await book.count()) === 1,
    `${await files.count()}, ${await book.count()}`,
  );
  await find.fill("");

  // The project itself, from its file's menu.
  await line("041")
    .getByRole("button", { name: /^Mere om 041/ })
    .click();
  await pg.getByRole("menuitem", { name: "Gå til projektet" }).click();
  await pg.getByRole("heading", { level: 1, name: /Frederiksberg Allé 3/ }).waitFor();
  check(`${name}: a file's menu leads to its project`, true);
  await pg.close();
}

// ── Read before it is read: figures marked, a sheet drawn to be read, and as large as one likes ──────────────────────
{
  const pg = await page();
  await example(pg);
  await sheet(pg, "Materialer");
  const marked = async (at, name) => {
    await go(pg, at);
    await pg.getByRole("button", { name: "Fremhæv" }).click();
    await pg.getByRole("menuitem", { name }).click();
  };
  const share = (name) => cell(pg, name).locator("[data-bar]").first();
  await marked("F6", "Bjælker");
  await share("F4").waitFor();
  check(
    "one cell chosen, the whole column has bars, from zero, but for its total",
    (await share("F4").getAttribute("data-bar")) === "100" &&
      (await share("F5").getAttribute("data-bar")) === "20" &&
      (await share("F14").count()) === 0,
    `${await share("F5").getAttribute("data-bar")}`,
  );
  // Two asked for right after one another: neither is lost.
  await marked("B6", "Lys: høj er god");
  await marked("E6", "De 3 største");
  await cell(pg, "B4").locator("[data-sign]").first().waitFor();
  await pg.waitForFunction(() => Number(getComputedStyle(document.querySelector("#wb-12-4")).fontWeight) > 600);
  check(
    "a light beside each figure, and the three largest picked out",
    (await cell(pg, "B4").locator("[data-sign]").first().getAttribute("data-sign")) === "2/3" &&
      (await cell(pg, "B13").locator("[data-sign]").first().getAttribute("data-sign")) === "0/3" &&
      (await cell(pg, "E4").evaluate((e) => getComputedStyle(e).fontWeight)) === "400",
  );
  await go(pg, "F6");
  await pg.getByRole("button", { name: "Fremhæv" }).click();
  const on = pg.getByRole("menuitem", { name: /^Bjælker/ });
  check("the menu says which are on", (await on.innerText()).includes("slået til"));
  await on.click();
  await share("F4").waitFor({ state: "detached" });
  await pg.keyboard.press(`${MOD}+z`);
  await share("F4").waitFor();
  check("pressed again it is off, and ⌘Z puts it back", true);

  await pg.getByRole("button", { name: "Gem som Excel" }).click();
  await pg.waitForFunction(() => window.__saved.length === 1);
  const bytes = await pg.evaluate(() => window.__saved[0]);

  // The row of the cell chosen is lit, so its name is found across the sheet.
  await go(pg, "F6");
  const lit = await pg.locator("[data-lit]").last().boundingBox();
  const own = await cell(pg, "F6").boundingBox();
  check("the chosen cell's row is lit", Math.abs(lit.y - own.y) < 2 && lit.width > 600, JSON.stringify(lit));

  // Read: nothing round the sheet, and the same figures.
  const read = pg.getByRole("button", { name: "Læs", exact: true });
  await read.click();
  check(
    "Læs shows the sheet alone: no tools, no letters, no numbers",
    (await pg.getByRole("toolbar", { name: "Udseende" }).count()) === 0 &&
      !(await address(pg).isVisible()) &&
      (await pg.locator("[data-column], [data-row]").count()) === 0 &&
      (await says(pg, "F14")) === "264.522",
  );
  // A figure can still be typed: who only fills in needs nothing else.
  await cell(pg, "B4").click();
  await pg.keyboard.type("9300");
  await pg.keyboard.press("Enter");
  check("a figure typed there is kept, and the sum follows", (await says(pg, "B4")) === "9.300" && (await says(pg, "F14")) !== "264.522");
  await pg.keyboard.press(`${MOD}+z`);

  const zoom = pg.getByRole("group", { name: "Størrelse på skærmen" });
  const wide = async (name) => (await cell(pg, name).boundingBox()).width;
  const was = await wide("B4");
  await zoom.getByRole("button", { name: "Større" }).click();
  await zoom.getByRole("button", { name: "Større" }).click();
  const large = await cell(pg, "B4").evaluate((e) => Number.parseFloat(getComputedStyle(e).fontSize));
  check(
    "drawn larger, its columns and its writing with it",
    Math.abs((await wide("B4")) / was - 1.25) < 0.03 && Math.abs(large - 16.25) < 0.1,
    `${(await wide("B4")) / was} ${large}`,
  );
  await zoom.getByRole("button", { name: /Tilpas til bredden/ }).click();
  const box = await pg.locator("#workbook-sheet").boundingBox();
  const last = await cell(pg, "G4").boundingBox();
  check(
    "fitted, the last column ends at the edge",
    last.x + last.width <= box.x + box.width + 1 && last.x + last.width > box.x + box.width - 90,
    JSON.stringify([last, box]),
  );
  // Pressed where it is drawn, whatever its size.
  await cell(pg, "D9").click();
  await read.click();
  check("a press finds its cell at any size, and the tools come back", (await address(pg).inputValue()) === "D9");
  await zoom.getByRole("button", { name: /Tilbage til 100/ }).click();
  await pg.locator("#workbook-sheet").hover();
  await pg.keyboard.down("Control");
  await pg.mouse.wheel(0, -40);
  await pg.keyboard.up("Control");
  await pg.waitForFunction(() => !document.querySelector(".workbook-zoom")?.textContent?.includes("100"));
  check("Ctrl and the wheel make it larger, not the page", (await pg.evaluate(() => window.devicePixelRatio)) === 1);

  // The marks are in the file, for Excel too.
  await pg.getByRole("button", { name: "Alle regneark" }).click();
  await pg
    .locator('input[type="file"]')
    .setInputFiles({ name: "Fremhævet.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  await pg.getByRole("heading", { level: 1, name: "Fremhævet.xlsx" }).waitFor();
  await sheet(pg, "Materialer");
  check(
    "saved in the file and read back",
    (await share("F4").getAttribute("data-bar")) === "100" && (await cell(pg, "B4").locator("[data-sign]").count()) > 0,
  );
  await pg.close();

  const phone = await page({ width: 390, height: 844, hasTouch: true, isMobile: true });
  await phone
    .getByRole("button", { name: "Alle regneark" })
    .waitFor({ timeout: 500 })
    .catch(() => {});
  await phone
    .locator('input[type="file"]')
    .setInputFiles({ name: "Fremhævet.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  await phone.getByRole("heading", { level: 1, name: "Fremhævet.xlsx" }).waitFor();
  await sheet(phone, "Materialer");
  await phone.getByRole("button", { name: "I alt", exact: true }).click();
  check("on a phone the bar lies under its line", (await phone.locator("#workbook-sheet [data-bar]").count()) === 10);
  await phone.close();
}

for (const theme of ["light", "dark"]) {
  const pg = await page({ theme });
  const none = await audit(pg);
  check(`axe, no workbooks yet (${theme})`, none.length === 0, none.join(", "));
  await example(pg);
  await sheet(pg, "Tilbud");
  await go(pg, "D12");
  const open = await audit(pg);
  check(`axe, a workbook open (${theme})`, open.length === 0, open.join(", "));
  await pg.getByRole("button", { name: "Læs", exact: true }).click();
  const read = await audit(pg);
  check(`axe, a workbook read (${theme})`, read.length === 0, read.join(", "));
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
