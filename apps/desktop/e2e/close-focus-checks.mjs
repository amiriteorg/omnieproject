// Afslut måned and Sammenlign med e-conomic keep the keyboard where it was while they work (the audit of 2026-12-21,
// money 4), in the demo build (`vite --mode demo`), whose e-conomic takes the time a real one does: the desktop's
// close-checks answer at once, so there a button disabled while it worked never held the focus long enough to lose
// it. As the audit did it: the close confirmed with a press. Invented data only. Not part of run.mjs:
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/close-focus-checks.mjs http://127.0.0.1:4797/
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
pg.on("pageerror", (e) => errors.push(String(e)));
await pg.goto(url);
await pg.getByRole("heading", { name: "Projekter" }).waitFor({ timeout: 30_000 });
const focused = () =>
  pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent?.trim().slice(0, 40) ?? ""}`);

const close = pg.getByRole("button", { name: "Afslut måned", exact: true });
await close.focus();
await pg.keyboard.press("Enter");
const dialog = pg.getByRole("alertdialog").or(pg.getByRole("dialog"));
// Open and still, as a person meets it: pressed while it still springs open, the close takes another way.
await dialog.first().waitFor();
await pg.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
await dialog
  .getByRole("button", { name: /^Afslut / })
  .first()
  .click();
await pg.getByText(/^Afslutningen af .+ er gemt\.$/).waitFor({ timeout: 30_000 });
check("closed, the keyboard is on Afslut måned", (await focused()) === "BUTTON:Afslut måned", await focused());

await pg.getByRole("button", { name: "Østerbrogade 88" }).first().click();
const section = pg.locator(".since-close");
await section.waitFor({ timeout: 30_000 });
const compare = section.getByRole("button", { name: "Sammenlign med e-conomic" });
await compare.focus();
await pg.keyboard.press("Enter");
await pg.waitForFunction(() => document.querySelector(".since-close .since-close-said")?.textContent?.trim(), null, {
  timeout: 30_000,
});
check(
  "compared, the keyboard is still on Sammenlign med e-conomic",
  await compare.evaluate((e) => e === document.activeElement).catch(() => false),
  await focused(),
);

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
