// The places by keyboard: ⌘1–⌘6, ⌘, for Indstillinger, and ⌘F for the list's search (or Gå til elsewhere). Invented data only.
import { launch, pressButton } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const pg = await browser.newPage({ viewport: { width: 1280, height: 820 } });
pg.on("pageerror", (e) => errors.push(String(e)));
await pg.addInitScript(
  ([pf, s, a]) => {
    const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
    window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
  },
  [p, settings, ai],
);
await pg.goto(process.argv[2]);
await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
const h1 = () => pg.locator("h1").first().innerText();
for (const [key, title] of [
  ["Meta+2", "Tidslinje"],
  ["Meta+3", "Fejl i Budgetark"],
  ["Meta+4", "Bemanding"],
  ["Meta+5", "Tillæg"],
  ["Meta+6", "Datakilder"],
  ["Meta+Comma", "Indstillinger"],
  ["Meta+1", "Projekter"],
]) {
  await pg.keyboard.press(key);
  // The place's view loads as it is first opened (views/lazy.ts): its heading is what is waited for, then read as before.
  await pg
    .getByRole("heading", { name: title, level: 1 })
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  check(`${key.replace("Meta+", "⌘").replace("Comma", ",")} goes to ${title}`, (await h1()) === title, await h1());
}
const nav = await pg
  .locator(".places button")
  .evaluateAll((els) => els.map((e) => `${e.getAttribute("aria-keyshortcuts")}|${e.getAttribute("title")}`));
check(
  "each place says its shortcut",
  nav.join(" ").includes("Meta+1|⌘1") &&
    nav.join(" ").includes("Meta+5|⌘5") &&
    nav.join(" ").includes("Meta+6|⌘6") &&
    nav.join(" ").includes("Meta+,|⌘,"),
  nav.join(" / "),
);
// ⌘F on the list: its search, with what was typed selected.
await pg.locator(".view-actions input[type=search]").fill("strand");
await pg.locator("h1").first().click();
await pg.keyboard.press("Meta+f");
const searching = await pg.evaluate(() => {
  const el = document.activeElement;
  return el?.getAttribute("type") === "search" && el.selectionStart === 0 && el.selectionEnd === el.value.length;
});
check("⌘F on the list goes to its search, what was typed selected", searching);
// ⌘F elsewhere: Gå til.
await pg.keyboard.press("Meta+2");
await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
await pg.keyboard.press("Meta+f");
await pg.waitForTimeout(150);
check("⌘F elsewhere opens Gå til", await pg.getByRole("dialog").isVisible());
// From Gå til, ⌘3 goes there and closes it.
await pg.keyboard.press("Meta+3");
await pg.getByRole("heading", { name: "Fejl i Budgetark", level: 1 }).waitFor();
await pg.waitForTimeout(150);
check(
  "a place's shortcut from Gå til goes there and closes it",
  (await h1()) === "Fejl i Budgetark" && !(await pg.getByRole("dialog").isVisible()),
);
// In a field, ⌘1 still goes to the place (a field has no ⌘1 of its own).
await pg.keyboard.press("Meta+1");
await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
await pg.locator(".view-actions input[type=search]").focus();
await pg.keyboard.press("Meta+2");
await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
await pg.waitForTimeout(150);
check("from a field too", (await h1()) === "Tidslinje");
// The review of #42.
const focused = () => pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent?.trim().slice(0, 14)}`);
await pg.keyboard.press("Meta+1");
await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
await pg.locator(".view-actions input[type=search]").focus();
await pg.keyboard.press("Meta+2");
await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
await pg.waitForTimeout(150);
check("after a jump the keyboard starts on the page's heading", (await focused()) === "H1:Tidslinje", await focused());
await pressButton(pg.locator(".places").getByRole("button", { name: /Fejl i Budgetark/ }));
await pg.waitForTimeout(150);
check("a place pressed in the sidebar keeps the focus", (await focused()).startsWith("BUTTON:Fejl i Budgetark"), await focused());
await pg.keyboard.press("Meta+1");
await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
await pg.keyboard.press("Meta+k");
await pg.keyboard.press("Meta+f");
await pg.waitForTimeout(200);
check(
  "⌘F inside Gå til closes it and goes to the search",
  !(await pg.getByRole("dialog").isVisible()) && (await pg.evaluate(() => document.activeElement?.getAttribute("type"))) === "search",
);
await pg.locator(".view-actions").getByRole("button", { name: "Eksportér" }).click();
await pg.keyboard.press("Meta+f");
await pg.waitForTimeout(150);
check("⌘F closes the export menu it leaves", (await pg.getByRole("menu").count()) === 0);
await pg.keyboard.press("Meta+Numpad2");
await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
await pg.waitForTimeout(150);
check("the keypad's digits work too", (await h1()) === "Tidslinje");
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
