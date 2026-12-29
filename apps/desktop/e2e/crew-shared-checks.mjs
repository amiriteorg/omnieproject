// Bemanding on the office's one plan (ADR-0010 amendment 4) in the demo build: that it says it is shared, holiday and absence
// put in, seen, warned about, taken back and never asked a reason for, the fitter's own days in Mine timer, a role that only
// reads it, a phone, and axe-core's WCAG 2.2 A and AA rules in both themes. Invented people. Not part of run.mjs:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/crew-shared-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";
import { fromMenu, seeAs } from "./menu.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/\s+/g, " ").trim();

async function page({ width = 1440, height = 1000, theme = "light", lang = "da", ...more } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, ...more });
  await context.addInitScript(
    ([t, l]) => {
      localStorage.setItem("omnie.theme.chosen", t);
      localStorage.setItem("omnie.lang", l);
    },
    [theme, lang],
  );
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}#/bemanding`);
  await pg.locator(".crew-away-bar").first().waitFor({ timeout: 30_000 });
  return pg;
}
const bars = (pg, name) => pg.locator(`.crew-away-bar[aria-label^="${name},"]`);
const says = async (pg) => flat(await pg.locator(".crew-says-text").innerText());
const said = async (pg) => flat(await pg.locator(".crew-said").innerText());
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
/** A day this week in the demo (its Monday is 14 December 2026), as the date field takes it. */
const DAY = (n) => `2026-12-${n}`;

{
  const pg = await page();
  check("the plan says it is the office's", flat(await pg.locator(".view-head .kept").innerText()) === "Delt med kontoret");
  check("the invented holiday and absence are in it", (await pg.locator(".crew-away-bar").count()) >= 3);
  // Of one week the sentence says only who (28 December 2026): it is the first shown, this one, bold over its column.
  const free = await says(pg);
  const weeks = pg.locator(".crew-head .crew-week");
  const first = flat(await weeks.first().innerText());
  const [now, next] = await weeks.evaluateAll((all) => all.map((w) => Number(getComputedStyle(w).fontWeight)));
  const bold = now > next;
  check(
    "Ahmed Rahimi is free this week",
    /^Uge 51: Ahmed Rahimi, .+ er ledige$/.test(free) && /^Uge 51 dec\.$/.test(first) && bold,
    `${free} | ${first} | ${now} ${next}`,
  );

  // Away the whole week: put in, seen, and no longer free.
  await pg.locator(".view-actions").getByRole("button", { name: "Ferie og fravær" }).click();
  const dialog = pg.locator("dialog[open]");
  await dialog.waitFor();
  check(
    "it asks who, what and which days, and nowhere why",
    (await dialog.locator("select").count()) === 1 &&
      (await dialog.locator('input[type="date"]').count()) === 2 &&
      (await dialog.locator('input[type="text"], textarea').count()) === 0 &&
      (await dialog.innerText()).includes("Skriv aldrig, hvorfor"),
  );
  check("axe, the dialog", (await audit(pg)).length === 0, (await audit(pg)).join(" | "));
  // Someone the plan has at work those days: said as the days are chosen.
  const emil = await dialog.locator("select option", { hasText: "Emil Brandt" }).getAttribute("value");
  await dialog.locator("select").selectOption(emil);
  await dialog.locator('input[type="date"]').nth(0).fill(DAY(14));
  await dialog.locator('input[type="date"]').nth(1).fill(DAY(18));
  const planned = flat(await dialog.locator(".crew-planned-then").innerText());
  check(
    "someone planned on a project then: it says which, and can still be put in",
    planned === "Emil Brandt er sat på 038 i den periode." && !(await dialog.locator('button[type="submit"]').isDisabled()),
    planned,
  );
  await dialog.locator("select").selectOption({ label: "Ahmed Rahimi" });
  await dialog.locator('input[type="date"]').nth(0).fill(DAY(14));
  check("…and no one planned then: nothing", (await dialog.locator(".crew-planned-then").count()) === 0);
  await dialog.locator('input[type="date"]').nth(1).fill(DAY(18));
  await pg.keyboard.press("Enter");
  await bars(pg, "Ahmed Rahimi").waitFor();
  check("put in, he is hatched in the plan, and it says so", (await said(pg)).startsWith("Ahmed Rahimi:"), await said(pg));
  check("…and no longer said to be free", !(await says(pg)).includes("Ahmed Rahimi"), await says(pg));

  // The same days again are refused, in words, before anything is saved.
  await pg.locator(".view-actions").getByRole("button", { name: "Ferie og fravær" }).click();
  await dialog.waitFor();
  await dialog.locator("select").selectOption({ label: "Ahmed Rahimi" });
  await dialog.locator('input[type="date"]').nth(0).fill(DAY(16));
  await dialog.locator('input[type="date"]').nth(1).fill(DAY(16));
  check(
    "the same days twice are refused in words",
    flat(await dialog.locator("#crew-away-note").innerText()) === "Ahmed Rahimi er allerede væk 14.–18. dec." &&
      (await dialog.locator('button[type="submit"]').isDisabled()),
    await dialog.locator("#crew-away-note").innerText(),
  );
  await pg.keyboard.press("Escape");

  // Fortryd takes it back.
  await pg.locator(".crew-said").getByRole("button", { name: "Fortryd" }).click();
  await bars(pg, "Ahmed Rahimi").waitFor({ state: "detached" });
  check("Fortryd takes it back, and he is free again", (await says(pg)).includes("Ahmed Rahimi"), await says(pg));

  // One that is there opens from the keyboard, and is taken out there.
  const jonas = bars(pg, "Jonas Dahl").first();
  const away = "Sat på under fravær";
  const warned = (await pg.locator("main").innerText()).includes(away);
  await jonas.focus();
  await pg.keyboard.press("Enter");
  await dialog.waitFor();
  check("a bar opens from the keyboard on its own days", (await dialog.locator("select").inputValue()) !== "");
  await dialog.getByRole("button", { name: "Fjern" }).click();
  await bars(pg, "Jonas Dahl").first().waitFor({ state: "detached" });
  check("Fjern takes it out, and the warning over his project with it", warned && !(await pg.locator("main").innerText()).includes(away));
  await pg.locator(".crew-said").getByRole("button", { name: "Fortryd" }).click();
  await bars(pg, "Jonas Dahl").first().waitFor();
  check("put back, he is planned while away, and it says so", (await pg.locator("main").innerText()).includes(away));

  // The fitter's own days, in Mine timer, and nobody else's.
  await pg.locator(".view-actions").getByRole("button", { name: "Ferie og fravær" }).click();
  await dialog.waitFor();
  const mads = await dialog
    .locator("select option")
    .evaluateAll((all) => all.find((o) => o.textContent.startsWith("Mads Kjær"))?.value ?? "");
  await dialog.locator("select").selectOption(mads);
  await dialog.locator('input[type="date"]').nth(0).fill(DAY(17));
  await dialog.locator('input[type="date"]').nth(1).fill(DAY(18));
  await pg.keyboard.press("Enter");
  await bars(pg, "Mads Kjær").first().waitFor();
  await seeAs(pg, "demo-fitter");
  await pg.locator(".week .day-away").first().waitFor({ timeout: 15_000 });
  const own = await pg.locator(".week .day-away").allInnerTexts();
  check("the fitter sees their own two days, and only those", own.length === 2 && own.every((d) => d === "Ferie"), own.join());
  await pg.context().close();
}

// A phone, an iPad, and AA.
for (const [name, options] of [
  ["a phone", { width: 390, height: 844, hasTouch: true, isMobile: true }],
  ["320px", { width: 320, height: 640, hasTouch: true, isMobile: true }],
  ["an iPad, dark", { width: 820, height: 1180, hasTouch: true, isMobile: true, theme: "dark", lang: "en" }],
  ["a desktop, light", {}],
  ["a desktop, dark", { theme: "dark" }],
]) {
  const pg = await page(options);
  const over = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`${name}: nothing runs off the side`, over <= 0, `${over}px`);
  const cut = await pg.locator(".page-bar").evaluate((bar) => {
    const boxes = [...bar.querySelectorAll("button:not(.about), .kept")].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
    return boxes.some((a, i) =>
      boxes.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1),
    );
  });
  check(`${name}: nothing in the bar lies over anything else`, !cut);
  const found = await audit(pg);
  check(`${name}: nothing breaks AA`, found.length === 0, found.join(" | "));
  if (options.width < 500) {
    await fromMenu(pg, "Ferie og fravær");
    await pg.locator("dialog[open]").waitFor();
    check(`${name}: Ferie og fravær is behind ⋯`, true);
  }
  await pg.context().close();
}

{
  const pg = await page();
  await pg.goto(`${url}#/indstillinger`);
  await pg.getByRole("heading", { name: "Om Omnie" }).waitFor();
  const about = flat(await pg.locator("main").innerText());
  check(
    "Om Omnie says the plan is the office's too, never that it stays on this computer",
    about.includes("Delt med kontoret. Aldrig til AI.") && !about.includes("Kun på denne computer"),
  );
  await pg.context().close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
console.log(`\n${results.filter((r) => r.startsWith("PASS")).length} pass, ${results.filter((r) => r.startsWith("FAIL")).length} fail`);
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
