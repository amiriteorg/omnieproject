// Omnie as an app of its own, in the demo build (`vite --mode demo`): offered in Indstillinger and in a fitter's menu where the
// browser says it can be, once; said how on an iPhone or iPad; not offered in the installed app or where it can't be; and the bar
// over it in the page's own colour, light and dark. On a built demo (`vite preview`), Chrome finds nothing missing in what it is
// installed from. Invented data only. Not part of run.mjs:
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/install-checks.mjs http://127.0.0.1:4797/
import { launch, opened } from "./browser.mjs";
import { seeAs } from "./menu.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

async function open(place, { standalone, ...options } = {}) {
  const context = await browser.newContext(options);
  const pg = await context.newPage();
  pg.setDefaultTimeout(8_000);
  pg.on("pageerror", (e) => errors.push(`${place}: ${e}`));
  if (standalone !== undefined)
    await pg.addInitScript((is) => Object.defineProperty(navigator, "standalone", { value: is, configurable: true }), standalone);
  await pg.goto(`${url}#/${place}`);
  await opened(pg);
  return pg;
}
/** The browser says that it can be installed, as Chrome and Edge do. */
const offer = (pg) =>
  pg.evaluate(() => {
    const e = new Event("beforeinstallprompt", { cancelable: true });
    e.prompt = async () => {
      globalThis.asked = (globalThis.asked ?? 0) + 1;
    };
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
const said = (pg) => pg.getByText("Omnie som app", { exact: true });

{
  const pg = await open("indstillinger");
  await pg.evaluate(() => dispatchEvent(new Event("appinstalled")));
  check("where the browser can't install it, nothing is said of it", (await said(pg).count()) === 0);
  const own = await offer(pg);
  const button = pg.getByRole("button", { name: "Installér", exact: true });
  await button.waitFor();
  check("the browser's own bar over the page is held back, and Indstillinger offers it", own && (await said(pg).count()) === 1);
  await button.click();
  await pg.waitForTimeout(100);
  check(
    "pressed, the browser asks, once, and it is no longer offered",
    (await pg.evaluate(() => globalThis.asked)) === 1 && (await said(pg).count()) === 0,
  );
  const bar = () => pg.locator('meta[name="theme-color"]').getAttribute("content");
  const ground = () =>
    pg.evaluate(() => {
      const c = document.createElement("canvas").getContext("2d");
      c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--ground").trim();
      return c.fillStyle;
    });
  const light = [await bar(), await ground()];
  await pg.getByRole("button", { name: "Mørk", exact: true }).first().click();
  await pg.waitForTimeout(100);
  const dark = [await bar(), await ground()];
  await pg.reload();
  await opened(pg);
  const again = [await bar(), await ground()];
  check(
    "the bar over it is the page's own ground, light, dark, and dark from the first when opened again",
    light[0] === light[1] && dark[0] === dark[1] && dark[0] !== light[0] && again.join() === dark.join(),
    [light, dark, again].join(" | "),
  );
  await pg.context().close();
}
{
  const pg = await open("indstillinger", { ...PHONE, standalone: false });
  check(
    "on an iPhone, how it is done is said in iOS's own words",
    (await said(pg).count()) === 1 && (await pg.getByText("Del → Føj til hjemmeskærm").isVisible()),
  );
  await pg.context().close();
  const icon = await open("indstillinger", { ...PHONE, standalone: true });
  check("opened from its icon, it isn't", (await said(icon).count()) === 0);
  await icon.context().close();
}
{
  const pg = await open("projekter", PHONE);
  await seeAs(pg, "demo-fitter");
  await pg.locator(".day-card").waitFor();
  await offer(pg);
  await pg.getByRole("button", { name: "Menu" }).click();
  await pg.getByRole("menuitem", { name: "Installér Omnie" }).click();
  await pg.waitForTimeout(100);
  check("a fitter installs it from their menu", (await pg.evaluate(() => globalThis.asked)) === 1);
  await pg.context().close();
}
{
  const pg = await open("projekter");
  if ((await pg.locator('link[rel="manifest"]').count()) === 0)
    results.push("SKIP  what it is installed from: only in a built demo (vite preview)");
  else {
    const cdp = await pg.context().newCDPSession(pg);
    const { errors: wrong, data } = await cdp.send("Page.getAppManifest");
    const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
    const missing = installabilityErrors.map((e) => e.errorId).filter((id) => id !== "in-incognito");
    const m = JSON.parse(data);
    check(
      "Chrome finds nothing missing in what it is installed from",
      wrong.length === 0 && missing.length === 0 && m.display === "standalone" && m.icons.length === 3,
      [...wrong.map((e) => e.message), ...missing].join(", "),
    );
  }
  await pg.context().close();
}

check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
