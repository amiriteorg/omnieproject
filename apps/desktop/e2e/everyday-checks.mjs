// The everyday steps the audit of 2026-12-26 found long, silent or wrong, in the demo build (`vite --mode demo`): approving a
// calculation, ⌘Z in Kalkyle, a budget line by its name, the weeks drawn over in Bemanding, an address of nothing, what Gå
// til finds and does, and an export of a filtered grid. Invented data only. Not part of run.mjs:
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/everyday-checks.mjs http://127.0.0.1:4797/ [a folder for pictures]
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const pictures = process.argv[3] ?? null;
const browser = await launch({ folded: true, grid: true });
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const MOD = process.platform === "darwin" ? "Meta" : "Control";

async function open(place, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript(() => {
    window.__saved = [];
    window.showSaveFilePicker = async (o) => ({
      name: o.suggestedName,
      createWritable: async () => ({ write: async (b) => void window.__saved.push(await b.text()), close: async () => {} }),
    });
  });
  const pg = await context.newPage();
  pg.setDefaultTimeout(8_000);
  pg.on("pageerror", (e) => errors.push(`${place}: ${e}`));
  await pg.goto(`${url}#/${place}`);
  await pg.locator("main h1").first().waitFor({ timeout: 30_000 });
  return pg;
}
const flat = (s) => s.replace(/\s+/g, " ").trim();
const picture = async (pg, name) => {
  if (pictures) await pg.screenshot({ path: `${pictures}/${name}.png` });
};
/** Each part on its own: one that can't be done is a failure, not the end of the rest. */
async function part(name, work) {
  try {
    await work();
  } catch (error) {
    check(name, false, String(error).split("\n").slice(0, 3).join(" "));
  }
}
const seek = async (pg, words) => {
  await pg.keyboard.press(`${MOD}+k`);
  await pg.locator("dialog.palette[open] input").fill(words);
  await pg.waitForTimeout(500);
  return (await pg.locator("dialog.palette [role=option]").allInnerTexts()).map(flat);
};

await part("an address of nothing", async () => {
  const pg = await open("projekter/999");
  const said = pg.locator("main .banner", { hasText: "Projekt 999 findes ikke her." });
  await said.waitFor();
  await picture(pg, "adresse-999");
  check("a project there is none of is said, over the list", (await pg.locator("main h1").first().innerText()) === "Projekter");
  await pg.evaluate(() => {
    location.hash = "#/tidslinje";
  });
  await said.waitFor({ state: "detached" });
  await pg.evaluate(() => {
    location.hash = "#/noget-andet";
  });
  await pg.getByText("Der er ingen side på den adresse.").waitFor();
  check("an address of no page is said too, and what was said is gone elsewhere", true);
  const first = await open("ukendt-side");
  await first.getByText("Der er ingen side på den adresse.").waitFor();
  check("…also as the first thing opened", true);
});

await part("⌘Z in Kalkyle", async () => {
  const pg = await open("projekter/036/kalkyle");
  const cell = pg.getByRole("button", { name: /^Ret Korrektion.*Stål/ }).first();
  await cell.waitFor();
  const before = flat(await cell.innerText());
  await cell.click();
  await pg.keyboard.press(`${MOD}+a`);
  await pg.keyboard.type("12500");
  await pg.keyboard.press("Enter");
  await pg.waitForTimeout(500);
  const changed = flat(
    await pg
      .getByRole("button", { name: /^Ret Korrektion.*Stål/ })
      .first()
      .innerText(),
  );
  await pg.keyboard.press("Escape");
  await pg.keyboard.press(`${MOD}+z`);
  await pg.waitForTimeout(500);
  const after = flat(
    await pg
      .getByRole("button", { name: /^Ret Korrektion.*Stål/ })
      .first()
      .innerText(),
  );
  check("⌘Z puts a cell written in back as it was", changed !== before && after === before, `${before} → ${changed} → ${after}`);
});

await part("Gå til", async () => {
  const pg = await open("projekter");
  const customers = await seek(pg, "ejerfor");
  check(
    "a customer is found by name, with the quote",
    customers.some((x) => /Ejerfor.*Kunde ·/.test(x)),
    customers.join(" | "),
  );
  await picture(pg, "gaa-til-kunde");
  await pg.keyboard.press("Escape");
  const fresh = await seek(pg, "hent nye");
  check("Hent nyeste is there", fresh.includes("Hent nyeste"), fresh.join(" | "));
  await pg.keyboard.press("Enter");
  const order = await seek(pg, "ny aftale");
  check("Ny aftaleseddel is there", order[0] === "Ny aftaleseddel", order.join(" | "));
  await pg.keyboard.press("Enter");
  await pg.locator(".change-order-editor").waitFor();
  check("…and opens a new one", true);
});

await part("a budget line by its name", async () => {
  const pg = await open("tillaeg");
  await pg.getByRole("button", { name: "Ny aftaleseddel" }).click();
  await pg.locator(".change-order-editor").waitFor();
  await pg.getByLabel("Projekt", { exact: true }).selectOption({ label: "036 Strandvejen 12" });
  await pg.waitForTimeout(400);
  const line = pg.getByLabel("Nr.", { exact: true });
  await line.fill("stål");
  await line.press("Enter");
  await pg.waitForTimeout(300);
  const at = await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  check("a line is added by its name, and its cost is written next", /^Omkostning, \d/.test(at ?? ""), at ?? "");
  await picture(pg, "budgetlinje-navn");
});

await part("weeks drawn over", async () => {
  const pg = await open("bemanding");
  const row = pg.locator(".crew-row").last();
  await row.waitFor();
  await row.scrollIntoViewIfNeeded();
  const cells = row.locator(".crew-cell");
  const free = await row.evaluate((r) => {
    const all = [...r.querySelectorAll(".crew-cell")];
    const empty = (c) => {
      const b = c.getBoundingClientRect();
      // The cell, or the mark in it for a week someone is free.
      return c.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
    };
    return all.findIndex((c, i) => i + 2 < all.length && [i, i + 1, i + 2].every((n) => empty(all[n])));
  });
  const [a, b] = [await cells.nth(free).boundingBox(), await cells.nth(free + 2).boundingBox()];
  await pg.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await pg.mouse.down();
  await pg.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  check("the weeks drawn over are marked", (await row.locator(".crew-cell.drawn").count()) === 3, `from ${free}`);
  await picture(pg, "bemanding-traek");
  await pg.mouse.up();
  const weeks = pg.getByRole("dialog").getByLabel("Uger", { exact: false }).first();
  await weeks.waitFor();
  check("and are the weeks of the new plan", (await weeks.inputValue()) === "3", await weeks.inputValue());
});

await part("a signed change order on its project's overview", async () => {
  const pg = await open("tillaeg");
  await pg
    .getByRole("button", { name: /^(Ny|Lav den første) aftaleseddel$|^Ny aftaleseddel/ })
    .first()
    .click();
  await pg.getByLabel("Projekt", { exact: true }).selectOption("038");
  await pg.getByRole("textbox", { name: "Hvad der er aftalt" }).fill("Ekstra gelænder mod gården");
  await pg.getByRole("textbox", { name: "Pris for kunden" }).fill("18500");
  await pg.getByLabel("Status", { exact: true }).selectOption({ label: "Sendt til kunden" });
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached" });
  const there = async () => {
    await pg.evaluate(() => {
      location.hash = "#/projekter/038";
    });
    await pg.locator(".tile").first().waitFor();
    await pg.waitForTimeout(1_500);
    return pg.locator(".tile-signed").count();
  };
  const before = await there();
  await pg.goBack();
  await pg.waitForTimeout(500);
  await picture(pg, "tilbage-paa-tillaeg");
  // The list, or the change order still open where it was left.
  if ((await pg.locator(".change-order-editor").count()) === 0)
    await pg.locator("table.change-order-records-table").getByRole("button", { name: "1", exact: true }).click();
  await pg.getByRole("button", { name: "Marker som underskrevet" }).click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.getByRole("textbox", { name: "Hvordan kunden har skrevet under" }).fill("På mail");
  await dialog.getByRole("button", { name: "Marker som underskrevet" }).click();
  await pg.locator(".change-order-signed").waitFor();
  await there();
  const tile = flat(await pg.locator(".tile-signed").innerText());
  await picture(pg, "tillaeg-paa-projektet");
  await pg.locator(".tile-signed").click();
  await pg
    .locator(".project-budget")
    .getByText(/underskreven aftaleseddel er ikke i budgettet/)
    .waitFor();
  check(
    "a signed change order the budget leaves out has a tile, only once it is signed, and leads to the budget",
    before === 0 && tile === "Tillæg, ikke i budgettet +19 t kr.",
    `${before} ${tile}`,
  );
});

await part("a filtered grid's export", async () => {
  const pg = await open("projekter");
  const search = pg.locator('.view-actions input[type="search"]');
  await search.fill("alle 3");
  await pg.waitForTimeout(400);
  check("Projekter's search knows Allé by alle", /Frederiksberg Allé 3/.test(await pg.locator("main").innerText()));
  await search.fill("");
  await pg.locator('.grid-head[data-key="status"]').getByRole("button").first().click();
  const over = pg.getByRole("button", { name: "Kun Over budget" });
  await over.locator("xpath=..").hover();
  await over.click();
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(300);
  await pg.locator(".view-actions").getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: /CSV/ }).click();
  await pg.waitForFunction(() => window.__saved.length > 0);
  const csv = await pg.evaluate(() => window.__saved.at(-1));
  check(
    "a filtered grid's file holds the rows shown, and says so",
    /Kun de viste rækker: 2 af 8 \(filtreret på Status\)/.test(csv) && csv.split(/\r?\n/).filter((l) => /^"\d+";/.test(l)).length === 2,
    csv.split("\n").slice(-6).join(" / "),
  );
});

check("no errors on any page", errors.length === 0, errors.join(" | "));
await browser.close();
for (const line of results) console.log(line);
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
