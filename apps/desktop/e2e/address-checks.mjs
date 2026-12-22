// Each place has its own address (lib/address.ts): a link opens it, a reload stays there, Back goes to the place before,
// and a project is there by its number. Needs the demo build, for its projects and records:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/address-checks.mjs http://127.0.0.1:4810/
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const page = async (at = "") => {
  const pg = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}${at}`);
  return pg;
};
const hash = (pg) => pg.evaluate(() => location.hash);
const heading = async (pg, name) =>
  pg
    .getByRole("heading", { level: 1, name })
    .waitFor({ timeout: 15_000 })
    .then(
      () => true,
      () => false,
    );

{
  const pg = await page("#/betalingsplaner");
  check("a link opens its place", (await heading(pg, "Betalingsplaner")) && (await hash(pg)) === "#/betalingsplaner", await hash(pg));
  await pg
    .getByRole("button", { name: /^Stade/ })
    .first()
    .click();
  check("the address follows the place gone to", (await heading(pg, "Stade")) && (await hash(pg)) === "#/stade", await hash(pg));
  await pg.reload();
  check("a reload stays there", (await heading(pg, "Stade")) && (await hash(pg)) === "#/stade", await hash(pg));
  await pg.goBack();
  check("Back is the place before", (await heading(pg, "Betalingsplaner")) && (await hash(pg)) === "#/betalingsplaner", await hash(pg));
  await pg.evaluate(() => {
    location.hash = "#/tidslinje";
  });
  check("an address typed goes there", await heading(pg, "Tidslinje"), await hash(pg));
  await pg.goBack();
  check("…and Back again", await heading(pg, "Betalingsplaner"), await hash(pg));
}
{
  const pg = await page("#/projekter/036");
  check(
    "a project's link opens the project",
    (await heading(pg, /Strandvejen 12/)) && (await hash(pg)) === "#/projekter/036",
    await hash(pg),
  );
  const before = await pg.evaluate(() => history.length);
  await pg.waitForTimeout(300);
  check("…with no entry of its own to go back through", (await pg.evaluate(() => history.length)) === before);
  await pg
    .getByRole("button", { name: /^Projekter/ })
    .first()
    .click();
  await heading(pg, "Projekter");
  await pg
    .getByRole("button", { name: /^Østerbrogade 88/ })
    .first()
    .click();
  await heading(pg, /Østerbrogade 88/);
  const at = await hash(pg);
  check("a project opened has its number in the address, and not its name", at === "#/projekter/038", at);
}
{
  const pg = await page("#/projekter/999");
  check(
    "a project that isn't there leaves for the list",
    (await heading(pg, "Projekter")) && (await hash(pg)) === "#/projekter",
    await hash(pg),
  );
  const odd = await page("#/findes-ikke");
  await odd.locator("main h1").first().waitFor({ timeout: 15_000 });
  check("an address that isn't Omnie's opens Omnie as always", /^#\/[a-z-]+$/.test(await hash(odd)), await hash(odd));
  const skip = await page("#/projekter");
  await heading(skip, "Projekter");
  await skip.keyboard.press("Tab");
  await skip.keyboard.press("Enter");
  check("Gå til indhold still lands on the page, not another place", await heading(skip, "Projekter"), await hash(skip));
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
