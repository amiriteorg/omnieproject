// What the app remembers between sessions: the place, the filter tab, "Kun i gang"; never a project. Invented data only.
import { launch, opened } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
const pg = await context.newPage();
pg.on("pageerror", (e) => errors.push(String(e)));
await pg.addInitScript(
  ([pf, s, a]) => {
    const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
    window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
  },
  [p, settings, ai],
);
const open = async () => {
  await pg.goto(process.argv[2]);
  await opened(pg);
  await pg.locator("h1").first().waitFor();
  await pg.waitForTimeout(150);
};
await open();
check(
  "the first time, it opens on Projekter with every project",
  (await pg.locator("h1").first().innerText()) === "Projekter" &&
    (await pg.getByRole("button", { name: /^Alle\s*\d+$/ }).getAttribute("aria-pressed")) === "true",
);
await pg.getByRole("button", { name: /^Over budget/ }).click();
await open();
check(
  "the filter tab chosen last is kept",
  (await pg.getByRole("button", { name: /^Over budget/ }).getAttribute("aria-pressed")) === "true",
);
await pg
  .locator(".places")
  .getByRole("button", { name: /Tidslinje/ })
  .click();
await pg.getByRole("button", { name: /Kun i gang/ }).click();
await open();
check("it opens where it was left: Tidslinje", (await pg.locator("h1").first().innerText()) === "Tidslinje");
check("with Kun i gang as it was left", (await pg.getByRole("button", { name: /Kun i gang/ }).getAttribute("aria-pressed")) === "true");
// A project's page: it opens on the place it was opened from, not on the project.
await pg.locator(".tl-row").first().click();
await pg.locator(".crumbs").waitFor();
await open();
check("a project's page isn't reopened: its place is", (await pg.locator("h1").first().innerText()) === "Tidslinje");
const stored = await pg.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])));
const text = JSON.stringify(stored);
const names = p.projects.flatMap((r) => [r.name, r.key]).filter(Boolean);
check("nothing of a project is kept: no number, name or key", !names.some((n) => text.includes(n)) && !/plan:|economic:/.test(text), text);
// An odd value (an older version's, or edited) is the default, not an error.
await pg.evaluate(() => {
  localStorage.setItem("omnie.place", "everywhere");
  localStorage.setItem("omnie.filter", "everything");
  localStorage.setItem("omnie.underWayOnly", "maybe");
});
await open();
check(
  "an odd value is the default",
  (await pg.locator("h1").first().innerText()) === "Projekter" &&
    (await pg.getByRole("button", { name: /^Alle\s*\d+$/ }).getAttribute("aria-pressed")) === "true",
);
// The review of #38: whichever place it opens on, what keeps e-conomic from being read is said.
for (const where of ["timeline", "toFix", "projects"]) {
  const blocked = { ...structuredClone(p), liveProblem: "token-readable-by-others" };
  const page2 = await context.newPage();
  page2.on("pageerror", (e) => errors.push(String(e)));
  await page2.addInitScript(
    ([pf, s, a, w]) => {
      localStorage.setItem("omnie.place", w);
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [blocked, settings, ai, where],
  );
  await page2.goto(process.argv[2]);
  await opened(page2);
  await page2.locator("h1").first().waitFor();
  const banner = page2.locator(".banner.warning");
  await banner
    .first()
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  check(
    `opened on ${where}, the Connect problem is said, once`,
    (await banner.count()) === 1 && (await banner.innerText()).includes("chmod 600"),
    String(await banner.count()),
  );
  await page2.close();
}
// The review of #38: a remembered filter that a read leaves empty is let go of, so it can't come back by itself.
{
  const visit = async (data) => {
    const page3 = await context.newPage();
    page3.on("pageerror", (e) => errors.push(String(e)));
    await page3.addInitScript(
      ([pf, s, a]) => {
        localStorage.setItem("omnie.place", "projects");
        const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
        window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
      },
      [data, settings, ai],
    );
    await page3.goto(process.argv[2]);
    await opened(page3);
    await page3.getByRole("heading", { name: "Projekter" }).waitFor();
    await page3.waitForTimeout(150);
    return page3;
  };
  let v = await visit(p);
  await v.getByRole("button", { name: /^Over budget/ }).click();
  await v.close();
  const none = structuredClone(p);
  for (const r of none.projects) if (r.status === "over-budget") r.status = "on-track";
  v = await visit(none);
  const stored = await v.evaluate(() => localStorage.getItem("omnie.filter"));
  await v.close();
  v = await visit(p);
  const pressed = await v.getByRole("button", { name: /^Alle\s*\d+$/ }).getAttribute("aria-pressed");
  await v.close();
  check(
    "a filter a read leaves empty is let go of, and doesn't come back",
    stored === "all" && pressed === "true",
    `${stored} / ${pressed}`,
  );
  // The re-check of #38: a read short of e-conomic (statuses "not read") says nothing about the choice: kept.
  v = await visit(p);
  await v.getByRole("button", { name: /^Over budget/ }).click();
  await v.close();
  const degraded = { ...structuredClone(none), readProblem: "unavailable" };
  v = await visit(degraded);
  const kept = await v.evaluate(() => localStorage.getItem("omnie.filter"));
  await v.close();
  check("a read short of e-conomic keeps the remembered filter", kept === "over-budget", kept);
}
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
