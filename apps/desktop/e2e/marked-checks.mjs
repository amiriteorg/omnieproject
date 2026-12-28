// Figures the audit of 2026-12-26 found said wrongly, or not at all, in the demo build (`vite --mode demo`): an instalment
// marked invoiced in Omnie on Stade and the project's page, numbers used twice, a job budgeted in Omnie alone, what the
// months leave out, and which projects have no payment plan. Invented data only. Not part of run.mjs:
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/marked-checks.mjs http://127.0.0.1:4797/
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4797/";
// Every place as its tiles, and as its grid.
const asTiles = await launch({ folded: true, tiles: true });
const asGrid = await launch({ folded: true, grid: true });
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const PHONE = { viewport: { width: 393, height: 760 }, hasTouch: true, isMobile: true };
const DESK = { viewport: { width: 1440, height: 900 } };

/** A page of the demo at a place; `go` moves on without a reload, which would lose the demo's records. */
async function open(place, options = DESK, tiles = false) {
  const context = await (tiles ? asTiles : asGrid).newContext(options);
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
  await pg.waitForTimeout(600);
};
const said = async (at) => (await at.innerText()).replaceAll("\u00a0", " ");
const flat = (text) => text.replace(/\s+/g, " ").trim();
/** Each part on its own: one that can't be done is a failure, not the end of the rest. */
async function part(name, work) {
  try {
    await work();
  } catch (error) {
    check(name, false, String(error).split("\n")[0]);
  }
}

await part("an instalment marked invoiced", async () => {
  const pg = await open("i-dag", PHONE, true);
  await pg.getByPlaceholder("Fakturanr.").first().fill("1070");
  await pg
    .getByRole("button", { name: /Faktureret|faktureret/ })
    .last()
    .click();
  await pg.waitForTimeout(400);
  await go(pg, "stade");
  const stade = pg.locator(".stade-unbooked").first();
  await stade.waitFor();
  check("Stade says what is sent and not booked", /592 t kr\. sendt, ikke bogført/.test(await said(stade)), await said(stade));
  await go(pg, "projekter/046");
  const tile = pg.locator(".stade-unbooked").first();
  await tile.waitFor();
  check("and so does the project's own page", /592 t kr\. sendt, ikke bogført/.test(await said(tile)), await said(tile));
  await go(pg, "noegletal");
  const key = pg.locator(".kf-under .stade-unbooked");
  await key.waitFor();
  check("and Nøgletal", /592 t kr\. sendt, ikke bogført/.test(await said(key)), await said(key));
});

await part("a sale made in Omnie on the project's page", async () => {
  const pg = await open("projekter/048", DESK, true);
  const main = pg.locator("main");
  await main.getByText("Revideret").first().waitFor();
  const text = await said(main);
  check("048's Kalkyle tile has its sale", /Salg\s+2,5/.test(text), /.*Salg\s+\S+/.exec(text)?.[0] ?? text.slice(0, 300));
});

await part("what the months leave out", async () => {
  const pg = await open("projekter", PHONE, true);
  const out = pg.locator(".months-without");
  await out.waitFor();
  check("Projekter's chart says which project it is without", (await said(out)) === "Uden projekt 52", await said(out));
});

await part("projects without a payment plan", async () => {
  const phone = await open("betalingsplaner", PHONE, true);
  await phone.locator(".plans-counted").waitFor();
  const tiles = await said(phone.locator("main"));
  const desk = await open("betalingsplaner");
  await desk.locator(".payment-plans-waiting").waitFor();
  const list = await said(desk.locator(".payment-plans-waiting"));
  const three = ["Lyngby Hovedgade 22", "Amagerbrogade 140", "Nørre Allé 7"];
  check(
    "the phone and the computer name the same projects",
    three.every((n) => tiles.includes(n) && list.includes(n)),
  );
  // On a computer the plans it is of are the sheet under it, whose foot counts them, and adds up the same amount.
  await desk.getByRole("grid", { name: "Betalingsplaner, tabel" }).waitFor();
  const counted = desk.getByText("4 rækker", { exact: true });
  await counted.waitFor().catch(() => undefined);
  const sum = flat(await said(desk.getByRole("row").last()));
  const says = await said(desk.locator(".plans-say"));
  check(
    "and what is left says how many plans it is of",
    /4 betalingsplaner/.test(tiles) &&
      (await counted.count()) === 1 &&
      / 1\.996\.400$/.test(sum) &&
      says === "2,0 mio. kr. ikke faktureret · 0,6 mio. kr. forfaldent",
    `${sum} | ${says}`,
  );
});

await part("the date over its instalment", async () => {
  const pg = await open("i-dag", DESK, true);
  await pg.locator(".plan-beside").waitFor();
  const off = await pg.evaluate(() => {
    const box = (s) => document.querySelector(s).getBoundingClientRect();
    const [date, late] = [box(".plan-beside-date"), box('.plan-beside [data-state="overdue"]')];
    return Math.round(Math.abs(date.x + date.width / 2 - (late.x + late.width / 2)));
  });
  check("the date stands over the overdue instalment", off <= 30, `${off}px off`);
});

await part("Tidslinje on a tablet", async () => {
  const pg = await open("tidslinje", { viewport: { width: 820, height: 1180 } });
  await pg.locator(".tl-row").first().waitFor();
  await pg.waitForTimeout(400);
  const over = await pg.locator(".tl-scroll").evaluate((e) => e.scrollWidth - e.clientWidth);
  check("every month is in sight", over <= 1, `${over}px past the edge`);
});

check("no errors on any page", errors.length === 0, errors.join(" | "));
await Promise.all([asTiles.close(), asGrid.close()]);
for (const line of results) console.log(line);
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
